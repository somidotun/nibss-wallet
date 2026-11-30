import { runCleanup } from "../services/cleanup.service.js";

const HOUR_MS = 60 * 60 * 1000;

export const startCleanupJob = (intervalMs = HOUR_MS): (() => void) => {
  const run = async (): Promise<void> => {
    try {
      const result = await runCleanup();
      if (Object.values(result).some((n) => n > 0)) {
        console.log("Cleanup:", JSON.stringify(result)); // counts only, never personal data
      }
    } catch (error) {
      console.error(
        "Cleanup failed:",
        error instanceof Error ? error.message : error,
      );
    }
  };

  void run(); // also covers a server that woke up from sleep
  const timer = setInterval(run, intervalMs);
  timer.unref(); // never keeps the process alive on its own
  return () => clearInterval(timer);
};
