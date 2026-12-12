import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import express, { type Request, type Response } from "express";
import { createBackendApp } from "./backend/app.ts";
import { getActiveDbProvider } from "./backend/neonDb.ts";

async function startDevGateway() {
  const app = createBackendApp({ exposeRootStatus: false });

  const distDir = path.resolve(process.cwd(), "dist");
  const distIndex = path.join(distDir, "index.html");
  const isDevLifecycle = process.env.npm_lifecycle_event === "dev";
  const useProdDist =
    process.env.NODE_ENV === "production" ||
    process.argv.includes("--prod") ||
    (!isDevLifecycle &&
      process.env.NODE_ENV !== "development" &&
      !process.env.DISABLE_HMR &&
      fs.existsSync(distIndex));

  if (!useProdDist) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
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

  const port = Number(process.env.PORT || 3000);
  app.listen(port, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${port} (db: ${getActiveDbProvider()})`);
  });
}

startDevGateway().catch((err) => {
  console.error("Fatal server startup error:", err);
  process.exit(1);
});
