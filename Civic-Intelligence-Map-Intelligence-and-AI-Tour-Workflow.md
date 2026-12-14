# Civic Intelligence — Map Intelligence, Object/Tool Catalogue & AI Tour Workflow

> **Implementation specification for Codex**  
> **Core idea:** GPT is the teacher; an interactive 2D map and canvas are the chalkboard. The application supplies reusable map objects, spatial operations, and a tour player. GPT uses its built-in web search where needed and orchestrates the visuals through validated tools.

## 1. Product scope and principles

Civic Intelligence helps users understand any country and its geography, economy, government, laws, infrastructure, industries, institutions, and interconnected systems. Do **not** build subject-specific knowledge-domain modules. Instead, GPT researches the requested question, organizes an explanation, selects appropriate visualizations, and produces a guided interactive tour.

- Keep the existing workflow of **full explanations divided into sections**, but plan the visual presentation together with the explanation.
- Each section must have a **learning objective, explanation, map scene, teaching actions, and interaction rules**.
- The frontend executes section scenes locally without calling GPT for every step, click, camera movement, or animation frame.
- Use the OpenAI API's built-in web search. Do not add a custom research agent, reusable research cache, 3D rendering, or predefined knowledge domains.
- All factual map features, locations, statistics, and network connections require evidence and valid data. Distinguish illustrative graphics from verified geography.
- The map is the default spatial teaching surface, but a diagram or chart may become the primary view when that better explains a concept.

## 2. Six map intelligence systems

1. **Geographic navigation:** Find and focus places; drill down and up administrative hierarchies; manage camera and level of detail.
2. **Spatial composition:** Create and manipulate map features, thematic overlays, markers, styles, legends, labels, and interaction behavior.
3. **Spatial relationships and networks:** Represent physical routes and conceptual links, explore connectivity, trace paths and dependencies.
4. **Spatial analysis:** Answer geographical questions with actual calculations: containment, proximity, intersections, aggregation, routing, and coverage.
5. **Time and comparison:** Compare regions and periods, calculate change, display synchronized maps and temporal animations.
6. **Map teaching:** Spotlight, annotate, progressively reveal, sequence visual actions, and support exploration branches.

The sections below specify the object and tool types for systems 1–5 (corresponding to the earlier numbered sections 2–6), followed by map-teaching objects and tools.

---

## 3. Geographic navigation and exploration

**Goal:** GPT navigates any country and its geographical subdivisions as naturally as a teacher pointing to a wall map.

### Object types

| Object | Meaning |
|---|---|
| `World` | Global geographical scope |
| `Country` | Country geometry and metadata |
| `AdminRegion` | Province, state, district, municipality, etc. |
| `Locality` | City, town, village, settlement |
| `GeographicFeature` | River, mountain, lake, desert, island, etc. |
| `Place` | Named location or point of interest |
| `Viewport` | Map center, zoom, bearing, pitch |
| `CameraBookmark` | Saved camera and geographical focus |
| `MapStyle` | Political, street, satellite, terrain, minimal |
| `GeographicExtent` | Bounds or area to fit |
| `Selection` | Selected geographic entities |

### Tool types

| Tool | Behavior |
|---|---|
| `map.focusPlace` | Resolve and focus a named place |
| `map.flyTo` | Animate camera transition |
| `map.fitBounds` | Fit a geographical extent |
| `map.zoomTo` | Change zoom |
| `map.panTo` | Move center |
| `map.rotateTo` | Change bearing |
| `map.setPitch` | Change pitch (still a 2D map renderer; no 3D models) |
| `map.setStyle` | Change basemap |
| `map.selectPlace` | Select a place |
| `map.highlightBoundary` | Outline a region |
| `map.drillDown` | Navigate to a smaller geographical division |
| `map.drillUp` | Return to a larger division |
| `map.setDetailLevel` | Set semantic detail and density |
| `map.saveView` | Store camera bookmark |
| `map.restoreView` | Restore bookmark |
| `map.getViewport` | Read current camera state |
| `map.getVisibleFeatures` | Inspect visible map features |

**Example:** Focus South Africa → show nine provinces → highlight North West → drill into Rustenburg Local Municipality.

## 4. Spatial composition and map objects

**Goal:** Construct any thematic map using general-purpose geometry and visual objects, not subject-specific hardcoded layers.

### Object types

| Object | Meaning |
|---|---|
| `Point`, `MultiPoint` | One or multiple coordinates |
| `LineString`, `MultiLineString` | Geographical line(s) |
| `Polygon`, `MultiPolygon` | Geographical area(s) |
| `GeometryCollection` | Mixed geometries |
| `Feature`, `FeatureCollection` | Geometry plus attributes, or collection thereof |
| `Marker`, `MarkerCluster` | Individual or clustered symbols |
| `BubbleMarker` | Proportional symbol |
| `MapLabel` | Label anchored to map feature |
| `MapLayer`, `LayerGroup` | Rendered collection and grouping |
| `ChoroplethLayer` | Regions colored by statistical values |
| `HeatmapLayer` | Spatial density visualization |
| `RasterLayer` | Image or gridded geographic data |
| `DotDensityLayer` | Distribution dots; mark estimates as such |
| `FlowLayer` | Directional movements between locations |
| `NetworkLayer` | Geographic network lines and nodes |
| `ContourLayer` | Lines of equal measured or modeled value |
| `AnnotationLayer` | Teaching marks and callouts |
| `Legend`, `Tooltip`, `Popup` | Key, hover info, detail display |

### Tool types

| Tool | Behavior |
|---|---|
| `map.addFeature` / `map.updateFeature` / `map.removeFeature` | CRUD on geographical features |
| `map.addLayer` / `map.updateLayer` / `map.removeLayer` | CRUD on layers |
| `map.groupLayers` / `map.reorderLayers` | Organize layer hierarchy |
| `map.setLayerVisibility` / `map.setLayerOpacity` | Control visibility and transparency |
| `map.setLayerStyle` | Control symbols, colors, widths, patterns |
| `map.filterLayer` | Filter by supported attributes |
| `map.highlightFeatures` / `map.isolateFeatures` | Emphasize or isolate selected objects |
| `map.clusterMarkers` | Cluster points |
| `map.createChoropleth` | Create region-value map |
| `map.createHeatmap` | Create density map |
| `map.createBubbleMap` | Scale symbols by value |
| `map.createDotDensity` | Render distribution dots |
| `map.createFlowMap` | Render directional flows |
| `map.addLabels` / `map.addLegend` | Create map labels and legend |
| `map.bindPopup` | Attach inspected details |
| `map.joinData` | Join attributes to mapped features by verified keys |
| `map.setFeatureInteraction` | Set hover/click/selection behavior |

**Example:** Display verified mine locations as colored markers, provincial production as a choropleth, railway geometry as lines, and export ports as icons.

## 5. Spatial relationships and networks

**Goal:** Explain how locations, infrastructure, organizations, and systems connect geographically.

### Object types

| Object | Meaning |
|---|---|
| `NetworkNode`, `NetworkEdge`, `NetworkGraph` | Graph primitives |
| `PhysicalRoute` | Verified path with actual geographic geometry |
| `SchematicLink` | Conceptual or illustrative link, not a verified physical route |
| `DirectedLink`, `BidirectionalLink` | Directional relationship |
| `Flow`, `FlowVolume` | Movement and optional measured quantity |
| `TransportNetwork`, `UtilityNetwork` | Roads, rail, pipelines, power, water, etc. |
| `DependencyGraph`, `SupplyChain`, `TradeConnection` | Conceptual or evidenced connections |
| `NetworkPath`, `NetworkSegment`, `NetworkJunction` | Paths and network components |
| `NetworkCluster` | Connected or grouped nodes |
| `ServiceArea` | Area served by a system, based on suitable data |
| `OriginDestinationPair` | Start and end locations |

### Tool types

| Tool | Behavior |
|---|---|
| `network.create` | Create a network visualization |
| `network.addNode` / `network.addEdge` | Add nodes and connections |
| `network.removeNode` / `network.removeEdge` | Remove network elements |
| `network.drawRoute` | Render verified route geometry |
| `network.drawSchematicLink` | Render labeled conceptual link |
| `network.highlightPath` | Emphasize path |
| `network.findPath` / `network.shortestPath` | Compute path using a valid network |
| `network.traceUpstream` / `network.traceDownstream` | Follow directed connectivity |
| `network.findConnected` / `network.findDisconnected` | Inspect connected components |
| `network.expandNode` / `network.collapseNode` | Reveal/hide adjacent graph |
| `network.filterConnections` | Filter by connection type |
| `network.showDirection` / `network.animateFlow` | Visualize direction or movement |
| `network.scaleByVolume` | Style width using known quantitative flow |
| `network.comparePaths` | Compare valid paths |
| `network.inspectConnection` | Inspect attributes and source evidence |

**Guardrail:** Never draw a conceptual straight line and label it as a real railway, pipeline, electrical feeder, or shipment route. A physical trace requires actual geometry and valid topology.

## 6. Spatial analysis

**Goal:** Enable GPT to ask the map geographical questions and get computed results, rather than making up measurements.

### Object types

| Object | Meaning |
|---|---|
| `SpatialQuery`, `QueryResult` | Query specification and results |
| `BufferZone` | Distance-based buffer |
| `DistanceMeasurement`, `AreaMeasurement` | Measured distance and area |
| `IntersectionResult`, `ContainmentResult` | Spatial predicate outputs |
| `NearestNeighborResult` | Nearest feature(s) |
| `SpatialCluster`, `DensitySurface` | Concentration results |
| `SpatialGrid`, `HexGrid` | Spatial aggregation grids |
| `AggregationResult`, `SpatialJoinResult` | Geographic summaries and joins |
| `RouteResult`, `Isochrone` | Route and reachable area |
| `CatchmentArea`, `CoverageArea`, `OverlapResult` | Service and overlap analyses |
| `TerrainProfile` | Elevation along a path |
| `AnalysisResultLayer` | Renderable result of a calculation |

### Tool types

| Tool | Behavior |
|---|---|
| `geo.within`, `geo.contains` | Test containment |
| `geo.intersects`, `geo.overlaps` | Test intersection/overlap |
| `geo.nearest`, `geo.withinDistance` | Nearest and proximity queries |
| `geo.measureDistance`, `geo.measureArea` | Measure distance/area |
| `geo.createBuffer` | Create distance buffer |
| `geo.union`, `geo.difference`, `geo.clip` | Geometry operations |
| `geo.spatialJoin` | Join by location |
| `geo.aggregateByRegion` | Summarize statistics within boundaries |
| `geo.cluster`, `geo.calculateDensity` | Group or estimate concentration |
| `geo.createGrid` | Square/hex grid creation |
| `geo.calculateRoute`, `geo.calculateIsochrone` | Network routing and travel-time areas |
| `geo.calculateCoverage`, `geo.findGaps` | Service coverage and gaps |
| `geo.compareRegions` | Compare spatial statistics |
| `geo.elevationProfile` | Compute terrain profile |

**Implementation:** Use Turf.js for common vector operations; add a suitable routing/network service for routes and isochrones, and raster/terrain processing only when corresponding datasets and engines exist. A distance ring is **not** a travel-time service area. Return units, assumptions, data coverage, and sources with results.

## 7. Time, comparison and geographic transformation

**Goal:** Explain how countries, regions, and systems differ or change over time.

### Object types

| Object | Meaning |
|---|---|
| `TimePoint`, `TimeRange`, `TimeSeries` | Time references and observations |
| `TemporalLayer`, `HistoricalBoundary` | Time-indexed geographic data |
| `Snapshot` | Saved map state at a point in time |
| `ComparisonMap`, `SplitMap`, `SwipeComparison` | Comparative views |
| `DifferenceLayer`, `ChangeMap`, `ChangeVector` | Spatial changes |
| `Transition`, `TimeSlider`, `PlaybackSequence` | Time interactions |
| `RegionComparison`, `RankingMap` | Geographic comparisons |
| `ScenarioLayer` | Explicitly hypothetical outcome |
| `ComparisonLegend` | Shared scale and labeling |

### Tool types

| Tool | Behavior |
|---|---|
| `time.setDate`, `time.setRange` | Select time |
| `time.createSlider` | Add temporal control |
| `time.play`, `time.pause`, `time.setSpeed` | Control playback |
| `time.createSnapshot` | Capture dated map state |
| `compare.createSplitView`, `compare.createSwipeView` | Compare map views |
| `compare.syncCameras`, `compare.syncSelections` | Link maps |
| `compare.createDifferenceMap`, `compare.calculateChange` | Calculate/show change |
| `compare.highlightChanges` | Emphasize changes |
| `compare.rankRegions`, `compare.compareEntities` | Rank or compare places |
| `compare.compareTimePeriods` | Compare periods |
| `compare.animateTransition` | Animate state change |
| `compare.setBaseline` | Define reference period/data |
| `compare.normalizeValues` | Apply specified normalization |
| `compare.showScenario` | Display labeled hypothetical data |

**Guardrails:** Preserve dates, units, definitions, and source coverage. Use period-appropriate boundaries where available. Do not fabricate intermediate years or present a scenario as observed history.

## 8. Map teaching tools and objects

**Goal:** Give GPT teacher-like control over what the learner notices and how a concept unfolds.

### Object types

| Object | Meaning |
|---|---|
| `TeachingAnnotation` | Arrow, circle, label, bracket, underline, cross |
| `Spotlight` | Emphasized region/feature with dimmed surroundings |
| `FocusTarget` | Feature or area receiving attention |
| `RevealGroup` | Features disclosed together or progressively |
| `TeachingStep` | Explanation plus visual actions |
| `InteractionCheckpoint` | Pause for learner exploration/question |
| `ExplorationBranch` | Temporary detour from main tour |
| `SceneBookmark` | State to restore after detour |

### Tool types

| Tool | Behavior |
|---|---|
| `map.teach.annotate` | Add a visual teaching mark |
| `map.teach.spotlight` | Dim unrelated geography |
| `map.teach.focus` | Focus attention and camera |
| `map.teach.reveal` | Progressively show layers/features |
| `map.teach.highlight` | Emphasize target |
| `map.teach.clearTemporary` | Remove transient marks |
| `map.teach.presentSteps` | Play validated teaching sequence |
| `map.teach.pauseAtCheckpoint` | Wait for learner interaction |
| `map.teach.saveScene` / `map.teach.restoreScene` | Save and restore presentation state |

---

## 9. End-to-end AI explanation and tour workflow

### Existing workflow

`User question → GPT web search → Full explanation → Sections → UI renders corresponding map`

### Recommended workflow

`User question → Understand intent → GPT web search → Teaching + visual plan → Resolve/validate map data → Generate full explanations and section scenes → Tour player → Interactive exploration and follow-ups`

The difference is that the AI **plans the narrative and the map together**, rather than writing prose first and attaching an arbitrary map afterward.

### Stage 1 — Interpret the question

Determine the requested subject, geographic scope, teaching objective, expected depth, and useful visualization techniques. Do not force the question into a predefined knowledge-domain taxonomy.

### Stage 2 — Research and gather evidence

Use GPT's built-in web search as needed. Extract:

- **Explanatory knowledge:** Facts, systems, causes, processes, institutions, relationships, figures, and sources.
- **Visualizable knowledge:** Resolved places, coordinates, boundaries, geometries, feature properties, statistics, time observations, and network links.
- **Evidence and uncertainty:** Source links, observation dates, known gaps, and whether a relationship is physical, conceptual, estimated, or illustrative.

Research results are not automatically map-ready. Resolve named places, validate coordinates and statistical joins, and confirm that requested map operations have suitable data. Store only the **active tour's working datasets** as needed; do not build a reusable research-cache pipeline.

### Stage 3 — Joint teaching and visual planning

Before writing the final section text, determine the explanation sequence and the most appropriate visuals. Each section has:

1. **Learning objective:** What the learner should understand.
2. **Explanation:** The factual narrative and citations.
3. **Map scene:** Desired camera, layers, features, styling, and selections.
4. **Teaching actions:** Highlights, reveals, annotations, comparisons, camera moves.
5. **Interactions:** What the learner can click, filter, select, or explore.

New AI tours have a minimum of **10 meaningful sections**. Quick uses 10 concise sections; Standard uses 10–12; Auto and In-depth may expand to 60 when useful. Direct viewing commands and conversational clarifications do not need a new tour. Each section must teach a distinct idea with appropriate evidence and display controls; repeating a static view or splitting one sentence into several steps does not satisfy the minimum. If a topic is nonspatial, use a diagram/chart with the map as secondary context instead of forcing everything onto geography.

### Stage 4 — Prepare shared map objects

Create an active-session registry of geographic features, source references, statistical datasets, and network data. Assign stable IDs. Sections reference these objects by ID; do not duplicate full GeoJSON geometry across every scene. Validate all referenced IDs, units, geometry types, feature properties, and layer styles before the tour starts.

### Stage 5 — Generate the tour

Produce the **complete explanation divided into sections**, with each section also containing a declarative scene, optional sequential teaching actions, and user interactions. GPT should request high-level intentions; the application handles low-level rendering and animation.

### Stage 6 — Tour player executes locally

For each section:

1. Show the section title, explanation, and sources.
2. Apply its declarative map scene.
3. Perform teaching actions in order, or allow manual stepping.
4. Permit user pan, zoom, selection, and supported filters.
5. Advance to next/previous section without re-running GPT.

### Stage 7 — User exploration and follow-ups

Normal map actions (pan, zoom, select, hover, toggle) should execute locally. A new explanatory question invokes GPT with compact context: current section, selected feature IDs, camera scope, visible layers, filters, and recent conversation.

For a follow-up, save a **scene bookmark**, create a temporary **exploration branch**, apply additional map actions, answer the question, and offer a return to the original section. Preserve existing useful map objects; avoid clearing and rebuilding the entire tour.

---

## 10. Three levels of section visual control

### A. Scene setup — initial map state

Specify camera, geographical scope, active layers, feature styling, legends, selected/highlighted objects, and any secondary visual components. This state must be reproducible when revisiting a section.

### B. Teaching actions — guided progression

Ordered, validated actions such as `highlight region → zoom to city → reveal facilities → draw annotation → show explanatory callout`. These should be interruptible, reversible, and optionally controlled by next/back buttons.

### C. User exploration — local interaction

Allow selection, feature inspection, filters, layer toggles, zoom, and comparison controls without GPT calls for ordinary UI events. Send only meaningful context when the user requests additional explanation.

---

## 11. Example: South Africa mining industry tour

**Illustrative lesson structure; actual features and statistics must be sourced and verified.**

| Section | Objective | Map scene | Teaching actions | Learner interactions |
|---|---|---|---|---|
| 1. Where mining occurs | Understand national distribution | South Africa boundaries, verified mineral-producing areas | Focus country, outline regions, reveal categories | Select region |
| 2. Mines and minerals | Explore operations and products | Regional camera, mine markers categorized by mineral/operator | Drill down, reveal markers, highlight a selected cluster | Click mine, filter mineral |
| 3. Transport and infrastructure | Understand geographic connections | Mine locations, actual roads/railways/ports where available | Highlight verified routes; distinguish schematic links | Select corridor, inspect connection |
| 4. Economic contribution | Understand regional/national impacts | Choropleth or bubbles with dated, sourced figures | Compare regions, display legend, highlight differences | Select regions, switch measure/year |

Each section can use different map tool groups while maintaining the same overall teaching context.

---

## 12. Declarative data contracts (illustrative TypeScript)

Use Zod or Pydantic validation. Keep API contracts versioned. The following is a **simplified model**, not a complete implementation schema.

```ts
// Registry objects are active-session working data, not a research cache.
type DataRef = string;
type SourceRef = { url: string; title?: string; accessedAt?: string };

type MapScene = {
  id: string;
  camera?: {
    target?: { placeId?: string; bounds?: [number, number, number, number] };
    transition?: "instant" | "smooth";
  };
  layers: Array<{
    id: string;
    kind: "boundary" | "symbol" | "line" | "polygon" |
          "choropleth" | "heatmap" | "raster" | "flow" | "annotation";
    dataRef?: DataRef;
    visible: boolean;
    style?: Record<string, unknown>; // validate per kind
    filters?: Record<string, unknown>; // validate per operation
  }>;
  selectedFeatureIds?: string[];
  annotations?: Array<{ id: string; kind: string; targetId?: string; text?: string }>;
};

type TeachingAction = {
  id: string;
  operation: string; // allowlisted operation, validated payload
  args: Record<string, unknown>;
  trigger: "onEnter" | "onNext" | "onClick";
};

type TourSection = {
  id: string;
  title: string;
  objective: string;
  explanation: string;
  sourceRefs: SourceRef[];
  scene: MapScene;
  teachingActions: TeachingAction[];
  interactions: Array<{
    event: "featureClick" | "filterChange" | "mapClick";
    behavior: "inspectFeature" | "highlight" | "filter" | "openDetails";
  }>;
};

type Tour = {
  id: string;
  title: string;
  sections: TourSection[];
  dataRegistry: Record<DataRef, unknown>; // validated by dataset type
};
```

### Example section payload

```json
{
  "id": "mining-section-1",
  "title": "Where mining takes place",
  "objective": "Understand the geographical distribution of mining",
  "explanation": "South Africa has several major mineral-producing areas.",
  "sourceRefs": [],
  "scene": {
    "id": "mining-national-overview",
    "camera": { "target": { "placeId": "ZA" }, "transition": "smooth" },
    "layers": [
      { "id": "provinces", "kind": "boundary", "dataRef": "za-province-geometry", "visible": true },
      { "id": "mineral-regions", "kind": "polygon", "dataRef": "verified-mineral-regions", "visible": true }
    ]
  },
  "teachingActions": [
    { "id": "reveal-mining", "operation": "map.teach.reveal", "args": { "layerIds": ["mineral-regions"] }, "trigger": "onNext" }
  ],
  "interactions": [
    { "event": "featureClick", "behavior": "inspectFeature" }
  ]
}
```

**The example registry IDs are placeholders, not real datasets.** The application must resolve them before execution. Empty `sourceRefs` are acceptable only for unsourced illustrative content that is explicitly labeled as such; factual production tours should include citations.

---

## 13. AI tool interface design

Do **not** expose every low-level operation as an independent GPT function. Expose compact, typed tool groups with an `operation` discriminator and validated arguments:

| GPT-facing tool group | Internal operations |
|---|---|
| `map.navigate` | Place resolution, focus, camera, drill-down/up, style |
| `map.compose` | Features, layers, styles, thematic rendering, filters |
| `network.operate` | Nodes, edges, paths, traces, flow visualization |
| `geo.analyze` | Proximity, geometry, aggregation, routing, coverage |
| `map.compare` | Time, split/swipe maps, change calculations |
| `map.teach` | Annotation, spotlight, progressive reveal, scene bookmarks |
| `map.inspectState` | Read current camera, layers, selections, objects, filters, tour context |

A tool request should return a structured success/error result, object IDs, and relevant computed results. The model must not directly execute JavaScript or inject arbitrary map styles or expressions. Enforce allowlists, schema validation, resource limits, and data provenance checks.

### AI orchestration sequence

```text
User question
    ↓
GPT interprets learning objective and geographical scope
    ↓
GPT built-in web search (when needed)
    ↓
Research facts + candidate geographical data
    ↓
Validate/resolved features, sources, units, and topology
    ↓
Joint explanation and visualization planning
    ↓
Tour { sections, scenes, actions, interactions, dataRefs }
    ↓
Tour player loads section and applies scene
    ↓
Teaching actions progress; user explores locally
    ↓
Follow-up? → inspect current state → GPT → temporary branch → restore
```

---

## 14. Rendering and execution architecture

```text
civic-intelligence/
├── ai/
│   ├── openai-responses-integration/
│   ├── tour-planner/
│   ├── tool-schemas/
│   └── action-validation/
├── map-intelligence/
│   ├── registry/             # stable feature/layer/data IDs
│   ├── navigation/           # place resolution, camera, semantic zoom
│   ├── composition/          # layers, geometry, styles, legends
│   ├── networks/             # verified routes, conceptual links, graph ops
│   ├── spatial-analysis/     # geometry, aggregation, routing adapters
│   ├── temporal/             # comparison, dated layers, playback
│   ├── teaching/             # annotations, highlights, progressive reveal
│   └── state-inspection/     # compact model-facing state
├── tours/
│   ├── tour-schema/
│   ├── scene-renderer/
│   ├── action-player/
│   ├── exploration-branches/
│   └── history-and-restore/
└── ui/
    ├── maplibre-map/
    ├── diagrams-and-charts/
    ├── explanation-panel/
    └── section-navigation/
```

**Recommended stack:** MapLibre GL JS for map rendering; Turf.js for common vector analysis; React Flow for flowcharts/hierarchies; Cytoscape for relationships; ECharts for statistics; Zustand for shared state; Next.js/TypeScript frontend; FastAPI backend; OpenAI Responses API for GPT reasoning, web search, and structured tool calls. Add routing or raster engines only when an actual requested operation requires them.

### State rules

- Keep stable IDs for geographical entities across sections, layers, charts, and diagrams.
- Store the current section, scene, camera, selections, filters, and active annotations.
- On section entry, apply a deterministic scene transition. On section revisit, restore a predictable state.
- Preserve a separate **tour baseline** and **temporary exploration branch** state.
- Avoid GPT calls on continuous pointer/zoom events.
- Handle failed actions without destroying the current map.
- Support next, previous, pause, resume, skip, and return-from-branch.

---

## 15. Safety, reliability, and evidence

- Never invent coordinates, network geometries, boundaries, historical values, or numerical measurements.
- Mark conceptual links, approximate locations, synthetic illustrations, and scenarios explicitly.
- Do not equate geographic proximity with operational dependency.
- Never claim travel time from a simple circular buffer.
- Keep units, years, geographic definitions, and sources attached to statistical layers.
- Reject invalid GeoJSON, unsupported styles, oversized datasets, and invalid tool arguments safely.
- Clearly distinguish observed data, estimates, computed results, and hypothetical scenarios.
- Cite source evidence in section text and, where useful, map feature popups.

---

## 16. Implementation priorities

### P0 — Make existing tours scene-driven

1. Introduce `Tour`, `TourSection`, `MapScene`, and `TeachingAction` schemas.
2. Build stable map object and data registries.
3. Build a deterministic tour player that applies a scene per section.
4. Integrate `map.inspectState` and typed action validation.
5. Keep section transitions local, without fresh GPT calls.

### P1 — Improve AI map control

1. Implement complete navigation and layer composition operations.
2. Add progressive reveal, spotlight, annotations, and teaching bookmarks.
3. Link selections across map, charts, diagrams, and explanations.
4. Add local feature inspection and temporary exploration branches.

### P2 — Add grounded geographical intelligence

1. Add geometry predicates, measurements, spatial joins, and aggregation.
2. Add network tracing only for supported datasets with actual topology.
3. Add time-based comparison and valid change calculations.
4. Add routing/isochrones only with suitable data and engines.

## 17. Acceptance scenarios

1. **Geography:** “Explain South Africa's provinces.” GPT produces a tour with national overview, provincial boundaries, regional drill-down, and clickable regions.
2. **Industry:** “Explain platinum mining around Rustenburg.” GPT produces verified mine markers, selected geographic context, and sourced explanations; no invented mine locations.
3. **Infrastructure:** “How are mines connected to transport?” GPT distinguishes real route geometry from schematic relationships and explains data gaps.
4. **Statistics:** “Compare population change across provinces.” GPT creates comparable, dated thematic layers and a linked chart with sources.
5. **Analysis:** “Which settlements are within 20 km of a hospital?” A spatial tool computes the result from valid data; the map renders results and limitations.
6. **Tour branching:** User clicks a facility during section 3, asks a follow-up, receives a focused temporary explanation, and returns to the exact original section.
7. **Local playback:** Next/previous tour navigation changes map scenes without another GPT request.

## 18. Final instruction to Codex

**Build Civic Intelligence as an AI-directed, scene-based geographical teaching system.** Preserve the full-explanation-and-sections workflow, but make each section a self-contained teaching scene with learning objective, narrative, map state, visual actions, and user interactions. GPT plans the lesson and chooses validated tools; the frontend executes and renders the tour locally. Prioritize general-purpose map manipulation, geographical analysis, networks, time comparison, and teaching controls over subject-specific hardcoding. Do not add a custom research agent, research caching infrastructure, predefined knowledge-domain modules, or 3D.
