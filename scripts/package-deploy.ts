import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distSrc = path.join(rootDir, "dist");
const backendSrc = path.join(rootDir, "backend");
const deployFolder = path.join(rootDir, "school-fees-server");
const frontendOnlyFolder = path.join(rootDir, "school-fees-frontend");
const backendOnlyFolder = path.join(rootDir, "school-fees-backend");
const deployOutDir = path.join(rootDir, "deploy");
const zipOutPath = path.join(deployOutDir, "school-fees-server.zip");
const frontendZipOutPath = path.join(deployOutDir, "school-fees-frontend.zip");
const backendZipOutPath = path.join(deployOutDir, "school-fees-backend.zip");

const SKIP_BACKEND_NAMES = new Set([
  "node_modules",
  "data",
  ".env",
  ".runtime-install.enc",
  ".runtime-install.key",
  "server.mjs",
]);

function copyDirClean(src: string, dest: string, skipNames: Set<string> = new Set()) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (skipNames.has(entry.name)) continue;
    if (entry.name.startsWith(".runtime-install")) continue;
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirClean(from, to, skipNames);
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to);
    }
  }
}

const ecosystemConfig = `module.exports = {
  apps: [
    {
      name: "school-fees-server",
      cwd: ".",
      script: "./server.js",
      interpreter: "node",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "512M",
      env: {
        NODE_ENV: "production",
        PORT: 4000,
      },
    },
  ],
};
`;

const rootServerEntry = `import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const rootEnv = path.join(rootDir, ".env");
const rootEnvExample = path.join(rootDir, ".env.example");

try {
  if (!fs.existsSync(rootEnv) && fs.existsSync(rootEnvExample)) {
    fs.copyFileSync(rootEnvExample, rootEnv);
  }
} catch {
  // Ignore read-only filesystem errors
}

const hasRootMods =
  fs.existsSync(path.join(rootDir, "node_modules", "express")) &&
  fs.existsSync(path.join(rootDir, "node_modules", "dotenv"));
const hasBackendMods =
  fs.existsSync(path.join(rootDir, "backend", "node_modules", "express")) &&
  fs.existsSync(path.join(rootDir, "backend", "node_modules", "dotenv"));

if (!hasRootMods && !hasBackendMods) {
  console.log("First-time launch: installing server packages automatically...");
  execSync("npm install --omit=dev --no-audit --no-fund", {
    cwd: rootDir,
    stdio: "inherit",
  });
}

if (fs.existsSync(rootEnv)) {
  const dotenvMod = await import("dotenv");
  const dotenv = dotenvMod.default || dotenvMod;
  dotenv.config({ path: rootEnv });
}

await import("./backend/server.js");
`;

const startForeverSh = `#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 18) is required. Install Node.js first."
  exit 1
fi

if [ ! -f "frontend/dist/index.html" ] && [ ! -f "dist/index.html" ]; then
  echo "Error: frontend/dist/index.html (or dist/index.html) is missing inside $(pwd)."
  exit 1
fi

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  cp .env.example .env
  echo "Created .env from .env.example"
fi

if [ ! -f "backend/.env" ] && [ -f "backend/.env.example" ]; then
  cp backend/.env.example backend/.env
  echo "Created backend/.env from backend/.env.example"
fi

PORT_VAL="\${PORT:-4000}"
if [ -f ".env" ]; then
  ENV_PORT="$(grep -E '^PORT=' .env | tail -n1 | cut -d= -f2 | tr -d '[:space:]' || true)"
  if [ -n "$ENV_PORT" ]; then
    PORT_VAL="$ENV_PORT"
  fi
elif [ -f "backend/.env" ]; then
  ENV_PORT="$(grep -E '^PORT=' backend/.env | tail -n1 | cut -d= -f2 | tr -d '[:space:]' || true)"
  if [ -n "$ENV_PORT" ]; then
    PORT_VAL="$ENV_PORT"
  fi
fi

echo "[1/4] Installing server dependencies..."
npm install --omit=dev

if ! command -v pm2 >/dev/null 2>&1; then
  echo "[2/4] Installing PM2 process manager globally..."
  npm install -g pm2
fi

echo "[3/4] Stopping any old backend process on port $PORT_VAL..."
pm2 delete school-fees-server >/dev/null 2>&1 || true
if command -v fuser >/dev/null 2>&1; then
  fuser -k "$PORT_VAL/tcp" >/dev/null 2>&1 || true
elif command -v lsof >/dev/null 2>&1; then
  OLD_PIDS="$(lsof -tiTCP:"$PORT_VAL" -sTCP:LISTEN || true)"
  if [ -n "$OLD_PIDS" ]; then
    kill -9 $OLD_PIDS >/dev/null 2>&1 || true
  fi
fi

echo "[4/4] Starting School Fees Server (frontend/dist/ + backend/) with PM2..."
pm2 start ecosystem.config.cjs --update-env
pm2 save

sleep 2
ROOT_CHECK="$(node -e "fetch('http://127.0.0.1:$PORT_VAL/').then(r=>r.text()).then(t=>console.log(t.includes('<!doctype html')?'HTML_OK':'NOT_HTML:'+t.slice(0,120))).catch(e=>console.log('ERR:'+e.message))")"
echo "Self-check http://127.0.0.1:$PORT_VAL/ => $ROOT_CHECK"

SERVER_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"

echo ""
echo "=========================================================="
echo "  School Fees System is RUNNING 24/7!"
echo "  Local URL  : http://localhost:$PORT_VAL"
if [ -n "$SERVER_IP" ]; then
  echo "  Server URL : http://$SERVER_IP:$PORT_VAL"
fi
echo ""
echo "  Auto-start on server reboot: pm2 startup"
echo "=========================================================="
`;

const apacheHtaccess = `<IfModule mod_rewrite.c>
  RewriteEngine On
  RewriteBase /
  RewriteRule ^index\\.html$ - [L]
  RewriteCond %{REQUEST_FILENAME} !-f
  RewriteCond %{REQUEST_FILENAME} !-d
  RewriteRule . /index.html [L]
</IfModule>
`;

const frontendReadmeMd = `# Standalone Frontend (\`school-fees-frontend/\` — Complete \`dist/\`)

Folda hii ina **Frontend pekee** (HTML/JS/CSS tayari kwa static hosting kama Nginx, Apache \`public_html\`, Netlify, Vercel, Cloudflare Pages).

## Jinsi ya Kutumia:
1. Upload maudhui yote ya folda hii kwenye web root yako (mfano \`/var/www/html\` au \`public_html/\`).
2. Washa \`backend/\` (\`school-fees-backend/\`) kwenye server yako (\`npm start\` au \`./start-forever.sh\`).
3. **Kama Frontend na Backend viko kwenye server moja:**
   - Frontend itajichukua na kuunganika yenyewe moja kwa moja na \`backend/\` (kupitia \`/api\` au port \`4000\`–\`4003\`).
4. **Kama Frontend iko server/domain nyingine au ikishindwa kukutana na Backend:**
   - Kabla ya kufanya chochote, frontend itakuomba uweke **Backend API URL** (mfano \`http://localhost:4000\`, \`http://IP_YA_SERVER:4000\`, au \`https://api.yourschool.com\`).
   - Unaweza pia kuweka API URL mapema ndani ya \`config.json\`:
     \`\`\`json
     {
       "apiBaseUrl": "https://api.yourschool.com"
     }
     \`\`\`
`;

const readmeDeployMd = `# School Fees Server — Separated Frontend + Backend Package

Folda hii ina pande mbili zilizotenganishwa wazi kabisa:
- \`frontend/dist/\` — Frontend kamili iliyojengwa (HTML/JS/CSS + \`config.json\`)
- \`backend/\` — Standalone Node.js Backend API server (\`server.js\`, \`server.ts\`, \`app.ts\`, \`installConfig.ts\`, \`neonDb.ts\`)
- \`server.js\`, \`package.json\`, \`.env\`, \`.env.example\`, \`ecosystem.config.cjs\`, \`start-forever.sh\` — Vya kuwasha vyote viwili kwa amri moja ukiweka kwenye server moja.

## Njia 1: Server Moja (Combined)
\`\`\`bash
npm install --omit=dev
npm start
# Au 24/7 Linux VPS:
chmod +x start-forever.sh && ./start-forever.sh
\`\`\`
Kisha fungua \`http://localhost:4000\` (au \`http://IP_YA_SERVER:4000\`).

## Njia 2: Kutenganisha Kabisa Frontend na Backend
- Tumia \`school-fees-frontend.zip\` (\`dist/\`) kwa web host yako.
- Tumia \`school-fees-backend.zip\` (\`backend/\`) kwa Node.js API server yako.
- Ukisha-run \`backend/\`, itaonyesha Local API Link (mfano \`http://localhost:4000\`) na Server IP Link kwenye terminal. Frontend iko server moja itachukua yenyewe; ikishindwa kukutana, itaomba Backend API Link kabla ya kuendelea.
`;

function addDirToZip(zip: JSZip, localDir: string, zipPrefix: string) {
  for (const entry of fs.readdirSync(localDir, { withFileTypes: true })) {
    const fullPath = path.join(localDir, entry.name);
    const zipPath = zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      addDirToZip(zip, fullPath, zipPath);
    } else if (entry.isFile()) {
      const content = fs.readFileSync(fullPath);
      const isShell = entry.name.endsWith(".sh");
      zip.file(zipPath, content, isShell ? { unixPermissions: "755" } : undefined);
    }
  }
}

async function main() {
  if (!fs.existsSync(path.join(distSrc, "index.html"))) {
    throw new Error("dist/index.html not found. Run 'npm run build' first.");
  }

  fs.rmSync(deployFolder, { recursive: true, force: true });
  fs.rmSync(frontendOnlyFolder, { recursive: true, force: true });
  fs.rmSync(backendOnlyFolder, { recursive: true, force: true });
  fs.mkdirSync(deployFolder, { recursive: true });
  fs.mkdirSync(frontendOnlyFolder, { recursive: true });
  fs.mkdirSync(backendOnlyFolder, { recursive: true });
  fs.mkdirSync(deployOutDir, { recursive: true });

  // 1. Standalone Frontend folder (`school-fees-frontend/` -> complete built `dist/`)
  copyDirClean(distSrc, frontendOnlyFolder);
  fs.writeFileSync(path.join(frontendOnlyFolder, ".htaccess"), apacheHtaccess, "utf8");
  fs.writeFileSync(path.join(frontendOnlyFolder, "README-FRONTEND.md"), frontendReadmeMd, "utf8");

  // 2. Combined server folder (`school-fees-server/frontend/dist/` + `school-fees-server/backend/`)
  copyDirClean(distSrc, path.join(deployFolder, "frontend", "dist"));
  fs.writeFileSync(path.join(deployFolder, "frontend", "dist", ".htaccess"), apacheHtaccess, "utf8");
  fs.writeFileSync(path.join(deployFolder, "frontend", "README-FRONTEND.md"), frontendReadmeMd, "utf8");
  copyDirClean(backendSrc, path.join(deployFolder, "backend"), SKIP_BACKEND_NAMES);

  const deployBackendEnvExample = path.join(deployFolder, "backend", ".env.example");
  const deployBackendEnv = path.join(deployFolder, "backend", ".env");
  if (fs.existsSync(deployBackendEnvExample)) {
    if (!fs.existsSync(deployBackendEnv)) {
      fs.copyFileSync(deployBackendEnvExample, deployBackendEnv);
    }
    fs.copyFileSync(deployBackendEnvExample, path.join(deployFolder, ".env.example"));
    fs.copyFileSync(deployBackendEnvExample, path.join(deployFolder, ".env"));
  }

  const standaloneBackendEcosystem = `module.exports = {
  apps: [
    {
      name: "school-fees-backend",
      cwd: ".",
      script: "./server.js",
      interpreter: "node",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "512M",
      env: {
        NODE_ENV: "production",
        PORT: 4000,
      },
    },
  ],
};
`;

  const standaloneBackendStartSh = `#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 18) is required. Install Node.js first."
  exit 1
fi

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  cp .env.example .env
  echo "Created .env from .env.example"
fi

PORT_VAL="\${PORT:-4000}"
if [ -f ".env" ]; then
  ENV_PORT="$(grep -E '^PORT=' .env | tail -n1 | cut -d= -f2 | tr -d '[:space:]' || true)"
  if [ -n "$ENV_PORT" ]; then
    PORT_VAL="$ENV_PORT"
  fi
fi

echo "[1/3] Installing standalone backend dependencies..."
npm install --omit=dev

if ! command -v pm2 >/dev/null 2>&1; then
  echo "[2/3] Installing PM2 process manager globally..."
  npm install -g pm2
fi

echo "[3/3] Starting Standalone Backend API on port $PORT_VAL with PM2..."
pm2 delete school-fees-backend >/dev/null 2>&1 || true
pm2 start ecosystem.config.cjs --update-env
pm2 save

SERVER_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"

echo ""
echo "=========================================================="
echo "  Backend API iko hewani 24/7 kwenye port $PORT_VAL!"
echo "  Local API Link  : http://localhost:$PORT_VAL"
echo "                    http://127.0.0.1:$PORT_VAL"
if [ -n "$SERVER_IP" ]; then
  echo "  Server API Link : http://$SERVER_IP:$PORT_VAL"
fi
echo "  Health Check    : http://localhost:$PORT_VAL/api/health"
echo ""
echo "  Frontend iko server moja itachukua yenyewe."
echo "  Ikishindwa, weka API Link hii frontend inapokuomba."
echo "=========================================================="
`;

  const standaloneBackendReadme = `# Standalone Backend API Server (\`school-fees-backend/\`)

Folda hii inajitegemea kwa **100%** — haina faili yoyote ya frontend (\`dist/\`) na unaweza kuiweka kwenye server yoyote (VPS, cPanel Node.js App, Render, Railway, Fly.io).

## Jinsi ya Kuwasha:
1. **PC / Linux / macOS / Windows:**
   \`\`\`bash
   npm install --omit=dev
   npm start
   \`\`\`
   Ukisha-run, angalia terminal — itaonyesha **Local Backend API Link** (mfano \`http://localhost:4000\`) na **Server IP Link** (mfano \`http://192.168.1.50:4000\`).

2. **Linux VPS (24/7 na PM2):**
   \`\`\`bash
   chmod +x start-forever.sh && ./start-forever.sh
   \`\`\`

3. **cPanel (Setup Node.js App) / Render / Railway:**
   - Application Root: \`school-fees-backend\` (au \`backend\`)
   - Startup File: \`server.js\`
   - Start Command: \`npm start\`

4. **Kuunganisha na Frontend (\`school-fees-frontend/\`):**
   - Kwenye server moja, frontend itajichukua na kuunganika yenyewe moja kwa moja.
   - Kwenye server/domain tofauti, fungua frontend -> weka API URL iliyoonyeshwa na hii backend kisha bofya **Test & Connect Backend API**.
`;

  const deployBackendDir = path.join(deployFolder, "backend");
  fs.writeFileSync(path.join(deployBackendDir, "ecosystem.config.cjs"), standaloneBackendEcosystem, "utf8");
  fs.writeFileSync(path.join(deployBackendDir, "start-forever.sh"), standaloneBackendStartSh, { mode: 0o755 });
  fs.writeFileSync(path.join(deployBackendDir, "README-BACKEND.md"), standaloneBackendReadme, "utf8");

  // 3. Copy finalized standalone backend into top-level `school-fees-backend/` too
  copyDirClean(deployBackendDir, backendOnlyFolder);

  const backendPkgRaw = fs.readFileSync(path.join(backendSrc, "package.json"), "utf8");
  const backendPkg = JSON.parse(backendPkgRaw) as {
    dependencies?: Record<string, string>;
    version?: string;
  };
  const rootDeployPkg = {
    name: "school-fees-server",
    version: backendPkg.version || "1.0.0",
    private: true,
    type: "module",
    main: "server.js",
    engines: {
      node: ">=18",
    },
    scripts: {
      start: "node server.js",
      "start:ts": "tsx backend/server.ts",
      dev: "tsx backend/server.ts",
    },
    dependencies: backendPkg.dependencies || {},
  };

  fs.writeFileSync(path.join(deployFolder, "package.json"), `${JSON.stringify(rootDeployPkg, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(deployFolder, "server.js"), rootServerEntry, "utf8");
  fs.writeFileSync(path.join(deployFolder, "ecosystem.config.cjs"), ecosystemConfig, "utf8");
  fs.writeFileSync(path.join(deployFolder, "start-forever.sh"), startForeverSh, { mode: 0o755 });
  fs.writeFileSync(path.join(deployFolder, "README-DEPLOY.md"), readmeDeployMd, "utf8");

  const fullZip = new JSZip();
  addDirToZip(fullZip, deployFolder, "school-fees-server");
  const fullBuffer = await fullZip.generateAsync({
    type: "nodebuffer",
    platform: "UNIX",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  fs.writeFileSync(zipOutPath, fullBuffer);

  const frontendZip = new JSZip();
  addDirToZip(frontendZip, frontendOnlyFolder, "school-fees-frontend");
  const frontendBuffer = await frontendZip.generateAsync({
    type: "nodebuffer",
    platform: "UNIX",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  fs.writeFileSync(frontendZipOutPath, frontendBuffer);

  const backendZip = new JSZip();
  addDirToZip(backendZip, backendOnlyFolder, "school-fees-backend");
  const backendBuffer = await backendZip.generateAsync({
    type: "nodebuffer",
    platform: "UNIX",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  fs.writeFileSync(backendZipOutPath, backendBuffer);

  console.log(`Separated Frontend folder : ${frontendOnlyFolder}`);
  console.log(`Separated Backend folder  : ${backendOnlyFolder}`);
  console.log(`Combined Server folder    : ${deployFolder}`);
  console.log(`Frontend ZIP ready        : ${frontendZipOutPath} (${(frontendBuffer.length / 1024).toFixed(1)} KB)`);
  console.log(`Backend ZIP ready         : ${backendZipOutPath} (${(backendBuffer.length / 1024).toFixed(1)} KB)`);
  console.log(`Combined Server ZIP ready : ${zipOutPath} (${(fullBuffer.length / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error("Failed to package deployment bundle:", err);
  process.exit(1);
});

