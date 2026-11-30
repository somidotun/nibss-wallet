import "dotenv/config";
import app from "./app.js";
import connectDB from "./config/database.js";
import { assertEnv } from "./config/env.js";
import { startCleanupJob } from "./jobs/cleanup.job.js";

assertEnv();
const PORT = process.env.PORT || 5000;
const startServer = async (): Promise<void> => {
  await connectDB();

  app.listen(PORT, () => {
    if (process.env.CLEANUP_ENABLED !== "false") startCleanupJob();
    console.log(`🚀 Server running on port ${PORT}`);
    console.log(`📡 Health check: http://localhost:${PORT}/api/health`);
    console.log(`🌍 Environment: ${process.env.NODE_ENV || "development"}`);
  });
};

startServer();
