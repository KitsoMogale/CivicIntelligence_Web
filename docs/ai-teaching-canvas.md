# Map lessons with the AI teacher

Civic Intelligence teaches how a country works like a narrated explainer video, with the map as the visual aid. Ask about any country or topic. The AI researches the question and writes a long explanation in chapters, divided into digestible parts. For each part it says what the map should show. A scene engine draws each part as soon as it arrives, and the browser plays the lesson paragraph by paragraph, without further AI calls.

## Map-first storyboard lessons (default)

New questions use the storyboard pipeline (`backend/storyboard.py`). The AI decides **what the learner should see and why**; the engine (`backend/patterns.py`) decides **how to draw it**. Every scene must show data or real geography. A scene that is only text or only a chart is refused and sent back to the AI with the reason.

1. **Data pack.** Before the AI starts, the learner's country gets its map-ready datasets: regional economy, population and density, the country beside its neighbours, biggest cities, power stations and airports. Each dataset has an ID, its top and bottom values, a total and the patterns it suits. For economic questions (GDP, trade, industry, mining, farming…), export partners and export products are fetched from UN Comtrade while the AI researches. The composing step waits up to 6 seconds for them.
2. **Research.** Up to eight rounds with web search, `get_dataset`, `find_places`, `find_shapes`, `find_facilities`, `find_images`, `get_local_infrastructure` (real pipes, reservoirs, pump stations, substations with their recorded attributes; each result becomes an assets dataset and a network dataset), `find_features` (real things of up to four kinds near a found place or line, in a box or across a country: reservoirs as water bodies, rivers, tunnels, pipelines, dams and works, power lines by voltage, substations, railways, mines, protected areas, services; each search becomes one dataset) and `extract_table`. The instructions give a research checklist (how the system began, every responsible body and its role, the physical system's key numbers, the money, how well it works, current problems and plans) and ask for at least 20 web searches. After each research round the AI is told how many web searches it has made so far and, below 20, how many more to make before it composes, and to find the places and lines its moving parts need. Models tend to stop at a stated minimum: asked for 10, a test lesson composed after three short rounds and cited about fifteen pages its research never opened. Areas such as a metro, a utility's service area or a catchment are fetched as outlines with `find_shapes`, not as points.
3. **Compose.** One `compose_lesson` call writes the whole lesson like a video script. It starts with the title, a 2–3 sentence reply and an **outline** (chapters, each with the titles of its parts). Then come the parts. Each part (a scene) has its chapter, a title, 3 paragraphs (4 when it needs them) and then the visual: a pattern, at most two datasets, focus, up to four drawings, an optional docked diagram (`panel`), sources and an optional question. Each paragraph has its text, an optional card, an optional figure (`number`), a map cue and targets, and up to three moves. The call streams. Each part is compiled, checked against the canvas contract and against the browser's own reference rules, then sent as soon as its JSON is complete. The first part plays while the rest are still being written, and the status line counts parts against the outline.
4. **Repair.** Scenes the engine could not draw go back to the AI once, with the reason. Only replacements for those scenes are accepted; a resent full lesson is not appended again. Repaired scenes return to the place they were written, also when several failed. A part with a docked diagram or a figure but no map data is not sent back: it holds the previous shot, like a `keep` part, and a warning records it.
5. **Critic.** Paused by default (`STORYBOARD_CRITIC` is `off`), since it added about two minutes to a lesson. With `auto` it runs for every lesson, since all lessons are in depth: the server renders the first 32 parts into a contact sheet (Pillow, four columns). The AI looks at that picture with the automatic checks, which flag crowded maps among other problems, and may replace up to six weak parts. When the checks find too little motion, it must turn that many parts into moving ones, in chapters where nothing moves yet. When they find too little drawing, it must add drawings or marks to that many parts, in the chapters named, drawing only what a paragraph describes. Repair and critic rounds may use 32,000 output tokens: reasoning counts towards the limit, and with the earlier 8,000 the replacement parts could be cut off mid-call, so nothing was replaced. The `keep` parts right after a replaced part are redrawn, so they hold the new shot. The critic starts only with at least 300 seconds of the time budget left, and a repair with at least 150 seconds.
6. **Finishing.** The lesson is complete as soon as the `compose_lesson` call is: the server stops reading that response instead of waiting for whatever the model does next. A call cut off by the response limit is not complete, so the server reads on to the end of the response; a lesson cut off that way keeps the parts already drawn and is not written again. OpenAI sends nothing while the model thinks, so the server waits up to 240 seconds for data (the website's connection to the teaching service allows 300). A repair or critic round that stalls or that OpenAI refuses is skipped and noted in the lesson's stats, and the lesson is still delivered. While nothing is ready to send, the teaching service sends a blank line every 20 seconds, which the website skips, so the connection stays open. If the connection to OpenAI drops, or OpenAI reports a server fault, before a round has drawn any part, that round is asked once more (with at least 420 seconds left); a drop after parts are drawn ends the lesson with those parts kept. The log records each round's longest silence, and for a failure the error type, the host and how long the stream had been silent.

| Pattern        | What the map does                                                               |
| -------------- | ------------------------------------------------------------------------------- |
| `establishing` | The country among its neighbours; the camera flies in from the region           |
| `distribution` | A regional dataset shaded; beats point out the top and bottom areas             |
| `concentration`| One place dominates: its share of the total as a headline, the leaders ringed   |
| `number`       | A headline figure, with the camera on the place it is about                     |
| `change`       | A dataset with years plays as a time-lapse, with a trend chart                  |
| `compare`      | Two datasets, or one dataset in two years, side by side with a swipe            |
| `contrast`     | Two regional figures in one bivariate colour                                    |
| `flows`        | Export partners as animated arcs, with the largest buyer's share                |
| `route`        | A real line from `find_shapes` or `find_features`, drawn progressively         |
| `value_chain`  | Places in order, with a token travelling between them                           |
| `zoom_in`      | A tilted satellite close-up of one physical site; a city or body gets a regional view |
| `places`       | Points such as cities, power stations or facilities, framed rather than the whole country |
| `network`      | Real pipes and facilities from `get_local_infrastructure`, or found lines with their works; mains traced |
| `keep`         | The previous part's map stays; only the paragraphs' emphasis and cards change   |

Each paragraph (beat) has a **cue** for the map: `overview`, `focus`, `top`, `bottom`, `number`, `change`, `flows`, `trace`, `travel`, `compare`, `zoom`, `label` or `pause`. The engine turns cues into teaching actions: camera moves, spotlights, highlights, rings and labels, headline figures, time-lapses, traced lines and journeys. Area targets become the map's boundary IDs. Ranking panels list every area a scene points at, including the bottom of the ranking.

**Drawings.** A part may add up to four drawings with the teacher's pen: a `line` or an `arrow` through 2–12 things the map can find, an `area` outlined through at least three, a `circle` around up to six places, distance `rings` around one, or a `band` either side of a line. A drawing is anchored on IDs (places, areas, found lines, and for a band a line drawn in the same part), never on coordinates. A point the map cannot find is dropped with a warning, and a drawing left with too few points is left out. Drawings have a label, a line style (solid, dashed or dotted) and a colour. The legend and their details say they are drawn to explain, not a mapped route or a surveyed boundary, so a label keeps only what the drawing shows: a disclaimer such as "(schematic)" or "; not a pipeline route" is removed. A drawing appears with the part, unless a paragraph shows or traces it: then it appears with that paragraph, and a band with its line. Places and lines that research found but the part's datasets do not hold are added to the map in small layers (at most 12 places and 6 lines a part), so drawings and moves can point at them. The AI is asked to draw or measure in at least a third of the parts and in every chapter, drawing each thing once and only what has a place, also in the chapters on responsibility and money (money passing from the national capital to the city, the area each body serves). A relationship between offices in one city belongs in a flow panel instead.

**Moves.** After its cue, each paragraph may make up to three moves:

| Moves | What the map does |
| ----- | ----------------- |
| `wide`, `medium`, `close`, `relief` | A shot. `close` tilts in (over satellite imagery for a physical site); `relief` tilts over the terrain base map in 3D. A paragraph with a shot drops its cue's own camera move |
| `show`, `trace`, `travel`, `spotlight` | Show a drawing or the places named; draw a drawn or found line from end to end; send a token through stops; dim everything else |
| `label`, `region`, `circle`, `arrow`, `measure`, `size`, `cross`, `pulse`, `underline`, `bracket`, `pointer` | Pen marks. `label` names a feature (by its own name unless the move gives text); `region` writes a region's name in spaced capitals across it, once per area in a lesson (a later one is left out with a warning); `measure` draws a distance line with its length; `size` lays an area's outline at its true size over another place |
| `within` | Counts the places on the part's map within a distance of a place or line, draws that zone and lights them up. With none inside, it is left out with a warning |
| `nearest` | Finds the closest of the part's places (or of those named) to a place or line, and measures the distance |
| `side_by_side` | Shows a `compare` part as two maps side by side |

A paragraph's cue does not repeat what its moves do: the same action, a second journey (one token travels at a time), or a cue's label for a feature the paragraph labels itself. The browser accepts at most 12 actions in a paragraph and 40 in a part. A paragraph's cue and moves stop at 8 actions, leaving room for its card, and moves leave room for the paragraphs after them; a move that does not fit is left out with a warning. Lines and outlines from `find_shapes` and the local networks take their kind's colour: water blue, oil and gas orange, power yellow, railways grey, roads amber, parks and forests green, mines brown.

**Explainer lessons.** There is no size switch. Every lesson has 4–7 chapters of 3–6 parts: 20–32 parts and about 4,000–6,000 words. It uses up to eight research rounds and high reasoning effort, with a limit of 1,300 seconds. Research stops 10 minutes before the limit so the longer script has time to be written (the website allows 1,400 seconds).

- **Paragraphs are the explanation.** Each part has 3 paragraphs (4 when it needs them) of 60–110 words: how it works, who is responsible, and the technical and financial facts with their years. Each paragraph adds something new (a fact, a cause, a consequence, an example or a comparison). A paragraph longer than the canvas allows (800 characters) is cut at a word and marked with an ellipsis, never mid-word. The depth is in the main flow, not behind Read more. Paragraphs never describe the map, and they teach the subject rather than the research: no talk of sources, disagreeing tables or what the data cannot show. A disputed or unpublished figure is said once, plainly, as part of the story.
- **One idea on the map at a time.** A part shows at most two datasets. Each later paragraph starts by clearing the previous one's labels, spotlight and card (`map.teach.clearTemporary`). Traced lines and journeys stay drawn.
- **Keep shots.** When the explanation stays on one subject, the AI uses pattern `keep`. The previous part's map stays, with this part's paragraphs, cues and cards. The AI is asked to use keep for at most a third of the parts and never more than two in a row; the checks flag a third keep in a row, and keeps in more than 40% of the parts.
- **Cards.** A paragraph may pin one card (an annotation of kind `note`, with title, text, figure and category) to a drawn feature, an area or a country. It shows only while that paragraph plays. A card whose point is near the top of the map hangs below the point, so the map controls never cover it. A card that would run off the side of the map, or under the overview map, slides sideways, and its pointer stays on the place. A journey's token drops its label when it arrives, so the label does not cover the card at the journey's end.
- **Figures.** A paragraph may carry one researched figure (value, unit and a label with its year). With the `number` cue it appears big over the map while that paragraph plays. A currency is written before the number (R18.1 billion, US$3.2 billion), also when the unit runs the scale into the currency ("Rbn" gives R8.6 bn, "Rm" R450 m), and a price keeps its cents (R7.80 per kL). A stat card with the same figure in that paragraph is left out.
- **Docked diagrams.** A part may dock a diagram beside the map for what the map cannot show. A `flow` of 2–8 steps shows a chain, such as who is responsible for what or where the money goes. A `bar` or `pie` chart compares 2–8 researched figures. Items anchored to a drawn feature or an area link to it on the map; other anchors are dropped. A chart with fewer than two usable figures is skipped with a warning. A `keep` part holds the diagram before it unless it brings its own.
- **Close-ups.** The tilted satellite close-up is only for physical sites: a dam, a works, a pipeline or an infrastructure asset. A point standing for a city, a municipality or an office gets the regional view instead. This covers the data pack's cities, and `find_places` results that are boundaries, settlements or offices. A regional view of a point shows about 25 km around it. A local view stops at zoom 15.5.
- **Reading panel.** The camera keeps what a part is about clear of the reading panel, however tall the panel grows: a smaller subject the learner can see is better than a larger one behind the text. It measures how far the panel reaches up from the bottom edge (the panel floats a little above it) and keeps 48 px more, room for the lower half of a place's bubble and its label. Only a screen too small to leave 180 px above the panel puts part of the subject behind it. In a part with a headline figure, it also keeps the subject below the figure. In a close view it keeps the subject 200 px clear of the right edge, where the overview map sits. A diagram panel that opens with a part narrows the map; the camera takes the new size before it moves, so the view is not left off-centre. Paragraphs already read shrink to one line; hover or keyboard focus shows them in full.
- **Chapter names.** Numbers in front of chapter names ("1. Sources", "Chapter 2: Money") are removed, because the contents list numbers the chapters itself.
- **City bubbles** show rank numbers only when a paragraph points out the largest or smallest (cue `top` or `bottom`).
- **Infrastructure labels.** Assets from `get_local_infrastructure` are drawn as icons without labels; an asset is named when a paragraph highlights it or the learner selects it. Unnamed assets are called by what they are ("Water tower"), not by their OpenStreetMap number.
- **Docked flows** show each step's short role under its name. A chain reads top to bottom in one column of wide boxes; on screens at least 760 px tall a docked flow gets a taller drawing area (480 px, or about half the screen height if that is less). A long chain continues in further columns only when that makes the boxes larger.
- **Sources.** A part's cited URLs count when research found them, in search results or as pages the search opened; an opened page keeps the title the search gave it. After research, each round gives the AI the list of pages and datasets found so far (newest first, up to 100, without place records), and asks it to cite only those URLs, copied exactly, never a site's home page; the list replaces the one the round before was given. The comparison ignores case, `www.`, a trailing slash and tracking parameters. Others are dropped and listed in the lesson's warnings.
- **Labels.** Values are written on every region only when a map has 12 regions or fewer.
- **Map references.** The server drops any camera target, highlight, card anchor or journey stop the browser would reject, so one bad reference cannot stop the rest of the lesson. A dataset ID the AI guessed instead of copying (models sometimes build one from its features' own IDs, such as "dwa2011-assets") is read as the place and line datasets that hold the features the part points at (focus, paragraph targets, card anchors). Regional datasets are never guessed this way, since an area appears in all of them.
- **Network pattern.** The `network` pattern shows real infrastructure from `get_local_infrastructure`: the camera frames the system, its longest mains are traced and facilities pointed out. Infrastructure datasets list `network` first among the patterns they suit, and their summaries list named assets first, so the AI sees the works and reservoirs it can point at. When the city's assets were fetched, the AI is asked to show them with `network` in at least two parts.
- **Varied shots.** The AI is asked to frame the same area at most twice in a row, keep parts included; the checks flag repeated views.
- **Moving data.** The AI is asked to let the data itself move in at least one part of every chapter, about a quarter of the parts: `change`, `flows`, `route`, `network` or `value_chain`. For a supply system it is pointed to a journey from the source dam through the transfer tunnel or pipeline, the treatment works and the pumping stations to the reservoirs and the city, and asked to find those places and lines while it researches. A part whose pattern can move its data moves it from its first paragraph when no paragraph cues it: a `route` or `network` traces the lines in its focus or its four longest lines, a `value_chain` (or a `route` of places without a line) travels its stops (its focus, or else its two to eight places in the order they were found), and a `change` part plays its years, which it would otherwise not do, staying on the first year. `keep` parts and parts that already move get nothing extra. A line is traced only if the learner can see it being drawn: its length must be at least a twentieth of the area the camera frames (the focus, or everything drawn). A city's mapped network is often a scatter of short pieces (in one test lesson about Johannesburg the longest piece was about 400 m, in a 30 km view), and such a part counts as still, so the checks and the critic ask for real motion instead.
- **Checks.** The automatic checks flag a part with more than two data layers or more than five labels or cards in one paragraph, and paragraphs over 130 words. Drawings, and layers of at most three named things (such as a pipe or a dam added for a drawing or a move), are not counted as data layers there.

### Playing a storyboard lesson

The tour bar works like subtitles. It shows the chapter, the part's title, the paragraphs already read and the current one in larger type; paragraphs still to come stay hidden. **Next** and **Back** step through the paragraphs, then on to the next or previous part. **Next part** and **Previous part** do the same within a part. The contents list numbers the chapters and ticks the parts already seen. The map rebuilds exactly from the scene's start, so revisiting a part shows the same state, and its animations play again. **Watch** plays the parts at reading pace and moves on to the next scene. **Read aloud** speaks each part with the browser's voice, and Watch then waits for the speech to finish. A scene's question pauses the lesson; questions appear at most once every three scenes.

Map effects (`components/MapEffects.tsx`):

- **Headline:** a big figure over the map that counts up, with what it means and its source year.
- **Trace:** a route, a found line or a drawn line, drawn from start to end.
- **Travel:** a token moving through stops in order.
- **Time-lapse:** the years of a dataset played on the map and its legend, ending on the latest.

Effects belong to the scene. Changing scene clears them.

### Where the data comes from

| Dataset                               | Source                                                                                                                                                                                                 |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Output by region, per person, sectors | DOSE V2.11 (Wenz et al. 2023, CC BY 4.0): reported gross regional product for 69 countries; agriculture/industry/services shares; up to six years from the latest comparable series only |
| Output per person (PPP) fallback      | Kummu et al. 2025 (CC BY 4.0): 8 more countries, such as Bangladesh; years reported by statistics offices only, not extrapolated years                                                                 |
| Population, density, HDI by region    | Wikidata (bundled, see below)                                                                                                                                                                          |
| Country and neighbours                | World Bank figures bundled in `data/country-facts.json`                                                                                                                                                |
| Exports by partner and product        | UN Comtrade public preview API, live and cached for 6 hours; goods only, as reported by the exporting country                                                                                         |
| Cities, power stations, airports      | GeoNames, WRI Global Power Plant Database, OurAirports (bundled)                                                                                                                                         |
| Published tables                      | `extract_table` reads an HTML table, CSV or PDF at a URL the research found, and matches its region names to the map                                                                                  |

Some countries have no regional economic figures in DOSE (Ethiopia, Ghana and Uganda, for example). Their lessons use population, land area, peers and places, or a statistics-office table read with `extract_table`. The Comtrade preview API allows about one request per second and one year per request. Requests are queued, a rate-limit reply pauses the whole queue, and identical requests share one call. Countries that have not reported recently (Bangladesh, for example) get no trade datasets, and the AI uses web sources instead. UN Comtrade's terms of use apply to its data: lessons cite "UN Comtrade" with the year. Check the terms before hosting the app publicly.

`extract_table` only fetches URLs that appeared in the lesson's research. It refuses private, loopback and local addresses and non-standard ports.

Refresh the bundled files with:

```powershell
backend\.venv\Scripts\python.exe scripts\build-regional-economy.py   # DOSE + Kummu (large downloads; --dose/--kummu/--kummu-meta use local copies)
backend\.venv\Scripts\python.exe scripts\build-trade-reference.py    # Comtrade reporter/partner codes and HS chapter names
```

The trade reference keeps each country's **current** Comtrade reporter code: Germany is 276, not the pre-1991 code 280, and the USA reports as 842. Every partner code of a country is mapped to it, so 840 and 842 are both the USA.

### Settings

| Variable                   | Effect                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------- |
| `LESSON_PIPELINE`          | `storyboard` (default) or `legacy`. View and edit requests on an existing lesson always use the legacy tools |
| `STORYBOARD_CRITIC`        | `off` (default, paused), `auto` (in-depth or flagged lessons) or `always`                  |
| `OPENAI_STORYBOARD_EFFORT` | Reasoning effort for storyboard calls (default `low`)                                        |

The teaching service needs `pillow` (contact sheets for the critic) and `pypdf` (tables in PDFs), both in `backend/requirements.txt`.

### Checking lesson quality

Every answer returns a quality report (`backend/scene_checks.py`):

- the share of scenes with map data, and empty maps;
- **animated scenes**, where the data itself moves (the teacher's own arrows and their traces count as drawing, not as moving data);
- **drawn scenes**, where the teacher draws or measures: a drawing not drawn earlier in the lesson (judged by what it draws, whatever its label), a region's name for an area not named before, or another mark no cue makes (a measured line, an arrow, a pointer, true size, a cross, an underline or a bracket); and the number of distinct drawings;
- distinct camera views across all parts;
- the effects used;
- headline figures, and parts with a docked diagram;
- too little motion (in a lesson of 12 parts or more, fewer animated parts than one in five, and at least 3; the issue names the chapters where nothing moves yet), too little drawing (in a lesson of 12 parts or more, fewer drawn parts than one in three, and at least 3, or a chapter with none; the issue names those chapters) and keep overuse;
- issues such as a repeated view or the same data in two scenes running.

The log line for each answer adds the patterns used, the trade datasets fetched in advance, and the compiler's warnings (dropped map targets, sources not found in research, diagrams skipped, parts that kept the previous shot).

```powershell
# Live benchmark: 12 questions across countries and topics (uses the OpenAI key)
backend\.venv\Scripts\python.exe scripts\lesson-benchmark.py <output-folder> [--only kenya-gdp] [--depth deep] [--pipeline legacy] [--screens http://127.0.0.1:3000]
# Replay recorded lessons in the app and save screenshots of every scene with an index page
node scripts\lesson-replay.mjs http://127.0.0.1:3000 <output-folder> <lesson.ndjson> [...]
# Browser test of a recorded storyboard lesson: parts, headline, revisits, time-lapse, journey, the pen, Watch
npm.cmd run test:storyboard -- http://127.0.0.1:3000
```

The browser test uses `scripts/fixtures/storyboard-lesson.ndjson`, generated by `scripts/make-storyboard-fixture.py` from the bundled data without AI calls.

## Live lessons (prototype)

A live lesson is taught by an AI agent working in front of the learner, in real time, instead of a script written in one go. Switch on **Live** under the AI teacher's message box (the choice is remembered in the browser; it is off by default while this is a prototype). The code is in `backend/live_agent.py` (server) and `lib/live-client.ts` with `components/Assistant.tsx` (browser).

**The loop.** The agent thinks, calls tools, sees their results and decides the next step, up to 24 steps a turn. Its research tools are web search, `find_places`, `find_shapes`, `find_facilities`, `find_features`, `get_local_infrastructure`, `get_population_grid` and `find_images`. It does not have `get_dataset` or `extract_table`, because a live lesson has no data pack. It has four tools of its own:

| Tool | What it does |
| --- | --- |
| `add_data` | Turns the agent's own figures into map data the next scene can show: regions or countries coloured by a figure, places sized by one, or flows between places. The agent gives a title, unit, year, a value for each name, earlier years (for a time-lapse) and the pages the figures come from. Names are matched to the map: a region by its name in the country (small differences such as "Nairobi City" are fine, but the match must be unique), a country by its name or ISO code, and a place by the ID research gave it. Names that do not match go back to the agent with the names the map knows. A figure whose unit or title reads as a rate, share or average is never added up into a total. |
| `show_scene` | Puts one scene on the map at once: the same fields as a storyboard part (pattern, at most two datasets from `add_data` or the finding tools, focus, drawings, 2–4 narrated paragraphs with cues and moves). The scene engine compiles it and the canvas contract checks it. A scene that cannot be drawn goes back to the agent with the reason, so it fixes it in its next step. |
| `look_at_map` | A picture of the scene now on screen (the same renderer as the paused critic), to check its own work. Only the newest picture stays in the agent's input. |
| `ask_user` | A question with 2–4 options, shown as buttons; the agent's turn ends until the learner answers. |

**No data is preloaded.** The agent is given the learner's question, today's date, the country (its name, the regions the map can colour with their IDs, and its neighbours) and what is already on the map, and nothing else. It teaches from what it knows and what it finds with web search, and puts figures on the map with `add_data`. It is told to start fast, with `add_data` and the first `show_scene` in the same step, and to find the places for a scene one step before showing it. Live lessons used to start from the country's data pack, sent with every step. It was dropped because the agent knows or can find these figures, and 2016 provincial tables next to 2025 national figures made it hedge.

- **Sources.** The pages a step's web searches found become citable before that step's tools run, so an `add_data` in the same step can cite them; a copied link with a tracking tag still matches. Figures with a researched page cite it. Figures from the agent's own knowledge carry a year and a unit, and the map's key marks them as "The AI teacher's own figures, not checked against a published source."
- **Names where IDs go.** A region or country the agent names in a scene ("Gauteng", "Botswana") as a focus, a paragraph's target, a move, a card's anchor, a drawing's stop or a panel item is matched to the map's ID first. IDs the map already knows (found places and lines, the scene's drawings, areas and ISO codes) are left alone.
- **One or two figures.** Figures for fewer than three regions or countries cannot be compared by colour, so their areas are picked out (highlighted) instead of refusing the scene, and the agent is told so. A single national figure can open a lesson this way, with its number over the map.
- **Errors in its own terms.** A scene error written for the storyboard names tools the agent does not have; Live rewrites it in terms of `add_data` and the finding tools.

**How it teaches.** The instructions ask for an explainer video, not a report: one story with a hook, a step-by-step build, real places and a recap, in 5–8 scenes grouped into 2–4 chapters. Each scene has 2–4 paragraphs of 60–110 words. Each paragraph makes one point, with a figure and its year or a named example, and leads into the next. The agent talks to the learner, never about itself or its research ("let me check", "the data shows" and "this map does not show" are ruled out). It adds a caveat only when it changes the meaning, once. It uses one version of each figure throughout (when a figure was revised, the revised one everywhere). It writes nothing between scenes, except one sentence when the learner writes, and asks where to go next after the recap.

**Many things, one point at a time.** A scene may hold many markers, labels and cards, but the learner meets them in order. The agent is told to build a scene paragraph by paragraph, point at one or a few things in each paragraph and use at most one card per paragraph; a card shows only while its paragraph plays. A big number over the map is for the one figure a scene turns on, at most once a scene, and a paragraph has a number or a card, never both. When a paragraph points at some of a scene's places, the other places fade to 30% and drop their labels, as areas and lines already did. Fourteen power stations on one map still read one or two at a time.

**The panel.** Until the first scene arrives, the panel says "Preparing the lesson…". After that it lists the scenes as they arrive ("Scene 2 · Coal power on the Highveld"), with "Preparing the next part…" while the agent works. The agent's tool steps are not listed.

**The map is the board.** The agent is told to take the map to what each paragraph talks about, at that thing's own size, the way a teacher points: find it first, then show it in a close or detail shot. `find_places` finds a named building, port or works; `find_features` finds plants, stations, dams and mines by kind, and a road by its number ("N3"). The national map only opens the lesson.

- **Real outlines.** Research brings each site's mapped outline. `find_places` looks up the outline of a result that is a site (a building, works or port; not a city, suburb or boundary), and each `find_features` icon carries the outline of its site.
- **The outline layer.** The scene engine draws these outlines as one layer, "As mapped: the real outlines": a glowing amber edge with no fill, so a satellite view still shows the building inside. The layer appears when its places do.
- **Shots.** A shot frames the outline, not a guessed distance around a point. A detail shot fills the view with the thing itself: the `site` camera scale, satellite, tilted 55°. A close shot shows the site in its surroundings.
- **The ground beneath.** Close looks at a site keep the scene's base map only if it shows the ground (satellite) or the streets (detailed). On a terrain or plain data map, close and detail shots switch to satellite and a focus switches to the detailed map, because those maps show neither the building nor the pit.
- **Fallbacks.** A detail shot of a city or area shows it whole, with a warning to the agent. A detail shot of a place with no mapped outline shows the streets around its point.
- **What the agent hears back.** Each `show_scene` result lists the view each paragraph showed, for example "the whole country (South Africa)", "Gauteng and its surroundings" or "detail: Johannesburg Stock Exchange itself (satellite)".
- **Overviews are only the opening.** A scene counts as an overview when its closest view shows the country or regions coloured by a figure. It counts as a real place when a view frames a found place, road or outline, or goes close. After two overview scenes in a row, the result tells the agent to find the real things behind the figures and show them close.
- **Asking too early.** In a turn that has shown only overviews, the agent's first `ask_user` is turned back with the same advice, and the agent carries on. A second `ask_user` goes through, so it is never stuck.

In the first real session after the outlines were added, the agent ignored the board instructions. It showed three province maps from the data pack in 53 seconds, did no research, then asked where to go next. These two checks were added because of it.

**The learner can act at any time.** A message typed while the agent works goes to the running session and is read before its next step; the agent is told to acknowledge it in one sentence first. A click on a map feature is sent as "I clicked …" with the feature's name and ID (only the learner's own clicks, not the lesson's selections). Stop cancels the current step at once, including research in progress. A learner who is on the newest scene is taken to each new one, with Watch on; one who went back stays where they are.

**One session, one stream.** `POST /api/live` starts a session and streams its events (NDJSON) for as long as it lasts: `session` (its ID), `working`, `delta` (the agent's text), `step` (a tool starting), `lesson` (a scene's map commands), `ask`, `stopped`, `waiting` (the turn is over), `error` and `done`. `POST /api/live/{id}` sends `{text}`, `{click}` or `{stop: true}`. The Next routes forward both to the teaching service (`/live`, `/live/{id}/message`), with the same origin and token rules as `/teach`. A session ends when the learner leaves, after 15 minutes without a message, or after 2 hours; at most 8 run at once. Every scene shown is an ordinary lesson part, so Back, Watch and Read aloud replay the session without the AI.

**Keeping a long session in bounds.** Each step is given the list of datasets the agent has made or found so far (ID, kind, title, the patterns it suits) and the pages research found. Once the input passes 350,000 characters, older tool results are cut to 1,500 characters; the dataset list keeps their IDs. Reasoning effort is `OPENAI_LIVE_EFFORT` (default `medium`).

In a test session about South Africa's GDP, the first scene was on the map after about 10 seconds. The learner's question after the second scene was answered with a scene of its own; the agent researched for about 90 seconds before answering, which led to the rule to acknowledge a message first.

The first real session without the data pack ("Explain South Africa's GDP") ran 15 web searches and showed 5 scenes in about 4 minutes, going close to the Johannesburg Stock Exchange, the Mogalakwena and Grootegeluk mines, Sasol's plant and the Port of Durban, with explainer-style paragraphs of 73–84 words. It also showed the problems the fixes above address: its opening scene, a single national figure, was refused twice (the first scene took 47 seconds); its search pages were never collected, so every figure was marked as its own; "Gauteng" was not found as a focus or card anchor; and 9 of its 12 paragraphs put a big number over the map, most with a card as well. Still open from that session: with the AI teacher's panel open beside a docked ranking or diagram panel, the map is about 640 px wide on a 1440 px screen, and the reading panel covers most of it.

```powershell
# Browser test of a recorded live session: the status line and scene list, scenes that play, the own-figures note, interrupt, stop, ask_user, Back
npm.cmd run test:live -- http://127.0.0.1:3000
```

The browser test replaces the page's `fetch` for `/api/live` and feeds `scripts/fixtures/live-session.ndjson` one event at a time. `scripts/make-live-fixture.py` makes that file by running the real live session with a scripted model and a stand-in for the place search, without AI or network calls.

## Legacy authoring pipeline

`LESSON_PIPELINE=legacy` uses the earlier multi-stage authoring tools for new lessons. View and edit requests on an existing lesson, such as "zoom to Mombasa", "switch to satellite" or "hide the county layer", always use them. The rest of this guide describes those tools and the shared map features.

### How explanations are prepared

The same workflow applies to every topic and country:

1. **Research:** gather relevant evidence from primary web sources and data tools. Reuse existing lesson evidence when it is sufficient for a follow-up. Preserve source dates, geographic scope and important gaps.
2. **Plan teaching and visuals together:** `plan_lesson` outlines objectives, sequence, visual purposes, evidence needs and learner interactions before final narration. Missing map data can then be resolved with targeted lookups.
3. **Write and section the complete explanation:** `write_explanation` saves friendly paragraphs with researched citations; `plan_tour` assigns every paragraph once, in order. Optional technical details stay behind Read more. A diagram, chart or explanation panel can be the primary view.
4. **Prepare objects and publish scenes:** grouped tools create shared features, datasets, networks, layers and panels. `map_teach` with `map.teach.presentSteps` publishes a versioned tour. Each section has a reproducible scene, typed teaching actions and local interaction rules. The server binds its accepted narration and citations. `canvas_commands` remains compatible with older lessons and panel authoring.
5. **Review:** check evidence references, reading load, repeated explanations and whether visuals support the ideas. A useful diagram counts as a visual; there is no mandatory count of camera movements, facilities or map tool types. A targeted research pass can resolve gaps exposed by visual planning. If the story changes, rewrite and section it again.

Drafts and research notes stay within the server's request context. The learner sees one section at a time, with **Read more**, folded extra facts and per-section source links. Only the current section's panel opens automatically; **More visuals** reveals other panels. Asset records stay available on click. The full script is not printed into chat.

Viewing commands, restyling an existing layer and adding researched facts to an existing asset remain immediate. They preserve the tour and do not need a new script. Source/schema checks confirm provenance and valid structure, not that every generated factual claim is correct; the model must still read and interpret the evidence carefully.

## Scene controls and exploration

Sections restore their camera, visible layers, filters, selection, styles and panel emphasis when revisited. Entry actions can reveal features or point to a diagram stage. Use **Next action**, **Previous action**, **Play actions**, **Pause actions** or **Skip actions**; checkpoints pause automatic section playback. Controls can be minimized.

Teaching controls sit inside the lesson card and start collapsed on phones, so they do not cover its heading. Repeated tool-schema definitions are shared to keep AI requests smaller. Output allowances match the authoring stage and section count. If the provider reaches its token limit, each stage has one bounded recovery within the original deadline. Completed, validated work is retained; partial calls never execute. An oversized tour publication can switch to private groups of four scenes. The server restores the accepted narration, assembles every section and validates the complete tour before publishing it. The ten-section minimum still applies. Other incomplete-response reasons are reported separately from token limits.

A chart's reporting date stays with the explanation; it selects a map period only when a map layer has observations for that period. Rejected script links return the researched URLs to the AI so it can correct them or research the missing source. Unfinished lessons, network failures and interrupted replies show a visible error below the answer, with a retry button.

An explanatory follow-up saves the current section, actual camera, filters, selection, action position and open panels. **Return to …** restores that state after the temporary explanation. Ordinary pan, zoom, selection, filtering, section navigation and action playback make no GPT requests. The AI receives compact camera/scene context when an explanatory question is submitted.

Open **Examples → Kenya's economy, step by step** for fifteen scenes with shared economic datasets, staged map reveals, highlighted process stages and checkpoints. Open **Map tools** for local distance, containment, intersection, area and buffer calculations using the same vector engine as the AI.

## Grouped map tools and calculations

The actual GPT function names use underscores; the operation argument uses the dotted names in the specification:

| Function            | Purpose                                                                                            |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `map_navigate`      | Focus, camera, basemap, registered parent/child divisions, detail and saved views                  |
| `map_compose`       | Feature/layer editing, grouping/order, filters, clustering, sourced datasets and joins             |
| `network_operate`   | Recorded connectivity, paths, traces, network inspection and physical/schematic rendering          |
| `geo_analyze`       | Turf vector predicates, distance/area, buffers, joins, aggregation, grids, clustering and coverage |
| `map_compare`       | Dated frames, playback, comparisons, compatible change calculations, normalization and scenarios   |
| `map_teach`         | Scene tours, annotations, reveal, focus, checkpoints and scene bookmarks                           |
| `map_inspect_state` | Compact current section, camera, selection, filters and available object IDs                       |

Objects have stable IDs. Scenes reference shared registry features and existing layers; they do not repeat GeoJSON in every section. Registry working data is scoped to the active lesson, not a reusable research cache. Features retain source references and observed/estimated/computed/illustrative/scenario classification. Model-authored factual coordinates must match geometry already returned by data tools or present in the lesson.

The shared TypeScript engine runs in the browser and through a bounded Node adapter on the FastAPI host. **That host now needs Node.js 22.13+ and the project's npm dependencies**, as well as Python. Requests, coordinates, geometries, counts, execution time and memory are bounded. Commands are allowlisted; the model supplies no executable JavaScript or arbitrary MapLibre expressions.

Physical network edges need continuous line geometry whose endpoints match recorded point junctions. A crossing does not create a junction. Conceptual links remain labelled as schematic. Weighted paths require recorded, compatible weights; line width by flow requires separate recorded volume, unit and period. Dated change calculations require matching units, definitions and boundary versions. Missing data and zero-baseline percentage changes remain missing.

Without an external routing engine, a validated network can provide paths and weighted node reachability. It cannot provide a continuous travel-time polygon. For road routing and polygon isochrones, configure server-only `ORS_API_KEY`, or `ROUTING_SERVICE_URL` for a self-hosted openrouteservice instance. Use `networkId: "routing-service"` with resolved endpoint feature IDs and an optional driving/cycling/walking profile. Provider geometry, calculation date and limitations are preserved. No key is required for vector analysis or graph traversal. Elevation profiles require sourced elevation point samples; no terrain raster is invented.

Coverage buffers describe stated geometric distance assumptions, not confirmed utility service areas or travel time. Dot density and point heat are estimates of distribution/concentration; the existing WorldPop renderer remains the source-backed population raster tool. Other raster measures require corresponding datasets and processing adapters. No 3D renderer, subject-specific knowledge module or custom research-agent pipeline was added.

Verification commands: `npm run test:scenes`, `npm run test:api`, `npm run build`, and `npm run test:scene-browser -- http://127.0.0.1:3302`. Browser checks use synthetic background tiles and actual bundled boundaries; routing-provider tests use fixtures rather than paid live requests.

## Start locally

Keep two terminals open in the project folder:

```powershell
# Terminal 1 — the website
npm.cmd run dev
```

```powershell
# Terminal 2 — the AI teaching service
npm.cmd run dev:api
```

Open http://127.0.0.1:3000. Your server-only `.env.local` needs `OPENAI_API_KEY`. The model is `OPENAI_MODEL=gpt-6-luna`. Both commands read this file. Restart the teaching service after changing its code or environment; it does not reload by itself. Keep keys out of chat messages, public variables, exports and Git.

The website connects to FastAPI at http://127.0.0.1:8000 by default. `AI_SERVICE_URL` changes that address. The map browser key, `NEXT_PUBLIC_MAPTILER_KEY`, is separate from the OpenAI key. If the service is not running, the AI teacher says so and shows the command to start it.

For a fresh checkout, run `npm.cmd ci`, set up Python with `node scripts/bootstrap-python.mjs`, and install `backend/requirements.txt` into `backend/.venv`. A database is not required for teaching.

## Using it

If the development compiler is too heavy for the machine, run a completed build with `npm.cmd run start:local` after `npm.cmd run build`, alongside `npm.cmd run dev:api`. This starts Next.js on `http://127.0.0.1:3000` and a small, authenticated local counter service, allowing 12 AI requests per minute. The counter lives in memory and binds only to the loopback address. This command is for local previews; hosted production still uses the configured shared rate limiter. To preview a separate verification build, use `npm.cmd run start:local -- --dir <build-directory>`.

The app opens in **Learn**: a full-screen, detailed map of the chosen country.

1. Choose a country at the top, or name one in your question.
2. Click **Ask AI**, then pick a lesson (Map tour, Where people live, Who runs it, How laws are made, Economy & resources, Infrastructure, Key history, Neighbours & trade) or type a question.
3. The lesson appears and the **tour** starts with at least ten sections (see [Lesson size](#lesson-size)). Each section focuses relevant map evidence, diagram elements or chart data. It can frame places, reveal connections, filter features, compare dates or add short annotations. Click a numbered place chip in the tour bar to fly there.
4. Use **Back** and **Next** (or the arrow keys), **Play** to let the tour run at reading pace, and **Show everything** to see the whole lesson at once: every layer the parts used is back on the map, with no part's filters (layers that start switched off stay off). **Read more** opens a longer explanation on key steps. Longer tours have a **contents** list (top right of the tour bar), grouped by chapter. The arrow beside it makes the tour bar smaller.
5. **Go deeper** asks the AI for a focused explanation of the current section. **Return to …** restores the parent lesson and its view.
6. **On this map** lists every layer with its key (colour scale, categories, place types, routes, zones) and sources. Switch layers off and on there.
7. Click any region, place, line, zone or card for its details and sources. **Ask AI about this** asks the teacher about it; **Zoom to** frames it.
8. The current section's chart or diagram is **docked beside the map**. **More visuals** opens other lesson panels. Collapse or close them, or open one in **full view**. Items marked ◉ or with a pin are linked to the map; clicking them shows the place.
9. Each answer ends with up to three **Ask next** questions. Follow-ups build on the lesson already on the map.

Undo, redo and **Clear lesson** sit at the top left of the map (Ctrl+Z / Ctrl+Shift+Z). Moving through the tour, selecting and switching layers are not undo steps. The lesson is saved in this browser; the conversation lasts for the browser tab.

**Explore data** switches to the reference workspace: South African records, municipal and ward maps, Census charts, country comparisons and history. It works without AI.

## Lesson size

In the legacy pipeline, every new AI explanation tour needs at least ten distinct teaching sections (storyboard lesson sizes are described [above](#map-first-storyboard-lessons-default)). Planning, script and storyboard schemas enforce this before publication. The AI must cover mechanisms, examples, relationships and relevant evidence; repeating an idea or splitting a sentence into extra sections does not satisfy the rule.

| Size     | When                                                              | Tour                                                                                                |
| -------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Quick    | A concise explanation                                             | 10 short visual sections                                                                            |
| Standard | One topic explained ("How are laws made?")                        | 10–12 meaningful sections                                                                           |
| Auto     | The AI chooses the detail the question needs                       | 10–60 meaningful sections                                                                           |
| In-depth | Broad, multi-part, comparative or historical questions             | 10–60 detailed sections, with optional **Read more** detail                                           |

The size switch chooses **Auto**, **Quick**, **Standard** or **In-depth**. Depth comes from covering the question clearly, explaining relationships and making further evidence available. Technical detail stays optional. Direct viewing requests and short conversational clarifications do not need a new tour. Existing saved lessons and bundled examples remain playable. Preparation takes additional model rounds; research speed and lesson complexity affect waiting time.

The AI receives the supported object and control catalogue in every authoring phase, including exact scene fields and local player actions. Preparation results supply actual layer, feature, panel and panel-element IDs. Each planned visual purpose identifies the object, the change in focus and what the learner should notice. Publication rejects empty primary visuals and scenes repeated unchanged more than twice; cosmetic zoom changes do not count. Reusing a useful diagram or map with different relevant highlights, reveals, annotations or filters is encouraged. Geographic claims need sourced locations and measures; a nonspatial idea can use a diagram or chart as its primary view.

## Base maps

With `NEXT_PUBLIC_MAPTILER_KEY` set, lessons use MapTiler vector maps: **Detailed map** (dark streets style: place names, roads, rivers, parks and borders), **Terrain** (relief shading and contours), **Satellite** (imagery with labels) and **Plain (for data)** (a quiet background with few labels, for heatmaps and dot maps). Lesson colours sit beneath the map's own place names so towns stay readable. Without a key, or if MapTiler does not respond, the map falls back to darkened OpenStreetMap tiles (and EOX imagery for satellite); the plain map then shows country shapes only, like **Simple map**. A tour step can choose the base map; the learner can change it at any time from the menu at the top right.

A step can also tilt the camera, or show **3D** terrain relief for mountains, valleys and river basins (MapTiler elevation with a key, otherwise the public Terrarium tiles from AWS Open Data). The terrain is lowered before the base map changes: MapLibre cannot change terrain while a style loads, and terrain drawn over a loading style fails.

## What the AI can put on the map

Every drawing tool shares one **style kit**, so the AI chooses meaning rather than pixels:

| Option  | Choices                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Colour  | Named colours only, never raw codes: meanings (good, bad, neutral, warning, planned, historic) and hues (red, orange, amber, yellow, green, teal, blue, indigo, purple, pink, brown, grey)                                                                                                                                                                                                                                   |
| Palette | For heatmaps: heat, blues, greens, oranges, purples, reds. For change: red-green, red-blue, brown-teal. Chosen by subject (greens for forests, blues for water)                                                                                                                                                                                                                                                              |
| Icons   | Each of 45 place categories has its own icon: capital, city, town, government, parliament, court, police, military, embassy, border, port, airport, rail, road, power, coal, gas, hydro, nuclear, solar, wind, dam, water, mine, oil and gas, refinery, factory, farm, fishing, company, bank, market, telecoms, school, university, health, landmark, religious site, stadium, tourism, nature, protest, election, disaster |
| Lines   | Solid, dashed (relationships, planned) or dotted; straight or curved; animated flow                                                                                                                                                                                                                                                                                                                                          |
| Fill    | Hatched for disputed, planned or missing data                                                                                                                                                                                                                                                                                                                                                                                |
| Labels  | Names, values, or none; small, medium or large; place names above, below, left or right of their marker                                                                                                                                                                                                                                                                                                                      |

| Tool                                     | Use                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Heatmap (areas, `heat`)                  | Regions or countries coloured by a number, on a smooth scale or in classes (breaks), with the value and its rank on hover                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Two figures (areas, `bivariate`)         | One colour shows two figures at once (such as poverty and electricity access), with a 3 × 3 key                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Growth and decline (areas, `diverging`)  | Change around zero (net migration, budget balance, population change)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Category map (areas, `categories`)       | Areas coloured by a label: ruling party (in its own colour), language, climate zone, legal system, trade bloc                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Highlight (areas, `highlight`)           | Emphasise a province, neighbours or a group of countries                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Borders (areas, `outline`)               | A strong border only, solid or dashed: a disputed border, a former province, a special zone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Dot map (areas, `dots`)                  | One dot per share of each area's value, spread inside the area ("1 dot ≈ 50,000 people")                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Years (area `frames`)                    | Figures for several years; the learner moves a slider or presses Play, and a tour step can show a given year                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Places                                   | Sourced points with category icons, plain dots, **bubbles** sized by value, or a **hotspot glow** where many points cluster; optionally numbered by rank                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Real shapes (`shapes`)                   | The real line of a railway, river, pipeline or highway, the outline of a park, lake or special zone (from OpenStreetMap), or the road route between places (OSRM). Shapes can carry callouts and marks, and corridors can follow them                                                                                                                                                                                                                                                                                                                                                                                                        |
| Links and routes                         | Lines between places or areas, through waypoints in order. Solid for a named route, dashed for relationships; arrows for direction, thickness for value, arcs for flows between countries, animated movement                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Zones                                    | Circles of a stated radius around a place or area; **distance rings** (several radii, labelled on the ring); **corridors** of a given width along a route                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Explanation cards                        | Notes pinned to a place or area: fact, **stat** (a big figure with a trend arrow), quote, comparison, person, organisation, **photo** (from Wikimedia Commons, with its credit)                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Circles, arrows, labels (step marks)     | A ring around a region or place, a curved arrow between two things, a name on the map                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Measure, cross, pulse, size (step marks) | A distance line with its length in km; a cross over something that no longer exists; a pulsing point to draw the eye; a country's or region's outline at true size laid over another place. Marks take a colour                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Compare swipe                            | A step can show one areas layer (or year) left of a draggable divider and another right of it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Spotlight                                | Keeps chosen countries, regions or places bright while the rest of the base map dims; nearby places share one spotlight                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Tour                                     | 1–60 sections (bounded for reliability), sized to the question, optionally in chapters. Each step has narration, an optional longer explanation, up to 6 key points, up to 8 numbered callouts, up to 10 marks, a spotlight, the layers shown, what to emphasise and frame, a zoom scale, a base map, a camera view (flat, tilted, 3D), how many base-map labels show (all, the main ones, none), a year, a comparison, a panel to open, **reveal** (marks and callouts appear one after another) and an optional **map task** ("Click the province with the most people", with feedback). `extend_tour` inserts steps after an existing one |

A coloured-area heatmap or growth-and-decline map needs at least three areas with values; a single country is compared with its neighbours or partners instead. A native population grid is different: one small geographic crop contains many independently inspectable source cells. The spotlight never dims the lesson's own colours, so a comparison stays readable.

The learner can hover anything for its name, value and rank, switch whole layers or single categories off in the legend, move through years, drag the compare swipe, pick two regions to compare their figures side by side, and answer the map tasks and quizzes. Pointing at a panel row lights up its place on the map, and when zoomed in, a small overview map in the top-right corner shows where the view sits in the country.

Docked panels: **Structure** (government or company hierarchy, shown as an outline in the panel and as a tree in full view), **Process** (law-making, a budget, how a company operates), **Connections** (ownership, who regulates whom), **Chart** (bar, line, pie, stacked, area, scatter, population pyramid, treemap, Sankey flows, waterfall), **Timeline**, **Facts** (a table, also for comparisons), **Explanation**, **Key figures** (big numbers), **Ranking** (a top list with bars, linked to the map), **In their words** (a quote from a law or a person), **Profile** (a person, institution or company), **Glossary** and **Quiz** (questions with feedback; answers can be places on the map). Panel items can point to a place or area on the map.

Second-level regions can now be imported on demand with `get_administrative_boundaries`, wherever geoBoundaries has a gbOpen ADM2 release. Names, years and coverage differ by country. The import supplies boundaries, not regional statistics. See the [catalogue audit](map-tools-audit.md) for the complete tool inventory and its limits.

Areas are countries (ISO codes such as `KE`), bundled first-level divisions, and sourced ADM2 IDs returned by the boundary-import tool. Lower levels such as wards are not universally available through this tool.

## Detailed population heatmaps

`get_population_grid` checks a small area against WorldPop Global2 R2025A and
returns a sourced `grid` layer template. The AI supplies the returned year,
resolution, bounds and source through the ordinary `set_layer` command. The app
fetches the actual GeoTIFF, checks its projection and dimensions, and renders
native cell values with nearest-cell colours. It does not smooth county totals
or city markers into a fine population surface.

The learner can inspect a cell, change its colour palette or opacity, toggle
the layer, and use a different background. Colours use a logarithmic scale;
the top legend value is a colour threshold, not a limit on the stored counts.
Missing cells remain different from zero. The AI can restyle the same layer
without rebuilding its tour. Changing the grid's data year requires a new grid
request; changing a general map-year label does not replace raster data.

Supported requests cover at most 0.3 degrees per side at nominal 100 m
resolution or 3 degrees per side at nominal 1 km. Downloads, decoded dimensions
and concurrent fetches are bounded. The source release is checked before live
imports. R2025A covers 2015–2030; years after the 2025 release are projections.
These are modelled population estimates, not live counts or household locations.

Open **Examples → Nairobi, cell by cell** to try the pinned real-data crop.
Its original 265 × 241 cells are about 100 m wide near the equator and carry
WorldPop attribution, data year and CC BY 4.0 licensing. The source is
[WorldPop's population-grid dataset](https://hub.worldpop.org/doi/10.5258/SOTON/WP00839).
Run `npm run test:heatmap -- http://127.0.0.1:3301` against a local preview to
exercise loading recovery, controls, real cell selection and mobile access.

## Research tools the AI uses

Local systems can use `get_local_infrastructure`: bounded OpenStreetMap water,
power, transport or oil/gas features, or historical South African DWA2011 water
records from the public DPME GIS service. Requests cover at most 0.8 degrees per
side and return up to 120 features, with pagination and explicit scan limits.
Unnamed assets, source pipe/line geometry and recorded attributes are retained.
Geometry is simplified for display; missing segments are never joined or routed
along roads. Returned features can extend outside the query box.

The AI submits returned `dataRef` values in ordinary `places` and `shapes` layer
templates with empty feature arrays. The backend fills the arrays with the
retrieved records. Up to 120 shapes fit in one layer. Records persist in the
lesson and survive follow-up styling without another network request.

Click an imported asset for its original fields, record date, retrieval date
and missing material/diameter/last-maintenance information. Source dates,
inspection dates and maintenance frequencies are not last-maintenance dates.
The DWA adapter's condition/frequency fields remain explicitly dated 2011.

`set_asset_evidence` adds newly researched facts using `layer`, `element` and
`facts`. Each fact has a label, value, source and `asset`, `scheme` or `area`
scope. The server checks that the source was researched. These facts appear
separately in the inspector and preserve the original record. Source checking
does not prove that every generated claim is supported.

For local water explanations, research supply origins, treatment, pumping,
storage/distribution and official project or maintenance records. Reported
connections without mapped alignment remain labelled schematic links;
crossings/proximity do not establish junctions, flow or hydraulic behaviour.
Missing underground distribution and asset registers remain explicit gaps.

Open **Examples → Rustenburg's water network** for 14 water-facility records and 92
bulk-pipeline features, with a separate January 2026 government project report.
Run `npm run test:infrastructure -- http://127.0.0.1:3301` to check real feature
selection, source details and asset follow-up in a local browser.

| Tool                    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `web_search`            | Facts, laws, offices, figures and their sources                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `get_region_stats`      | Figures for every first-level region of any country, using that country's own divisions (counties, states, provinces, Länder…), keyed by area ID and ready for heatmaps: land area (calculated from the boundaries), population with its year, people per km², and where available HDI and life expectancy, plus each region's capital. South Africa also has Census 2011 and 2022 population, unemployment, employment absorption, GDP growth, schooling and medical-aid coverage from Stats SA |
| `get_country_reference` | The country's first-level divisions with readable area IDs (`ke-nairobi`), what they are called, the boundary source, its land neighbours (found from shared borders) as a ready comparison set, and its facts: the latest national World Bank figures and its biggest cities with coordinates                                                                                                                                                                                                   |
| `get_world_bank_data`   | Published World Bank values for about 30 indicators (population, GDP per person, electricity access, literacy, exports, resource rents…) for chosen countries or all countries. Times out after 12 seconds and falls back to bundled figures where the app has them                                                                                                                                                                                                                              |
| `find_places`           | Coordinates for up to 15 named places at once, with a link to check each and whether it is a published point or an approximate centre. Cities in the bundled list answer instantly; anything else comes from OpenStreetMap, at one request per second as its usage policy asks                                                                                                                                                                                                                   |
| `find_shapes`           | Real lines and outlines by name from OpenStreetMap (Nominatim, then Overpass for lines such as railways), or the road route through given points (OSRM). Shapes are simplified on the server and kept there; the AI only handles a short ref, so it never writes coordinates                                                                                                                                                                                                                     |
| `find_facilities`       | Facilities of one kind in a country: power stations and airports instantly from bundled open data; ports, mines, oil and gas, dams, hospitals, universities, prisons, stadiums, border crossings, rail stations, courts and embassies from OpenStreetMap                                                                                                                                                                                                                                         |
| `find_images`           | Freely licensed photos from Wikimedia Commons with author and licence, for photo cards. Only these photos can appear on the map                                                                                                                                                                                                                                                                                                                                                                  |
| `find_features`         | Real things of up to four of 58 kinds from OpenStreetMap, through Geofabrik's Postpass database: within 150 km of a place, line or outline research found, in a box up to 5 degrees, or across a country, optionally by name or status. Up to 60 features, every kind taking its turn, each with its status (existing, under construction, planned, disused), its recorded attributes and its source. One dataset: the map draws its icons, lines and outlines in the look of their kind and status. Nothing found means nothing drawn |

Research tools run in parallel. The board tool (`canvas_commands`) takes a batch of content changes: add, update or remove layers and panels, set or extend the tour, highlight panel items and clear the board. The separate `map_action` tool operates the shared viewing controls: camera, base map, layers, selection, year and tour navigation. Learners can use these controls directly too.

### Regional figures for every country

Regional population, HDI and life expectancy come from **Wikidata** (CC0), bundled in `data/region-stats.json` so lessons never wait on it. Subdivisions are matched to the app's boundaries by their ISO 3166-2 code, or by name (in English, Spanish, French, Portuguese, German, Dutch, Italian, Arabic or Russian) where a boundary has no code. Each value keeps the year of its latest dated statement; when years differ between regions, the AI is told to say so. Refresh the file with:

```powershell
backend\.venv\Scripts\python.exe scripts\build-region-stats.py
```

It makes a few dozen requests to the Wikidata Query Service, a few seconds apart, and reports how many regions it matched. Regions without an ISO code or a matching name (for example Madagascar's 22 regions and Italy's five macro-regions) get land area only.

### National figures and biggest cities

`data/country-facts.json` holds, for every country, the latest value of each indicator in the World Bank catalogue above (with its year), and its biggest cities (up to 25, plus the capital) with coordinates and approximate population from **GeoNames** (both CC BY 4.0). Districts within 10 km of a bigger listed city, and large entries with almost no other names, are left out. Refresh it with:

```powershell
backend\.venv\Scripts\python.exe scripts\build-country-facts.py
```

### Power stations and airports

`data/facilities.json` holds the 60 largest power stations of each country (fuel, capacity, first year) from the **WRI Global Power Plant Database** v1.3 (CC BY 4.0, data to 2021), and airports with scheduled flights from **OurAirports** (public domain). Refresh it with:

```powershell
backend\.venv\Scripts\python.exe scripts\build-facilities.py
```

Other facility kinds and railway lines come from the public Overpass servers, which are often busy: the service tries four of them within 20 seconds and otherwise tells the AI to draw a schematic link and say so.

### Real features by kind

`find_features` (backend/features.py) asks [Postpass](https://github.com/woodpeck/postpass), Geofabrik's public OpenStreetMap database, which answers SQL with GeoJSON and is updated every few minutes. It was chosen when the public Overpass servers were full or down (December 2026). A search sends one to three small queries (points, outlines, lines), each ranked per kind on the server, and caches answers for an hour. Postpass publishes no usage limits, so the app keeps its volume low and identifies itself with its generic name. Outlines are simplified to the scale of the search and lines joined by name, and their geometry is kept in the lesson's shape store; the AI handles only feature IDs. Each feature's look (kind, status, colour, width, dash, railway sleepers) travels with it to the canvas, where status changes the drawing: planned dashed and fainter, under construction short-dashed with hatched areas and amber-ringed icons, disused grey.

## How an answer reaches the map

1. The browser sends the question, recent conversation, the lesson on the map and the chosen country to the same-origin Next.js endpoint. The teaching service adds the country's reference (regions, neighbours), regional figures, national figures and biggest cities straight away, so the AI does not spend a round asking for them: a population heatmap with the main cities marked can be built in the first round.
2. Next checks the request origin, size (up to 1.2 MB) and rate limit, then calls the private FastAPI teaching service.
3. FastAPI calls the OpenAI Responses API with web search and the tools above. Provider response storage is disabled.
4. Each command is checked against the shared contract. Readable area IDs are translated to boundary IDs. Sources and places the research never found are dropped (the AI is told what was dropped); a layer is rejected only if nothing in it can be verified. Tour steps that mention something not on the map lose that reference instead of failing.
5. The AI researches, jointly plans the teaching and visuals, writes and sections the complete explanation, prepares shared objects and publishes scene sections. The local player executes the scenes without further GPT calls. Research wrap-up budgets are 45 seconds for quick, 95 for standard, 115 for Auto and 140 for in-depth; request limits are 120, 200, 230 and 230 seconds. The website allows up to 240 seconds.
6. Each accepted part of the lesson is sent to the browser at once and drawn while the AI is still working (for example while it adds detail after the review). All parts of one answer form a single undo step, and a later part never moves a learner who is already touring. A clean lesson that arrives with its reply finishes without another round.
7. The browser applies each part on top of the map as it is now, so moving through the tour while the AI works does not discard the answer.

Each answer logs one line with its duration, rounds, searches, tools and validation problems (never the question or answer).

## Checks and limits

### Testing map control

Try **“Explain Kenya GDP in depth”** with **In-depth** selected. The lesson should connect its figures to distinct geographic scenes, including close studies of relevant regions or places. GDP figures need their actual source and year; population and land area are not substitutes for economic output. Routes without verified geometry are labelled schematic.

While touring, select a place and ask **“Zoom into this on satellite”**. Then try **“Hide the county layer”**, **“Show that layer again”**, or **“Return to the first step”**. The AI has a validated `map_action` tool for these requests, including camera framing, scale, zoom, bearing, pitch, base map, visible layers, selection and year. These viewing actions reuse the lesson and do not consume undo history. A base-map change without targets keeps the current location; tour navigation restores the step's view.

The teacher receives the actual map camera, bounds, base map, selected item, hidden layers, category filters, year and current tour step. The scene review checks repeated frames, distinct close studies and specific pointers; a national spotlight alone does not count. After two research rounds, further research tools are withdrawn so the AI constructs the lesson with the evidence available. A requested map revision must call the construction tool. Missing data remains a stated limitation.

The contract is defined in `lib/teaching.ts` and exported with `npm.cmd run canvas:contract` to `backend/canvas-contract.json`. Both sides validate against it. No command runs code or accepts HTML. Source URLs must use HTTP or HTTPS, and links are compared without `www.`, trailing slashes or tracking parameters. Limits: 24 layers, 16 panels, 60 tour sections, 8 callouts per step, 80 commands per answer, 250 areas, 120 places and 40 zones per layer. These checks reduce invalid output; they cannot prove that a source supports every claim. Follow the sources for important details.

Netlify hosts Next.js; run FastAPI on a separate Python-capable host. Set `AI_SERVICE_URL` on Netlify and the same private `AI_SERVICE_TOKEN` on both services. Put the OpenAI key and model on FastAPI. The teaching service calls the World Bank API, OpenStreetMap Nominatim, the public Overpass servers, Geofabrik's Postpass, the OSRM demo router and Wikimedia Commons; it identifies itself with a generic application name and keeps to their usage limits. Configure the shared rate limiter before enabling hosted paid AI.

## Verification

`npm.cmd test` checks lessons, tours, map helpers, diagram layout and follow-up parsing. `npm.cmd run test:api` checks FastAPI, the research tools and source handling with simulated responses. `npm.cmd run test:teaching` checks the Learn view in a browser without paid AI calls. Real provider checks use the configured account's API allowance.
