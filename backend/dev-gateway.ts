import dotenv from "dotenv";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import express, { type Request, type Response } from "express";
import { createBackendApp } from "./app.ts";
import { getActiveDbProvider } from "./neonDb.ts";

const initialGatewayPort = process.env.GATEWAY_PORT || process.env.PORT;
const backendDir = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(backendDir, "..", "frontend");
const backendEnvPath = path.join(backendDir, ".env");
const backendEnvExamplePath = path.join(backendDir, ".env.example");
try {
  if (!fs.existsSync(backendEnvPath)) {
    if (fs.existsSync(backendEnvExamplePath)) {
      fs.copyFileSync(backendEnvExamplePath, backendEnvPath);
    } else {
      fs.writeFileSync(
        backendEnvPath,
        "ALLOWED_ORIGINS=\nCONFIG_SECRET_KEY=\nDATABASE_URL=\nDB_PROVIDER=\nFIREBASE_PROJECT_ID=\nGOOGLE_CLIENT_ID=\nMYSQL_URL=\nPORT=4003\nRUNTIME_CONFIG_DIR=\nSESSION_SECRET=\nSQLITE_BACKUP_PATH=\nSQLITE_PATH=\n",
        { encoding: "utf8", mode: 0o600 },
      );
    }
  }
} catch {
  // Ignore read-only filesystem errors
}
dotenv.config({ path: backendEnvPath });

async function startDevGateway() {
  const app = createBackendApp({ exposeRootStatus: false });

  const distDir = path.join(frontendDir, "dist");
  const distIndex = path.join(distDir, "index.html");
  const isDevLifecycle =
    process.env.npm_lifecycle_event === "dev" || process.env.npm_lifecycle_event === "gateway";
  const useProdDist =
    process.env.NODE_ENV === "production" ||
    process.argv.includes("--prod") ||
    (!isDevLifecycle &&
      process.env.NODE_ENV !== "development" &&
      !process.env.DISABLE_HMR &&
      fs.existsSync(distIndex));

  if (!useProdDist) {
    let createViteServer: any;
    try {
      const frontendRequire = createRequire(path.join(frontendDir, "package.json"));
      const viteResolved = frontendRequire.resolve("vite");
      ({ createServer: createViteServer } = await import(pathToFileURL(viteResolved).href));
    } catch {
      const vitePkg = "vite";
      ({ createServer: createViteServer } = await import(vitePkg));
    }
    const vite = await createViteServer({
      configFile: path.join(frontendDir, "vite.config.ts"),
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distIndex)) {
    app.use(express.static(distDir));
    app.get("*", (_req: Request, res: Response) => {
      return res.sendFile(distIndex);
    });
  }

  const port = Number(initialGatewayPort || 3000);
  app.listen(port, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${port} (db: ${getActiveDbProvider()})`);
  });
}

startDevGateway().catch((err) => {
  console.error("Fatal server startup error:", err);
  process.exit(1);
});
