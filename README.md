# governmentjobupdates

A classy, universal-English web platform that tracks daily Indian **Central Government, all 28 State PSCs (+ J&K & Delhi), Maharatna/Navratna PSUs, Banking, Railways, Defence, Police, Teaching, and Medical** job notifications in one place.

- Zero external dependencies (Node.js v22.5+ built-in `node:sqlite`, `node:http`, `fetch`).
- **67 official recruitment portals** monitored automatically on a configurable schedule (all 28 Indian states + Delhi + J&K + Central, Banking, Railways, Defence/Police, 14 PSUs & Scientific boards, Medical & Teaching).
- Ready to run locally **and** ready to push to GitHub and deploy live on Render, Railway, Fly.io, or Docker.

## Run Locally

```powershell
cd D:\governmentjobupdates
node server.js
```

Open **http://127.0.0.1:3000**.

## GitHub & Live Web Deployment

This project is pre-configured with `.gitignore`, `Dockerfile`, and `render.yaml` so you can host it on the web:

1. Push `D:\governmentjobupdates` to a GitHub repository:
   ```powershell
   cd D:\governmentjobupdates
   git init
   git add .
   git commit -m "Initial commit: governmentjobupdates"
   git branch -M main
   git remote add origin https://github.com/<your-username>/governmentjobupdates.git
   git push -u origin main
   ```
2. Connect that GitHub repo on **Render** (uses `render.yaml` automatically), **Railway**, or **Fly.io** (uses `Dockerfile`).
   - Note: GitHub Pages only serves static files, whereas Render/Railway/Fly.io run the Node.js server, SQLite DB, daily background sync, and AI Assistant live 24/7!
   - Optional: Add `GEMINI_API_KEY` as an environment variable on your host to upgrade the AI Assistant from the built-in Local Smart RAG engine to Gemini.

## Commands

```powershell
npm.cmd start   # Run server + auto-sync scheduler
npm.cmd test    # Run automated test suite
npm.cmd run sync  # Trigger a one-off live sync from CLI
```
