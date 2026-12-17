import { framingIds, type TeachingDocument } from "./teaching";
import type { Bounds } from "./map-geometry";

/** Changes to a scene's camera instructions matter even when IDs stay the same. */
export function lessonCameraKey(doc: TeachingDocument) {
  const step = doc.tour.steps[doc.tour.current];
  return JSON.stringify([
    doc.focus.version,
    step?.id,
    framingIds(doc),
    doc.mapView ?? [
      step?.scale,
      step?.view,
      step?.compare,
      step?.bearing,
      step?.durationMs,
    ],
  ]);
}

/** Room kept on the right while the overview map shows in the top-right corner
 * (146 px wide, 12 px from the edge), with space beside it for the labels and
 * cards of the places at the edge of the view. */
export const OVERVIEW_ROOM = 200;

/** Room above the reading panel for what hangs below a place's point: the lower
 * half of its bubble and its label. */
export const LABEL_ROOM = 48;

/** Keep what the scene is about clear of the reading panel, which reaches
 * `tourReach` px up from the bottom edge, with room for the bubbles and labels of
 * the places just above it, however tall the panel grows: a small subject the
 * learner can see beats a larger one behind the text. Only a screen too small
 * to leave 180 px above the panel puts part of the subject behind it. A part
 * with a headline figure keeps its subject below the figure, which sits across
 * the top. Close views also keep it clear of the overview map. */
export function lessonCameraPadding(
  width: number,
  height: number,
  tourReach: number,
  headline = false,
  overview = false,
) {
  const top = headline
    ? Math.min(140, height * 0.22)
    : Math.min(110, height * 0.18);
  return {
    top,
    bottom: Math.max(
      0,
      Math.min(tourReach + LABEL_ROOM, height - top - 180),
    ),
    left: width > 900 ? Math.min(290, width * 0.25) : 28,
    right: overview ? Math.min(OVERVIEW_ROOM, width / 4) : 28,
  };
}

/** Fit geometry at its real extent; only points need a minimum surrounding area.
 * A regional view of a point shows its surroundings (about 25 km); a local view
 * goes close to a mapped site (about 1 km around a point); a site view fills the
 * screen with one building or works (its mapped outline, or about 140 m). */
export function lessonCameraBounds(
  input: Bounds,
  scale: "auto" | "country" | "region" | "local" | "site" | "wide",
) {
  const bounds: Bounds = [...input];
  // A wide shot shows a site in its region: at least about 300 km across.
  const minSpan =
    scale === "site"
      ? 0.0013
      : scale === "local"
        ? 0.01
        : scale === "region"
          ? 0.25
          : scale === "wide"
            ? 3
            : 0.02;
  const maxZoom =
    scale === "site"
      ? 18
      : scale === "local"
        ? 15.5
        : scale === "region"
          ? 11.5
          : scale === "country"
            ? 11
            : scale === "wide"
              ? 8
              : 14;
  for (const [lo, hi] of [
    [0, 2],
    [1, 3],
  ] as const) {
    const missing = minSpan - (bounds[hi] - bounds[lo]);
    if (missing > 0) {
      bounds[lo] -= missing / 2;
      bounds[hi] += missing / 2;
    }
  }
  bounds[1] = Math.max(-85, bounds[1]);
  bounds[3] = Math.min(85, bounds[3]);
  bounds[0] = Math.max(-180, bounds[0]);
  bounds[2] = Math.min(180, bounds[2]);
  return { bounds, maxZoom };
}
