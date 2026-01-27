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

// Process queued channel jobs every 60 seconds
// Channel jobs take longer since they queue multiple videos
crons.interval(
  "process-channel-queue",
  { seconds: 60 },
  api.channelJobs.processNextChannelJob
);

// Recover stuck jobs every 5 minutes
// Jobs are considered stuck if processing for > 15 minutes
crons.interval(
  "recover-stuck-jobs",
  { minutes: 5 },
  api.jobProcessor.recoverStuckJobs
);

// Reset monthly usage counts on the 1st of each month at midnight UTC
crons.monthly(
  "reset-monthly-usage",
  { day: 1, hourUTC: 0, minuteUTC: 0 },
  internal.users.resetMonthlyUsage
);

export default crons;
