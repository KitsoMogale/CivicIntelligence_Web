# AI map tools: catalogue audit

Audited against the supplied **AI Map Tools Catalogue, 19 November 2026**.
The catalogue's early Have / Partly / New labels describe an older app. Its
final "all built" paragraph also omitted several detailed options. This file
records the implementation, including those options, rather than repeating
that claim.

## What was already built

The teacher now uses two authoring tools before creating a lesson:
`write_explanation` saves the complete researched script, and `plan_tour`
divides it into sections with learning goals and visual purposes. Only then
can `canvas_commands` create a new lesson. The server supplies the saved
narration to each section. Map viewing, restyling existing layers and adding
sourced asset facts remain immediate. See [the teaching workflow](ai-teaching-canvas.md#how-explanations-are-prepared).

| Catalogue area      | Working implementation before this audit                                                                                                                                                                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared styles       | Named colours and palettes, 45 place icons, basic label sizes/placement, ranks, hatching for areas, source/date footers, legends, click/hover details                                                                                                                        |
| Map drawing         | Seven area styles (heat, diverging, categories, highlight, outline, dots, bivariate), class breaks, value labels, proportional bubbles, hotspot heat, links/arcs/animated flows, retrieved real shapes, distance rings/corridors, seven card types including licensed photos |
| Time and comparison | Area frames with slider/Play, year per step, a two-layer/two-year swipe, pick-two-area comparison                                                                                                                                                                            |
| Teaching            | Chapters, Read more, key points, callouts, circles/arrows/labels/crosses/pulses, distance and true-size marks, spotlight, annotation reveal, map tasks, Go deeper, overview, locator inset                                                                                   |
| Views               | Detailed, terrain, satellite and plain backgrounds; scale/zoom, tilt, rotation; terrain relief                                                                                                                                                                               |
| Panels              | Hierarchy, process, relationships, ten chart types, timeline, tables, text, statistics, ranking, quotes, profiles, glossary, quizzes and map-linked hover/click                                                                                                              |
| Retrieval           | Web search, country reference, national World Bank figures, regional figures, named places, real shapes/routes, facilities and credited Wikimedia images                                                                                                                     |

## Gaps completed in this audit

| Catalogue requirement                        | Implementation                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Colour accessibility and contrast checks     | Eight-category colour set, blue/red default diverging ramp, named-colour contrast adjustment against the dark background; labels, icons, numeric values and hatching remain available as additional cues. No palette can guarantee perception for every learner.                                                      |
| Full label options                           | Shared size, weight, placement, halo, leader lines, minimum zoom, researched local/English names, and labels following real line geometry.                                                                                                                                                                            |
| Marker size and badges                       | Small/medium/large/value sizing, short number/letter badges, and distinct outer rings for approximate locations.                                                                                                                                                                                                      |
| Bubble colour by another measure             | A sourced second measure, independent of the first measure used for circle size.                                                                                                                                                                                                                                      |
| Line controls                                | Fixed or value-based width, no/end/both arrowheads; existing dash, curve and flow controls retained.                                                                                                                                                                                                                  |
| Shared border only                           | Area `borders` pairs draw overlapping boundary segments. Separate areas are never joined by a made-up border. Differently simplified source boundaries may have no shared segment.                                                                                                                                    |
| Fill, emphasis and order                     | Shared opacity, hatching, glow/pulse/outline and front copies of the selected layer's features. Reduced-motion preferences disable animation.                                                                                                                                                                         |
| Custom teaching polygons                     | Zones can form an illustrative convex envelope around verified anchors. It is explicitly distinguished from a surveyed boundary. Real park, lake, mining-area or other feature boundaries still come from shape lookup.                                                                                               |
| Hotspot controls                             | Per-layer radius, intensity and palette.                                                                                                                                                                                                                                                                              |
| Detailed population grids                    | Real WorldPop Global2 R2025A native raster cells at roughly 100 m or 1 km, selected-cell values, logarithmic colour scale, palette/opacity controls, bounded area imports and a pinned Nairobi example. Missing values remain distinct from zero. The AI uses `get_population_grid` and ordinary grid-layer commands. |
| Density controls                             | Explicit number represented by each dot, with matching legend. Dots represent distributions, not addresses.                                                                                                                                                                                                           |
| Number format and legend explanation         | Currency, percentages, compact values, rank, year and approximate markers; optional how-to-read line.                                                                                                                                                                                                                 |
| Layer visibility                             | Always, tour-only, initially off, and minimum/maximum zoom. Learner and AI layer controls still operate on the same lesson.                                                                                                                                                                                           |
| AI category filtering                        | `map_action` now accepts `set_category_visibility`; the learner's legend operates the same persisted filters.                                                                                                                                                                                                         |
| Free map text                                | Lightweight label notes, plus line labels and existing statistic/annotation labels.                                                                                                                                                                                                                                   |
| Additional pen marks                         | Underline a line/shared border, bracket an area, start-here pointer; optional pen texture for annotations.                                                                                                                                                                                                            |
| Draggable measurements and size comparisons  | Learners can drag handles or adjust them with arrow keys. Verified places and original geographic geometry stay fixed.                                                                                                                                                                                                |
| Time playback and timeline link              | Adjustable playback speed; a matching timeline event changes the map year. Map details use the chosen frame.                                                                                                                                                                                                          |
| Two to four comparison views                 | Split or small-map layouts with real boundaries, linked pan/zoom, selection, sources and numeric scales shared for comparable measures. Existing swipe remains available.                                                                                                                                             |
| Camera speed and view options                | Duration and bearing per step; direct view actions also control duration, background labels and buildings.                                                                                                                                                                                                            |
| Buildings and raised regions                 | Buildings use available vector footprints and reported heights, with an explicit unavailable state. Area extrusion uses a stated visual height scale, not terrain elevation.                                                                                                                                          |
| Layer reveal order                           | Explicit layer sequence before marks/callouts/cards.                                                                                                                                                                                                                                                                  |
| Final recap                                  | AI instructions and lesson review require three sourced takeaways and all lesson layers for standard/deep recaps. As with other reviewed AI output, generation is not guaranteed to comply on every request.                                                                                                          |
| Panel details                                | Explicit comparison panel; structured numeric values, units, year, trend and approximation on statistics/ranking rows. Rankings no longer compare compact number strings as though their units were equal. Chart points and Sankey nodes can link to the map on hover/click.                                          |
| Second-level boundaries outside South Africa | On-demand geoBoundaries gbOpen ADM2 import, stable IDs, pagination, bounded downloads, source/underlying licence, administrative names and reference year. Browser geometry is served through Next.js.                                                                                                                |
| Regional figures over time                   | `get_region_history` retrieves dated population, HDI or life-expectancy statements, returns frames, omits conflicting same-year observations, and leaves missing years empty.                                                                                                                                         |

## Data limits, not unfinished drawing tools

Local infrastructure is now available through `get_local_infrastructure`.
It retrieves bounded, paginated OpenStreetMap water, power, transport and oil/gas
features, including unnamed assets, native geometry and recorded attributes.
A South African water adapter uses the public DPME **DWA2011** inventory for
historical reservoirs, abstraction/treatment works, pump stations and bulk pipes.
Returned `dataRef` templates bulk-import features through ordinary map layers.

Click an imported asset for original fields, source date, retrieval date and
explicit material/diameter/last-maintenance gaps. `set_asset_evidence` adds dated,
researched facts with asset/scheme/area scope without replacing the original
record. Source checks do not prove every generated factual claim.
Inventories remain partial: crossings do not prove junctions or flow, historical
condition does not establish current operation, and a maintenance frequency,
map-edit date or commissioning notice is not an asset's last-maintenance date.

- Import support does not mean every country has a usable ADM2 release. The
  service reports unavailable countries/providers. ADM2 also means different
  things in different countries; it is not universally a municipality or ward.
- Kenya's checked geoBoundaries release contains **290 sub-counties**, with a
  reference year of **2020**. It is not labelled a live/current legal map.
- Dated regional history is often sparse or incomparable across boundary
  changes. A successful lookup can return one year or no useful sequence.
  It does not supply a regional GDP series where none was researched.
- Routes, facilities, building coverage and photos depend on their respective
  sources. A schematic line, distance envelope or illustrative polygon is
  labelled accordingly. Satellite imagery is not live.
- Source checks and schema validation cannot prove every factual claim. The
  app retains the evidence and dates so learners can check them.

## Verification — 20 November 2026

- Production build, including TypeScript and all 15 generated pages: passed.
- Affected JavaScript regression suites: **26 passed**.
- FastAPI and AI orchestration suites: **54 passed**.
- Browser scenarios: **7 passed**, with no page errors. These cover styles,
  draggable measurements, shared AI/learner filters, accessible chart links,
  timeline playback, four-map comparisons and local camera/building controls.
  The scenarios use clearly synthetic figures, real country shapes and mocked
  background tiles; they do not certify satellite or building coverage.
- A real request through Next.js → FastAPI → **gpt-6-luna** returned the requested
  `set_category_visibility` command successfully.
- The browser-facing boundary proxy returned Kenya's 290 published ADM2 shapes
  with their reference year and licence intact.

Useful prompts to try in the app:

- “Explain Kenya's GDP in depth. Use the map to explain economic activity and
  transport links, add a sector chart, and distinguish national figures from
  regional estimates.”
- “Keep this lesson. Focus on Mombasa, switch to satellite, and show verified
  port infrastructure.”
- “Show population changes for years with comparable regional data. Explain
  any missing years or boundary changes.”

## Where the implementation lives

- [Shared contract](../lib/teaching.ts), [style options](../lib/map-tool-options.ts)
  and [style application](../lib/lesson-layer-style.ts).
- [Main renderer](../components/LearnMap.tsx), [comparison views](../components/ComparisonMaps.tsx),
  [annotations](../lib/map-annotations.ts), [buildings](../lib/map-buildings.ts).
- [AI tools and instructions](../backend/teacher.py), [boundary imports](../backend/admin_boundaries.py),
  [regional history](../backend/region_history.py).
- [Regression checks](../tests/map-catalogue.test.ts), [API checks](../backend/test_map_catalogue.py)
  and [browser scenarios](../scripts/map-catalogue-browser-test.mjs).

## Source contracts checked

- [geoBoundaries API](https://www.geoboundaries.org/api.html) and
  [Kenya ADM2 metadata](https://www.geoboundaries.org/api/current/gbOpen/KEN/ADM2/).
- [MapLibre extrusion example](https://maplibre.org/maplibre-gl-js/docs/examples/fill-extrusion-rounded-corners/).
- [Wikidata query examples, including dated qualifiers](https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service/queries/examples).
- [OpenAI function calling and strict schemas](https://developers.openai.com/api/docs/guides/function-calling).
