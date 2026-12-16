import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { loadRuntimeInstallConfig, saveRuntimeInstallConfig } from "./installConfig.ts";

const execFileAsync = promisify(execFile);

export interface GitCommitInfo {
  hash: string;
  shortHash: string;
  subject: string;
  author?: string;
  date: string;
}

export type GitChangedArea = "frontend" | "backend" | "other";

export interface GitChangedFileItem {
  status: string;
  path: string;
  area: GitChangedArea;
}

export interface GitUpdateStatus {
  ok: boolean;
  gitAvailable: boolean;
  needsRepoConfig?: boolean;
  initializedFromRemote?: boolean;
  reason?: string;
  fetchError?: string;
  configuredRepoUrl: string;
  configuredBranch: string;
  branch: string;
  remote: string;
  remoteUrlMasked: string;
  trackingRef: string;
  currentCommit: GitCommitInfo | null;
  latestRemoteCommit: GitCommitInfo | null;
  hasUpdates: boolean;
  behindCount: number;
  aheadCount: number;
  hasLocalChanges: boolean;
  dirtyFilesCount: number;
  incomingCommits: GitCommitInfo[];
  changedFiles: GitChangedFileItem[];
  frontendFilesCount: number;
  backendFilesCount: number;
  otherFilesCount: number;
  affectsDist: boolean;
  affectsBackend: boolean;
  checkedAt: string;
}

export interface GitPullResult {
  ok: boolean;
  updated: boolean;
  alreadyUpToDate: boolean;
  branch: string;
  remote: string;
  remoteUrlMasked?: string;
  previousCommit: GitCommitInfo | null;
  currentCommit: GitCommitInfo | null;
  changedFilesCount: number;
  changedFilesSample: string[];
  changedFiles: GitChangedFileItem[];
  frontendFilesCount: number;
  backendFilesCount: number;
  otherFilesCount: number;
  installedDependencies: boolean;
  rebuiltFrontend: boolean;
  distUpdated: boolean;
  backendUpdated: boolean;
  restartRequired: boolean;
  steps: string[];
  summary: string;
  pulledAt: string;
}

const backendDir = path.dirname(fileURLToPath(import.meta.url));

function resolveRepoRoot(): string {
  const candidates = [
    path.resolve(backendDir, ".."),
    process.cwd(),
    path.resolve(process.cwd(), ".."),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, ".git"))) {
      return candidate;
    }
  }
  return path.resolve(backendDir, "..");
}

function isSafeGitRef(value: string): boolean {
  const cleaned = String(value || "").trim();
  if (!cleaned || cleaned.startsWith("-") || cleaned.includes("..")) return false;
  return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,95}$/.test(cleaned);
}

export function validateGitRepoUrl(rawUrl: string): string {
  const cleaned = String(rawUrl || "").trim();
  if (!cleaned) return "";
  if (cleaned.startsWith("-") || /[\r\n\t\0\s]/.test(cleaned)) {
    throw new Error("Invalid Git repository URL.");
  }
  if (/^git@[A-Za-z0-9._-]+:[A-Za-z0-9._/-]+(?:\.git)?$/i.test(cleaned)) {
    return cleaned;
  }
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error("Enter a valid Git URL (for example https://github.com/sinkalatz/payada.git).");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Git URL must start with https://, http://, or git@.");
  }
  if (!parsed.hostname) {
    throw new Error("Git URL must include a valid host (for example github.com).");
  }
  return cleaned.replace(/\/+$/, "");
}

function maskRemoteUrl(rawUrl: string): string {
  const text = String(rawUrl || "").trim();
  if (!text) return "";
  try {
    if (/^https?:\/\//i.test(text)) {
      const parsed = new URL(text);
      if (parsed.username || parsed.password) {
        parsed.username = "***";
        parsed.password = "";
      }
      return parsed.toString();
    }
  } catch {
    // fallback regex masking below
  }
  return text.replace(/(\/\/)([^/@\s]+)@/g, "$1***@");
}

function classifyChangedFile(filePath: string): GitChangedArea {
  const normalized = String(filePath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (normalized.startsWith("frontend/")) return "frontend";
  if (normalized.startsWith("backend/")) return "backend";
  return "other";
}

function summarizeChangedFiles(items: GitChangedFileItem[]): {
  frontendFilesCount: number;
  backendFilesCount: number;
  otherFilesCount: number;
  affectsDist: boolean;
  affectsBackend: boolean;
} {
  let frontendFilesCount = 0;
  let backendFilesCount = 0;
  let otherFilesCount = 0;
  let touchesRootPkg = false;
  for (const item of items) {
    if (item.area === "frontend") frontendFilesCount += 1;
    else if (item.area === "backend") backendFilesCount += 1;
    else otherFilesCount += 1;
    if (item.path === "package.json" || item.path === "package-lock.json") {
      touchesRootPkg = true;
    }
  }
  return {
    frontendFilesCount,
    backendFilesCount,
    otherFilesCount,
    affectsDist: frontendFilesCount > 0 || touchesRootPkg,
    affectsBackend: backendFilesCount > 0 || touchesRootPkg,
  };
}

function parseNameStatusLines(raw: string): GitChangedFileItem[] {
  if (!raw) return [];
  const items: GitChangedFileItem[] = [];
  const seen = new Set<string>();
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split("\t");
    if (parts.length < 2) continue;
    const status = (parts[0] || "M").trim().slice(0, 1).toUpperCase() || "M";
    const filePath = (parts[parts.length - 1] || "").trim();
    if (!filePath || seen.has(filePath)) continue;
    seen.add(filePath);
    items.push({
      status,
      path: filePath,
      area: classifyChangedFile(filePath),
    });
  }
  return items;
}

async function runGit(
  cwd: string,
  args: string[],
  timeoutMs = 25000,
  extraEnv: Record<string, string> = {},
): Promise<{ stdout: string; stderr: string }> {
  const res = await execFileAsync("git", args, {
    cwd,
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      LC_ALL: "C",
      ...extraEnv,
    },
  });
  return {
    stdout: String(res.stdout || "").trim(),
    stderr: String(res.stderr || "").trim(),
  };
}

async function runNpm(cwd: string, args: string[], timeoutMs = 180000): Promise<{ stdout: string; stderr: string }> {
  if (process.platform === "win32") {
    const res = await execFileAsync("cmd.exe", ["/d", "/s", "/c", "npm", ...args], {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env },
    });
    return {
      stdout: String(res.stdout || "").trim(),
      stderr: String(res.stderr || "").trim(),
    };
  }
  const res = await execFileAsync("npm", args, {
    cwd,
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env },
  });
  return {
    stdout: String(res.stdout || "").trim(),
    stderr: String(res.stderr || "").trim(),
  };
}

function parseSingleCommit(raw: string): GitCommitInfo | null {
  if (!raw) return null;
  const parts = raw.split("\n");
  if (!parts[0]) return null;
  return {
    hash: parts[0] || "",
    shortHash: parts[1] || parts[0].slice(0, 7),
    subject: parts[2] || "",
    date: parts[3] || "",
  };
}

function sanitizeGitError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || "Git command failed.");
  const stderr = typeof (err as { stderr?: unknown })?.stderr === "string" ? String((err as { stderr?: string }).stderr) : "";
  const combined = (stderr || raw).trim();
  return combined
    .replace(/(\/\/)([^/@\s]+)@/g, "$1***@")
    .split(/\r?\n/)
    .slice(0, 4)
    .join(" ")
    .slice(0, 320);
}

async function detectRemoteDefaultBranch(cwd: string, remoteOrUrl: string): Promise<string> {
  try {
    const res = await runGit(cwd, ["ls-remote", "--symref", remoteOrUrl, "HEAD"], 15000);
    const match = res.stdout.match(/ref:\s+refs\/heads\/([^\s]+)\s+HEAD/);
    if (match?.[1] && isSafeGitRef(match[1])) {
      return match[1];
    }
  } catch {
    // fallback below
  }
  return "main";
}

async function ensureOriginRemote(gitRoot: string, repoUrl: string): Promise<void> {
  if (!repoUrl) return;
  const remotesRes = await runGit(gitRoot, ["remote"]).catch(() => ({ stdout: "", stderr: "" }));
  const remotes = remotesRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (remotes.includes("origin")) {
    const currentUrl = await runGit(gitRoot, ["remote", "get-url", "origin"]).catch(() => ({ stdout: "" }));
    if (currentUrl.stdout.trim() !== repoUrl) {
      await runGit(gitRoot, ["remote", "set-url", "origin", repoUrl]);
    }
  } else {
    await runGit(gitRoot, ["remote", "add", "origin", repoUrl]);
  }
}

async function hasLocalHeadCommit(gitRoot: string): Promise<boolean> {
  try {
    await runGit(gitRoot, ["rev-parse", "--verify", "HEAD"]);
    return true;
  } catch {
    return false;
  }
}

async function diffWorkingTreeAgainstRef(gitRoot: string, targetRef: string): Promise<GitChangedFileItem[]> {
  const tmpIndex = path.join(os.tmpdir(), `sfm-git-idx-${process.pid}-${Date.now()}`);
  try {
    await runGit(gitRoot, ["read-tree", targetRef], 15000, { GIT_INDEX_FILE: tmpIndex });
    const diffRes = await runGit(gitRoot, ["diff-files", "--name-status"], 20000, { GIT_INDEX_FILE: tmpIndex });
    return parseNameStatusLines(diffRes.stdout);
  } finally {
    try {
      if (fs.existsSync(tmpIndex)) fs.unlinkSync(tmpIndex);
    } catch {
      // ignore temp index cleanup error
    }
  }
}

async function resolveBranchAndRemote(
  repoRoot: string,
  configuredRepoUrl: string,
  configuredBranch: string,
): Promise<{
  branch: string;
  remote: string;
  remoteUrlMasked: string;
  trackingRef: string;
  hasHead: boolean;
}> {
  const hasHead = await hasLocalHeadCommit(repoRoot);
  if (configuredRepoUrl) {
    await ensureOriginRemote(repoRoot, configuredRepoUrl);
  }

  let branch = "";
  if (hasHead) {
    const branchRes = await runGit(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
    branch = branchRes.stdout;
    if (!branch || branch === "HEAD") {
      if (configuredBranch && isSafeGitRef(configuredBranch)) {
        branch = configuredBranch;
      } else {
        throw new Error("Repository is in detached HEAD state. Checkout a branch (e.g. main) to use Git updates.");
      }
    }
    if (!isSafeGitRef(branch)) {
      throw new Error(`Unsupported Git branch name "${branch}".`);
    }
  } else if (configuredBranch && isSafeGitRef(configuredBranch)) {
    branch = configuredBranch;
  } else {
    branch = await detectRemoteDefaultBranch(repoRoot, configuredRepoUrl || "origin");
  }

  let remote = "";
  let trackingRef = "";
  if (configuredRepoUrl) {
    remote = "origin";
    trackingRef = `origin/${branch}`;
  } else {
    if (hasHead) {
      try {
        const up = await runGit(repoRoot, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
        if (up.stdout && up.stdout.includes("/")) {
          const [rem, ...rest] = up.stdout.split("/");
          const trackedBranch = rest.join("/");
          if (isSafeGitRef(rem) && isSafeGitRef(trackedBranch)) {
            remote = rem;
            trackingRef = `${rem}/${trackedBranch}`;
          }
        }
      } catch {
        // No upstream configured yet; resolve remote below
      }
    }

    if (!remote) {
      const remotesRes = await runGit(repoRoot, ["remote"]).catch(() => ({ stdout: "", stderr: "" }));
      const remotes = remotesRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      if (remotes.includes("origin")) {
        remote = "origin";
      } else if (remotes[0] && isSafeGitRef(remotes[0])) {
        remote = remotes[0];
      }
    }
  }

  if (!remote) {
    throw new Error("No Git remote is configured. Add your Git repository URL above (e.g. https://github.com/sinkalatz/payada.git).");
  }
  if (!trackingRef) {
    trackingRef = `${remote}/${branch}`;
  }

  let remoteUrlMasked = "";
  try {
    const urlRes = await runGit(repoRoot, ["remote", "get-url", remote]);
    remoteUrlMasked = maskRemoteUrl(urlRes.stdout);
  } catch {
    remoteUrlMasked = maskRemoteUrl(configuredRepoUrl);
  }

  return { branch, remote, remoteUrlMasked, trackingRef, hasHead };
}

export async function saveGitUpdateConfig(input: {
  repoUrl?: string;
  branch?: string;
}): Promise<GitUpdateStatus> {
  const cleanUrl = validateGitRepoUrl(String(input.repoUrl || ""));
  const cleanBranchRaw = String(input.branch || "").trim();
  if (cleanBranchRaw && !isSafeGitRef(cleanBranchRaw)) {
    throw new Error("Invalid Git branch name.");
  }

  const repoRoot = resolveRepoRoot();
  if (!cleanUrl && !fs.existsSync(path.join(repoRoot, ".git"))) {
    throw new Error("Enter a Git repository URL (for example https://github.com/sinkalatz/payada.git).");
  }

  let resolvedBranch = cleanBranchRaw;
  if (cleanUrl && !resolvedBranch) {
    resolvedBranch = await detectRemoteDefaultBranch(repoRoot, cleanUrl);
  }

  if (cleanUrl) {
    if (!fs.existsSync(path.join(repoRoot, ".git"))) {
      await runGit(repoRoot, ["init"]);
    }
    await ensureOriginRemote(repoRoot, cleanUrl);
  }

  const currentCfg = loadRuntimeInstallConfig();
  saveRuntimeInstallConfig({
    ...currentCfg,
    gitRepoUrl: cleanUrl,
    gitBranch: resolvedBranch || currentCfg.gitBranch || "",
  });

  return getGitUpdateStatus({ fetchRemote: true });
}

export async function getGitUpdateStatus(options: { fetchRemote?: boolean } = {}): Promise<GitUpdateStatus> {
  const checkedAt = new Date().toISOString();
  const repoRoot = resolveRepoRoot();
  const fetchRemote = options.fetchRemote !== false;
  const runtimeCfg = loadRuntimeInstallConfig();
  const configuredRepoUrl = String(runtimeCfg.gitRepoUrl || "").trim();
  const configuredBranch = String(runtimeCfg.gitBranch || "").trim();

  try {
    await runGit(repoRoot, ["--version"], 5000);
  } catch {
    return {
      ok: true,
      gitAvailable: false,
      reason: "Git CLI is not installed on this server.",
      configuredRepoUrl: maskRemoteUrl(configuredRepoUrl),
      configuredBranch,
      branch: "",
      remote: "",
      remoteUrlMasked: "",
      trackingRef: "",
      currentCommit: null,
      latestRemoteCommit: null,
      hasUpdates: false,
      behindCount: 0,
      aheadCount: 0,
      hasLocalChanges: false,
      dirtyFilesCount: 0,
      incomingCommits: [],
      changedFiles: [],
      frontendFilesCount: 0,
      backendFilesCount: 0,
      otherFilesCount: 0,
      affectsDist: false,
      affectsBackend: false,
      checkedAt,
    };
  }

  let initializedFromRemote = false;
  if (!fs.existsSync(path.join(repoRoot, ".git"))) {
    if (!configuredRepoUrl) {
      return {
        ok: true,
        gitAvailable: false,
        needsRepoConfig: true,
        reason: "No Git link configured yet. Add your Git repository URL (for example https://github.com/sinkalatz/payada.git) to check and apply updates.",
        configuredRepoUrl: "",
        configuredBranch,
        branch: "",
        remote: "",
        remoteUrlMasked: "",
        trackingRef: "",
        currentCommit: null,
        latestRemoteCommit: null,
        hasUpdates: false,
        behindCount: 0,
        aheadCount: 0,
        hasLocalChanges: false,
        dirtyFilesCount: 0,
        incomingCommits: [],
        changedFiles: [],
        frontendFilesCount: 0,
        backendFilesCount: 0,
        otherFilesCount: 0,
        affectsDist: false,
        affectsBackend: false,
        checkedAt,
      };
    }
    await runGit(repoRoot, ["init"]);
    await ensureOriginRemote(repoRoot, configuredRepoUrl);
    initializedFromRemote = true;
  }

  let topLevel = "";
  try {
    const topRes = await runGit(repoRoot, ["rev-parse", "--show-toplevel"]);
    topLevel = topRes.stdout;
  } catch {
    topLevel = repoRoot;
  }

  const gitRoot = topLevel || repoRoot;

  let refInfo: Awaited<ReturnType<typeof resolveBranchAndRemote>>;
  try {
    refInfo = await resolveBranchAndRemote(gitRoot, configuredRepoUrl, configuredBranch);
  } catch (err) {
    return {
      ok: true,
      gitAvailable: false,
      needsRepoConfig: !configuredRepoUrl,
      reason: sanitizeGitError(err),
      configuredRepoUrl: maskRemoteUrl(configuredRepoUrl),
      configuredBranch,
      branch: "",
      remote: "",
      remoteUrlMasked: maskRemoteUrl(configuredRepoUrl),
      trackingRef: "",
      currentCommit: null,
      latestRemoteCommit: null,
      hasUpdates: false,
      behindCount: 0,
      aheadCount: 0,
      hasLocalChanges: false,
      dirtyFilesCount: 0,
      incomingCommits: [],
      changedFiles: [],
      frontendFilesCount: 0,
      backendFilesCount: 0,
      otherFilesCount: 0,
      affectsDist: false,
      affectsBackend: false,
      checkedAt,
    };
  }

  let currentCommit: GitCommitInfo | null = null;
  if (refInfo.hasHead) {
    try {
      const curRes = await runGit(gitRoot, ["log", "-1", "--format=%H%n%h%n%s%n%cI"]);
      currentCommit = parseSingleCommit(curRes.stdout);
    } catch {
      currentCommit = null;
    }
  }

  const statusRes = refInfo.hasHead
    ? await runGit(gitRoot, ["status", "--porcelain"]).catch(() => ({ stdout: "" }))
    : { stdout: "" };
  const dirtyLines = statusRes.stdout ? statusRes.stdout.split(/\r?\n/).filter((l) => l.trim()) : [];

  let fetchError = "";
  if (fetchRemote || !refInfo.hasHead) {
    try {
      await runGit(gitRoot, ["fetch", refInfo.remote, refInfo.branch, "--prune"], 35000);
    } catch (err) {
      fetchError = sanitizeGitError(err);
    }
  }

  let behindCount = 0;
  let aheadCount = 0;
  let latestRemoteCommit: GitCommitInfo | null = null;
  const incomingCommits: GitCommitInfo[] = [];
  let changedFiles: GitChangedFileItem[] = [];

  try {
    await runGit(gitRoot, ["rev-parse", "--verify", refInfo.trackingRef]);
    const remoteHeadRes = await runGit(gitRoot, ["log", "-1", "--format=%H%n%h%n%s%n%cI", refInfo.trackingRef]);
    latestRemoteCommit = parseSingleCommit(remoteHeadRes.stdout);

    if (refInfo.hasHead) {
      const countsRes = await runGit(gitRoot, ["rev-list", "--left-right", "--count", `HEAD...${refInfo.trackingRef}`]);
      const [aheadRaw, behindRaw] = countsRes.stdout.split(/\s+/);
      aheadCount = Number(aheadRaw || 0) || 0;
      behindCount = Number(behindRaw || 0) || 0;

      if (behindCount > 0) {
        const logRes = await runGit(gitRoot, [
          "log",
          "-n",
          "12",
          "--format=%H%x1f%h%x1f%s%x1f%an%x1f%cI",
          `HEAD..${refInfo.trackingRef}`,
        ]);
        if (logRes.stdout) {
          for (const line of logRes.stdout.split(/\r?\n/)) {
            const [hash, shortHash, subject, author, date] = line.split("\x1f");
            if (hash) {
              incomingCommits.push({
                hash,
                shortHash: shortHash || hash.slice(0, 7),
                subject: subject || "",
                author: author || "",
                date: date || "",
              });
            }
          }
        }
        const diffRes = await runGit(gitRoot, ["diff", "--name-status", `HEAD..${refInfo.trackingRef}`]).catch(() => ({
          stdout: "",
        }));
        changedFiles = parseNameStatusLines(diffRes.stdout);
      }
    } else {
      initializedFromRemote = true;
      changedFiles = await diffWorkingTreeAgainstRef(gitRoot, refInfo.trackingRef).catch(() => []);
      const logRes = await runGit(gitRoot, [
        "log",
        "-n",
        "10",
        "--format=%H%x1f%h%x1f%s%x1f%an%x1f%cI",
        refInfo.trackingRef,
      ]).catch(() => ({ stdout: "" }));
      if (logRes.stdout) {
        for (const line of logRes.stdout.split(/\r?\n/)) {
          const [hash, shortHash, subject, author, date] = line.split("\x1f");
          if (hash) {
            incomingCommits.push({
              hash,
              shortHash: shortHash || hash.slice(0, 7),
              subject: subject || "",
              author: author || "",
              date: date || "",
            });
          }
        }
      }
      behindCount = changedFiles.length > 0 ? Math.max(1, incomingCommits.length) : 0;
    }
  } catch (err) {
    if (!fetchError) {
      fetchError = sanitizeGitError(err);
    }
  }

  const areaStats = summarizeChangedFiles(changedFiles);

  return {
    ok: true,
    gitAvailable: true,
    initializedFromRemote,
    ...(fetchError ? { fetchError } : {}),
    configuredRepoUrl: configuredRepoUrl || refInfo.remoteUrlMasked,
    configuredBranch: configuredBranch || refInfo.branch,
    branch: refInfo.branch,
    remote: refInfo.remote,
    remoteUrlMasked: refInfo.remoteUrlMasked,
    trackingRef: refInfo.trackingRef,
    currentCommit,
    latestRemoteCommit,
    hasUpdates: behindCount > 0 || changedFiles.length > 0,
    behindCount,
    aheadCount,
    hasLocalChanges: dirtyLines.length > 0,
    dirtyFilesCount: dirtyLines.length,
    incomingCommits,
    changedFiles,
    ...areaStats,
    checkedAt,
  };
}

let activePullPromise: Promise<GitPullResult> | null = null;

export async function pullGitUpdates(): Promise<GitPullResult> {
  if (activePullPromise) {
    return activePullPromise;
  }
  activePullPromise = executePullGitUpdates().finally(() => {
    activePullPromise = null;
  });
  return activePullPromise;
}

function preserveRuntimeSecrets(gitRoot: string): Array<{ filePath: string; content: Buffer }> {
  const candidates = [
    path.join(gitRoot, ".env"),
    path.join(gitRoot, "backend", ".env"),
    path.join(gitRoot, "backend", ".runtime-install.enc"),
    path.join(gitRoot, "backend", ".runtime-install.key"),
  ];
  const saved: Array<{ filePath: string; content: Buffer }> = [];
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        saved.push({ filePath, content: fs.readFileSync(filePath) });
      }
    } catch {
      // ignore read errors
    }
  }
  return saved;
}

function restoreRuntimeSecrets(saved: Array<{ filePath: string; content: Buffer }>): void {
  for (const item of saved) {
    try {
      fs.mkdirSync(path.dirname(item.filePath), { recursive: true });
      fs.writeFileSync(item.filePath, item.content);
    } catch {
      // ignore write errors
    }
  }
}

async function executePullGitUpdates(): Promise<GitPullResult> {
  const repoRoot = resolveRepoRoot();
  const statusBefore = await getGitUpdateStatus({ fetchRemote: true });
  if (!statusBefore.gitAvailable) {
    throw new Error(statusBefore.reason || "Git repository is not available on this server.");
  }
  if (statusBefore.fetchError) {
    throw new Error(`Could not fetch from Git remote (${statusBefore.remote}): ${statusBefore.fetchError}`);
  }

  const topRes = await runGit(repoRoot, ["rev-parse", "--show-toplevel"]);
  const gitRoot = topRes.stdout || repoRoot;
  const steps: string[] = [`Fetched ${statusBefore.remote}/${statusBefore.branch}`];
  const previousCommit = statusBefore.currentCommit;
  const hasHead = await hasLocalHeadCommit(gitRoot);
  const hasBuiltDist =
    fs.existsSync(path.join(gitRoot, "frontend", "dist", "index.html")) ||
    fs.existsSync(path.join(gitRoot, "dist", "index.html"));

  if (!statusBefore.hasUpdates && hasHead) {
    const emptyStats = summarizeChangedFiles([]);
    return {
      ok: true,
      updated: false,
      alreadyUpToDate: true,
      branch: statusBefore.branch,
      remote: statusBefore.remote,
      remoteUrlMasked: statusBefore.remoteUrlMasked,
      previousCommit,
      currentCommit: previousCommit,
      changedFilesCount: 0,
      changedFilesSample: [],
      changedFiles: [],
      ...emptyStats,
      installedDependencies: false,
      rebuiltFrontend: false,
      distUpdated: false,
      backendUpdated: false,
      restartRequired: false,
      steps,
      summary: `System is already up to date on ${statusBefore.branch} (${previousCommit?.shortHash || "HEAD"}).`,
      pulledAt: new Date().toISOString(),
    };
  }

  const preservedSecrets = preserveRuntimeSecrets(gitRoot);
  let changedFiles: GitChangedFileItem[] = statusBefore.changedFiles || [];

  try {
    if (!hasHead) {
      await runGit(gitRoot, ["checkout", "-B", statusBefore.branch, statusBefore.trackingRef, "-f"], 60000);
      steps.push(
        `Synced ${changedFiles.length} updated file(s) from ${statusBefore.remote}/${statusBefore.branch}`,
      );
    } else {
      await runGit(gitRoot, ["pull", "--ff-only", statusBefore.remote, statusBefore.branch], 60000);
      steps.push(
        `Pulled ${statusBefore.behindCount} new commit(s) from ${statusBefore.remote}/${statusBefore.branch}`,
      );
    }
  } catch (err) {
    throw new Error(
      `Git pull failed (resolve local tracked changes or branch divergence first): ${sanitizeGitError(err)}`,
    );
  } finally {
    restoreRuntimeSecrets(preservedSecrets);
  }

  const afterRes = await runGit(gitRoot, ["log", "-1", "--format=%H%n%h%n%s%n%cI"]);
  const currentCommit = parseSingleCommit(afterRes.stdout);

  if (hasHead && previousCommit?.hash && currentCommit?.hash && previousCommit.hash !== currentCommit.hash) {
    const diffRes = await runGit(gitRoot, ["diff", "--name-status", previousCommit.hash, currentCommit.hash]).catch(() => ({
      stdout: "",
    }));
    const parsedDiff = parseNameStatusLines(diffRes.stdout);
    if (parsedDiff.length > 0) {
      changedFiles = parsedDiff;
    }
  }

  const areaStats = summarizeChangedFiles(changedFiles);
  const changedPaths = changedFiles.map((f) => f.path);
  let installedDependencies = false;
  let rebuiltFrontend = false;
  const packageChanged = changedPaths.some((f) => /(^|\/)package(-lock)?\.json$/.test(f));
  const frontendChanged = areaStats.frontendFilesCount > 0 || changedPaths.includes("package.json");
  const backendChanged = areaStats.backendFilesCount > 0 || changedPaths.includes("package.json");

  if (packageChanged) {
    if (fs.existsSync(path.join(gitRoot, "frontend", "package.json"))) {
      await runNpm(gitRoot, ["--prefix", "frontend", "install", "--no-audit", "--no-fund"], 180000);
    }
    if (fs.existsSync(path.join(gitRoot, "backend", "package.json"))) {
      await runNpm(gitRoot, ["--prefix", "backend", "install", "--no-audit", "--no-fund"], 180000);
    }
    installedDependencies = true;
    steps.push("Installed updated npm dependencies in frontend and backend");
  }

  const hasFrontendWorkspace = fs.existsSync(path.join(gitRoot, "frontend", "package.json"));
  if (hasFrontendWorkspace && (frontendChanged || packageChanged || hasBuiltDist || !hasHead)) {
    await runNpm(gitRoot, ["--prefix", "frontend", "run", "build"], 180000);
    const builtFrontendDist = path.join(gitRoot, "frontend", "dist");
    const backendDistDir = path.join(gitRoot, "backend", "dist");
    if (fs.existsSync(builtFrontendDist) && fs.existsSync(path.join(gitRoot, "backend"))) {
      fs.rmSync(backendDistDir, { recursive: true, force: true });
      fs.cpSync(builtFrontendDist, backendDistDir, { recursive: true, force: true });
      steps.push("Rebuilt frontend/dist and synced copy to backend/dist/");
    } else {
      steps.push("Rebuilt frontend dist/ bundle with updated files");
    }
    rebuiltFrontend = true;
  }

  const updated = Boolean(
    (!hasHead && changedFiles.length > 0) ||
      (currentCommit?.hash && currentCommit.hash !== previousCommit?.hash),
  );
  const restartRequired = updated && backendChanged;
  if (restartRequired) {
    steps.push("Backend files updated — restart server process (or reload workspace) to apply API changes");
  }

  const summaryParts: string[] = [];
  if (areaStats.frontendFilesCount > 0 || rebuiltFrontend) {
    summaryParts.push(`${areaStats.frontendFilesCount} frontend/dist`);
  }
  if (areaStats.backendFilesCount > 0) {
    summaryParts.push(`${areaStats.backendFilesCount} backend`);
  }
  if (areaStats.otherFilesCount > 0) {
    summaryParts.push(`${areaStats.otherFilesCount} config`);
  }

  const summary = updated
    ? `Updated ${statusBefore.branch} to ${currentCommit?.shortHash || "latest"} (${changedFiles.length} file(s)${summaryParts.length ? `: ${summaryParts.join(", ")}` : ""}${rebuiltFrontend ? "; dist rebuilt" : ""}).`
    : `System is up to date on ${statusBefore.branch}.`;

  return {
    ok: true,
    updated,
    alreadyUpToDate: !updated,
    branch: statusBefore.branch,
    remote: statusBefore.remote,
    remoteUrlMasked: statusBefore.remoteUrlMasked,
    previousCommit,
    currentCommit,
    changedFilesCount: changedFiles.length,
    changedFilesSample: changedPaths.slice(0, 40),
    changedFiles: changedFiles.slice(0, 80),
    ...areaStats,
    installedDependencies,
    rebuiltFrontend,
    distUpdated: rebuiltFrontend,
    backendUpdated: backendChanged,
    restartRequired,
    steps,
    summary,
    pulledAt: new Date().toISOString(),
  };
}
