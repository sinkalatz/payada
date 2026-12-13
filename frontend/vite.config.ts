import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";

export default defineConfig(() => {
  const frontendDir = import.meta.dirname;
  return {
    root: frontendDir,
    publicDir: path.resolve(frontendDir, "public"),
    build: {
      outDir: path.resolve(frontendDir, "dist"),
      emptyOutDir: true,
      chunkSizeWarningLimit: 900,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes("node_modules")) return undefined;
            if (id.includes("react-dom") || id.includes(`${path.sep}react${path.sep}`)) return "vendor-react";
            if (id.includes("firebase")) return "vendor-firebase";
            if (id.includes("lucide-react") || id.includes("motion")) return "vendor-ui";
            if (id.includes("exceljs")) return "vendor-exceljs";
            if (id.includes("xlsx-js-style")) return "vendor-xlsx";
            return undefined;
          },
        },
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "copy-unbundled-src-assets",
        apply: "build",
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(frontendDir, "dist");
          const srcAssets = path.resolve(frontendDir, "src/assets");
          const distAssets = path.resolve(distDir, "src/assets");
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    resolve: {
      alias: {
        "@": path.resolve(frontendDir, "src"),
      },
    },
    server: {
      host: "0.0.0.0",
      port: 3000,
      allowedHosts: true,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== "true",
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === "true" ? null : {},
      proxy: {
        "/api": {
          target: `http://127.0.0.1:${process.env.BACKEND_PORT || 4000}`,
          changeOrigin: true,
        },
      },
    },
    preview: {
      host: "0.0.0.0",
      port: 4173,
      proxy: {
        "/api": {
          target: `http://127.0.0.1:${process.env.BACKEND_PORT || 4000}`,
          changeOrigin: true,
        },
      },
    },
  };
});
