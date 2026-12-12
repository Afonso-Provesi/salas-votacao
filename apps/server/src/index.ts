import { createApp } from "./app.js";
import { loadCatalog } from "./catalog.js";
import { loadConfig } from "./config.js";
import { configureLogger, log } from "./logger.js";

async function main(): Promise<void> {
  const config = loadConfig();
  configureLogger({ level: config.logLevel });
  if (config.clientOrigins.length === 0) {
    log.warn("no_client_origin", { hint: "defina CLIENT_ORIGIN; navegadores serão bloqueados" });
  }
  const catalog = loadCatalog(config.catalogDir);
  const app = createApp({ config, catalog });
  const port = await app.listen(config.port);
  log.info("server_listening", { port, origins: config.clientOrigins, catalog_events: catalog.size() });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info("shutdown", { signal, rooms: app.manager.size });
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    app
      .close("server_restart")
      .then(() => process.exit(0))
      .catch((err) => {
        log.error("shutdown_error", { err });
        process.exit(1);
      });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("unhandledRejection", (err) => log.error("unhandled_rejection", { err }));
}

main().catch((err) => {
  log.error("fatal", { err });
  process.exit(1);
});
