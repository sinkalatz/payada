import "dotenv/config";
import dotenv from "dotenv";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Request, type Response } from "express";
import { createBackendApp } from "./app.ts";
import { getActiveDbProvider } from "./neonDb.ts";

const backendDir = path.dirname(fileURLToPath(import.meta.url));
const backendEnvPath = path.join(backendDir, ".env");
const backendEnvExamplePath = path.join(backendDir, ".env.example");
const rootEnvPath = path.resolve(backendDir, "..", ".env");
const DEFAULT_BACKEND_ENV_TEMPLATE = [
  "ALLOWED_ORIGINS=",
  "CONFIG_SECRET_KEY=",
  "DATABASE_URL=",
  "DB_PROVIDER=",
  "FIREBASE_PROJECT_ID=",
  "GOOGLE_CLIENT_ID=",
  "MYSQL_URL=",
  "PORT=4000",
  "RUNTIME_CONFIG_DIR=",
  "SESSION_SECRET=",
  "SQLITE_BACKUP_PATH=",
  "SQLITE_PATH=",
  "",
].join("\n");
try {
  if (!fs.existsSync(backendEnvPath)) {
    if (fs.existsSync(backendEnvExamplePath)) {
      fs.copyFileSync(backendEnvExamplePath, backendEnvPath);
    } else {
      fs.writeFileSync(backendEnvPath, DEFAULT_BACKEND_ENV_TEMPLATE, { encoding: "utf8", mode: 0o600 });
    }
  }
} catch {
  // Ignore if filesystem is read-only; defaults and runtime key generation still apply.
}
dotenv.config({ path: backendEnvPath });
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

const candidateDistDirs = [
  process.env.DIST_DIR ? path.resolve(process.env.DIST_DIR) : "",
  path.resolve(backendDir, "..", "frontend", "dist"),
  path.resolve(backendDir, "..", "dist"),
  path.resolve(backendDir, "dist"),
  path.resolve(process.cwd(), "frontend", "dist"),
  path.resolve(process.cwd(), "dist"),
  path.resolve(process.cwd(), "..", "frontend", "dist"),
  path.resolve(process.cwd(), "..", "dist"),
].filter(Boolean);

const distDir = candidateDistDirs.find((dir) => fs.existsSync(path.join(dir, "index.html"))) || "";
const distIndex = distDir ? path.join(distDir, "index.html") : "";
const shouldServeDist = process.env.SERVE_DIST !== "false" && Boolean(distIndex);

const app = createBackendApp({ exposeRootStatus: !shouldServeDist });

if (shouldServeDist) {
  app.use(express.static(distDir));
  app.get("*", (_req: Request, res: Response) => {
    return res.sendFile(distIndex);
  });
}

const preferredPort = Number(process.env.PORT || 4000);
const allowPortFallback =
  process.env.AUTO_PORT_FALLBACK !== "false" && !process.env.PASSENGER_APP_ENV && !process.env.PASSENGER_BASE_URI;

function getBackendApiLinks(targetPort: number): { localLinks: string[]; networkLinks: string[] } {
  const localLinks = [`http://localhost:${targetPort}`, `http://127.0.0.1:${targetPort}`];
  const networkLinks: string[] = [];
  try {
    const nets = os.networkInterfaces();
    for (const entries of Object.values(nets)) {
      if (!Array.isArray(entries)) continue;
      for (const iface of entries) {
        const isIpv4 = iface.family === "IPv4" || (iface.family as unknown) === 4;
        if (!isIpv4 || iface.internal || !iface.address || iface.address.startsWith("169.254.")) continue;
        const url = `http://${iface.address}:${targetPort}`;
        if (!networkLinks.includes(url)) {
          networkLinks.push(url);
        }
      }
    }
  } catch {
    // Ignore network interface inspection errors
  }
  return { localLinks, networkLinks };
}

function printStartupBanner(targetPort: number, bindHost: string | undefined) {
  const modeLabel = shouldServeDist
    ? `Frontend (dist) + Backend API (${distDir})`
    : "Standalone Backend API Server (/api only)";
  const { localLinks, networkLinks } = getBackendApiLinks(targetPort);

  console.log("");
  console.log("==================================================================");
  console.log("  School Fees Backend API Server is RUNNING");
  console.log("==================================================================");
  console.log(`  Mode         : ${modeLabel}`);
  console.log(`  Database     : ${getActiveDbProvider()}`);
  console.log(`  Listening    : ${bindHost || "0.0.0.0 + ::"} port ${targetPort}`);
  console.log("");
  console.log("  Local Backend API Link(s) (paste in Frontend if needed):");
  for (const link of localLinks) {
    console.log(`    -> ${link}`);
  }
  if (networkLinks.length > 0) {
    console.log("");
    console.log("  Network / Server IP Backend API Link(s):");
    for (const link of networkLinks) {
      console.log(`    -> ${link}`);
    }
  }
  console.log("");
  console.log(`  Health Check : http://localhost:${targetPort}/api/health`);
  console.log("  Tip          : Same-server frontend connects automatically.");
  console.log("                 If separated, enter any API link above in Frontend.");
  console.log("==================================================================");
  console.log("");
}

async function isExistingSchoolFeesServer(targetPort: number): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const res = await fetch(`http://127.0.0.1:${targetPort}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return false;
    const json = (await res.json().catch(() => null)) as { ok?: boolean; service?: string } | null;
    return Boolean(json?.ok && json?.service === "school-fees-backend");
  } catch {
    return false;
  }
}

function listenWithFallback(targetPort: number, maxFallbackPort: number, forceIpv4Only = false) {
  const explicitHost = String(process.env.HOST || "").trim();
  const bindHost = explicitHost || (forceIpv4Only ? "0.0.0.0" : undefined);

  const onListening = () => {
    if (targetPort !== preferredPort) {
      console.warn(
        `Note: Port ${preferredPort} was busy, so School Fees Backend switched to port ${targetPort}. ` +
          `Update Nginx proxy_pass to http://127.0.0.1:${targetPort} OR free port ${preferredPort}.`,
      );
    }
    printStartupBanner(targetPort, bindHost);
  };

  const server = bindHost
    ? app.listen(targetPort, bindHost, onListening)
    : app.listen(targetPort, onListening);

  server.on("error", async (err: NodeJS.ErrnoException) => {
    if (!forceIpv4Only && !explicitHost && (err?.code === "EAFNOSUPPORT" || err?.code === "EADDRNOTAVAIL")) {
      listenWithFallback(targetPort, maxFallbackPort, true);
      return;
    }
    if (err?.code === "EADDRINUSE") {
      const alreadyOurs = await isExistingSchoolFeesServer(targetPort);
      if (alreadyOurs) {
        const { localLinks, networkLinks } = getBackendApiLinks(targetPort);
        console.error(
          `\nPort ${targetPort} is ALREADY running School Fees Backend API!\n` +
            `  Local API Link : ${localLinks[0]}\n` +
            (networkLinks[0] ? `  Server API Link: ${networkLinks[0]}\n` : "") +
            `Stop the existing process (e.g. 'pm2 stop school-fees-backend') or set another PORT in backend/.env.\n`,
        );
        process.exit(1);
      }
      if (allowPortFallback && targetPort < maxFallbackPort) {
        console.warn(`Port ${targetPort} is in use by another program. Trying port ${targetPort + 1}...`);
        listenWithFallback(targetPort + 1, maxFallbackPort, forceIpv4Only);
        return;
      }
      console.error(
        `\nPort ${targetPort} is already in use by another program.\n` +
          `Change PORT=4000 to another port (e.g. PORT=4500) in backend/.env, or stop the app using port ${targetPort}.\n`,
      );
      process.exit(1);
    }
    console.error("Server startup error:", err);
    process.exit(1);
  });
}

listenWithFallback(preferredPort, preferredPort + 10);


