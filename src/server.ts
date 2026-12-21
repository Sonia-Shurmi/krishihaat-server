import app from "./app.js";
import { closeDatabase, connectDatabase } from "./config/database.js";
import { env } from "./config/env.js";

void connectDatabase().catch(() => {
  console.error("MongoDB connection failed. Check MONGODB_URI and database availability.");
});

const server = app.listen(env.PORT, () => {
  console.log(`KrishiHaat server running on port ${env.PORT}`);
});

const shutdown = (): void => {
  server.close(async () => {
    try {
      await closeDatabase();
      process.exit(0);
    } catch {
      process.exit(1);
    }
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);