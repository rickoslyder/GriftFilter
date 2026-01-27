/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agents_analyzeVideo from "../agents/analyzeVideo.js";
import type * as agents_subagents from "../agents/subagents.js";
import type * as analyses from "../analyses.js";
import type * as analysisJobs from "../analysisJobs.js";
import type * as channelJobs from "../channelJobs.js";
import type * as channels from "../channels.js";
import type * as crons from "../crons.js";
import type * as http from "../http.js";
import type * as jobProcessor from "../jobProcessor.js";
import type * as nuggets from "../nuggets.js";
import type * as transcripts from "../transcripts.js";
import type * as users from "../users.js";
import type * as videos from "../videos.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  "agents/analyzeVideo": typeof agents_analyzeVideo;
  "agents/subagents": typeof agents_subagents;
  analyses: typeof analyses;
  analysisJobs: typeof analysisJobs;
  channelJobs: typeof channelJobs;
  channels: typeof channels;
  crons: typeof crons;
  http: typeof http;
  jobProcessor: typeof jobProcessor;
  nuggets: typeof nuggets;
  transcripts: typeof transcripts;
  users: typeof users;
  videos: typeof videos;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
