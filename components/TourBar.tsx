"use client";
import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  ListOrdered,
  MousePointerClick,
  Pause,
  Play,
  Sparkles,
} from "lucide-react";
import { useTeaching } from "@/lib/teaching-store";
import { MAX_STEPS, type TourStep } from "@/lib/teaching";
import { currentSection } from "@/lib/tour-runtime";
import type { SceneBeat } from "@/lib/tour-schema";
import ScenePlayer from "./ScenePlayer";

const go = (index: number) =>
  useTeaching.getState().apply([{ type: "go_to_step", index }]);
/** Reading time for a step: about 3.5 words a second, at least 7 seconds. */
export function stepSeconds(
  step: TourStep,
  withDetail = false,
  withFacts = false,
) {
  const words = [
    step.title,
    step.text,
    withDetail ? step.detail : "",
    ...(step.recap || withFacts ? step.points : []),
    ...step.callouts.map((c) => c.title + " " + c.text),
  ]
    .join(" ")
    .split(/\s+/).length;
  return Math.max(7, Math.min(withDetail ? 90 : 40, words / 3.5 + 2));
}
/** Steps grouped by chapter, in order, for the contents list. */
export function chapters(steps: TourStep[]) {
  const groups: {
    chapter: string;
    steps: { step: TourStep; index: number }[];
  }[] = [];
  steps.forEach((step, index) => {
    const last = groups.at(-1);
    if (last && last.chapter === step.chapter) last.steps.push({ step, index });
    else groups.push({ chapter: step.chapter, steps: [{ step, index }] });
  });
  return groups;
}

/**
 * The guided tour. A quick answer is a single view; a standard lesson a few
 * steps; an in-depth lesson many steps in chapters, with a contents list.
 */
// A stable empty list: a selector must not return a new array on every render.
const NO_BEATS: SceneBeat[] = [];

export default function TourBar() {
  const tour = useTeaching((s) => s.document.tour);
  const answer = useTeaching((s) => s.answer);
  const checkpoint = useTeaching((s) => s.checkpoint);
  const cursor = useTeaching((s) => s.actionCursor);
  const actionCount = useTeaching(
    (s) =>
      currentSection(s.document)?.teachingActions.filter(
        (a) => a.trigger !== "onClick",
      ).length ?? 0,
  );
  const { steps, current } = tour;
  const [playing, setPlaying] = useState(false);
  // Storyboard scenes are narrated in beats: one sentence and its map actions at a time.
  const beats =
    useTeaching((s) => currentSection(s.document)?.beats) ?? NO_BEATS;
  const sectionId = useTeaching((s) => currentSection(s.document)?.id);
  const beat = useTeaching((s) => s.beat);
  const narrate = useTeaching((s) => s.narrate);
  const watchRequest = useTeaching((s) => s.watchRequest);
  const [spoken, setSpoken] = useState(0);
  // Minimised, the bar keeps only the title and buttons so more of the map shows.
  const [small, setSmall] = useState(false);
  const [contents, setContents] = useState(false);
  const [more, setMore] = useState(false);
  const [facts, setFacts] = useState(false);
  const barRef = useRef<HTMLElement>(null);
  const currentBeat = useRef<HTMLLIElement>(null);
  const step = steps[current];
  // The contents sit above the bar, so their available space depends on the
  // current explanation's height, especially on a phone.
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const resize = () => {
      const stage = bar.parentElement;
      if (!stage) return;
      const available =
        bar.getBoundingClientRect().top - stage.getBoundingClientRect().top - 8;
      bar.dataset.contentsPlacement = available < 120 ? "inside" : "above";
      bar.style.setProperty(
        "--tour-contents-height",
        `${Math.max(80, available)}px`,
      );
    };
    const observer = new ResizeObserver(resize);
    observer.observe(bar);
    if (bar.parentElement) observer.observe(bar.parentElement);
    resize();
    return () => observer.disconnect();
  }, [step?.id, contents]);
  // Each step starts with its longer explanation folded away.
  useEffect(() => {
    setMore(false);
    setFacts(false);
  }, [current, step?.id, step?.text]);
  // Arrow keys move through the tour when nothing is being typed.
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (!steps.length) return;
      if (
        e.target instanceof HTMLElement &&
        e.target.closest("input,textarea,select,[contenteditable=true]")
      )
        return;
      const { current: now } = useTeaching.getState().document.tour;
      if (e.key === "ArrowRight" && now >= 0 && now < steps.length - 1)
        go(now + 1);
      if (e.key === "ArrowLeft" && now > 0) go(now - 1);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [steps.length]);
  // Play: advance after each step's reading time; stop at the end.
  // A step with a task waits for the learner.
  // A storyboard scene starts with its first beat.
  useEffect(() => {
    if (beats.length && beat < 0) useTeaching.getState().runBeat(0);
  }, [beats.length, beat, sectionId]);
  // A live lesson's new scene plays by itself.
  useEffect(() => {
    if (watchRequest) setPlaying(true);
  }, [watchRequest]);
  // Read aloud: speak the current beat; watch mode moves on when it finishes.
  useEffect(() => {
    if (!narrate || beat < 0 || !beats[beat] || !("speechSynthesis" in window))
      return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(beats[beat].text);
    utterance.onend = () => setSpoken((v) => v + 1);
    synth.speak(utterance);
    return () => synth.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [narrate, beat, sectionId]);
  // Watch mode: each beat stays for its reading time (or until it is read aloud), then the next.
  useEffect(() => {
    if (!playing || !beats.length || beat < 0 || checkpoint) return;
    const advance = () => {
      if (beat < beats.length - 1) useTeaching.getState().runBeat(beat + 1);
      else if (current < steps.length - 1) go(current + 1);
      else setPlaying(false);
    };
    if (narrate && "speechSynthesis" in window) {
      if (!spoken) return;
      const timer = setTimeout(advance, 700);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(advance, beats[beat].durationMs);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, beat, sectionId, checkpoint, narrate, spoken]);
  useEffect(() => setSpoken(0), [beat, sectionId]);
  useEffect(() => {
    currentBeat.current?.scrollIntoView({
      block: "nearest",
      behavior: "smooth",
    });
  }, [beat, sectionId]);
  useEffect(() => {
    if (!playing || !step || beats.length) return;
    if (checkpoint) {
      setPlaying(false);
      return;
    }
    if (cursor < actionCount) return;
    if (step.task) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(
      () => {
        if (current < steps.length - 1) go(current + 1);
        else {
          setPlaying(false);
          go(-1);
        }
      },
      stepSeconds(step, more, facts) * 1000,
    );
    return () => clearTimeout(timer);
  }, [
    playing,
    step,
    current,
    steps.length,
    more,
    facts,
    checkpoint,
    cursor,
    actionCount,
  ]);
  useEffect(() => {
    if (!steps.length) setPlaying(false);
  }, [steps.length]);
  if (!steps.length) return null;
  if (!step)
    return (
      <section className="tour-bar overview" aria-label="Lesson tour">
        <div>
          <span className="tour-count">Showing everything</span>
          <p>All layers are on the map. Click anything to learn more.</p>
        </div>
        <button className="tour-primary" onClick={() => go(0)}>
          <Play size={14} />{" "}
          {steps.length === 1
            ? "Show the answer"
            : `Start tour (${steps.length} steps)`}
        </button>
      </section>
    );
  const single = steps.length === 1;
  const last = current === steps.length - 1;
  const stop = () => setPlaying(false);
  const jump = (i: number) => {
    stop();
    setContents(false);
    go(i);
  };
  const groups = chapters(steps);
  const hasChapters = steps.some((s) => s.chapter);
  const chapterIndex = groups.findIndex((g) =>
    g.steps.some(({ index }) => index === current),
  );
  // Next and Back step through the paragraphs of a part before moving to another part.
  const forward = () => {
    stop();
    if (beats.length && beat < beats.length - 1)
      useTeaching.getState().runBeat(beat + 1);
    else go(last ? -1 : current + 1);
  };
  const backward = () => {
    stop();
    if (beats.length && beat > 0) useTeaching.getState().runBeat(beat - 1);
    else go(current - 1);
  };
  return (
    <section
      ref={barRef}
      className={
        "tour-bar" + (small ? " small" : "") + (single ? " single" : "")
      }
      aria-label="Lesson tour"
      aria-live="polite"
    >
      <div className="tour-top">
        {!single && (
          <div className="tour-progress" aria-hidden>
            {steps.map((s, i) => (
              <button
                key={s.id}
                className={
                  (i === current ? "active" : i < current ? "done" : "") +
                  (i && s.chapter !== steps[i - 1].chapter
                    ? " chapter-start"
                    : "")
                }
                onClick={() => jump(i)}
                tabIndex={-1}
                title={(s.chapter ? s.chapter + " · " : "") + s.title}
              />
            ))}
          </div>
        )}
        {steps.length > 3 && (
          <button
            className="icon-button tour-contents-toggle"
            aria-label="Lesson contents"
            aria-expanded={contents}
            title="All steps"
            onClick={() => setContents(!contents)}
          >
            <ListOrdered size={15} />
          </button>
        )}
        <button
          className="icon-button tour-size"
          aria-label={
            small ? "Show the step text" : "Make the tour bar smaller"
          }
          aria-expanded={!small}
          onClick={() => setSmall(!small)}
        >
          {small ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>
      </div>
      {contents && (
        <nav className="tour-contents" aria-label="Steps in this lesson">
          {groups.map((g, gi) => (
            <div key={gi}>
              {hasChapters && (
                <strong>
                  {gi + 1}. {g.chapter || "Introduction"}
                </strong>
              )}
              <ol>
                {g.steps.map(({ step: s, index }) => (
                  <li key={s.id}>
                    <button
                      className={
                        index === current
                          ? "current"
                          : index < current
                            ? "done"
                            : ""
                      }
                      aria-current={index === current ? "step" : undefined}
                      onClick={() => jump(index)}
                    >
                      <span>{index + 1}</span> {s.title}
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </nav>
      )}
      <span className="tour-count">
        {step.chapter && (
          <>
            {hasChapters && groups.length > 1 && chapterIndex >= 0
              ? `Chapter ${chapterIndex + 1} of ${groups.length}: `
              : ""}
            {step.chapter} ·{" "}
          </>
        )}
        {single ? "Answer" : `${current + 1} of ${steps.length}`}
      </span>
      <h3>{step.title}</h3>
      <div className="tour-body" hidden={small}>
        {step.goal && !beats.length && (
          <p className="tour-goal">
            <strong>Look for:</strong> {step.goal}
          </p>
        )}
        {beats.length ? (
          <ol className="tour-beats" aria-label="Explanation">
            {beats.slice(0, Math.max(0, beat) + 1).map((b, i) => (
              <li
                key={i}
                ref={i === beat ? currentBeat : undefined}
                className={i === beat ? "current" : "done"}
                aria-current={i === beat ? "step" : undefined}
              >
                <button
                  onClick={() => useTeaching.getState().runBeat(i)}
                  title="Show this part on the map"
                >
                  <span className="beat-text">{b.text}</span>
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p>{step.text}</p>
        )}
        {beats.length > 0 && checkpoint && (
          <p className="beat-question" role="status">
            <strong>Think about it:</strong> {checkpoint}{" "}
            <button
              className="tour-more"
              onClick={() => useTeaching.setState({ checkpoint: null })}
            >
              Continue
            </button>
          </p>
        )}
        {step.detail && (
          <>
            {more && <p className="tour-detail">{step.detail}</p>}
            <button
              className="tour-more"
              aria-expanded={more}
              onClick={() => setMore(!more)}
            >
              {more ? "Show less" : "Read more"}
            </button>
          </>
        )}
        {!!step.points.length && !step.recap && (
          <button
            className="tour-more"
            aria-expanded={facts}
            onClick={() => setFacts(!facts)}
          >
            {facts ? "Hide extra facts" : "Extra facts"}
          </button>
        )}
        {!!step.points.length && (step.recap || facts) && (
          <ul className="tour-points">
            {step.points.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        )}
        {step.task && (
          <TaskPrompt
            task={step.task}
            answer={answer?.step === step.id ? answer : null}
          />
        )}
        {!!step.callouts.length && (
          <ol className="tour-callouts" aria-label="Points on the map">
            {step.callouts.map((c, i) => (
              <li key={i}>
                <button
                  onClick={() => {
                    stop();
                    useTeaching
                      .getState()
                      .apply([{ type: "focus_map", ids: [c.anchor] }]);
                  }}
                  title={c.text || "Show on the map"}
                >
                  <b>{i + 1}</b>
                  <strong>{c.title}</strong>
                </button>
              </li>
            ))}
          </ol>
        )}
        {!!step.sources?.length && (
          <details className="tour-sources" key={step.id}>
            <summary>Sources for this section ({step.sources.length})</summary>
            {step.sources.map((source) => (
              <a
                key={source.url}
                href={source.url}
                target="_blank"
                rel="noreferrer"
              >
                {source.title}
                {source.date ? " · " + source.date : ""}
              </a>
            ))}
          </details>
        )}
      </div>
      {beats.length ? (
        <div className="beat-controls" aria-label="Narration controls">
          <button
            aria-label="Previous part"
            disabled={beat <= 0}
            onClick={() => useTeaching.getState().runBeat(beat - 1)}
          >
            <ChevronLeft size={14} />
          </button>
          <span>
            Part {Math.max(1, beat + 1)} of {beats.length}
          </span>
          <button
            aria-label="Next part"
            disabled={beat >= beats.length - 1 && current >= steps.length - 1}
            onClick={() =>
              beat < beats.length - 1
                ? useTeaching.getState().runBeat(beat + 1)
                : go(current + 1)
            }
          >
            <ChevronRight size={14} />
          </button>
          <label>
            <input
              type="checkbox"
              checked={narrate}
              onChange={(e) =>
                useTeaching.getState().setNarrate(e.target.checked)
              }
            />{" "}
            Read aloud
          </label>
        </div>
      ) : (
        <ScenePlayer />
      )}
      <div className="tour-actions">
        {!single && (
          <button onClick={backward} disabled={current === 0 && beat <= 0}>
            <ChevronLeft size={15} /> Back
          </button>
        )}
        {(!single || beats.length > 1) && (
          <button
            className="tour-play"
            aria-pressed={playing}
            onClick={() => setPlaying(!playing)}
            title={beats.length ? "Watch the lesson play by itself" : undefined}
          >
            {playing ? <Pause size={14} /> : <Play size={14} />}
            {playing ? "Pause" : beats.length ? "Watch" : "Play"}
          </button>
        )}
        <button
          className="tour-deeper"
          title="Ask the AI to explain this step in more detail"
          onClick={() => {
            stop();
            useTeaching
              .getState()
              .ask(
                steps.length >= MAX_STEPS
                  ? `Go deeper on step ${current + 1}, "${step.title}": keep the useful map data and create a focused tour for this idea in more detail.`
                  : `Go deeper on step ${current + 1}, "${step.title}": explain it in more detail and add steps to the tour right after it.`,
              );
          }}
        >
          <Sparkles size={13} /> Go deeper
        </button>
        {!single && (
          <button
            className="tour-all"
            onClick={() => {
              stop();
              go(-1);
            }}
          >
            <Eye size={14} /> Show everything
          </button>
        )}
        <button className="tour-primary" onClick={forward}>
          {single && beat >= beats.length - 1
            ? "Done"
            : last && beat >= beats.length - 1
              ? "Finish"
              : "Next"}
          {!single && <ChevronRight size={15} />}
        </button>
      </div>
    </section>
  );
}

/** "Find it on the map": the learner clicks an answer and gets feedback. */
function TaskPrompt({
  task,
  answer,
}: {
  task: NonNullable<TourStep["task"]>;
  answer: { picked: string; correct: boolean } | null;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(false), [task]);
  const reveal = () => {
    setShown(true);
    if (task.answers.length)
      useTeaching.getState().apply([{ type: "focus_map", ids: task.answers }]);
  };
  return (
    <div
      className={
        "tour-task" + (answer ? (answer.correct ? " right" : " wrong") : "")
      }
      role="group"
      aria-label="Try it on the map"
    >
      <strong>
        <MousePointerClick size={14} /> {task.prompt}
      </strong>
      {!answer && !shown && (
        <span>
          Click your answer on the map.{" "}
          <button className="tour-more" onClick={reveal}>
            Show me
          </button>
        </span>
      )}
      {answer && (
        <span>
          {answer.correct ? "Right. " : "Not quite. "}
          {task.explain}
          {!answer.correct && (
            <>
              {" "}
              <button className="tour-more" onClick={reveal}>
                Show the answer
              </button>
            </>
          )}
        </span>
      )}
      {!answer && shown && <span>{task.explain}</span>}
    </div>
  );
}
