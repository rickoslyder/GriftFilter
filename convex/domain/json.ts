// Pure, zero-I/O JSON parsing helpers with runtime shape checks.

export function safeJsonParse<T>(json: string | undefined | null, fallback: T): T {
  if (!json) return fallback;
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed === null || parsed === undefined) {
      return fallback;
    }
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function parseJsonArray<T>(json: string | undefined | null): T[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function parseJsonObject<T extends Record<string, unknown>>(
  json: string | undefined | null,
  fallback: T
): T {
  if (!json) return fallback;
  try {
    const parsed: unknown = JSON.parse(json);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as T;
    }
    return fallback;
  } catch {
    return fallback;
  }
}
