import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { classifyScoreBand } from "@/convex/domain/scoring";
import { extractYouTubeId } from "@/convex/domain/analysisLifecycle";

export { extractYouTubeId };

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDuration(seconds: number): string {
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const secs = safeSeconds % 60;

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  }
  return `${minutes}:${secs.toString().padStart(2, "0")}`;
}

export function formatNumber(num: number): string {
  if (num >= 1000000) {
    return `${(num / 1000000).toFixed(1)}M`;
  }
  if (num >= 1000) {
    return `${(num / 1000).toFixed(1)}K`;
  }
  return num.toString();
}

export function getScoreColor(score: number, type: "deception" | "substance"): string {
  const band = classifyScoreBand(score);
  if (type === "deception") {
    if (band === "high") return "text-red-500";
    if (band === "medium") return "text-orange-500";
    return "text-green-500";
  }
  if (band === "high") return "text-green-500";
  if (band === "medium") return "text-yellow-500";
  return "text-red-500";
}

export function getScoreBgColor(score: number, type: "deception" | "substance"): string {
  const band = classifyScoreBand(score);
  if (type === "deception") {
    if (band === "high") return "bg-red-500/10";
    if (band === "medium") return "bg-orange-500/10";
    return "bg-green-500/10";
  }
  if (band === "high") return "bg-green-500/10";
  if (band === "medium") return "bg-yellow-500/10";
  return "bg-red-500/10";
}

export function getScoreIndicatorColor(score: number, type: "deception" | "substance"): string {
  const band = classifyScoreBand(score);
  if (type === "deception") {
    if (band === "high") return "bg-red-500";
    if (band === "medium") return "bg-orange-500";
    return "bg-green-500";
  }
  if (band === "high") return "bg-green-500";
  if (band === "medium") return "bg-yellow-500";
  return "bg-red-500";
}
