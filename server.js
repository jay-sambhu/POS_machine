import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, "dist");
const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const host = process.env.HOST ?? "0.0.0.0";

const app = express();

// Health endpoint for quick connectivity checks from POS devices.
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", app: "pos-print-pwa" });
});

if (!fs.existsSync(distDir)) {
  console.error('Missing "dist/" build folder. Run "npm run build" first.');
  process.exit(1);
}

// Serve static assets built by Vite, with proper headers for SW and manifest.
app.use(
  express.static(distDir, {
    setHeaders(res, filePath) {
      if (filePath.endsWith("sw.js")) {
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Service-Worker-Allowed", "/");
      } else if (filePath.endsWith("manifest.json")) {
        res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
      }
    },
  })
);

// Express 5 catch-all fallback for SPA routes.
app.get("/{*splat}", (_req, res) => {
  res.sendFile(path.join(distDir, "index.html"));
});

function getLocalLanIps() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) {
        ips.push(entry.address);
      }
    }
  }
  return ips;
}

app.listen(port, host, () => {
  console.log(`POS Print server running:`);
  console.log(`  Local:   http://localhost:${port}`);
  for (const ip of getLocalLanIps()) {
    console.log(`  Network: http://${ip}:${port}`);
  }
});
