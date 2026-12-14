"use client";
import { useEffect, useState } from "react";
import { useTeaching } from "@/lib/teaching-store";
import { currentSection } from "@/lib/tour-runtime";

/** Local action clock. Effect cleanup cancels pending work on navigation/pause. */
export default function ScenePlayer() {
  const s = useTeaching();
  const [small, setSmall] = useState(false);
  useEffect(() => {
    const screen = window.matchMedia("(max-width: 760px)");
    const resize = () => setSmall(screen.matches);
    resize();
    screen.addEventListener("change", resize);
    return () => screen.removeEventListener("change", resize);
  }, []);
  const section = currentSection(s.document);
  const actions =
    section?.teachingActions.filter((a) => a.trigger !== "onClick") ?? [];
  const action = actions[s.actionCursor];
  useEffect(() => {
    if (!action || s.checkpoint || s.actionError || !s.actionPlaying) return;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const timer = setTimeout(
      () => useTeaching.getState().nextAction(),
      reduced ? 0 : Math.max(300, s.actionDelay || 650),
    );
    return () => clearTimeout(timer);
  }, [
    section?.id,
    action?.id,
    s.actionCursor,
    s.actionPlaying,
    s.checkpoint,
    s.actionDelay,
    s.actionError,
  ]);
  if (!actions.length && !s.branches.length) return null;
  return (
    <aside className="scene-controls" aria-label="Scene controls">
      {actions.length > 0 && (
        <button
          className="scene-fold"
          aria-label={
            small ? "Expand teaching actions" : "Minimize teaching actions"
          }
          onClick={() => setSmall(!small)}
        >
          {small ? "Teaching actions ▾" : "Minimize ▴"}
        </button>
      )}
      {s.branches.length > 0 && (
        <button onClick={s.returnFromBranch} className="scene-return">
          ← Return to {s.branches.at(-1)!.title}
        </button>
      )}
      {actions.length > 0 && !small && (
        <>
          <span>
            Teaching actions {s.actionCursor}/{actions.length}
          </span>
          <div>
            <button onClick={s.previousAction} disabled={!s.actionCursor}>
              Previous action
            </button>
            <button
              onClick={() => s.playActions(!s.actionPlaying)}
              disabled={!action && !s.checkpoint}
            >
              {s.actionPlaying
                ? "Pause actions"
                : s.checkpoint
                  ? "Continue"
                  : "Play actions"}
            </button>
            <button onClick={s.nextAction} disabled={!action}>
              Next action
            </button>
            <button onClick={s.skipActions} disabled={!action}>
              Skip actions
            </button>
          </div>
          {s.checkpoint && <p role="status">{s.checkpoint}</p>}
          {s.actionError && (
            <p role="alert">
              {s.actionError}. The current scene has been preserved.
            </p>
          )}
        </>
      )}
    </aside>
  );
}
