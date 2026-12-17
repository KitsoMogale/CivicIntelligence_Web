"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  LoaderCircle,
  RotateCcw,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import {
  entityById,
  getSources,
  entityConnections,
  relationships,
} from "@/lib/knowledge";
import { visibleEntityIds } from "@/lib/visibility";
import { useExplorer } from "@/lib/store";
import { municipalById } from "@/lib/geography";
import { countryProfile, referenceArea } from "@/lib/country-profiles";
/** Singular and plural names for a division label: "Counties" -> county, counties. */
export function divisionNames(label: string): [string, string] {
  const special: Record<string, [string, string]> = {
    länder: ["Land", "Länder"],
  };
  const word = label.trim().toLowerCase();
  if (special[word]) return special[word];
  // "State / Union Territory": name each part.
  if (word.includes(" / ")) {
    const parts = word.split(" / ").map(divisionNames);
    return [
      parts.map((p) => p[0]).join(" / "),
      parts.map((p) => p[1]).join(" / "),
    ];
  }
  if (word.endsWith("ies")) return [word.slice(0, -3) + "y", word];
  if (word.endsWith("s")) return [word.slice(0, -1), word];
  return [word, word.endsWith("y") ? word.slice(0, -1) + "ies" : word + "s"];
}
/** What the country calls its first-level divisions ("Counties", "States"). */
function divisionLabel(code: string) {
  try {
    return countryProfile(code).boundary.divisionLabel || "regions";
  } catch {
    return "regions";
  }
}
import { validateActions, type CanvasAction } from "@/lib/actions";
import { useTeaching } from "@/lib/teaching-store";
import {
  citationSchema,
  sourceSchema,
  type Citation,
  type WebSource,
} from "@/lib/teaching";
import CitedText, { stripCitationTokens } from "./CitedText";
import { splitFollowups } from "@/lib/followups";
import { sendLive, startLive, type LiveEvent } from "@/lib/live-client";
const SAVED = "civic-conversation-v1";
/** The conversation lasts for this browser tab, so a refresh does not lose it. */
function savedMessages(): Message[] {
  try {
    const value = JSON.parse(sessionStorage.getItem(SAVED) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}
type Message = {
  role: "user" | "assistant";
  content: string;
  sourceIds?: string[];
  actions?: CanvasAction[];
  sources?: WebSource[];
  citations?: Citation[];
  commandCount?: number;
  error?: boolean;
  errorMessage?: string;
  /** A live lesson's steps as they happen: searches, finds, scenes drawn. */
  steps?: string[];
  /** A live lesson's question, with options to click. */
  ask?: { question: string; options: string[] };
};
const LIVE = "civic-live-mode";
/** Starting points drawn from the ten country learning topics. */
/** Starting lessons, each built mainly on the map. */
export function starterTopics(country: string, divisions = "regions") {
  // Each country is taught through its own divisions: counties, states, provinces...
  const [division, plural] = divisionNames(divisions);
  return [
    {
      label: "Map tour",
      prompt: `Give me a guided map tour of ${country}: where it is, its ${plural}, its main cities and its neighbours.`,
    },
    {
      label: "Where people live",
      prompt: `Where do people live in ${country}? Show population by ${division} as a heatmap and mark the biggest cities.`,
    },
    {
      label: "Who runs it",
      prompt: `How is ${country} governed? Show the structure of government and where its main institutions are on the map.`,
    },
    {
      label: "How laws are made",
      prompt: `How are laws made in ${country}? Show the steps as a process and where they happen on the map.`,
    },
    {
      label: "Economy & resources",
      prompt: `What drives ${country}'s economy? Map its main natural resources and industries, and chart recent growth.`,
    },
    {
      label: "Infrastructure",
      prompt: `Show ${country}'s main infrastructure on the map: ports, railways, airports and power stations, and explain how they connect.`,
    },
    {
      label: "Key history",
      prompt: `What are the key moments in ${country}'s history? Show them on a timeline and where they happened on the map.`,
    },
    {
      label: "Neighbours & trade",
      prompt: `Who are ${country}'s neighbours and main trading partners, and what do they trade? Show them on the map.`,
    },
  ];
}
export default function Assistant({
  close,
  hidden = false,
  learning = true,
}: {
  close: () => void;
  hidden?: boolean;
  /** In the learning view the assistant only teaches; reference details belong to Explore. */
  learning?: boolean;
}) {
  const s = useExplorer(),
    [messages, setMessages] = useState<Message[]>(savedMessages),
    [input, setInput] = useState(""),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState("Thinking…"),
    [ai, setAi] = useState<
      "checking" | "configured" | "offline" | "local-guide"
    >("checking"),
    [tab, setTab] = useState<"assistant" | "details">("assistant");
  const question = useTeaching((t) => t.question);
  // Live: the AI works in front of the learner, who can message, click or stop at any time.
  const [live, setLive] = useState(() => {
    try {
      return localStorage.getItem(LIVE) === "on";
    } catch {
      return false;
    }
  });
  const liveId = useRef<string | null>(null),
    /** Scenes the live AI has shown in this session: the panel says what is coming next. */
    liveScenes = useRef(0),
    liveController = useRef<AbortController | null>(null),
    [liveOpen, setLiveOpen] = useState(false);
  // The learner's own clicks on the map (not the lesson's selections) reach a live lesson's AI.
  const mapClick = useTeaching((t) => t.mapClick);
  useEffect(() => {
    if (!mapClick || !liveId.current) return;
    const what = mapClick.label
      ? `${mapClick.label} (${mapClick.id})`
      : mapClick.id;
    sendLive(liveId.current, { click: what.slice(0, 200) }).catch(() => {});
  }, [mapClick]);
  useEffect(() => () => liveController.current?.abort(), []);
  const skipDetailsFor = useRef<string | null>(null);
  const controller = useRef<AbortController | null>(null),
    conversation = useRef<HTMLDivElement>(null),
    composer = useRef<HTMLTextAreaElement>(null);
  const selected = entityById(s.selectedEntity ?? "");
  const selectedLink = relationships.find(
    (r) => r.id === s.selectedRelationship,
  );
  const connections = selected ? entityConnections(selected.id) : [];
  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((r) => setAi(r.ai))
      .catch(() => setAi("offline"));
    return () => controller.current?.abort();
  }, []);
  useEffect(() => {
    if (busy) return;
    try {
      // Keep finished turns only; an unfinished answer cannot resume after a refresh.
      sessionStorage.setItem(
        SAVED,
        JSON.stringify(
          messages.filter((m) => m.content || m.errorMessage).slice(-40),
        ),
      );
    } catch {}
  }, [messages, busy]);
  useEffect(() => {
    const el = conversation.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);
  useEffect(() => {
    if (learning) return;
    if (selected && selected.id !== skipDetailsFor.current) setTab("details");
    skipDetailsFor.current = null;
  }, [selected, selectedLink, learning]);
  // Questions asked from the board ("Ask AI about this").
  useEffect(() => {
    if (!question || busy) return;
    useTeaching.getState().takeQuestion(question.id);
    void send(question.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question, busy]);
  /** The question with the map and lesson context the AI needs. */
  function chatBody(
    text: string,
    past: { role: "user" | "assistant"; content: string }[],
  ) {
    const teaching = useTeaching.getState();
    return {
          message: text,
          history: past,
          canvas: teaching.document,
          revision: teaching.revision,
          canvasActive: teaching.active,
          context: {
            country: s.country.code,
            countryName: s.country.name,
            domain: s.domain,
            mode: s.mode,
            selectedEntity: learning ? null : s.selectedEntity,
            visibleEntities: learning
              ? []
              : visibleEntityIds({
                  countryCode: s.country.code,
                  domain: s.domain,
                  mode: s.mode,
                  expanded: s.expanded,
                  markerLayer: s.markerLayer,
                  provinceLayer: s.provinceLayer,
                  canvas: s,
                }),
            region: learning ? null : s.region,
            camera: learning ? undefined : s.camera,
            activeLayers: learning
              ? []
              : s.layers.filter((l) => l.visible).map((l) => l.id),
            selectedLabel: learning ? null : (selected?.name ?? null),
            depth: "deep",
            learningMap: learning ? useTeaching.getState().mapRuntime : null,
            learningScene: learning
              ? {
                  sectionId:
                    teaching.document.tour.steps[teaching.document.tour.current]
                      ?.id ?? null,
                  actionCursor: teaching.actionCursor,
                  checkpoint: teaching.checkpoint,
                  branchDepth: useTeaching.getState().branches.length,
                }
              : undefined,
          },
        };
  }
  function pastMessages() {
    return messages
      .filter((m) => !m.error && m.content)
      .slice(-12)
      .map((m) => ({
        role: m.role,
        content: stripCitationTokens(m.content).slice(0, 12000),
      }));
  }
  /** Change the newest AI message, starting one if the learner spoke last. */
  function updateLive(change: (m: Message) => Message) {
    setMessages((m) => {
      const last = m[m.length - 1];
      if (!last || last.role !== "assistant")
        return [...m, change({ role: "assistant", content: "", steps: [] })];
      return [...m.slice(0, -1), change(last)];
    });
  }
  /** What the learner is told while the live AI works: that the lesson, or its next part, is coming (not its every
   * search and lookup). */
  function liveStatus() {
    return liveScenes.current
      ? "Preparing the next part…"
      : "Preparing the lesson…";
  }
  function onLive(event: LiveEvent) {
    if (event.type === "session") {
      liveId.current = event.id;
      liveScenes.current = 0;
    } else if (event.type === "working" || event.type === "step") {
      // The reply under the learner's last message opens at once, with its status line.
      setBusy(true);
      setProgress(liveStatus());
      updateLive((v) => v);
    } else if (event.type === "waiting") setBusy(false);
    else if (event.type === "delta")
      updateLive((v) => ({ ...v, content: v.content + event.text }));
    else if (event.type === "lesson") {
      liveScenes.current += 1;
      setProgress(liveStatus());
      // The panel lists the scenes as they arrive, like the chapters of a video.
      updateLive((v) => ({
        ...v,
        commandCount: (v.commandCount ?? 0) + event.commands.length,
        steps: [
          ...(v.steps ?? []),
          "Scene " +
            ((event.live?.scene ?? 0) + 1) +
            (event.live?.title ? " · " + event.live.title : ""),
        ],
      }));
    }
    else if (event.type === "ask")
      updateLive((v) => ({
        ...v,
        ask: { question: event.question, options: event.options },
      }));
    else if (event.type === "stopped")
      updateLive((v) => ({ ...v, steps: [...(v.steps ?? []), "Stopped"] }));
    else if (event.type === "error")
      updateLive((v) => ({ ...v, errorMessage: event.message, error: true }));
  }
  async function sendLiveText(text: string) {
    setInput("");
    setTab("assistant");
    const past = pastMessages();
    setMessages((m) => [
      ...m.map((v) => (v.ask ? { ...v, ask: undefined } : v)),
      { role: "user", content: text },
    ]);
    if (liveId.current) {
      try {
        await sendLive(liveId.current, { text });
      } catch (e) {
        updateLive((v) => ({
          ...v,
          error: true,
          errorMessage: e instanceof Error ? e.message : "Not sent.",
        }));
      }
      return;
    }
    setBusy(true);
    setProgress("Starting a live lesson…");
    liveController.current = new AbortController();
    setLiveOpen(true);
    await startLive(
      chatBody(text, past),
      {
        onEvent: onLive,
        onClosed: (error) => {
          liveId.current = null;
          setLiveOpen(false);
          setBusy(false);
          if (error)
            updateLive((v) => ({ ...v, error: true, errorMessage: error }));
        },
      },
      liveController.current.signal,
    );
  }
  function stop() {
    if (liveId.current) sendLive(liveId.current, { stop: true }).catch(() => {});
    else controller.current?.abort();
  }
  async function send(text: string) {
    if (!text.trim()) return;
    if (live || liveId.current) return sendLiveText(text.trim());
    if (busy) return;
    setInput("");
    setBusy(true);
    setTab("assistant");
    setProgress("Thinking…");
    const past = messages
      .filter((m) => !m.error && m.content)
      .slice(-12)
      .map((m) => ({
        role: m.role,
        content: stripCitationTokens(m.content).slice(0, 12000),
      }));
    setMessages((m) => [
      ...m,
      { role: "user", content: text },
      { role: "assistant", content: "" },
    ]);
    const update = (patch: Partial<Message>) =>
      setMessages((m) =>
        m.map((v, i) => (i === m.length - 1 ? { ...v, ...patch } : v)),
      );
    controller.current = new AbortController();
    let content = "";
    let streamed = 0,
      partFailed = false;
    const teaching = useTeaching.getState();
    if (
      learning &&
      teaching.document.tour.current >= 0 &&
      !/^\s*(?:zoom|pan|rotate|hide|show satellite|switch (?:to|the)|go (?:back|to))\b/i.test(
        text,
      )
    )
      teaching.beginBranch(text);
    const mapStamp = () => {
      const state = useExplorer.getState();
      return JSON.stringify([
        state.country.code,
        state.mode,
        state.selectedEntity,
        state.region,
        state.layers,
        state.camera,
      ]);
    };
    const initialMapStamp = mapStamp();
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(chatBody(text, past)),
        signal: controller.current.signal,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "The assistant could not respond.");
      }
      const reader = res.body!.getReader(),
        decoder = new TextDecoder();
      let pending = "",
        finished = false;
      while (true) {
        const { value, done } = await reader.read();
        pending += decoder.decode(value, { stream: !done });
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        if (done && pending.trim()) {
          lines.push(pending);
          pending = "";
        }
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line);
          if (event.type === "delta") {
            content += event.text;
            update({ content });
          }
          if (event.type === "status") setProgress(event.message);
          // The map draws each accepted part of the lesson while the AI is still working.
          if (event.type === "lesson" && event.commands?.length) {
            try {
              useTeaching
                .getState()
                .applyAI(event.commands, { continuing: streamed > 0 });
              streamed += event.commands.length;
              setProgress("Drawing the lesson on the map…");
              if (
                learning &&
                window.innerWidth <= 760 &&
                streamed === event.commands.length
              )
                setTimeout(close, 1200);
            } catch {
              partFailed = true;
            }
          }
          if (event.type === "done") {
            finished = true;
            const actions = validateActions(event.actions, s.country.code);
            const sources = (event.sources ?? []).map((source: unknown) =>
              sourceSchema.parse(source),
            );
            const citations = (event.citations ?? []).map((citation: unknown) =>
              citationSchema.parse(citation),
            );
            // Reference-map actions depend on the map the question was asked about.
            if (actions.length && mapStamp() !== initialMapStamp)
              throw new Error(
                "Your map changed while the AI was responding. Ask again to use the current view.",
              );
            let commandCount = streamed;
            if (partFailed)
              throw new Error(
                "The answer arrived, but part of its visual lesson could not be displayed. Please try again.",
              );
            // Older services send the whole lesson only at the end.
            if (!streamed && event.commands?.length) {
              try {
                useTeaching.getState().applyAI(event.commands);
                commandCount = event.commands.length;
                // On a phone the panel covers the board; reveal what was drawn.
                if (learning && window.innerWidth <= 760)
                  setTimeout(close, 1200);
              } catch {
                throw new Error(
                  "The answer arrived, but its visual lesson could not be displayed. Please try again.",
                );
              }
            }
            skipDetailsFor.current =
              actions
                .flatMap((a) =>
                  a.type === "OPEN_ENTITY" || a.type === "FOCUS_REGION"
                    ? [a.payload.entityId]
                    : [],
                )
                .at(-1) ?? null;
            if (actions.length) s.applyActions(actions);
            update({
              sourceIds: event.sourceIds,
              actions,
              sources,
              citations,
              commandCount,
            });
            setAi("configured");
          }
          if (event.type === "error") throw new Error(event.message);
        }
        if (done) break;
      }
      if (!finished)
        throw new Error(
          "The answer stopped before it finished. Please try again.",
        );
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError")
        update({ content: content || "Stopped." });
      else
        update({
          content,
          errorMessage:
            e instanceof Error ? e.message : "Connection failed. Try again.",
          error: true,
        });
    } finally {
      setBusy(false);
      controller.current = null;
    }
  }
  const lastQuestion = [...messages].reverse().find((m) => m.role === "user");
  return (
    <aside hidden={hidden} className="assistant-panel" aria-label="AI teacher">
      <div className="panel-tabs">
        {learning ? (
          <span className="panel-title">
            <Sparkles size={14} /> AI teacher
          </span>
        ) : (
          <>
            <button
              className={tab === "assistant" ? "active" : ""}
              onClick={() => setTab("assistant")}
            >
              <Sparkles size={14} /> AI teacher
            </button>
            <button
              className={tab === "details" ? "active" : ""}
              onClick={() => setTab("details")}
            >
              <BookOpen size={14} /> Details
            </button>
          </>
        )}
        <button
          className="icon-button panel-close"
          onClick={close}
          aria-label="Close AI teacher"
        >
          <X size={16} />
        </button>
      </div>
      {tab === "details" && !learning ? (
        <div className="entity-details">
          {selected ? (
            <>
              <span className="eyebrow">ENTITY PROFILE</span>
              <div className="entity-symbol">
                <BookOpen size={23} />
              </div>
              <h2>{selected.name}</h2>
              <span className="entity-type">{selected.type}</span>
              <p>{selected.description}</p>
              {selected.asOf && (
                <p className="evidence-date">
                  Record snapshot: {selected.asOf}
                </p>
              )}
              {selected.attributes &&
                Object.keys(selected.attributes).length > 0 && (
                  <dl className="entity-attributes">
                    {Object.entries(selected.attributes).map(([key, value]) => (
                      <div key={key}>
                        <dt>{key}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              {selectedLink && (
                <section
                  className="relationship-evidence"
                  aria-label="Relationship evidence"
                >
                  <span className="eyebrow">RELATIONSHIP EVIDENCE</span>
                  <h3>
                    {entityById(selectedLink.source)?.name} →{" "}
                    {entityById(selectedLink.target)?.name}
                  </h3>
                  <strong>
                    {selectedLink.type.toLowerCase().replaceAll("_", " ")}
                  </strong>
                  <p>{selectedLink.description}</p>
                  <p className="evidence-date">
                    {selectedLink.asOf
                      ? "Reported as of " + selectedLink.asOf
                      : "No dated ownership claim"}
                    {selectedLink.validFrom
                      ? " · Effective " + selectedLink.validFrom
                      : ""}
                    {selectedLink.validTo ? " to " + selectedLink.validTo : ""}
                  </p>
                  {getSources(selectedLink.sourceIds).map((source) => (
                    <a
                      key={source.id}
                      href={source.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {source.publisher} · {source.title} ↗
                    </a>
                  ))}
                </section>
              )}
              <div className="detail-rule" />
              <h4>Explore further</h4>
              <button
                className="detail-link"
                onClick={() => {
                  s.selectDomain(selected.domain);
                  s.openEntity(selected.id);
                }}
              >
                Open in knowledge canvas <ArrowUpRight size={14} />
              </button>
              {(selected.coordinates || selected.region) && (
                <button
                  className="detail-link"
                  onClick={() =>
                    s.applyActions([
                      {
                        type: "FOCUS_REGION",
                        payload: { entityId: selected.id },
                      },
                    ])
                  }
                >
                  {referenceArea(selected.id)
                    ? "View administrative area"
                    : municipalById(selected.id)
                      ? "View historical municipality boundary"
                      : selected.coordinates
                        ? "Locate on map"
                        : "View province · site coordinates unavailable"}{" "}
                  <ArrowUpRight size={14} />
                </button>
              )}
              {selected.coordinateNote && (
                <p className="data-note">{selected.coordinateNote}</p>
              )}
              {connections.length > 0 && (
                <>
                  <h4>Connected records ({connections.length})</h4>
                  <div className="evidence-connections">
                    {connections.map((link) => (
                      <button
                        key={link.id}
                        className={
                          s.selectedRelationship === link.id ? "active" : ""
                        }
                        onClick={() => s.openRelationship(link.id)}
                      >
                        <span>
                          {
                            entityById(
                              link.source === selected.id
                                ? link.target
                                : link.source,
                            )?.name
                          }
                        </span>
                        <small>
                          {link.type.toLowerCase().replaceAll("_", " ")}
                          {link.asOf ? " · " + link.asOf : ""}
                        </small>
                      </button>
                    ))}
                  </div>
                  <button
                    className="detail-link"
                    onClick={() => {
                      s.toggleNode(selected.id);
                      s.setMode("relationships");
                    }}
                  >
                    Show or hide outgoing connections <ArrowUpRight size={14} />
                  </button>
                </>
              )}
              <h4>Source references</h4>
              {getSources(selected.sourceIds).map((source) => (
                <a
                  className="source-card"
                  href={source.url}
                  key={source.id}
                  target="_blank"
                  rel="noreferrer"
                >
                  <BookOpen size={14} />
                  <span>
                    <strong>{source.title}</strong>
                    <small>{source.publisher}</small>
                  </span>
                  <ArrowUpRight size={13} />
                </a>
              ))}
              <p className="data-note">
                Record reviewed {selected.updatedAt}. Curated evidence; not a
                live feed.
              </p>
              <button
                className="primary-button"
                onClick={() => send("Explain " + selected.name)}
              >
                Ask about this entity <Sparkles size={14} />
              </button>
            </>
          ) : (
            <div className="details-empty">
              <BookOpen size={30} />
              <h3>Follow your curiosity.</h3>
              <p>
                Select a marker, entity or connection to see its details and
                sources here.
              </p>
            </div>
          )}
        </div>
      ) : (
        <>
          <div
            className="conversation"
            ref={conversation}
            aria-live="polite"
            aria-busy={busy}
          >
            {messages.length === 0 ? (
              <div className="assistant-welcome">
                <span className="eyebrow">LEARN ABOUT</span>
                <h2>{s.country.name}</h2>
                <p>
                  Pick a lesson or ask your own question. The AI researches it,
                  explains it on the map and walks you through it step by step.
                </p>
                <div className="starter-grid">
                  {starterTopics(
                    s.country.name,
                    divisionLabel(s.country.code),
                  ).map((t) => (
                    <button
                      className="starter"
                      onClick={() => send(t.prompt)}
                      key={t.label}
                      title={t.prompt}
                      disabled={ai === "local-guide"}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                {ai === "local-guide" && (
                  <p className="guide-note warn">
                    The AI teacher needs an OpenAI key. Add OPENAI_API_KEY to
                    .env.local, then run <code>npm run dev:api</code>.
                  </p>
                )}
                {ai === "offline" && (
                  <p className="guide-note warn">
                    The AI teaching service is not running. Start it in a second
                    terminal with <code>npm run dev:api</code>.
                  </p>
                )}
                <p className="guide-note">
                  Works for any country. Change country at the top, or name one
                  in your question.
                </p>
              </div>
            ) : (
              messages.map((m, i) => {
                const { body, questions } =
                  m.role === "assistant"
                    ? splitFollowups(m.content)
                    : { body: m.content, questions: [] };
                return (
                  <div
                    className={
                      "message " + m.role + (m.error ? " message-error" : "")
                    }
                    key={i}
                  >
                    <div className="message-text">
                      {m.content ? (
                        m.role === "assistant" ? (
                          <CitedText text={body} citations={m.citations} />
                        ) : (
                          m.content
                        )
                      ) : !m.error &&
                        !m.steps &&
                        busy &&
                        i === messages.length - 1 ? (
                        <span className="thinking">
                          <LoaderCircle size={14} /> {progress}
                        </span>
                      ) : null}
                    </div>
                    {!!m.steps?.length && (
                      <ol className="live-steps" aria-label="Scenes on the map">
                        {m.steps.slice(-8).map((step, n) => (
                          <li key={n}>{step}</li>
                        ))}
                      </ol>
                    )}
                    {m.steps &&
                      !m.error &&
                      busy &&
                      i === messages.length - 1 && (
                        <span className="thinking live-status">
                          <LoaderCircle size={14} /> {progress}
                        </span>
                      )}
                    {m.ask && i === messages.length - 1 && (
                      <div className="followups" aria-label={m.ask.question}>
                        <span>{m.ask.question}</span>
                        {m.ask.options.map((q) => (
                          <button key={q} onClick={() => send(q)}>
                            {q}
                          </button>
                        ))}
                      </div>
                    )}
                    {m.errorMessage && <p role="alert">{m.errorMessage}</p>}
                    {!!(m.actions?.length || m.commandCount) && (
                      <span className="action-receipt">
                        <Check size={12} /> Lesson on the map
                      </span>
                    )}
                    {!!m.sources?.length && (
                      <details className="message-sources">
                        <summary>
                          <BookOpen size={12} /> Sources ({m.sources.length})
                        </summary>
                        {m.sources.map((source) => (
                          <a
                            href={source.url}
                            target="_blank"
                            rel="noreferrer"
                            key={source.url}
                          >
                            {source.title} <ArrowUpRight size={11} />
                          </a>
                        ))}
                      </details>
                    )}
                    {!!m.sourceIds?.length && (
                      <details className="message-sources">
                        <summary>
                          <BookOpen size={12} /> Sources ({m.sourceIds.length})
                        </summary>
                        {getSources(m.sourceIds).map((source) => (
                          <a
                            href={source.url}
                            target="_blank"
                            rel="noreferrer"
                            key={source.id}
                          >
                            {source.publisher} <ArrowUpRight size={11} />
                          </a>
                        ))}
                      </details>
                    )}
                    {m.error && lastQuestion && i === messages.length - 1 && (
                      <button
                        className="retry"
                        disabled={busy}
                        onClick={() => send(lastQuestion.content)}
                      >
                        <RotateCcw size={12} /> Try again
                      </button>
                    )}
                    {!!questions.length && i === messages.length - 1 && (
                      <div
                        className="followups"
                        aria-label="Suggested questions"
                      >
                        <span>Ask next</span>
                        {questions.map((q) => (
                          <button
                            key={q}
                            disabled={busy}
                            onClick={() => send(q)}
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
          <div className="composer-area">
            <div className="composer-row">
              <label
                className="live-toggle"
                title="The AI works in front of you: message, click the map or stop at any time"
              >
                <input
                  type="checkbox"
                  checked={live}
                  disabled={liveOpen}
                  onChange={(e) => {
                    setLive(e.target.checked);
                    try {
                      localStorage.setItem(LIVE, e.target.checked ? "on" : "off");
                    } catch {}
                  }}
                />
                Live
              </label>
              {messages.length > 0 && (
                <button
                  className="new-chat"
                  disabled={busy && !liveOpen}
                  onClick={() => {
                    liveController.current?.abort();
                    setMessages([]);
                    composer.current?.focus();
                  }}
                >
                  New conversation
                </button>
              )}
            </div>
            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault();
                send(input);
              }}
            >
              <textarea
                ref={composer}
                aria-label="Ask the AI teacher"
                placeholder={
                  liveOpen
                    ? "Interrupt, ask or steer: the AI reads it before its next step…"
                    : "Ask anything about " + s.country.name + "…"
                }
                rows={2}
                maxLength={2000}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send(input);
                  }
                }}
              />
              <div>
                <span>Enter to send · Shift+Enter for a new line</span>
                {busy && !input.trim() ? (
                  <button
                    type="button"
                    className="send-button"
                    onClick={stop}
                    aria-label="Stop response"
                  >
                    <Square size={13} />
                  </button>
                ) : (
                  <button
                    className="send-button"
                    disabled={!input.trim()}
                    aria-label="Send message"
                  >
                    <ArrowUp size={16} />
                  </button>
                )}
              </div>
            </form>
            <p>AI can make mistakes. Check the sources.</p>
          </div>
        </>
      )}
    </aside>
  );
}
