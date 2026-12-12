import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const backendDir = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.join(backendDir, ".env");
const envExample = path.join(backendDir, ".env.example");

try {
  if (!fs.existsSync(envFile) && fs.existsSync(envExample)) {
    fs.copyFileSync(envExample, envFile);
  }
} catch {
  // Ignore read-only filesystem errors
}

const parentMods = path.resolve(backendDir, "..", "node_modules");
const hasLocalMods =
  fs.existsSync(path.join(backendDir, "node_modules", "express")) &&
  fs.existsSync(path.join(backendDir, "node_modules", "dotenv"));
const hasParentMods =
  fs.existsSync(path.join(parentMods, "express")) &&
  fs.existsSync(path.join(parentMods, "dotenv"));

if (!hasLocalMods && !hasParentMods) {
  console.log("First-time launch: installing backend dependencies automatically...");
  execSync("npm install --omit=dev --no-audit --no-fund", {
    cwd: backendDir,
    stdio: "inherit",
  });
}

await import("./server.bundle.mjs");
