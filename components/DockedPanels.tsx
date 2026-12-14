"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  ChevronDown,
  ChevronRight,
  MapPin,
  Maximize2,
  Minimize2,
  Sparkles,
  X,
} from "lucide-react";
import { useTeaching } from "@/lib/teaching-store";
import {
  componentElements,
  kindLabels,
  type TeachingComponent,
} from "@/lib/teaching";
import { areaName } from "@/lib/map-geometry";
const Visual = dynamic(() => import("./TeachingVisual"), {
  ssr: false,
  loading: () => <p className="teaching-placeholder">Preparing…</p>,
});

function ItemDetails({ c }: { c: TeachingComponent }) {
  const doc = useTeaching((s) => s.document);
  const element = doc.selection.source === c.id ? doc.selection.element : null;
  if (!element) return null;
  const item = componentElements(c).find((e) => e.id === element);
  if (!item) return null;
  const linked = [...c.nodes, ...c.events, ...c.rows].find(
    (e) => e.id === element,
  )?.mapRef;
  const edge = c.edges.find((e) => e.id === element);
  const label = edge
    ? (c.nodes.find((n) => n.id === edge.source)?.label ?? "") +
      " → " +
      (c.nodes.find((n) => n.id === edge.target)?.label ?? "")
    : item.label;
  const store = useTeaching.getState();
  const placeName = (ref: string) =>
    doc.layers
      .flatMap((l) => (l.kind === "places" ? l.places : []))
      .find((p) => p.id === ref)?.label ?? areaName(ref);
  return (
    <div className="panel-item" role="region" aria-label="Selected item">
      <button
        className="icon-button panel-item-close"
        aria-label="Close details"
        onClick={() =>
          store.apply([{ type: "select", source: c.id, element: null }])
        }
      >
        <X size={13} />
      </button>
      <strong>{label}</strong>
      {(item.detail || edge?.label) && <p>{item.detail || edge?.label}</p>}
      <div className="panel-item-actions">
        <button
          className="ask"
          onClick={() =>
            store.ask(`Tell me more about "${label}" (from "${c.title}").`)
          }
        >
          <Sparkles size={12} /> Ask AI about this
        </button>
        {linked && (
          <button
            onClick={() => store.apply([{ type: "focus_map", ids: [linked] }])}
          >
            <MapPin size={12} /> Show {placeName(linked)} on map
          </button>
        )}
        {(c.kind === "hierarchy" || c.kind === "relationships") &&
          c.edges.some((e) => e.source === element) && (
            <button
              onClick={() =>
                store.apply([
                  {
                    type: "upsert_component",
                    component: {
                      ...c,
                      collapsed: c.collapsed.includes(element)
                        ? c.collapsed.filter((id) => id !== element)
                        : [...c.collapsed, element],
                    },
                  },
                ])
              }
            >
              {c.collapsed.includes(element)
                ? "Show children"
                : "Hide children"}
            </button>
          )}
      </div>
    </div>
  );
}

function PanelBody({ c, aspect }: { c: TeachingComponent; aspect: number }) {
  return (
    <>
      {c.kind !== "panel" && <Visual component={c} aspect={aspect} />}
      {c.text && c.kind !== "quote" && (
        <p
          className={
            c.kind === "panel" || c.kind === "profile"
              ? "panel-text main"
              : "panel-text"
          }
        >
          {c.text}
        </p>
      )}
      <ItemDetails c={c} />
      <footer>
        <span>{c.asOf || ""}</span>
        <details>
          <summary>Sources ({c.sources.length})</summary>
          {c.sources.map((s) => (
            <a key={s.url} href={s.url} target="_blank" rel="noreferrer">
              {s.title}
              {s.date ? " · " + s.date : ""}
            </a>
          ))}
          {!c.sources.length && <p>No sources listed for this panel.</p>}
        </details>
      </footer>
    </>
  );
}

function Header({ c, full }: { c: TeachingComponent; full?: boolean }) {
  const s = useTeaching();
  const collapsed = s.collapsed.includes(c.id);
  return (
    <header className="dock-panel-head">
      {!full && (
        <button
          className="icon-button"
          aria-label={(collapsed ? "Expand " : "Collapse ") + c.title}
          aria-expanded={!collapsed}
          onClick={() => s.toggleCollapsed(c.id)}
        >
          {collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
        </button>
      )}
      <span className="dock-kind">{kindLabels[c.kind]}</span>
      <strong>{c.title}</strong>
      <button
        className="icon-button"
        aria-label={full ? "Exit full view" : "Full view of " + c.title}
        title={full ? "Exit full view" : "Full view"}
        onClick={() => s.setFullView(full ? null : c.id)}
      >
        {full ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
      </button>
      <button
        className="icon-button"
        aria-label={"Close " + c.title}
        title="Remove (undo with Ctrl+Z)"
        onClick={() => {
          if (full) s.setFullView(null);
          s.apply([{ type: "remove_component", id: c.id }]);
        }}
      >
        <X size={14} />
      </button>
    </header>
  );
}

/** Charts, diagrams and timelines docked beside the lesson map. */
export default function DockedPanels() {
  const s = useTeaching();
  const { components, tour } = s.document;
  const active = tour.steps[tour.current]?.panel ?? null;
  const [showOthers, setShowOthers] = useState(false);
  useEffect(() => setShowOthers(false), [tour.current, tour.steps]);
  const following = tour.current >= 0;
  const otherCount = components.filter((c) => c.id !== active).length;
  const visible =
    following && !showOthers
      ? components.filter((c) => c.id === active)
      : components;
  const refs = useRef(new Map<string, HTMLElement>());
  // The tour opens and scrolls to the panel for its current step.
  useEffect(() => {
    if (!active) return;
    if (useTeaching.getState().collapsed.includes(active))
      useTeaching.getState().toggleCollapsed(active);
    refs.current
      .get(active)
      ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [active]);
  useEffect(() => {
    if (!s.fullView) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") useTeaching.getState().setFullView(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [s.fullView]);
  const full = components.find((c) => c.id === s.fullView);
  if (!components.length) return null;
  return (
    <>
      <aside
        className={"docked-panels" + (!visible.length ? " optional" : "")}
        aria-label="Lesson panels"
      >
        {following && otherCount > 0 && (
          <button
            className="lesson-more-visuals"
            aria-expanded={showOthers}
            onClick={() => setShowOthers(!showOthers)}
          >
            {showOthers ? "Hide other visuals" : `More visuals (${otherCount})`}
          </button>
        )}
        {visible.map((c) => {
          const collapsed = s.collapsed.includes(c.id);
          return (
            <section
              key={c.id}
              ref={(el) => {
                if (el) refs.current.set(c.id, el);
                else refs.current.delete(c.id);
              }}
              className={
                "dock-panel" +
                (c.id === active ? " active" : "") +
                (collapsed ? " collapsed" : "") +
                (c.kind === "panel" ? " text-only" : "")
              }
              aria-label={c.title}
            >
              <Header c={c} />
              {!collapsed && c.id !== s.fullView && (
                <PanelBody c={c} aspect={0.8} />
              )}
            </section>
          );
        })}
      </aside>
      {full && (
        <div className="dock-full-backdrop" onClick={() => s.setFullView(null)}>
          <section
            className="dock-panel full"
            role="dialog"
            aria-modal="true"
            aria-label={full.title}
            onClick={(e) => e.stopPropagation()}
          >
            <Header c={full} full />
            <PanelBody c={full} aspect={0.55} />
          </section>
        </div>
      )}
    </>
  );
}
