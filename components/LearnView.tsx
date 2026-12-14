"use client";
import dynamic from "next/dynamic";
import { BookOpen, Redo2, Sparkles, Trash2, Undo2 } from "lucide-react";
import { useState } from "react";
import { useTeaching } from "@/lib/teaching-store";
import DockedPanels from "./DockedPanels";
import ScenePlayer from "./ScenePlayer";
const LessonExamples = dynamic(() => import("./LessonExamples"), {
  ssr: false,
});
const SpatialTools = dynamic(() => import("./SpatialTools"), { ssr: false });
const LearnMap = dynamic(() => import("./LearnMap"), {
  ssr: false,
  loading: () => (
    <div className="canvas-loading">
      <span className="loading-ring" />
      Preparing the map…
    </div>
  ),
});

/** The Learn view: the lesson map as the stage, with panels docked beside it. */
export default function LearnView({
  aiOpen,
  openAi,
  closeAi,
}: {
  aiOpen: boolean;
  openAi: () => void;
  closeAi: () => void;
}) {
  const s = useTeaching();
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const empty = !s.document.layers.length && !s.document.components.length;
  return (
    <div
      className={
        "learn-view" +
        (s.document.intelligence?.primary &&
        s.document.intelligence.primary !== "map"
          ? " primary-visual"
          : "")
      }
    >
      <div className="learn-stage">
        <LearnMap />
        {s.document.tour.current < 0 && <ScenePlayer />}
        {toolsOpen && <SpatialTools close={() => setToolsOpen(false)} />}
        <nav className="learn-toolbar" aria-label="Lesson tools">
          <button
            aria-label="Undo lesson change"
            title="Undo (Ctrl+Z)"
            disabled={!s.past.length}
            onClick={s.undo}
          >
            <Undo2 size={15} />
          </button>
          <button
            aria-label="Redo lesson change"
            title="Redo (Ctrl+Shift+Z)"
            disabled={!s.future.length}
            onClick={s.redo}
          >
            <Redo2 size={15} />
          </button>
          <button
            aria-label="Clear lesson"
            title="Clear the map and panels (undo with Ctrl+Z)"
            disabled={empty}
            onClick={s.clear}
          >
            <Trash2 size={15} />
          </button>
          <button
            className="learn-examples-button"
            aria-label="Examples"
            onClick={() => setExamplesOpen(true)}
            aria-haspopup="dialog"
            title="Open guided map lessons"
          >
            <BookOpen size={15} /> <span>Examples</span>
          </button>
          <button
            onClick={() => setToolsOpen(!toolsOpen)}
            aria-expanded={toolsOpen}
          >
            Map tools
          </button>
        </nav>
        {!aiOpen && (
          <button className="ask-ai-fab" onClick={openAi}>
            <Sparkles size={18} /> Ask AI
          </button>
        )}
      </div>
      <DockedPanels />
      {examplesOpen && (
        <LessonExamples close={() => setExamplesOpen(false)} opened={closeAi} />
      )}
    </div>
  );
}
