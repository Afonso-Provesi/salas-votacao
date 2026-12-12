import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * Serve o build do cliente (apps/client/dist) pelo próprio servidor, para que
 * site + tempo real rodem num único serviço do Render, na mesma origem,
 * sem precisar configurar URLs.
 */
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

/** Procura apps/client/dist subindo a partir do cwd e do arquivo atual. */
export function resolveStaticDir(explicit?: string): string | undefined {
  if (explicit) return existsSync(join(explicit, "index.html")) ? resolve(explicit) : undefined;
  const starts = [process.cwd()];
  try {
    starts.push(dirname(fileURLToPath(import.meta.url)));
  } catch {
    /* ignora */
  }
  for (const start of starts) {
    let dir = resolve(start);
    for (let i = 0; i < 6; i++) {
      const candidate = join(dir, "apps", "client", "dist");
      if (existsSync(join(candidate, "index.html"))) return candidate;
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return undefined;
}

export function createStaticHandler(root: string) {
  const indexHtml = readFileSync(join(root, "index.html"));

  function sendIndex(req: IncomingMessage, res: ServerResponse): void {
    res.statusCode = 200;
    res.setHeader("Content-Type", TYPES[".html"]!);
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Content-Length", indexHtml.length);
    res.end(req.method === "HEAD" ? undefined : indexHtml);
  }

  /** Retorna true se respondeu. */
  return function serve(req: IncomingMessage, res: ServerResponse, path: string): boolean {
    if (path === "/" || path === "/index.html") {
      sendIndex(req, res);
      return true;
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      return false;
    }
    if (decoded.includes("\0")) return false;
    const file = resolve(root, "." + decoded);
    if (file !== root && !file.startsWith(root + sep)) return false; // path traversal
    try {
      const st = statSync(file);
      if (st.isFile()) {
        const body = readFileSync(file);
        res.statusCode = 200;
        res.setHeader("Content-Type", TYPES[extname(file).toLowerCase()] ?? "application/octet-stream");
        res.setHeader(
          "Cache-Control",
          decoded.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "public, max-age=3600",
        );
        res.setHeader("Content-Length", body.length);
        res.end(req.method === "HEAD" ? undefined : body);
        return true;
      }
    } catch {
      /* não existe */
    }
    // SPA: rotas sem extensão caem no index.html.
    if (!extname(decoded)) {
      sendIndex(req, res);
      return true;
    }
    return false;
  };
}
