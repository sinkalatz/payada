import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const backendLauncherJs = `import { execSync } from "node:child_process";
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
`;

async function main() {
  const backendDir = path.dirname(fileURLToPath(import.meta.url));
  fs.mkdirSync(backendDir, { recursive: true });

  await build({
    entryPoints: [path.join(backendDir, "server.ts")],
    outfile: path.join(backendDir, "server.bundle.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node18",
    packages: "external",
    sourcemap: false,
    logLevel: "info",
  });

  fs.writeFileSync(path.join(backendDir, "server.js"), backendLauncherJs, "utf8");

  const legacyMjs = path.join(backendDir, "server.mjs");
  if (fs.existsSync(legacyMjs)) {
    fs.unlinkSync(legacyMjs);
  }

  console.log("Standalone backend bundle built at ./backend/server.bundle.mjs (launcher: ./backend/server.js)");
}

main().catch((err) => {
  console.error("Failed to build standalone backend:", err);
  process.exit(1);
});
