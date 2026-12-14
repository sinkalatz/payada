import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface GitCommitInfo {
  hash: string;
  shortHash: string;
  subject: string;
  author?: string;
  date: string;
}

export interface GitUpdateStatus {
  ok: boolean;
  gitAvailable: boolean;
  reason?: string;
  fetchError?: string;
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
  checkedAt: string;
}

export interface GitPullResult {
  ok: boolean;
  updated: boolean;
  alreadyUpToDate: boolean;
  branch: string;
  remote: string;
  previousCommit: GitCommitInfo | null;
  currentCommit: GitCommitInfo | null;
  changedFilesCount: number;
  changedFilesSample: string[];
  installedDependencies: boolean;
  rebuiltFrontend: boolean;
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

async function runGit(cwd: string, args: string[], timeoutMs = 25000): Promise<{ stdout: string; stderr: string }> {
  const res = await execFileAsync("git", args, {
    cwd,
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      LC_ALL: "C",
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

async function resolveBranchAndRemote(repoRoot: string): Promise<{
  branch: string;
  remote: string;
  remoteUrlMasked: string;
  trackingRef: string;
}> {
  const branchRes = await runGit(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const branch = branchRes.stdout;
  if (!branch || branch === "HEAD") {
    throw new Error("Repository is in detached HEAD state. Checkout a branch (e.g. main) to use Git updates.");
  }
  if (!isSafeGitRef(branch)) {
    throw new Error(`Unsupported Git branch name "${branch}".`);
  }

  let remote = "";
  let trackingRef = "";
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

  if (!remote) {
    const remotesRes = await runGit(repoRoot, ["remote"]).catch(() => ({ stdout: "", stderr: "" }));
    const remotes = remotesRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (remotes.includes("origin")) {
      remote = "origin";
    } else if (remotes[0] && isSafeGitRef(remotes[0])) {
      remote = remotes[0];
    }
  }

  if (!remote) {
    throw new Error("No Git remote (such as 'origin') is configured for this repository.");
  }
  if (!trackingRef) {
    trackingRef = `${remote}/${branch}`;
  }

  let remoteUrlMasked = "";
  try {
    const urlRes = await runGit(repoRoot, ["remote", "get-url", remote]);
    remoteUrlMasked = maskRemoteUrl(urlRes.stdout);
  } catch {
    remoteUrlMasked = "";
  }

  return { branch, remote, remoteUrlMasked, trackingRef };
}

export async function getGitUpdateStatus(options: { fetchRemote?: boolean } = {}): Promise<GitUpdateStatus> {
  const checkedAt = new Date().toISOString();
  const repoRoot = resolveRepoRoot();
  const fetchRemote = options.fetchRemote !== false;

  try {
    await runGit(repoRoot, ["--version"], 5000);
  } catch {
    return {
      ok: true,
      gitAvailable: false,
      reason: "Git CLI is not installed on this server.",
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
      checkedAt,
    };
  }

  let topLevel = "";
  try {
    const topRes = await runGit(repoRoot, ["rev-parse", "--show-toplevel"]);
    topLevel = topRes.stdout;
  } catch {
    return {
      ok: true,
      gitAvailable: false,
      reason: "This deployment folder is not a Git repository (.git not found). Deploy via 'git clone' to enable one-click Git updates.",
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
      checkedAt,
    };
  }

  const gitRoot = topLevel || repoRoot;
  let currentCommit: GitCommitInfo | null = null;
  try {
    const curRes = await runGit(gitRoot, ["log", "-1", "--format=%H%n%h%n%s%n%cI"]);
    currentCommit = parseSingleCommit(curRes.stdout);
  } catch {
    currentCommit = null;
  }

  const statusRes = await runGit(gitRoot, ["status", "--porcelain"]).catch(() => ({ stdout: "" }));
  const dirtyLines = statusRes.stdout ? statusRes.stdout.split(/\r?\n/).filter((l) => l.trim()) : [];

  let refInfo: Awaited<ReturnType<typeof resolveBranchAndRemote>>;
  try {
    refInfo = await resolveBranchAndRemote(gitRoot);
  } catch (err) {
    return {
      ok: true,
      gitAvailable: false,
      reason: sanitizeGitError(err),
      branch: "",
      remote: "",
      remoteUrlMasked: "",
      trackingRef: "",
      currentCommit,
      latestRemoteCommit: null,
      hasUpdates: false,
      behindCount: 0,
      aheadCount: 0,
      hasLocalChanges: dirtyLines.length > 0,
      dirtyFilesCount: dirtyLines.length,
      incomingCommits: [],
      checkedAt,
    };
  }

  let fetchError = "";
  if (fetchRemote) {
    try {
      await runGit(gitRoot, ["fetch", refInfo.remote, refInfo.branch, "--prune"], 30000);
    } catch (err) {
      fetchError = sanitizeGitError(err);
    }
  }

  let behindCount = 0;
  let aheadCount = 0;
  let latestRemoteCommit: GitCommitInfo | null = null;
  const incomingCommits: GitCommitInfo[] = [];

  try {
    await runGit(gitRoot, ["rev-parse", "--verify", refInfo.trackingRef]);
    const countsRes = await runGit(gitRoot, ["rev-list", "--left-right", "--count", `HEAD...${refInfo.trackingRef}`]);
    const [aheadRaw, behindRaw] = countsRes.stdout.split(/\s+/);
    aheadCount = Number(aheadRaw || 0) || 0;
    behindCount = Number(behindRaw || 0) || 0;

    const remoteHeadRes = await runGit(gitRoot, ["log", "-1", "--format=%H%n%h%n%s%n%cI", refInfo.trackingRef]);
    latestRemoteCommit = parseSingleCommit(remoteHeadRes.stdout);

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
    }
  } catch (err) {
    if (!fetchError) {
      fetchError = sanitizeGitError(err);
    }
  }

  return {
    ok: true,
    gitAvailable: true,
    ...(fetchError ? { fetchError } : {}),
    branch: refInfo.branch,
    remote: refInfo.remote,
    remoteUrlMasked: refInfo.remoteUrlMasked,
    trackingRef: refInfo.trackingRef,
    currentCommit,
    latestRemoteCommit,
    hasUpdates: behindCount > 0,
    behindCount,
    aheadCount,
    hasLocalChanges: dirtyLines.length > 0,
    dirtyFilesCount: dirtyLines.length,
    incomingCommits,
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

  if (!statusBefore.hasUpdates) {
    return {
      ok: true,
      updated: false,
      alreadyUpToDate: true,
      branch: statusBefore.branch,
      remote: statusBefore.remote,
      previousCommit,
      currentCommit: previousCommit,
      changedFilesCount: 0,
      changedFilesSample: [],
      installedDependencies: false,
      rebuiltFrontend: false,
      restartRequired: false,
      steps,
      summary: `System is already up to date on ${statusBefore.branch} (${previousCommit?.shortHash || "HEAD"}).`,
      pulledAt: new Date().toISOString(),
    };
  }

  try {
    await runGit(gitRoot, ["pull", "--ff-only", statusBefore.remote, statusBefore.branch], 60000);
    steps.push(`Pulled ${statusBefore.behindCount} new commit(s) from ${statusBefore.remote}/${statusBefore.branch}`);
  } catch (err) {
    throw new Error(
      `Git pull failed (resolve local tracked changes or branch divergence first): ${sanitizeGitError(err)}`,
    );
  }

  const afterRes = await runGit(gitRoot, ["log", "-1", "--format=%H%n%h%n%s%n%cI"]);
  const currentCommit = parseSingleCommit(afterRes.stdout);

  let changedFiles: string[] = [];
  if (previousCommit?.hash && currentCommit?.hash && previousCommit.hash !== currentCommit.hash) {
    const diffRes = await runGit(gitRoot, ["diff", "--name-only", previousCommit.hash, currentCommit.hash]).catch(() => ({
      stdout: "",
    }));
    changedFiles = diffRes.stdout ? diffRes.stdout.split(/\r?\n/).map((f) => f.trim()).filter(Boolean) : [];
  }

  let installedDependencies = false;
  let rebuiltFrontend = false;
  const packageChanged = changedFiles.some((f) => /(^|\/)package(-lock)?\.json$/.test(f));
  const frontendChanged = changedFiles.some((f) => f.startsWith("frontend/") || f === "package.json");
  const backendChanged = changedFiles.some((f) => f.startsWith("backend/") || f === "package.json");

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
  const hasBuiltDist = fs.existsSync(path.join(gitRoot, "frontend", "dist")) || fs.existsSync(path.join(gitRoot, "dist"));
  if (hasFrontendWorkspace && (frontendChanged || packageChanged || hasBuiltDist)) {
    await runNpm(gitRoot, ["--prefix", "frontend", "run", "build"], 180000);
    rebuiltFrontend = true;
    steps.push("Rebuilt production frontend bundle");
  }

  const updated = Boolean(currentCommit?.hash && currentCommit.hash !== previousCommit?.hash);
  const restartRequired = updated && backendChanged;
  if (restartRequired) {
    steps.push("Backend files updated — restart server process (e.g. pm2 restart) to apply API changes");
  }

  const summary = updated
    ? `Updated ${statusBefore.branch} from ${previousCommit?.shortHash || "previous"} to ${currentCommit?.shortHash || "latest"} (${changedFiles.length} file(s) changed${rebuiltFrontend ? ", frontend rebuilt" : ""}).`
    : `System is up to date on ${statusBefore.branch}.`;

  return {
    ok: true,
    updated,
    alreadyUpToDate: !updated,
    branch: statusBefore.branch,
    remote: statusBefore.remote,
    previousCommit,
    currentCommit,
    changedFilesCount: changedFiles.length,
    changedFilesSample: changedFiles.slice(0, 20),
    installedDependencies,
    rebuiltFrontend,
    restartRequired,
    steps,
    summary,
    pulledAt: new Date().toISOString(),
  };
}
