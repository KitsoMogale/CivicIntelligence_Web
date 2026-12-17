/** Where the Next server reaches the live lesson endpoints of the teaching service (server side only). */
export function liveServiceUrl(path: string) {
  const base = process.env.AI_SERVICE_URL || "http://127.0.0.1:8000";
  return base.replace(/\/$/, "") + path;
}
export function liveServiceHeaders(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(process.env.AI_SERVICE_TOKEN
      ? { "X-Civic-Service-Token": process.env.AI_SERVICE_TOKEN }
      : {}),
  };
}
