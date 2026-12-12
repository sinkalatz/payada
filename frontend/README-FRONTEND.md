# Standalone Frontend (`frontend/dist/`)

Build this folder independently with either:
- From project root: `npm run build:frontend`
- From `frontend/`: `npm run build`

Output is written to `./frontend/dist/` (and mirrored to `./dist/`).

## Deploying on a Server

Upload everything inside `dist/` (or `school-fees-frontend.zip`) to any static web server (Nginx, Apache `public_html`, Vercel, Netlify, Cloudflare Pages).

### Connection to `backend/`
1. **Same Server:** Start `backend/` (`npm start` or `./start-forever.sh`). The frontend automatically detects `Same Origin (/api)` and same-server ports (`4000`–`4003`).
2. **Different Server / Domain:** When opened, if no backend answers automatically, the frontend immediately asks for your **Backend API URL** (printed in the backend terminal on startup), tests `/api/health`, and connects cleanly. You can also preconfigure it inside `config.json`:
   ```json
   {
     "apiBaseUrl": "https://api.yourschool.com"
   }
   ```
