import { cronJobs } from "convex/server";
import { internal, api } from "./_generated/api";

const crons = cronJobs();

// Process queued jobs every 30 seconds
// This polls for new jobs and processes them
crons.interval(
  "process-analysis-queue",
  { seconds: 30 },
  api.jobProcessor.processNextJob
);

export default crons;
