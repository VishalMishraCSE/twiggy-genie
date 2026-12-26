import "dotenv/config";
import { loadConfig } from "./config.js";
import { createDbPool } from "./db/index.js";
import { buildApp } from "./app.js";

async function main() {
  const config = loadConfig();
  if (!config.DATABASE_URL) {
    throw new Error("DATABASE_URL is required to start @twiggy/server");
  }

  const { pool, db } = createDbPool(config.DATABASE_URL);
  const { app } = await buildApp({ config, db, startSimulator: true });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "Graceful shutdown initiated");
    try {
      await app.close();
      await pool.end();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, "Error during shutdown");
      process.exit(1);
    }
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  await app.listen({ port: config.PORT, host: "0.0.0.0" });
  app.log.info(`Twiggy Genie server listening on :${config.PORT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
