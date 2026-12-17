"use client";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  emptyTeachingDocument,
  isViewOnly,
  reduceTeaching,
  validateTeachingDocument,
  type Depth,
  type TeachingDocument,
  type MapRuntime,
} from "./teaching";
import {
  adaptLegacyTour,
  applyScene,
  currentSection,
  executeTeachingAction,
} from "./tour-runtime";
import { emptyIntelligence } from "./tour-schema";
import { availableMapYear } from "./lesson-period";
type Branch = {
  id: number;
  title: string;
  document: TeachingDocument;
  frame: string | null;
  runtime: MapRuntime | null;
  fullView: string | null;
  collapsed: string[];
  cursor: number;
  baseline: TeachingDocument | null;
  checkpoint: string | null;
  answer: State["answer"];
};
type State = {
  branches: Branch[];
  beginBranch: (title: string) => void;
  returnFromBranch: () => void;
  actionCursor: number;
  actionPlaying: boolean;
  checkpoint: string | null;
  actionError: string | null;
  actionDelay: number;
  sceneBaseline: TeachingDocument | null;
  nextAction: () => void;
  previousAction: () => void;
  playActions: (playing: boolean) => void;
  skipActions: () => void;
  /** The narrated beat on screen in a storyboard scene; -1 before the scene starts. */
  beat: number;
  /** Show beat `index`: replay the scene from its start through that beat's actions. */
  runBeat: (index: number) => void;
  /** Counts beats shown, so a part shown again restarts its animations. */
  beatRun: number;
  /** Read each beat aloud with the browser's speech voice. */
  narrate: boolean;
  setNarrate: (on: boolean) => void;
  /** Counts requests to start Watch (a live lesson's new scene plays by itself). */
  watchRequest: number;
  requestWatch: () => void;
  /** The learner's last click on a map feature (not the lesson's own selections), for a live lesson's AI. */
  mapClick: { id: string; label: string; n: number } | null;
  noteMapClick: (id: string, label: string) => void;
  document: TeachingDocument;
  /** Increases on every content change (not on touring, selecting or toggling layers). */
  revision: number;
  /** The Learn view is showing (otherwise Explore data). */
  active: boolean;
  past: TeachingDocument[];
  future: TeachingDocument[];
  /** The docked panel shown full screen, if any. */
  fullView: string | null;
  /** Docked panels the learner collapsed. */
  collapsed: string[];
  /** How much lessons should cover; "auto" lets the AI decide from the question. */
  depth: Depth;
  mapRuntime: MapRuntime | null;
  setMapRuntime: (view: MapRuntime) => void;
  setDepth: (depth: Depth) => void;
  /** A question raised from the map or a panel, waiting for the AI teacher. */
  question: { id: number; text: string } | null;
  apply: (commands: unknown) => void;
  /**
   * Apply an AI lesson to the board as it is now. The server checked it
   * against the board it was sent; touring, selecting or toggling layers in the
   * meantime does not discard the answer. Invalid results still fail as a whole.
   */
  applyAI: (commands: unknown, options?: { continuing?: boolean }) => void;
  setActive: (active: boolean) => void;
  setFullView: (id: string | null) => void;
  toggleCollapsed: (id: string) => void;
  clear: () => void;
  ask: (text: string) => void;
  takeQuestion: (id: number) => void;
  undo: () => void;
  redo: () => void;
  /** The period the learner picked on the time slider; null follows the tour step. */
  frame: string | null;
  setFrame: (frame: string | null) => void;
  /** Categories the learner switched off in the legend, as "layerId:category". */
  toggleCategory: (key: string) => void;
  /** The learner's answer to the current step's map task. */
  answer: { step: string; picked: string; correct: boolean } | null;
  answerTask: (picked: string) => void;
  /** The map item a panel row under the pointer refers to, shown lit on the map. */
  hover: string | null;
  setHover: (ref: string | null) => void;
  /** The first area the learner picked to compare with another. */
  comparePick: string | null;
  setComparePick: (ref: string | null) => void;
};
const HISTORY = 30;
export const useTeaching = create<State>()(
  persist(
    (set, get) => ({
      document: structuredClone(emptyTeachingDocument),
      branches: [],
      actionCursor: 0,
      actionPlaying: false,
      checkpoint: null,
      actionError: null,
      actionDelay: 0,
      sceneBaseline: null,
      beat: -1,
      beatRun: 0,
      narrate: false,
      setNarrate: (narrate) => set({ narrate }),
      watchRequest: 0,
      requestWatch: () => set((s) => ({ watchRequest: s.watchRequest + 1 })),
      mapClick: null,
      noteMapClick: (id, label) =>
        set((s) => ({ mapClick: { id, label, n: (s.mapClick?.n ?? 0) + 1 } })),
      runBeat: (index) => {
        const s = get(),
          section = currentSection(s.document);
        const beats = section?.beats ?? [];
        if (!section || !beats.length || !s.sceneBaseline) return;
        const target = Math.max(0, Math.min(index, beats.length - 1));
        const actions = section.teachingActions.filter(
          (a) => a.trigger !== "onClick",
        );
        const wanted = new Set(
          beats.slice(0, target + 1).flatMap((b) => b.actions),
        );
        const current = new Set(beats[target].actions);
        const last = actions.reduce(
          (end, a, i) => (wanted.has(a.id) ? i : end),
          -1,
        );
        let document = structuredClone(s.sceneBaseline);
        let checkpoint: string | null = null;
        try {
          for (const action of actions.slice(0, last + 1)) {
            const result = executeTeachingAction(document, action);
            document = result.document;
            if (current.has(action.id) && result.checkpoint)
              checkpoint = result.checkpoint;
          }
          set({
            document: validateTeachingDocument(document),
            actionCursor: last + 1,
            beat: target,
            beatRun: s.beatRun + 1,
            checkpoint,
            actionPlaying: false,
            actionError: null,
          });
        } catch (error) {
          set({
            beat: target,
            actionPlaying: false,
            actionError:
              error instanceof Error
                ? error.message
                : "This part of the scene could not be shown",
          });
        }
      },
      beginBranch: (title) => {
        const s = get();
        if (s.document.tour.current < 0 || !s.document.tour.steps.length)
          return;
        set({
          branches: [
            ...s.branches.slice(-2),
            {
              id: Date.now(),
              title: s.document.tour.steps[s.document.tour.current].title,
              document: structuredClone(s.document),
              frame: s.frame,
              runtime: s.mapRuntime ? structuredClone(s.mapRuntime) : null,
              fullView: s.fullView,
              collapsed: [...s.collapsed],
              cursor: s.actionCursor,
              baseline: s.sceneBaseline
                ? structuredClone(s.sceneBaseline)
                : null,
              checkpoint: s.checkpoint,
              answer: s.answer,
            },
          ],
          actionPlaying: false,
        });
      },
      returnFromBranch: () => {
        const s = get(),
          branch = s.branches.at(-1);
        if (!branch) return;
        const document = structuredClone(branch.document);
        if (branch.runtime)
          document.mapView = {
            targets: [],
            bounds: null,
            center: branch.runtime.center,
            zoom: branch.runtime.zoom,
            bearing: branch.runtime.bearing,
            pitch: branch.runtime.pitch,
            basemap:
              branch.runtime.basemap === "simple"
                ? "plain"
                : branch.runtime.basemap,
            scale: "auto",
            layers:
              document.mapView?.layers ??
              document.tour.steps[document.tour.current]?.layers ??
              null,
            year: availableMapYear(
              document.layers,
              branch.frame ?? branch.runtime.year,
            ),
            durationMs: 0,
          };
        document.focus = { ids: [], version: document.focus.version + 1 };
        set({
          document,
          branches: s.branches.slice(0, -1),
          frame: branch.frame,
          mapRuntime: branch.runtime,
          fullView: branch.fullView,
          collapsed: branch.collapsed,
          actionCursor: branch.cursor,
          actionPlaying: false,
          checkpoint: branch.checkpoint,
          actionError: null,
          sceneBaseline: branch.baseline ?? structuredClone(document),
          revision: s.revision + 1,
          answer: branch.answer,
        });
      },
      nextAction: () => {
        const s = get(),
          section = currentSection(s.document);
        if (!section) return;
        const actions = section.teachingActions.filter(
            (a) => a.trigger !== "onClick",
          ),
          action = actions[s.actionCursor];
        if (!action) {
          set({ actionPlaying: false, checkpoint: null });
          return;
        }
        try {
          const result = executeTeachingAction(s.document, action);
          validateTeachingDocument(result.document);
          set({
            document: result.document,
            actionCursor: s.actionCursor + 1,
            checkpoint: result.checkpoint,
            actionDelay: result.delay,
            actionError: null,
            ...(result.checkpoint ||
            (action.trigger === "onEnter" &&
              actions[s.actionCursor + 1]?.trigger === "onNext")
              ? { actionPlaying: false }
              : {}),
          });
        } catch (error) {
          set({
            actionPlaying: false,
            actionError:
              error instanceof Error
                ? error.message
                : "This action could not run",
          });
        }
      },
      previousAction: () => {
        const s = get(),
          section = currentSection(s.document);
        if (!section || !s.sceneBaseline) return;
        const cursor = Math.max(0, s.actionCursor - 1);
        let document = structuredClone(s.sceneBaseline);
        for (const action of section.teachingActions
          .filter((a) => a.trigger !== "onClick")
          .slice(0, cursor))
          document = executeTeachingAction(document, action).document;
        set({
          document: validateTeachingDocument(document),
          actionCursor: cursor,
          checkpoint: null,
          actionPlaying: false,
          actionError: null,
        });
      },
      playActions: (actionPlaying) => set({ actionPlaying, checkpoint: null }),
      skipActions: () => {
        const s = get(),
          section = currentSection(s.document);
        if (!section || !s.sceneBaseline) return;
        try {
          let document = structuredClone(s.sceneBaseline);
          const actions = section.teachingActions.filter(
            (a) => a.trigger !== "onClick",
          );
          for (const action of actions)
            document = executeTeachingAction(document, action).document;
          set({
            document: validateTeachingDocument(document),
            actionCursor: actions.length,
            actionPlaying: false,
            checkpoint: null,
            actionError: null,
          });
        } catch (error) {
          set({
            actionPlaying: false,
            actionError:
              error instanceof Error
                ? error.message
                : "This action could not run",
          });
        }
      },
      revision: 0,
      active: true,
      past: [],
      future: [],
      fullView: null,
      collapsed: [],
      depth: "deep",
      mapRuntime: null,
      setMapRuntime: (mapRuntime) =>
        set({
          mapRuntime: {
            ...mapRuntime,
            year: availableMapYear(get().document.layers, mapRuntime.year),
          },
        }),
      setDepth: (depth) => set({ depth }),
      frame: null,
      setFrame: (frame) => set({ frame }),
      toggleCategory: (key) =>
        get().apply([
          {
            type: "set_category_visibility",
            layer: key.slice(0, key.indexOf(":")),
            category: key.slice(key.indexOf(":") + 1),
            visible: get().document.categoryFilters.includes(key),
          },
        ]),
      hover: null,
      setHover: (hover) => {
        if (get().hover !== hover) set({ hover });
      },
      comparePick: null,
      setComparePick: (comparePick) => set({ comparePick }),
      answer: null,
      answerTask: (picked) => {
        const doc = get().document;
        const step = doc.tour.steps[doc.tour.current];
        if (!step?.task) return;
        set({
          answer: {
            step: step.id,
            picked,
            correct: step.task.answers.includes(picked),
          },
        });
      },
      question: null,
      setActive: (active) => {
        if (active !== get().active) set({ active });
      },
      setFullView: (fullView) => set({ fullView }),
      toggleCollapsed: (id) =>
        set((s) => ({
          collapsed: s.collapsed.includes(id)
            ? s.collapsed.filter((c) => c !== id)
            : [...s.collapsed, id],
        })),
      apply: (commands) => {
        const s = get();
        let document = reduceTeaching(s.document, commands);
        const entering =
          Array.isArray(commands) &&
          commands.some((c) => c.type === "go_to_step");
        let entry = {};
        if (entering && currentSection(document)) {
          document = validateTeachingDocument(
            applyScene(document, currentSection(document)!.scene),
          );
          entry = {
            actionCursor: 0,
            beat: -1,
            sceneBaseline: structuredClone(document),
            actionPlaying:
              !currentSection(document)!.beats?.length &&
              currentSection(document)!.teachingActions.filter(
                (a) => a.trigger !== "onClick",
              )[0]?.trigger === "onEnter",
            checkpoint: null,
            actionError: null,
            actionDelay: 0,
            answer: null,
          };
        }
        // Declared click actions run locally; feature inspection never needs GPT.
        if (
          !entering &&
          Array.isArray(commands) &&
          commands.some((c) => c.type === "select")
        ) {
          const section = currentSection(document),
            picked = document.selection.element;
          const rule = section?.interactions.find(
            (i) =>
              i.event === "featureClick" &&
              (!i.targetIds.length ||
                (!!picked && i.targetIds.includes(picked))),
          );
          if (picked && rule?.behavior === "runActions")
            for (const action of section!.teachingActions.filter(
              (a) =>
                a.trigger === "onClick" &&
                (!a.targetId || a.targetId === picked),
            ))
              document = executeTeachingAction(document, action).document;
        }
        if (JSON.stringify(document) === JSON.stringify(s.document)) return;
        if (Array.isArray(commands) && isViewOnly(commands)) {
          set({
            document,
            ...entry,
            ...(commands.some(
              (c) =>
                c.type === "go_to_step" ||
                (c.type === "set_map_view" && c.view?.year != null),
            )
              ? { frame: null }
              : {}),
          });
          return;
        }
        set({
          document,
          ...entry,
          revision: s.revision + 1,
          past: [...s.past.slice(-(HISTORY - 1)), s.document],
          future: [],
        });
      },
      applyAI: (commands, options) => {
        const s = get();
        let document = reduceTeaching(s.document, commands);
        let entry = {};
        if (
          Array.isArray(commands) &&
          commands.some(
            (c) => c.type === "set_tour" || c.type === "extend_tour",
          ) &&
          (document.tour.current !== s.document.tour.current ||
            JSON.stringify(document.tour.steps.map((t) => [t.id, t.text])) !==
              JSON.stringify(
                s.document.tour.steps.map((t) => [t.id, t.text]),
              ) ||
            JSON.stringify(document.intelligence?.tour) !==
              JSON.stringify(s.document.intelligence?.tour))
        ) {
          const tour = adaptLegacyTour(document);
          if (tour) {
            document.intelligence = {
              ...(document.intelligence ?? structuredClone(emptyIntelligence)),
              tour,
            };
            const section = currentSection(document);
            if (section)
              document = validateTeachingDocument(
                applyScene(document, section.scene),
              );
            entry = {
              actionCursor: 0,
              beat: -1,
              sceneBaseline: structuredClone(document),
              actionPlaying:
                !section?.beats?.length &&
                section?.teachingActions.filter(
                  (a) => a.trigger !== "onClick",
                )[0]?.trigger === "onEnter",
              checkpoint: null,
              actionError: null,
              actionDelay: 0,
            };
          }
        }
        // A later part of the same answer must not move a learner who is already touring.
        const reading = s.document.tour.steps[s.document.tour.current]?.id;
        if (options?.continuing && reading) {
          const index = document.tour.steps.findIndex(
            (step) => step.id === reading,
          );
          const before = s.document.intelligence?.tour?.sections.find(
            (x) => x.id === reading,
          );
          const after = document.intelligence?.tour?.sections.find(
            (x) => x.id === reading,
          );
          let kept = false;
          if (
            index >= 0 &&
            before &&
            after &&
            JSON.stringify(before) === JSON.stringify(after)
          ) {
            // Later scenes are arriving: the scene being watched keeps playing
            // exactly as it is; only its replay starting point gains the new objects.
            try {
              const baseline = validateTeachingDocument(
                applyScene(
                  { ...document, tour: { ...document.tour, current: index } },
                  after.scene,
                ),
              );
              const watching = s.document.tour.steps[s.document.tour.current];
              document = validateTeachingDocument({
                ...baseline,
                mapView: s.document.mapView,
                hidden: baseline.hidden.filter(
                  (id) =>
                    s.document.hidden.includes(id) ||
                    !s.document.layers.some((l) => l.id === id),
                ),
                categoryFilters: s.document.categoryFilters,
                selection: s.document.selection,
                focus: s.document.focus,
                intelligence: {
                  ...baseline.intelligence!,
                  effects: s.document.intelligence?.effects,
                  playback: s.document.intelligence?.playback,
                  filters: s.document.intelligence?.filters ?? [],
                  primary: s.document.intelligence?.primary ?? "map",
                },
                tour: {
                  ...baseline.tour,
                  steps: baseline.tour.steps.map((step) =>
                    step.id === reading ? watching : step,
                  ),
                },
              });
              entry = { sceneBaseline: baseline };
              kept = true;
            } catch {
              kept = false;
            }
          }
          if (!kept && index >= 0 && index !== document.tour.current)
            document = {
              ...document,
              tour: { ...document.tour, current: index },
            };
        }
        if (JSON.stringify(document) === JSON.stringify(s.document)) return;
        const panels = new Set(document.components.map((c) => c.id));
        const viewOnly = Array.isArray(commands) && isViewOnly(commands);
        set({
          document,
          ...entry,
          revision: viewOnly ? s.revision : s.revision + 1,
          ...(Array.isArray(commands) &&
          commands.some(
            (c) =>
              c.type === "go_to_step" ||
              (c.type === "set_map_view" && c.view?.year != null),
          )
            ? { frame: null }
            : {}),
          // An answer can arrive in parts as the AI builds it; together they are one undo step.
          past:
            options?.continuing || viewOnly
              ? s.past
              : [...s.past.slice(-(HISTORY - 1)), s.document],
          future: [],
          active: true,
          // Re-open panels the AI just wrote to.
          collapsed: s.collapsed.filter(
            (id) =>
              panels.has(id) &&
              JSON.stringify(document.components.find((c) => c.id === id)) ===
                JSON.stringify(s.document.components.find((c) => c.id === id)),
          ),
          fullView: null,
        });
      },
      clear: () => {
        const s = get();
        if (!s.document.layers.length && !s.document.components.length) return;
        set({
          document: reduceTeaching(s.document, [{ type: "clear_board" }]),
          revision: s.revision + 1,
          past: [...s.past.slice(-(HISTORY - 1)), s.document],
          future: [],
          fullView: null,
          branches: [],
          actionCursor: 0,
          sceneBaseline: null,
          actionPlaying: false,
          checkpoint: null,
        });
      },
      ask: (text) =>
        set((s) => ({
          question: { id: (s.question?.id ?? 0) + 1, text },
          active: true,
        })),
      takeQuestion: (id) => {
        if (get().question?.id === id) set({ question: null });
      },
      undo: () => {
        const s = get();
        if (s.past.length)
          set({
            document: s.past.at(-1)!,
            past: s.past.slice(0, -1),
            future: [s.document, ...s.future].slice(0, HISTORY),
            revision: s.revision + 1,
          });
      },
      redo: () => {
        const s = get();
        if (s.future.length)
          set({
            document: s.future[0],
            future: s.future.slice(1),
            past: [...s.past, s.document].slice(-HISTORY),
            revision: s.revision + 1,
          });
      },
    }),
    {
      // v2: map-first lessons. Boards from the earlier free-form canvas are not migrated.
      name: "civic-learning-v2",
      version: 2,
      partialize: (s) => ({
        document: s.document,
        active: s.active,
        collapsed: s.collapsed,
        depth: s.depth,
        branches: s.branches,
      }),
      merge: (saved, current) => {
        try {
          const value = saved as {
            document: unknown;
            active: boolean;
            collapsed?: string[];
            depth?: Depth;
            branches?: Branch[];
          };
          return {
            ...current,
            document: validateTeachingDocument(value.document),
            active: value.active !== false,
            collapsed: Array.isArray(value.collapsed) ? value.collapsed : [],
            branches: (Array.isArray(value.branches)
              ? value.branches.slice(-3)
              : []
            ).flatMap((branch) => {
              try {
                return [
                  {
                    ...branch,
                    document: validateTeachingDocument(branch.document),
                    baseline: branch.baseline
                      ? validateTeachingDocument(branch.baseline)
                      : null,
                  },
                ];
              } catch {
                return [];
              }
            }),
            depth: "deep",
          };
        } catch {
          return current;
        }
      },
    },
  ),
);
