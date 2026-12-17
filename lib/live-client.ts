"use client";
/**
 * The browser side of a live lesson: one streamed response carries the agent's events for the whole session;
 * messages, clicks on the map and stop are sent beside it.
 */
import { useTeaching } from "./teaching-store";

export type LiveEvent =
  | { type: "session"; id: string }
  | { type: "working" }
  | { type: "waiting" }
  | { type: "delta"; text: string }
  | { type: "step"; tool: string; label: string }
  | {
      type: "lesson";
      commands: unknown[];
      live?: { scene: number; id: string; title?: string };
    }
  | { type: "ask"; question: string; options: string[] }
  | { type: "stopped" }
  | { type: "error"; message: string; recoverable?: boolean }
  | { type: "done" };

export type LiveHandlers = {
  onEvent: (event: LiveEvent) => void;
  onClosed: (error?: string) => void;
};

/** Start a live lesson; resolves when the session's stream ends. */
export async function startLive(
  body: unknown,
  handlers: LiveHandlers,
  signal: AbortSignal,
) {
  let error: string | undefined;
  try {
    const res = await fetch("/api/live", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok || !res.body) {
      const detail = await res.json().catch(() => ({}));
      throw new Error(detail.error || "The live lesson could not start.");
    }
    const reader = res.body.getReader(),
      decoder = new TextDecoder();
    let pending = "";
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split("\n");
      pending = done ? "" : (lines.pop() ?? "");
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as LiveEvent;
        if (event.type === "lesson") showScene(event);
        handlers.onEvent(event);
      }
      if (done) break;
    }
  } catch (e) {
    if (!(e instanceof Error && e.name === "AbortError"))
      error = e instanceof Error ? e.message : "The live lesson stopped.";
  } finally {
    handlers.onClosed(error);
  }
}

/** A message, a click or a stop for the running session. */
export async function sendLive(
  id: string,
  body: { text: string } | { click: string } | { stop: true },
) {
  const res = await fetch(`/api/live/${encodeURIComponent(id)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error(detail.error || "The message could not be sent.");
  }
}

/** Draw a scene the agent put on the map. A learner following along (on the newest scene, or none) is taken to it
 * and it plays; one who went back to an earlier scene stays there. */
function showScene(event: Extract<LiveEvent, { type: "lesson" }>) {
  const store = useTeaching.getState();
  const before = store.document.tour;
  const following = before.current < 0 || before.current >= before.steps.length - 1;
  store.applyAI(event.commands, { continuing: before.steps.length > 0 });
  const index = event.live?.scene ?? useTeaching.getState().document.tour.steps.length - 1;
  if (following && index >= 0) {
    useTeaching.getState().apply([{ type: "go_to_step", index }]);
    useTeaching.getState().requestWatch();
  }
}
