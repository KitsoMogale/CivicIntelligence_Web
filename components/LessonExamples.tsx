"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, X } from "lucide-react";
import {
  exampleLessons,
  exampleLessonCommands,
  type ExampleLessonId,
} from "@/lib/example-lessons";
import { countries } from "@/lib/knowledge";
import { useExplorer } from "@/lib/store";
import { useTeaching } from "@/lib/teaching-store";

export default function LessonExamples({
  close,
  opened,
}: {
  close: () => void;
  opened: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  function dismiss() {
    dialog.current?.close();
    close();
  }

  function openLesson(id: ExampleLessonId) {
    try {
      const example = exampleLessons.find((e) => e.id === id)!;
      // One checked command batch is one Undo step, just like an AI answer.
      useTeaching.getState().apply(exampleLessonCommands(id));
      useTeaching.setState({
        active: true,
        frame: null,
        answer: null,
        hover: null,
        comparePick: null,
        fullView: null,
        collapsed: [],
        question: null,
        branches: [],
      });
      const explorer = useExplorer.getState();
      const country = countries.find((c) => c.code === example.country)!;
      if (explorer.country.code !== country.code)
        explorer.selectCountry(country);
      useExplorer
        .getState()
        .navigate(
          { domain: example.domain, mode: "geographic", selectedEntity: null },
          "Open example: " + example.title,
        );
      opened();
      dismiss();
    } catch {
      setError(
        "This example could not be opened. Your current lesson is still available through Undo.",
      );
    }
  }

  return (
    <dialog
      ref={dialog}
      className="lesson-examples"
      aria-labelledby="lesson-examples-title"
      onClose={close}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div className="lesson-examples-content">
        <header className="lesson-examples-header">
          <div>
            <span className="eyebrow">
              {exampleLessons.length} GUIDED EXAMPLES
            </span>
            <h2 id="lesson-examples-title">See what the map can explain</h2>
            <p>
              Explore the tools your AI teacher can use. Open a ready-made
              lesson, follow its steps, then use Ask AI to go further.
            </p>
          </div>
          <button
            className="icon-button"
            onClick={dismiss}
            aria-label="Close example lessons"
            autoFocus
          >
            <X size={20} />
          </button>
        </header>
        <p className="lesson-examples-undo">
          Opening an example replaces the current lesson. Use Undo to return to
          it.
        </p>
        {error && <p role="alert">{error}</p>}
        <ol className="lesson-examples-grid">
          {exampleLessons.map((example, index) => (
            <li key={example.id}>
              <span className="lesson-example-number">
                {String(index + 1).padStart(2, "0")} ·{" "}
                {example.country === "KE" ? "Kenya" : "South Africa"}
                {example.id === "east-africa-time" ? ", Uganda & Tanzania" : ""}
              </span>
              <h3>{example.title}</h3>
              <p>{example.description}</p>
              <ul className="lesson-example-tools" aria-label="Map tools used">
                {example.tools.map((tool) => (
                  <li key={tool}>{tool}</li>
                ))}
              </ul>
              <p className="lesson-example-try">
                <strong>Try it:</strong> {example.tryIt}
              </p>
              <button
                className="lesson-example-open"
                onClick={() => openLesson(example.id)}
                aria-label={"Open example: " + example.title}
              >
                Open lesson <ArrowRight size={15} />
              </button>
            </li>
          ))}
        </ol>
      </div>
    </dialog>
  );
}
