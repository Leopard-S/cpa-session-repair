import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SPA_FALLBACK_ROUTE = "/{*splat}";

export async function attachFrontend(server: express.Express) {
  if (process.env.NODE_ENV === "production") {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const clientDir = path.resolve(__dirname, "../client");
    server.use(express.static(clientDir));
    server.get(SPA_FALLBACK_ROUTE, (_req, res) => res.sendFile(path.join(clientDir, "index.html")));
    return;
  }

  const { createServer } = await import("vite");
  const vite = await createServer({
    root: path.join(process.cwd(), "src/client"),
    server: { middlewareMode: true },
    appType: "spa"
  });
  server.use(vite.middlewares);
}
