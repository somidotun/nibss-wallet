import dotenv from "dotenv";
import mongoose from "mongoose";
import connectDB from "../config/database.js";
import { runCleanup } from "../services/cleanup.service.js";

dotenv.config();

const main = async (): Promise<void> => {
  await connectDB();
  console.log("Cleanup result:", await runCleanup());
};

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
