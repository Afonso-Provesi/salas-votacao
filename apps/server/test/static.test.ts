import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { io as ioClient } from "socket.io-client";
import { createApp, type App } from "../src/app.js";
import { createCatalog } from "../src/catalog.js";
import { loadConfig } from "../src/config.js";
import { configureLogger } from "../src/logger.js";

configureLogger({ silent: true });

let app: App;
let port: number;
let root: string;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "salas-static-"));
  mkdirSync(join(root, "assets"));
  writeFileSync(join(root, "index.html"), "<!doctype html><title>app</title>");
  writeFileSync(join(root, "assets", "app-123.js"), "console.log(1)");
  // Produção sem CLIENT_ORIGIN: só a mesma origem é aceita.
  const config = { ...loadConfig({ NODE_ENV: "production", STATIC_DIR: root }), port: 0 };
  app = createApp({ config, catalog: createCatalog([]), autoSweep: false });
  port = await app.listen(0, "127.0.0.1");
});

afterEach(async () => {
  await app.close();
});

const url = (p: string) => `http://127.0.0.1:${port}${p}`;

describe("servindo o cliente no mesmo serviço", () => {
  it("entrega index.html, assets com cache longo e faz fallback de SPA", async () => {
    const home = await fetch(url("/"));
    expect(home.headers.get("content-type")).toContain("text/html");
    expect(await home.text()).toContain("<title>app</title>");

    const asset = await fetch(url("/assets/app-123.js"));
    expect(asset.status).toBe(200);
    expect(asset.headers.get("cache-control")).toContain("immutable");

    const spa = await fetch(url("/sala/ABC234"));
    expect(await spa.text()).toContain("<title>app</title>");

    expect((await fetch(url("/health"))).status).toBe(200);
    expect((await fetch(url("/api/catalog"))).status).toBe(200);
    expect((await fetch(url("/api/nada"))).status).toBe(404);
    expect((await fetch(url("/arquivo-que-nao-existe.png"))).status).toBe(404);
  });

  it("bloqueia path traversal", async () => {
    const r = await fetch(url("/%2e%2e/%2e%2e/etc/passwd"));
    expect(await r.text()).not.toContain("root:");
  });

  it("aceita socket da mesma origem e recusa de outra origem", async () => {
    const connect = (origin: string) =>
      new Promise<boolean>((resolve) => {
        const s = ioClient(url(""), {
          transports: ["websocket"],
          reconnection: false,
          extraHeaders: { Origin: origin },
        });
        s.on("connect", () => {
          s.close();
          resolve(true);
        });
        s.on("connect_error", () => {
          s.close();
          resolve(false);
        });
      });
    expect(await connect(`http://127.0.0.1:${port}`)).toBe(true);
    expect(await connect("https://site-malicioso.example")).toBe(false);
  });
});
