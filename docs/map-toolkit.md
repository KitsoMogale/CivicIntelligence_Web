# The AI's map toolkit

Everything the AI teacher can use to show an explanation on the map: the real
things it can find, what it can draw, how the camera and motion work, what it
can calculate, and how it composes all of it into one bit of a lesson.

This is the definition. A tool is only available today if its status says so.

**Status** in the tables:

- **Lessons**: storyboard lessons can use it today.
- **Built**: the app has it (renderer, map engine or the older authoring
  tools), but storyboard lessons can't ask for it.
- **Partial**: it exists with a limit, noted in the table.
- **New**: to build.

## Why lessons repeated the same views

Before the first build step, the storyboard gave the AI a small vocabulary:

- **Per bit:** one of 14 patterns, up to two dataset IDs and up to eight focus
  IDs.
- **Per paragraph:** one of 13 cues, up to six targets, an optional card and an
  optional headline figure.

The pattern engine decided everything else: which layers, their colours and
line styles, the camera, and which marks appeared. The same pattern always
produced the same kind of view.

So the AI could not:

- **Draw on the map.** It could not draw a line, an arrow or an outline of its
  own, or put a name across a mountain range.
- **Show most real things.** Its five finders gave named outlines and routes,
  14 kinds of facility, named places, photos, and local water, power,
  transport and oil-gas networks in a box up to 0.8 degrees wide. Reservoirs
  as water bodies, the rivers and tunnels of a water system, or power lines by
  voltage were out of reach until step 2 of the build order. Rivers by
  catchment, land cover, towns growing over the years and the ground along a
  pipeline still are.
- **Use what is already built.** The map engine has 131 operations from the
  earlier map intelligence specification: buffers, nearest, routes, travel-time
  areas, network traces, split views, pen marks. The storyboard AI could ask
  for none of them. Its engine used a few internally: camera moves, labels,
  circles, pulses, trace, travel and headline figures.

The first step of the [build order](#suggested-build-order) is now built: each
bit can add up to four drawings, and each paragraph up to three moves. The AI
can draw lines, arrows, areas, circles and bands, use every pen mark, name a
region across the map, choose its shots, and ask for distances, what lies
within reach, the nearest place, true size and side-by-side maps.

The second step is built too: `find_features` finds real things of 58 kinds
in OpenStreetMap ([in lessons today](#in-lessons-today)) near a place or line,
in a box or across a country, each with its status (existing, under
construction, planned, disused). The map draws each in the look of its kind
and status.

The new set changes the vocabulary, not just the number of tools. The AI
composes each bit from a shot, a small cast of things on the map, and moves for
each paragraph ([How the AI composes a bit](#how-the-ai-composes-a-bit)).

## The nine families

| Family               | What it covers                                                                        |
| -------------------- | ------------------------------------------------------------------------------------- |
| 1. Find              | Real things and data, with their geometry, attributes, source and date                |
| 2. Draw              | Things on the map: real features, data layers and the teacher's own drawings          |
| 3. Style             | How things look: symbols by kind, colour, width, status, emphasis                     |
| 4. Frame             | The camera and the base map: shots, moves, 3D, insets, split views                    |
| 5. Move              | Motion and time: trace, flow, travel, grow, time-lapse, count                         |
| 6. Analyse           | Computed geography drawn on the map: distance, buffers, reach, catchments, profiles   |
| 7. Compare           | Swipe, side by side, true size, before and after                                      |
| 8. Explain alongside | Companions linked to the map: cross-sections, gauges, charts, timelines               |
| 9. Learner           | What the learner can do: inspect, find the answer on the map, move through years, ask |

## 1. Find: real things and data

Finders run while the AI researches, before it composes. Each returns:

- IDs the lesson can use;
- real geometry and recorded attributes;
- the source and its date;
- a clear "nothing found" or "cut short" when that happens.

| Tool              | What it gets                                                                                                                                                                           | Status                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `find.features`   | Real features of one or more kinds ([the feature list](#the-feature-list)) in an area, along a line or near a place. Filters: name, status, attribute (reservoirs over 100 million m³) | Partial: in lessons, 58 kinds from OpenStreetMap ([in lessons today](#in-lessons-today)), up to four a call, within 150 km of a found place or line, in a box up to 5 degrees, or across a country; name and status filters. Attribute filters and the other sources new |
| `find.named`      | The outline or line of one named thing: a lake, park, mining area, river, railway, pipeline                                                                                            | Lessons (`find_shapes`)                                                                                |
| `find.places`     | Coordinates of named places, and the mapped outline of a site (a building, works or port)                                                                                              | Lessons (`find_places`; outlines from OpenStreetMap through Nominatim, none for cities or boundaries)  |
| `find.network`    | A local system: its pipes or lines, its nodes and their recorded attributes                                                                                                            | Lessons (`get_local_infrastructure`: water, power, transport, oil-gas)                                 |
| `find.route`      | The real route between places: by road, rail, river or along a found network                                                                                                           | Partial: road routes through points (`find_shapes`). Rail, river and network routes are new            |
| `find.boundaries` | Areas at any administrative level, and special areas: water service areas, catchments, electoral wards, special economic zones, historical borders                                     | Partial: countries and provinces in lessons; districts (ADM2) built; the rest new                      |
| `find.data`       | Figures for areas and places: regional statistics, trade partners, World Bank indicators, peer countries                                                                               | Storyboard lessons (`get_dataset`); live lessons bring their own figures (`add_data`)                  |
| `find.history`    | Dated regional population, HDI or life expectancy, as frames                                                                                                                           | Built (`get_region_history`)                                                                           |
| `find.grid`       | Gridded data: population; elevation, built-up area by year, land cover, night lights, surface water by year, tree cover loss, rainfall                                                 | Partial: population grids built; the others new                                                        |
| `find.imagery`    | Satellite images: the current view; a dated scene for before and after                                                                                                                 | Partial: the satellite base map is in lessons; dated scenes new                                        |
| `find.photos`     | Licensed photos with credits; street-level photos                                                                                                                                      | Partial: photos in lessons (`find_images`); street level new                                           |
| `find.events`     | Dated events at places: earthquakes, fires, floods, protests, openings, each with its source                                                                                           | New                                                                                                    |
| `find.elevation`  | Heights at points or along a line, from an elevation model                                                                                                                             | New                                                                                                    |

### The feature list

The kinds `find.features` can return, how each is drawn by default, and where
its data comes from. "OSM" is OpenStreetMap.

| Family                  | Kinds                                                                                                                                                                                                                                                                  | Drawn as                                                                                              | Main sources                                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Water                   | reservoir, lake, dam wall, river (with flow direction and size), canal, water transfer tunnel, bulk pipeline, treatment works, wastewater works, pump station, storage reservoir or tower, borehole, spring, wetland, desalination plant, irrigation scheme, catchment | Water bodies filled blue with a shoreline; rivers widen downstream; pipes by diameter; works as icons | OSM; dams and reservoirs also Global Dam Watch / GRanD; rivers, lakes and catchments HydroSHEDS |
| Energy                  | power station by fuel, hydro plant, wind farm, solar farm, substation, transmission line by voltage, coal mine, oil or gas field, refinery, oil or gas pipeline, fuel depot, LNG terminal                                                                              | Plants coloured by fuel; lines by voltage; farms as outlines                                          | OSM; Global Energy Monitor and WRI power plant data                                             |
| Transport               | road by class, railway by use, station, port, berth, airport and runway, border crossing, bridge, tunnel, ferry route, bus rapid transit route, logistics hub                                                                                                          | Familiar road and rail styles; ports and airports as icons with their outline                         | OSM                                                                                             |
| Land and environment    | mountain peak, range, valley, plateau, desert, forest, grassland, farmland, protected area, coastline, island, glacier, land cover class                                                                                                                               | Outlines and fills; region names in spaced capitals                                                   | OSM, Natural Earth, ESA WorldCover                                                              |
| Settlements and people  | city, town, village, suburb, township, informal settlement, building footprints, built-up area by year, population grid, night lights                                                                                                                                  | Outlines, footprints and grids                                                                        | OSM, GHSL, WorldPop, NASA Black Marble                                                          |
| Government and services | boundaries at every level, capital, parliament, courts, ministries, police stations, prisons, military bases, embassies, schools, universities, hospitals, clinics, libraries, post offices, landfills                                                                 | Outlines and icons                                                                                    | OSM, geoBoundaries                                                                              |
| Economy and industry    | mine by commodity, quarry, industrial area, special economic zone, factory by sector, market, business district, plantation, fishing harbour, tourism site, cell mast, data centre, submarine cable and landing station                                                | Icons and outlines; cables as lines                                                                   | OSM; production and trade figures from `find.data`                                              |
| Hazards and climate     | flood zone, drought area, fire hotspot, earthquake, cyclone track, landslide area, rainfall, temperature, air quality station                                                                                                                                          | Areas, dated points and grids                                                                         | NASA FIRMS, USGS and other dated feeds                                                          |
| History and culture     | historical border, battle site, heritage site, religious site, historical route or railway                                                                                                                                                                             | Outlines, icons and dated lines                                                                       | OSM, Wikidata; historical borders need a licensed source                                        |

#### In lessons today

`find_features` (backend/features.py) returns these kinds from OpenStreetMap:

- **Water:** reservoir, lake, wetland, water tunnel, river, canal, water
  pipeline, dam, treatment works, wastewater works, pump station, water
  reservoir or tower, desalination plant, borehole, spring.
- **Energy:** solar farm, wind farm, power station (coloured by fuel),
  substation, power line (by voltage), oil or gas pipeline, refinery, oil or
  gas field.
- **Transport:** railway, station, major road, port, airport, border crossing,
  ferry route.
- **Land:** protected area, forest, glacier, island, peak.
- **Settlements:** city or town, suburb or township, informal settlement.
- **Services:** hospital, clinic, school, university, police station, prison,
  court, government office, embassy, military area, landfill.
- **Economy:** mine, industrial area, factory, market, data centre.
- **History and culture:** heritage site, battlefield, place of worship,
  attraction.

Areas come as outlines, the largest first; one too small to see at the
search's scale is shown as an icon. A reservoir with no name of its own takes
its dam wall's ("Vaal Dam reservoir"). A river's or railway's mapped segments
are joined into one line by name, and unnamed lines by operator and class.
Each search returns at most 60 features: every kind asked for takes its turn,
the named and largest or best known first, and the result says how many were
left out.

An icon for a mapped area up to 40 km² (a power station's site, a works, a
port) carries that outline, so a close or detail shot frames the real site
and draws its edge. A road can be found whole by its number: the name "N3"
matches the road's `ref`, and the line is labelled with it.

Found places and icons with an outline are drawn in one layer per scene, "As
mapped: the real outlines": a glowing amber edge with no fill, so a
satellite view still shows the building or works inside. The layer appears
when its places do.

## 2. Draw: put things on the map

Everything drawn is a cast member with an ID, so paragraphs can point at it,
move it or remove it. Each says what it rests on:

- **real**: from a finder;
- **data**: from a dataset;
- **illustrative**: the teacher's own drawing, drawn in the pen style and
  listed as illustrative in the legend.

### Real things

| Tool            | What the learner sees                                                                                                                       | Status                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `draw.features` | Found features in the look of their kind and status (existing, planned, under construction, disused), named, with their attributes on click | Lessons (a `find_features` dataset: its icons, lines and outlines together) |
| `draw.image`    | A georeferenced image laid on the map: a historical map, a plan from a report, with its credit                                              | New                                                                   |

### Data

| Tool              | What the learner sees                                                                    | Status                                                                |
| ----------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `draw.choropleth` | Areas coloured by value: sequential, diverging, categories, or two measures at once      | Lessons                                                               |
| `draw.symbols`    | Places as icons, or circles sized by value, ranked 1 = largest                           | Lessons                                                               |
| `draw.dots`       | Dot density: one dot per so many people or tonnes, spread inside each area               | Built                                                                 |
| `draw.heat`       | A glow where places cluster, weighted by value                                           | Built                                                                 |
| `draw.grid`       | Gridded values from `find.grid`                                                          | Partial: population grids built; other grids new                      |
| `draw.hexbins`    | Counts or sums in equal hexagons or squares                                              | Built (map engine)                                                    |
| `draw.contours`   | Lines of equal value                                                                     | Built (map engine)                                                    |
| `draw.flows`      | Lines from place to place: width by amount, arrows for direction, curved or straight     | Partial: trade partners in lessons; any origin-destination data built |
| `draw.network`    | The nodes and links of a system, physical or schematic                                   | Lessons                                                               |
| `draw.raised`     | Areas raised by value, on a stated visual scale                                          | Built                                                                 |
| `draw.columns`    | 3D columns standing on places, height by value                                           | New                                                                   |
| `draw.minicharts` | Small bars, pies or rings on places (a power station's fuel mix, a city's water sources) | New                                                                   |
| `draw.values`     | Numbers printed on areas or places                                                       | Lessons                                                               |

### The teacher's pen

| Tool             | What the learner sees                                                                                                                          | Status                                                                                                                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `draw.line`      | A line through places or coordinates, or along a real feature: solid, dashed or dotted, its width and colour, arrowheads, a label along it     | Partial: in lessons, through 2–12 places, areas or found features; solid, dashed or dotted; coloured; labelled along the line. Coordinates, width and following a feature's own course new |
| `draw.arrow`     | A movement arrow from A to B, optionally through stops: straight, curved or broad (like a migration arrow), width by value, labelled           | Partial: in lessons, from A to B through stops, curved between two ends, labelled. Broad arrows and width by value new                                                                     |
| `draw.area`      | An outline from corner points, around a set of places, as a band around a feature, or joining areas; filled, hatched or outline only, labelled | Partial: in lessons, an outline through three or more places and a band either side of a line; outlines around a set of places built; hatching and joined areas new                        |
| `draw.circle`    | A radius around a place, or rings at several distances, labelled                                                                               | Lessons (a circle around up to six places, or rings around one)                                                                                                                            |
| `draw.marker`    | A point with an icon, a number badge and a label                                                                                               | Partial: 45 icons and badges built; more icons new                                                                                                                                         |
| `draw.label`     | Free text at a place; a region's name in spaced capitals across it ("HIGHVELD"); a name along a river or road; a label with a leader line      | Partial: in lessons, labels at places, region names and a drawing's name along its line; leader lines built                                                                                |
| `draw.card`      | A card pinned to a feature: a fact, a figure, an organisation, a person, a quote, a photo, a small chart or a gauge                            | Partial: the first five in lessons; photo cards built; chart and gauge cards new                                                                                                           |
| `draw.measure`   | A distance line with its length; an area with its size; a height or depth marker ("dam wall: … m")                                             | Partial: distance lines in lessons; area and height markers new                                                                                                                            |
| `draw.marks`     | Pen marks: circle, cross, underline, bracket, pointer, pulse                                                                                   | Lessons                                                                                                                                                                                    |
| `draw.graticule` | Lines of latitude and longitude, the equator and the tropics                                                                                   | New                                                                                                                                                                                        |

## 3. Style: how things look

| Tool               | What it controls                                                                                                                              | Status                                                                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `style.kind`       | The default look of every feature kind (water blue, power lines by voltage, rail with ticks, roads by class), so the AI never designs symbols | Lessons: every `find_features` kind has a colour, width and dash (power lines wider by voltage, railways with sleepers, roads by class, tunnels dotted); lines and outlines from `find_shapes` and local networks are coloured by kind |
| `style.status`     | Existing, planned (dashed), under construction (hatched), disused (grey)                                                                      | Lessons: planned dashed and fainter; under construction short-dashed, areas hatched, icons ringed in amber; disused grey and dotted, icons faded |
| `style.set`        | Colour or palette, opacity, line width (fixed or by value), dashes, arrowheads, icon, label size                                              | Built (lessons choose only the palette)                                                                                             |
| `style.emphasis`   | Highlight, glow, pulse, outline, isolate, or dim everything else (spotlight)                                                                  | Partial: spotlight and highlight in lessons; the rest built                                                                         |
| `style.quietBase`  | Grey out the base map so the subject stands out                                                                                               | New                                                                                                                                 |
| `style.xray`       | Show buried pipes and tunnels on top of satellite imagery                                                                                     | New                                                                                                                                 |
| `style.order`      | Bring a layer to the front                                                                                                                    | Built                                                                                                                               |
| `style.baseLabels` | The base map's own labels: all, the main ones, or none                                                                                        | Built                                                                                                                               |

## 4. Frame: camera and base map

| Tool               | What the learner sees                                                                                                                              | Status                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `frame.shot`       | A named shot size: establishing (the country in its region), wide (a region), medium (a city), close (a dam wall, a port), detail (a pump station) | Lessons: country, wide, medium, close and detail shots, chosen per paragraph. A close or detail shot of a found site frames its mapped outline; the detail shot fills the view with it (the `site` scale, satellite, tilted) |
| `frame.fit`        | Frame chosen targets, clear of the reading panel                                                                                                   | Lessons                                                                                              |
| `frame.flyTo`      | Fly to a target                                                                                                                                    | Lessons                                                                                              |
| `frame.zoom`       | Step in or out from the current view                                                                                                               | Lessons                                                                                              |
| `frame.flyAlong`   | The camera follows a line: down a river, along a pipeline or a railway                                                                             | New                                                                                                  |
| `frame.orbit`      | The camera circles slowly around a feature                                                                                                         | New                                                                                                  |
| `frame.tilt`       | Tilt and turn for depth; tilt in from flat to reveal the relief                                                                                    | Partial: close shots and the relief shot tilt in lessons, at angles the engine chooses               |
| `frame.terrain`    | 3D relief, with a stated exaggeration                                                                                                              | Partial: 3D relief in lessons (the relief shot); exaggeration new                                    |
| `frame.projection` | A flat map, or a globe for flows between continents                                                                                                | New                                                                                                  |
| `frame.base`       | Detailed, terrain, satellite or plain; shaded relief, outline only, or a historical map                                                            | Partial: the first four in lessons; the rest new                                                     |
| `frame.buildings`  | 3D buildings where footprints and heights exist                                                                                                    | Built                                                                                                |
| `frame.inset`      | An overview map showing where the view is; a magnifier showing a close-up beside the wide view                                                     | Partial: the overview map in lessons; the magnifier new                                              |
| `frame.split`      | Two to four maps side by side, with linked cameras                                                                                                 | Partial: two maps in lessons, for a compare part; three or four built                                |

## 5. Move: motion and time

| Tool             | What the learner sees                                                                                                                                  | Status                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `move.trace`     | A line draws itself                                                                                                                                    | Lessons (found and drawn lines)                                                 |
| `move.flow`      | Dashes or particles run along lines in the direction of flow, faster or denser for bigger amounts: water in mains, power along lines, goods along rail | Partial: animated arcs built; flow on real lines new                            |
| `move.travel`    | A token travels through stops along real geometry: a water drop, a truck, a ship                                                                       | Partial: a token between places in lessons; icons and following real lines new  |
| `move.pulse`     | A ripple at places, for events                                                                                                                         | Lessons                                                                         |
| `move.reveal`    | Things appear one by one: in a set order, by rank or by date                                                                                           | Partial: in lessons, a paragraph shows a drawing or places; by rank or date new |
| `move.timelapse` | Years play in turn: area data; grids; dated features, such as power stations appearing in their opening year                                           | Partial: area data in lessons; grids and dated features new                     |
| `move.grow`      | Something spreads: a city's built-up area, a fire, a flood, a drought                                                                                  | New                                                                             |
| `move.count`     | A figure counts up over the map                                                                                                                        | Lessons                                                                         |
| `move.fill`      | A level rises or falls: a reservoir's fill level, a budget being spent                                                                                 | New                                                                             |
| `move.morph`     | Boundaries change shape between dates                                                                                                                  | New                                                                             |
| `move.pause`     | Nothing changes while the paragraph plays                                                                                                              | Lessons                                                                         |

## 6. Analyse: computed geography

Each result is drawn on the map and keeps its method, units and sources, so the
explanation can quote it.

| Tool                 | Question it answers                                                 | Status                                                                                                     |
| -------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `analyse.distance`   | How far, in a straight line or along a network                      | Partial: straight-line distance in lessons (`measure`); along a network built                              |
| `analyse.area`       | How big                                                             | Built                                                                                                      |
| `analyse.buffer`     | What lies within 5 km of the river                                  | Partial: in lessons, the part's places within a distance of a place or line (`within`); any features built |
| `analyse.nearest`    | Which clinic is closest                                             | Partial: in lessons, the nearest of the part's places; among any features built                            |
| `analyse.within`     | Which mines are inside protected areas                              | Built                                                                                                      |
| `analyse.aggregate`  | How many, or how much, in each province                             | Built                                                                                                      |
| `analyse.density`    | Where things cluster: hexagons, clusters or heat                    | Built                                                                                                      |
| `analyse.route`      | The fastest road route                                              | Built (needs an openrouteservice key)                                                                      |
| `analyse.reach`      | What can be reached in 30 minutes                                   | Built (needs an openrouteservice key)                                                                      |
| `analyse.network`    | What a reservoir supplies, what feeds a substation, what is cut off | Built (needs connected network data)                                                                       |
| `analyse.coverage`   | Which areas are far from any clinic                                 | Built                                                                                                      |
| `analyse.change`     | What changed between two years                                      | Built                                                                                                      |
| `analyse.normalise`  | Per person, share of the total, against a base year                 | Built                                                                                                      |
| `analyse.catchment`  | The land that drains to this dam                                    | New                                                                                                        |
| `analyse.downstream` | Where water from here flows                                         | New                                                                                                        |
| `analyse.profile`    | How the ground rises and falls along a pipeline or a road           | Partial: works from supplied heights; heights from an elevation model new                                  |
| `analyse.viewshed`   | What can be seen from a point                                       | New (low priority)                                                                                         |

## 7. Compare

| Tool                  | What the learner sees                                           | Status                                                             |
| --------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------ |
| `compare.swipe`       | Two years or two layers, with a slider between them             | Lessons                                                            |
| `compare.sideBySide`  | Two to four maps with linked cameras and shared scales          | Partial: two maps in lessons, for a compare part; up to four built |
| `compare.trueSize`    | One outline moved over another place at its true size           | Lessons                                                            |
| `compare.sameScale`   | Two places at the same scale side by side: two cities, two dams | New                                                                |
| `compare.beforeAfter` | Satellite images from two dates                                 | New                                                                |
| `compare.rank`        | Places in order, linked to the map                              | Built                                                              |

## 8. Explain alongside

Companions dock beside the map and stay linked to it: hovering an item lights
up its place.

| Tool               | What it shows                                                          | Status                                                       |
| ------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------ |
| `explain.chart`    | Bar and pie; line, stacked, Sankey and the other chart types           | Partial: bar and pie in lessons; the other chart types built |
| `explain.flow`     | A chain of who does what, or where the money goes                      | Lessons                                                      |
| `explain.profile`  | A cross-section: the ground along a pipeline, a dam wall in section    | New                                                          |
| `explain.gauge`    | A level or a share: how full a reservoir is, how much capacity is used | New                                                          |
| `explain.timeline` | Dated events, linked to the map's year                                 | Built                                                        |
| `explain.table`    | Tables, statistics, rankings, a glossary, profiles, quotes             | Built                                                        |
| `explain.quiz`     | A question whose answers are linked to the map                         | Built (lessons ask questions at the ends of chapters)        |
| `explain.photo`    | A licensed photo; a street-level photo                                 | Partial: photos built; street level new                      |

## 9. Learner

| Tool              | What the learner can do                                                 | Status                            |
| ----------------- | ----------------------------------------------------------------------- | --------------------------------- |
| `learner.inspect` | Click anything for its details, source and date                         | Lessons                           |
| `learner.findIt`  | Find the answer on the map ("click the reservoir that supplies Soweto") | Built                             |
| `learner.slider`  | Move through the years                                                  | Lessons (when the data has years) |
| `learner.toggle`  | Switch layers and categories on and off                                 | Lessons                           |
| `learner.measure` | Drag a measuring line or a true-size outline                            | Built                             |
| `learner.ask`     | Ask the teacher about the selected thing                                | Lessons                           |
| `learner.whatIf`  | Move a slider through a labelled scenario ("if the dam were 30 % full") | New (low priority)                |

## How the AI composes a bit

Today each bit is a pattern with up to four drawings, and each paragraph a cue
with up to three moves
([storyboard lessons](ai-teaching-canvas.md#map-first-storyboard-lessons-default)).
In the full set each bit has:

- **A shot:** where the camera starts, and the base map.
- **A cast:** at most five things on the map (found features, data layers,
  drawings), each with an ID and what it rests on.
- **Moves for each paragraph:** one to three tools from Frame, Draw, Style,
  Move, Analyse and Compare, pointing at cast IDs. A paragraph's emphasis clears
  when the next one starts, as it does now.

The 14 patterns stay as **presets**. A preset fills in the shot, cast and moves,
and the AI can add to it or override it. A bit that keeps the previous map
keeps its shot and cast.

The AI's instructions list the families and presets, with a compact reference
of each tool's arguments. The engine checks every move against the cast before
it draws the bit.

```json
{
  "id": "highlands-water",
  "title": "Water from the Lesotho highlands",
  "shot": {
    "size": "wide",
    "targets": ["katse-reservoir", "transfer-tunnel"],
    "base": "terrain",
    "tilt": 40
  },
  "cast": [
    { "id": "katse-reservoir", "find": "features", "kind": "reservoir" },
    { "id": "katse-dam", "find": "features", "kind": "dam" },
    { "id": "transfer-tunnel", "find": "named", "kind": "water-tunnel" },
    {
      "id": "to-the-vaal",
      "draw": "arrow",
      "from": "katse-dam",
      "to": "vaal-reservoir",
      "restsOn": "illustrative",
      "label": "Released into the Vaal system"
    }
  ],
  "paragraphs": [
    {
      "text": "…",
      "moves": [
        { "do": "frame.flyTo", "target": "katse-dam", "shot": "close" },
        {
          "do": "draw.card",
          "anchor": "katse-dam",
          "kind": "stat",
          "title": "Katse Dam",
          "figure": "…"
        }
      ]
    },
    {
      "text": "…",
      "moves": [
        { "do": "move.trace", "target": "transfer-tunnel" },
        { "do": "frame.flyAlong", "target": "transfer-tunnel" }
      ]
    },
    {
      "text": "…",
      "moves": [
        { "do": "move.flow", "target": "transfer-tunnel" },
        { "do": "explain.profile", "target": "transfer-tunnel" }
      ]
    }
  ]
}
```

The paragraphs and figures (…) come from research, as they do now.

## Rules that keep it readable and honest

- **One idea at a time.** At any moment, at most: three emphasised layers, two
  cards, one headline figure, one moving effect and about eight labels. The
  engine enforces this and reports it to the lesson critic.
- **Real or illustrative, always.** Only finders supply real geometry. A drawn
  line or area is illustrative: drawn in the pen style and marked so in the
  legend. A drawn line is never labelled as a real railway, pipeline or power
  line.
- **Nothing found means nothing drawn.** When a finder returns nothing, the bit
  changes its shot or says the data isn't published. It never draws a guess.
- **Every thing has its source and date**, shown when the learner clicks it.
- **Motion follows the reading.** Effects run within the paragraph's reading
  time. With reduced motion, each effect has a still version.
- **Bounded data.** Finders search bounded areas, cap the number of features
  (simplifying long lines), report what they cut, and cache results.

## Data sources

Terms are linked where they were checked. The others must be confirmed before
use.

| Source                                                          | What it gives                                                                              | Terms                                                                                                                                                                      |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenStreetMap (Overpass API)                                    | Almost every feature kind above, worldwide                                                 | ODbL, credited "© OpenStreetMap contributors" (already used)                                                                                                               |
| OpenStreetMap via [Postpass](https://github.com/woodpeck/postpass) (Geofabrik) | The same data as SQL with GeoJSON answers, updated every few minutes: used by `find_features`. The public Overpass servers were full or down in December 2026; the older finders still use them | ODbL, as above. Postpass publishes no usage limits: searches send one to three small queries, and answers are cached for an hour                                           |
| Natural Earth                                                   | Small-scale rivers, lakes and physical regions                                             | Public domain                                                                                                                                                              |
| Wikidata                                                        | Facts about named features: capacity, height, opening year                                 | CC0                                                                                                                                                                        |
| geoBoundaries, WorldPop                                         | Boundaries; population grids                                                               | Already used, with their credits                                                                                                                                           |
| HydroSHEDS (HydroRIVERS, HydroLAKES, HydroBASINS, HydroATLAS)   | Rivers with flow direction and size; lakes and reservoirs; nested catchments               | [HydroATLAS is CC BY 4.0](https://hydrosheds.org/hydroatlas); confirm each of the other products                                                                           |
| Global Dam Watch, GRanD, GeoDAR                                 | Dams and reservoirs with height, capacity and year                                         | Confirm for each dataset ([Global Dam Watch paper](https://pmc.ncbi.nlm.nih.gov/articles/PMC11461629))                                                                     |
| JRC Global Surface Water v1.4                                   | Yearly water extent 1984–2021 at 30 m: reservoirs filling and shrinking                    | [Free with the credit "Source: EC JRC/Google"](https://developers.google.com/earth-engine/datasets/catalog/JRC_GSW1_4_YearlyHistory) and a citation of Pekel et al. (2016) |
| GHSL built-up surface (R2023A)                                  | Built-up area 1975–2030 in 5-year steps (modelled between and after observed years), 100 m | [CC BY 4.0](https://registry.opendata.aws/ghs-built-s/)                                                                                                                    |
| ESA WorldCover                                                  | Land cover at 10 m, 2020 and 2021                                                          | [CC BY 4.0](https://worldcover2021.esa.int/download)                                                                                                                       |
| Copernicus DEM (GLO-30)                                         | Elevation for profiles, relief and catchments                                              | [Free licence with a source notice](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM)        |
| Global Energy Monitor, WRI power plant database                 | Power plants, pipelines and mines, with capacities                                         | Confirm                                                                                                                                                                    |
| NASA (Black Marble night lights, FIRMS fires), USGS earthquakes | Night lights, fire hotspots, earthquakes                                                   | Confirm                                                                                                                                                                    |
| Mapillary                                                       | Street-level photos                                                                        | Confirm                                                                                                                                                                    |
| CShapes 2.0                                                     | Country borders 1886–2019                                                                  | Unclear and possibly non-commercial ([the paper is CC BY-NC](https://www.research-collection.ethz.ch/handle/20.500.11850/487987?show=full)); confirm                       |
| Dated satellite imagery                                         | Before-and-after scenes                                                                    | Choose a provider; terms vary by provider and year                                                                                                                         |

## Suggested build order

1. **Composition and the pen.** Shots, casts and moves per paragraph; presets
   from the 14 patterns; `draw.line`, `draw.arrow`, `draw.area`, `draw.label`
   and `style.kind`. Make the built pen marks, analysis and split views
   reachable. This is the biggest gain and needs no new data.
   - Built for lessons: drawings, moves and shots for each paragraph, every
     pen mark, region names, kind colours for found lines and outlines,
     distance, within reach, nearest, true size and side-by-side maps. The
     lesson checks count the parts that draw or measure, and the critic must
     add drawings where a lesson or a chapter has too few.
   - Still to do: a bit's own shot and cast in place of the pattern's, and the
     rest of the built analysis (routes, reach, networks, totals by area).
2. **Real things.** `find.features` with the OpenStreetMap feature list, drawn
   by kind and status.
   - Built for lessons: `find_features` with 58 kinds ([in lessons
     today](#in-lessons-today)), near a found place or line, in a box or
     across a country, with name and status filters. One dataset per search,
     drawn as icons, lines and outlines in the look of their kind and status,
     with each feature's recorded attributes and source on click. The legend
     keys each kind and status.
   - Still to do: attribute filters (capacity, voltage, diameter), the other
     sources (dam and reservoir records, HydroSHEDS rivers with flow
     direction, energy databases), rivers widening downstream, pipes by
     diameter, and moving the older finders off Overpass.
3. **Camera.** Fly along, orbit, tilt in, the magnifier inset.
   - Built for lessons: the detail shot and the `site` camera scale. A shot
     of a found building, works, port or road frames its mapped outline
     instead of a distance around a point. The live teacher hears back the
     view each paragraph showed.
   - Still to do: fly along, orbit, tilt in and the magnifier.
4. **Motion.** Flow on real lines, travel along real geometry, grow, fill.
5. **New grids.** Elevation (profiles and relief), built-up growth, surface
   water by year, land cover, night lights.
6. **Water paths.** Catchments and downstream paths.
7. **History.** Historical borders and dated imagery, once their licences are
   settled.
