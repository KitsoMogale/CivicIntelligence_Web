import facts from "@/data/example-lesson-facts.json";
import { adaptLegacyTour } from "./tour-runtime";
import { emptyIntelligence } from "./tour-schema";
import { registryFeatures } from "./map-intelligence";
import waterSnapshot from "@/data/rustenburg-water-example.json";
import economyExplanation from "@/data/kenya-economy-explanation.json";
import {
  areasLayerSchema,
  placesLayerSchema,
  linksLayerSchema,
  zonesLayerSchema,
  gridLayerSchema,
  shapesLayerSchema,
  tourStepSchema,
  newTeachingComponent,
  emptyTeachingDocument,
  reduceTeaching,
  type MapLayer,
  type TeachingComponent,
  type TourStep,
  type WebSource,
  type TeachingCommand,
} from "./teaching";
import type { Domain } from "./types";
import { NAIROBI_GRID, WORLDPOP_SOURCE } from "./population-grid";

/** Ready-made teaching examples, executed through the AI's ordinary command contract. */
export const exampleLessons = [
  {
    id: "kenya-economy-story",
    country: "KE",
    domain: "economy",
    title: "Kenya's economy, step by step",
    description:
      "Follow Kenya's industries, products, businesses, jobs and skills, one idea at a time.",
    tools: [
      "15-section story",
      "Industries and products",
      "Businesses, jobs and skills",
      "Production and trade flows",
    ],
    tryIt:
      "Follow tea, flowers, manufacturing, services and tourism. Explore business examples, employment figures, skills and trade connections, then answer the map question.",
  },
  {
    id: "rustenburg-water",
    country: "ZA",
    domain: "infrastructure",
    title: "Rustenburg's water network",
    description:
      "Explore actual reservoir points and bulk-pipe geometry from a dated public inventory, alongside newer supply evidence.",
    tools: [
      "Real pipe geometry",
      "Reservoir records",
      "Asset inspection",
      "Dated evidence",
    ],
    tryIt:
      "Click reservoirs and pipes to inspect their records. Compare the 2011 inventory with a 2026 project report and identify missing maintenance information.",
  },
  {
    id: "nairobi-heatmap",
    country: "KE",
    domain: "society",
    title: "Nairobi, cell by cell",
    description:
      "Explore a real, roughly 100-metre population grid with inspectable cell values and source dates.",
    tools: [
      "Detailed heatmap",
      "Native grid cells",
      "Colour and opacity",
      "Cell inspection",
    ],
    tryIt:
      "Zoom in, click a cell, then change colours or lower opacity to reveal the background map.",
  },
  {
    id: "kenya-population",
    country: "KE",
    domain: "society",
    title: "Where do Kenyans live?",
    description:
      "Compare four counties using the 2019 census, then find the largest on the map.",
    tools: ["Colour by value", "Linked ranking", "Map question"],
    tryIt:
      "Click a county, select a ranking row, then answer the map question.",
  },
  {
    id: "kenya-freight",
    country: "KE",
    domain: "infrastructure",
    title: "From the coast to the interior",
    description:
      "Follow Mombasa's freight connections to Nairobi and Naivasha.",
    tools: ["Animated flows", "Line annotations", "Process diagram"],
    tryIt:
      "Follow the arrows, click a connection and compare it with the diagram.",
  },
  {
    id: "sa-electricity",
    country: "ZA",
    domain: "infrastructure",
    title: "Three ways to make electricity",
    description:
      "Compare a coal, nuclear and hydro station by published installed capacity.",
    tools: ["Sized bubbles", "Category filters", "Linked chart"],
    tryIt:
      "Switch a fuel off in On this map, then click a chart bar to find its station.",
  },
  {
    id: "sa-government",
    country: "ZA",
    domain: "government",
    title: "Why three capitals?",
    description:
      "Find the institutions behind South Africa's capitals, including the court in Johannesburg.",
    tools: ["Institution icons", "Spotlight", "Satellite focus"],
    tryIt:
      "Move through the cities, select an institution and try the local satellite step.",
  },
  {
    id: "east-africa-time",
    country: "KE",
    domain: "society",
    title: "Population across time",
    description:
      "Watch Kenya, Uganda and Tanzania change across four dated World Bank observations.",
    tools: ["Year playback", "Four map views", "Linked timeline"],
    tryIt:
      "Move the year slider, use Play, then pan or zoom the four comparison maps.",
  },
  {
    id: "sa-province-size",
    country: "ZA",
    domain: "government",
    title: "A big province is not a big population",
    description:
      "Compare Gauteng with the Northern Cape using real province outlines.",
    tools: ["True-size outline", "Area bracket", "Boundary highlight"],
    tryIt:
      "Drag the copied Gauteng outline. Its original boundary stays in place.",
  },
  {
    id: "kenya-distance",
    country: "KE",
    domain: "infrastructure",
    title: "Distance is not travel time",
    description:
      "Explore distance bands around Nairobi and an illustrative study area in the Rift Valley.",
    tools: [
      "Distance rings",
      "Draggable measure",
      "Terrain",
      "Teaching polygon",
    ],
    tryIt:
      "Drag either measurement handle, switch the background, and inspect the distance rings.",
  },
] as const satisfies ReadonlyArray<{
  id: string;
  country: string;
  domain: Domain;
  title: string;
  description: string;
  tools: readonly string[];
  tryIt: string;
}>;
export type ExampleLessonId = (typeof exampleLessons)[number]["id"];

const source = (
  title: string,
  url: string,
  date: string | null,
): WebSource => ({ title, url, date });
const geo = source(
  "GeoNames city coordinates · CC BY 4.0",
  "https://download.geonames.org/export/dump/",
  facts.retrievedAt,
);
const census = source(
  "KNBS · 2019 census, population by county",
  "https://repository.knbs.or.ke/entities/publication/2521aa6d-1c77-4929-b238-f2d4db65ceab",
  "2019",
);
const ports = source(
  "Kenya Ports Authority · Inland Container Depots",
  "https://www.kpa.co.ke/Ports/InlandContainerDepots",
  facts.retrievedAt,
);
const eskom = source(
  "Eskom · Generation Plant Mix, revision 29",
  "https://www.eskom.co.za/wp-content/uploads/2024/07/GX-0001-Generation-Plant-Mix-Rev-29.pdf",
  "July 2024",
);
const wri = source(
  "WRI Global Power Plant Database v1.3 · coordinates · CC BY 4.0",
  "https://datasets.wri.org/dataset/globalpowerplantdatabase",
  "2021",
);
const government = source(
  "South African Government · Provinces",
  "https://www.gov.za/about-sa/south-africas-provinces",
  facts.retrievedAt,
);
const courts = source(
  "Department of Justice · Courts in South Africa",
  "https://www.justice.gov.za/about/sa-courts.html",
  facts.retrievedAt,
);
const capitals = source(
  "South African Government · Capitals and institutions",
  "https://www.gov.za/about-sa/south-africa-glance-1",
  facts.retrievedAt,
);
const worldBank = source(
  "World Bank · Population, total (SP.POP.TOTL)",
  "https://data.worldbank.org/indicator/SP.POP.TOTL",
  facts.retrievedAt,
);
const boundaries = source(
  "geoBoundaries · OCHA/MDB province boundaries · CC BY 3.0 IGO",
  "https://www.geoboundaries.org/api/current/gbOpen/ZAF/ADM1/",
  "2020 boundary edition · simplified for display",
);

const cities = (country: "KE" | "ZA", names: string[]) =>
  facts.cities[country]
    .filter((c) => names.includes(c.name))
    .map((c) => ({
      id: c.name.toLowerCase().replaceAll(" ", "-"),
      label: c.name,
      longitude: c.longitude,
      latitude: c.latitude,
      precision: "approximate",
      approximate: true,
      category: "city",
      detail:
        "City reference point, not an exact institution or terminal address.",
      value: null,
      sourceUrl: geo.url,
    }));
function panel(
  id: string,
  kind: TeachingComponent["kind"],
  title: string,
  sources: WebSource[],
  patch: Partial<TeachingComponent> = {},
) {
  return { ...newTeachingComponent(kind), id, title, sources, ...patch };
}
function step(
  id: string,
  title: string,
  text: string,
  layers: string[],
  patch: Partial<TourStep> = {},
): TourStep {
  return tourStepSchema.parse({
    id,
    title,
    text,
    layers,
    focus: [],
    fit: [],
    panel: null,
    points: [],
    callouts: [],
    spotlight: [],
    basemap: "plain",
    scale: "auto",
    durationMs: 900,
    ...patch,
  });
}
const mark = (
  kind: TourStep["marks"][number]["kind"],
  target: string,
  text: string,
  to = "",
  color: TourStep["marks"][number]["color"] = "amber",
) => ({ kind, target, to, text, color });
type Content = {
  layers: MapLayer[];
  components: TeachingComponent[];
  steps: TourStep[];
};

function population(): Content {
  const areas = facts.counties.map((c) => ({
    id: c.id,
    label: c.name,
    value: c.population,
    category: "Selected county",
    detail:
      "Total residents counted in the 2019 census. This is a county total, not population density or a present-day estimate.",
  }));
  const nairobi = areas.find((a) => a.label.startsWith("Nairobi"))!.id;
  const selected = areas.map((a) => a.id);
  const layer = areasLayerSchema.parse({
    id: "county-population",
    kind: "areas",
    title: "Four counties · census population",
    style: "heat",
    unit: "people",
    palette: "blues",
    labels: "values",
    areas,
    sources: [census],
    asOf: "2019",
    options: {
      howToRead:
        "Darker blue means more people. Only four selected counties are coloured; blank counties were not included.",
      format: {
        style: "number",
        compact: true,
        approximate: false,
        decimals: 2,
      },
    },
  });
  const ranking = panel(
    "county-ranking",
    "ranking",
    "Residents counted in 2019",
    [census],
    {
      asOf: "2019",
      columns: ["County", "Residents"],
      rows: [...areas]
        .sort((a, b) => b.value - a.value)
        .map((a) => ({
          id: "rank-" + a.id,
          cells: [a.label, a.value.toLocaleString("en")],
          value: a.value,
          unit: "people",
          year: "2019",
          mapRef: a.id,
        })),
    },
  );
  return {
    layers: [layer],
    components: [ranking],
    steps: [
      step(
        "population-overview",
        "Four counties, one census",
        "Colour answers a specific question: how many people were counted in each county in 2019? The four coloured counties are a selection, not a complete map of Kenya's population.",
        [layer.id],
        {
          fit: ["KE"],
          panel: ranking.id,
          points: [
            "Click a coloured county to see its exact count and source.",
          ],
        },
      ),
      step(
        "population-nairobi",
        "Nairobi stands out",
        "Nairobi City County counted 4,397,073 people, more than any of the other three selected counties. The map locates the county; the ranking lets you compare totals precisely.",
        [layer.id],
        {
          fit: selected.filter(
            (id) => id !== areas.find((a) => a.label.startsWith("Mombasa"))!.id,
          ),
          focus: [nairobi],
          spotlight: [nairobi],
          spotlightStrength: 0.55,
          panel: ranking.id,
          marks: [mark("pointer", nairobi, "4.40 million in 2019")],
          points: ["Select a ranking row to locate that county on the map."],
        },
      ),
      step(
        "population-question",
        "Try finding the largest",
        "Use the colours and ranking to find the most populous of these four counties.",
        [layer.id],
        {
          fit: ["KE"],
          panel: ranking.id,
          task: {
            prompt:
              "Click the county with the largest 2019 population among this selection.",
            answers: [nairobi],
            explain:
              "Nairobi City County recorded 4,397,073 residents. Population total and population density answer different questions.",
          },
        },
      ),
      step(
        "population-recap",
        "Read the map carefully",
        "A population map works when its measure, date and coverage are clear.",
        [layer.id],
        {
          fit: ["KE"],
          recap: true,
          points: [
            "The counts are from the 2019 census.",
            "Nairobi is largest among these four counties.",
            "Blank counties are outside this selection; a large outline does not mean more people.",
          ],
        },
      ),
    ],
  };
}

function freight(): Content {
  const places = placesLayerSchema.parse({
    id: "freight-cities",
    kind: "places",
    title: "Freight connection reference cities",
    unit: "",
    display: "icons",
    labels: "all",
    places: cities("KE", ["Mombasa", "Nairobi", "Naivasha"]).map((c) => ({
      ...c,
      category: c.id === "mombasa" ? "port" : "rail",
      detail:
        "Approximate city anchor for a documented port–inland-depot connection. This marker is not the terminal entrance.",
    })),
    sources: [geo, ports],
    asOf: facts.retrievedAt,
  });
  const links = linksLayerSchema.parse({
    id: "freight-links",
    kind: "links",
    title: "Port to inland depots · schematic",
    unit: "",
    curved: true,
    animated: true,
    dash: "dashed",
    color: "teal",
    links: [
      {
        id: "mombasa-nairobi",
        from: "mombasa",
        to: "nairobi",
        label: "Mombasa → Nairobi",
        detail:
          "KPA documents rail service between Mombasa and the Nairobi inland container depot. This arc explains the connection; it is not surveyed railway geometry or a freight-volume measurement.",
        value: null,
        physical: false,
        via: [],
        directed: true,
      },
      {
        id: "mombasa-naivasha",
        from: "mombasa",
        to: "naivasha",
        label: "Mombasa → Naivasha",
        detail:
          "KPA documents the Naivasha inland container depot and its SGR connection. The arc is schematic; its width does not represent cargo volume.",
        value: null,
        physical: false,
        via: [],
        directed: true,
      },
    ],
    sources: [ports],
    asOf: facts.retrievedAt,
    options: {
      width: 4,
      arrows: "end",
      howToRead:
        "Dashed moving arcs show documented connections, not the exact railway path or live cargo.",
    },
  });
  const flow = panel(
    "freight-process",
    "flow",
    "How an inland depot extends a port",
    [ports],
    {
      text: "A simplified explanation of the connection, not a live consignment tracker.",
      nodes: [
        {
          id: "arrival",
          label: "Port handling",
          detail: "Cargo enters the port system at Mombasa.",
          mapRef: "mombasa",
        },
        {
          id: "transfer",
          label: "Rail connection",
          detail: "Rail links the coast with inland depots.",
          mapRef: "nairobi",
        },
        {
          id: "inland",
          label: "Inland handling",
          detail:
            "Customers can receive and consolidate cargo at an inland depot.",
          mapRef: "naivasha",
        },
      ],
      edges: [
        {
          id: "freight-e1",
          source: "arrival",
          target: "transfer",
          label: "Move inland",
          value: null,
        },
        {
          id: "freight-e2",
          source: "transfer",
          target: "inland",
          label: "Handle near customers",
          value: null,
        },
      ],
    },
  );
  return {
    layers: [places, links],
    components: [flow],
    steps: [
      step(
        "freight-port",
        "Start at the coast",
        "Mombasa connects maritime trade with Kenya's interior. Start with its coastal location, then reveal the inland connections.",
        [places.id],
        {
          fit: ["mombasa", "nairobi", "naivasha"],
          focus: ["mombasa"],
          marks: [mark("pointer", "mombasa", "Start at Mombasa")],
          panel: flow.id,
        },
      ),
      step(
        "freight-flow",
        "Bring port services inland",
        "Kenya Ports Authority describes rail connections to inland container depots in Nairobi and Naivasha. The moving arrows explain direction. Their curves and widths do not describe the actual track or cargo quantities.",
        [places.id, links.id],
        {
          fit: ["mombasa", "nairobi", "naivasha"],
          panel: flow.id,
          reveal: true,
          revealOrder: [places.id, links.id],
          marks: [
            mark("arrow", "mombasa", "Toward inland handling", "nairobi"),
          ],
          points: [
            "Click a dashed arc, then a diagram node, to see how both refer to the same places.",
          ],
        },
      ),
      step(
        "freight-inland",
        "Look at the inland end",
        "An inland depot brings handling services closer to customers away from the coast. The Nairobi marker is a city reference point; zooming to it does not locate the depot gate.",
        [places.id, links.id],
        {
          fit: ["nairobi", "naivasha"],
          scale: "region",
          panel: flow.id,
          spotlight: ["nairobi", "naivasha"],
          marks: [mark("bracket", "KE", "Coast and interior")],
          points: [
            "Use the source link for the depot's facilities and exact site details.",
          ],
        },
      ),
      step(
        "freight-recap",
        "A network has places and connections",
        "Read the geographical story and the handling process together.",
        [places.id, links.id],
        {
          fit: ["mombasa", "nairobi", "naivasha"],
          recap: true,
          points: [
            "Mombasa is the coastal port anchor.",
            "KPA documents the inland depot connections.",
            "The dashed arcs are explanatory connections, not railway geometry.",
          ],
        },
      ),
    ],
  };
}

function electricity(): Content {
  const places = facts.plants.map((p) => ({
    id: p.name.toLowerCase(),
    label: p.name,
    longitude: p.longitude,
    latitude: p.latitude,
    precision: "approximate",
    category: p.category,
    value: p.capacityMW,
    detail: `${p.category} generation. ${p.capacityMW.toLocaleString("en")} MW installed capacity in Eskom's July 2024 table; this is not today's output or availability. Coordinates are from WRI's 2021 database.`,
    sourceUrl: wri.url,
  }));
  const layer = placesLayerSchema.parse({
    id: "power-stations",
    kind: "places",
    title: "Three stations · installed capacity",
    unit: "MW",
    display: "bubbles",
    ranked: true,
    labels: "all",
    places,
    sources: [eskom, wri],
    asOf: "July 2024 capacity · 2021 coordinates",
    options: {
      size: "value",
      emphasis: "glow",
      howToRead:
        "Bubble area shows published installed MW; colour identifies fuel. These three stations are a selection, not the full generating fleet.",
    },
  });
  const chart = panel(
    "power-chart",
    "chart",
    "Installed capacity · July 2024",
    [eskom],
    {
      asOf: "July 2024",
      text: "Capacity is the rated size of a plant. It is different from electricity generated over a period and from capacity available today.",
      series: [
        {
          name: "Installed capacity",
          unit: "MW",
          points: places.map((p) => ({
            label: p.label,
            value: p.value,
            mapRef: p.id,
          })),
        },
      ],
    },
  );
  return {
    layers: [layer],
    components: [chart],
    steps: [
      step(
        "power-overview",
        "Different sources, different places",
        "Kendal uses coal, Koeberg uses nuclear energy, and Gariep uses moving water. Each bubble locates a real station; its size compares the installed capacities published in July 2024.",
        [layer.id],
        {
          fit: places.map((p) => p.id),
          panel: chart.id,
          points: [
            "Click a station or a bar to connect the number with its location.",
          ],
        },
      ),
      step(
        "power-filter",
        "Separate the technologies",
        "The legend's category switches let you isolate a fuel without rebuilding the lesson. Turn coal off to compare Koeberg and Gariep, then turn it back on.",
        [layer.id],
        {
          fit: places.map((p) => p.id),
          panel: chart.id,
          points: [
            "Open On this map and toggle a fuel category.",
            "The AI can operate these same category filters.",
          ],
        },
      ),
      step(
        "power-koeberg",
        "One plant, close up",
        "Koeberg is near Cape Town. Its published installed capacity in this example is 1,934 MW. The camera can move from a national comparison to a local view of the selected station.",
        [layer.id],
        {
          fit: ["koeberg"],
          scale: "local",
          basemap: "satellite",
          bearing: 15,
          focus: ["koeberg"],
          marks: [mark("circle", "koeberg", "Nuclear generation")],
          points: [
            "Imagery dates vary; the satellite view does not show live operation.",
          ],
        },
      ),
      step(
        "power-recap",
        "Capacity is only one part of the story",
        "The map compares selected plant locations and published rated capacities.",
        [layer.id],
        {
          fit: places.map((p) => p.id),
          panel: chart.id,
          recap: true,
          points: [
            "Bubble area compares installed capacity, using July 2024 figures.",
            "Fuel colours and filters separate three technologies.",
            "Installed MW does not measure today's available power or annual generation.",
          ],
        },
      ),
    ],
  };
}

function governmentLesson(): Content {
  const roles: Record<
    string,
    { category: string; detail: string; badge: string }
  > = {
    pretoria: {
      category: "government",
      detail:
        "Administrative capital; the executive government is associated with Pretoria.",
      badge: "E",
    },
    "cape-town": {
      category: "parliament",
      detail: "Legislative capital and seat of Parliament.",
      badge: "L",
    },
    bloemfontein: {
      category: "court",
      detail:
        "Traditionally called the judicial capital; the Supreme Court of Appeal is based here.",
      badge: "A",
    },
    johannesburg: {
      category: "court",
      detail:
        "The Constitutional Court, South Africa's highest court, is based in Johannesburg. This matters when interpreting the three-capitals shorthand.",
      badge: "C",
    },
  };
  const layer = placesLayerSchema.parse({
    id: "government-cities",
    kind: "places",
    title: "Capitals and courts · city anchors",
    unit: "",
    display: "icons",
    labels: "all",
    places: cities(
      "ZA",
      Object.values(facts.cities.ZA).map((c) => c.name),
    ).map((c) => ({ ...c, ...roles[c.id] })),
    sources: [geo, government, courts, capitals],
    asOf: facts.retrievedAt,
    options: {
      size: "large",
      howToRead:
        "Icons identify government roles at approximate city centres, not exact building entrances.",
    },
  });
  const diagram = panel(
    "government-branches",
    "hierarchy",
    "Functions of national government",
    [government, courts, capitals],
    {
      nodes: [
        {
          id: "national",
          label: "National functions",
          detail:
            "A functional overview, not a chain of command over independent courts.",
          mapRef: "ZA",
        },
        {
          id: "executive",
          label: "Executive · Pretoria",
          detail: roles.pretoria.detail,
          mapRef: "pretoria",
        },
        {
          id: "legislature",
          label: "Legislature · Cape Town",
          detail: roles["cape-town"].detail,
          mapRef: "cape-town",
        },
        {
          id: "judiciary",
          label: "Courts",
          detail: "The courts exercise judicial authority independently.",
          mapRef: "ZA",
        },
        {
          id: "appeal",
          label: "Supreme Court of Appeal · Bloemfontein",
          detail: roles.bloemfontein.detail,
          mapRef: "bloemfontein",
        },
        {
          id: "constitutional",
          label: "Constitutional Court · Johannesburg",
          detail: roles.johannesburg.detail,
          mapRef: "johannesburg",
        },
      ],
      edges: [
        ["national", "executive"],
        ["national", "legislature"],
        ["national", "judiciary"],
        ["judiciary", "appeal"],
        ["judiciary", "constitutional"],
      ].map(([source, target], i) => ({
        id: "branch-" + i,
        source,
        target,
        label: "Function",
        value: null,
      })),
    },
  );
  return {
    layers: [layer],
    components: [diagram],
    steps: [
      step(
        "government-overview",
        "Three capitals describe different roles",
        "Pretoria is the administrative capital, Cape Town the legislative capital, and Bloemfontein the traditional judicial capital. The icons connect those names to their locations and functions.",
        [layer.id],
        {
          fit: ["pretoria", "cape-town", "bloemfontein"],
          panel: diagram.id,
          marks: [
            mark("pointer", "pretoria", "Executive"),
            mark("pointer", "cape-town", "Parliament"),
          ],
        },
      ),
      step(
        "government-courts",
        "The important court detail",
        "The Supreme Court of Appeal sits in Bloemfontein. The Constitutional Court, the country's highest court, sits in Johannesburg. Saying 'three capitals' alone leaves out this important distinction.",
        [layer.id],
        {
          fit: ["bloemfontein", "johannesburg"],
          panel: diagram.id,
          spotlight: ["bloemfontein", "johannesburg"],
          spotlightStrength: 0.65,
          focus: ["johannesburg"],
          callouts: [
            {
              anchor: "johannesburg",
              title: "Constitutional Court",
              text: "Located in Johannesburg; the marker is a city anchor.",
            },
          ],
        },
      ),
      step(
        "government-local",
        "Move from a role to a place",
        "The same lesson can change background and zoom to Cape Town. This is a city-centre reference point, so the marker should not be read as Parliament's exact address.",
        [layer.id],
        {
          fit: ["cape-town"],
          basemap: "satellite",
          scale: "local",
          bearing: -15,
          marks: [mark("circle", "cape-town", "Legislative capital")],
          points: ["Try changing the map background yourself."],
        },
      ),
      step(
        "government-recap",
        "Keep the institution attached to the place",
        "The map and diagram answer related questions: where are the functions based, and how do those functions differ?",
        [layer.id],
        {
          fit: ["pretoria", "cape-town", "bloemfontein", "johannesburg"],
          panel: diagram.id,
          recap: true,
          points: [
            "Pretoria and Cape Town anchor executive and legislative functions.",
            "Bloemfontein is home to the Supreme Court of Appeal.",
            "Johannesburg is home to the Constitutional Court.",
          ],
        },
      ),
    ],
  };
}

function time(): Content {
  const years = ["2000", "2010", "2020", "2024"] as const;
  const layer = areasLayerSchema.parse({
    id: "national-population",
    kind: "areas",
    title: "National population · World Bank",
    style: "heat",
    palette: "purples",
    unit: "people",
    labels: "values",
    areas: facts.population.map((c) => ({
      id: c.code,
      label: c.name,
      value: c.values["2024"],
      detail:
        "National population estimate from the World Bank series, retrieved " +
        facts.retrievedAt +
        ". These are country totals, not within-country distributions.",
      category: "National total",
    })),
    frames: years.slice(0, -1).map((label) => ({
      label,
      values: facts.population.map((c) => ({
        id: c.code,
        value: c.values[label],
      })),
    })),
    sources: [worldBank],
    asOf: "2024",
    options: {
      playSpeedMs: 1800,
      howToRead:
        "Colour compares national totals. Country area is not population density; view labels for the selected year.",
    },
  });
  const timeline = panel(
    "population-years",
    "timeline",
    "Choose an observation year",
    [worldBank],
    {
      events: years.map((year) => ({
        id: "observation-" + year,
        date: year,
        label: year + " population observation",
        detail: "Select to display this year on the map.",
        mapRef: "KE",
      })),
    },
  );
  const chart = panel(
    "population-history",
    "chart",
    "Three national population series",
    [worldBank],
    {
      chartType: "line",
      asOf: "2000, 2010, 2020, 2024",
      series: facts.population.map((c) => ({
        name: c.name,
        unit: "people",
        points: years.map((year) => ({
          label: year,
          value: c.values[year],
          mapRef: c.code,
        })),
      })),
    },
  );
  return {
    layers: [layer],
    components: [timeline, chart],
    steps: [
      step(
        "time-start",
        "Begin with a dated observation",
        "This map starts in 2000. Kenya, Uganda and Tanzania are coloured by their national population totals in the same year. Changing the year changes the observations, not just the label.",
        [layer.id],
        {
          fit: ["KE", "UG", "TZ"],
          year: "2000",
          panel: timeline.id,
          points: ["Use the year slider or select a timeline event."],
        },
      ),
      step(
        "time-play",
        "Watch the series move",
        "The four available years are 2000, 2010, 2020 and 2024. Playback moves between those observations. It does not invent values for the intervening years.",
        [layer.id],
        {
          fit: ["KE", "UG", "TZ"],
          year: "2024",
          panel: chart.id,
          points: [
            "Try Play and change its speed.",
            "The chart compares the same national series.",
          ],
        },
      ),
      step(
        "time-compare",
        "Hold all four years in view",
        "Four real geographic maps show the selected years side by side with a common numeric colour scale. Pan or zoom one view to move the others with it.",
        [layer.id],
        {
          fit: ["KE", "UG", "TZ"],
          panel: chart.id,
          compare: {
            left: layer.id,
            right: layer.id,
            leftYear: "2000",
            rightYear: "2010",
            layout: "small-maps",
            extra: [
              { layer: layer.id, year: "2020" },
              { layer: layer.id, year: "2024" },
            ],
          },
          points: [
            "Click Kenya in an older view: its details should show that view's year.",
          ],
        },
      ),
      step(
        "time-recap",
        "Keep scale, date and coverage consistent",
        "The comparison uses one indicator from one provider across four explicit years.",
        [layer.id],
        {
          fit: ["KE", "UG", "TZ"],
          year: "2024",
          panel: chart.id,
          recap: true,
          points: [
            "These figures are national population estimates.",
            "Each view retains its observation year.",
            "No county-level distribution or missing-year series is inferred.",
          ],
        },
      ),
    ],
  };
}

function provinceSize(): Content {
  const layer = areasLayerSchema.parse({
    id: "province-outlines",
    kind: "areas",
    title: "South Africa · nine province outlines",
    style: "categories",
    unit: "",
    labels: "names",
    areas: facts.provinces.map((p) => ({
      id: p.id,
      label: p.name,
      detail:
        "A real province outline. This lesson compares geographic extent; it does not colour population or income.",
      value: null,
      category: ["za-gauteng", "za-northern-cape"].includes(p.id)
        ? "Compared provinces"
        : "Other province",
    })),
    colors: [
      { category: "Compared provinces", color: "amber" },
      { category: "Other province", color: "teal" },
    ],
    sources: [government, boundaries],
    asOf: null,
    options: {
      opacity: 0.5,
      howToRead:
        "Colours identify the selected provinces; they are not population measurements.",
    },
  });
  const reading = panel(
    "province-reading",
    "panel",
    "Geographic size and population are different",
    [government, boundaries],
    {
      text: "The Northern Cape is South Africa's largest province by land area; Gauteng is its smallest. An outline answers how much territory a province covers. To learn how many people live there, ask for a sourced population layer with its own date. The copied outline is a teaching aid; it does not move or redraw any legal boundary.",
    },
  );
  return {
    layers: [layer],
    components: [reading],
    steps: [
      step(
        "size-overview",
        "Nine provinces, very different extents",
        "The map shows the real province outlines. Northern Cape is largest by land area, and Gauteng is smallest. Find their amber outlines before comparing them directly.",
        [layer.id],
        {
          fit: ["ZA"],
          panel: reading.id,
          focus: ["za-gauteng", "za-northern-cape"],
          marks: [mark("bracket", "za-northern-cape", "Largest province")],
          task: {
            prompt: "Click South Africa's smallest province by land area.",
            answers: ["za-gauteng"],
            explain:
              "Gauteng is the smallest province by land area. Its geographic size alone does not tell you its population.",
          },
        },
      ),
      step(
        "size-copy",
        "Place a same-scale copy on another province",
        "A copied Gauteng outline is moved onto Northern Cape for comparison. The map keeps the original provinces in place. Drag the copy's handle to try another placement.",
        [layer.id],
        {
          fit: ["za-northern-cape", "za-gauteng"],
          panel: reading.id,
          marks: [
            mark(
              "size",
              "za-gauteng",
              "Gauteng outline · moved copy",
              "za-northern-cape",
              "purple",
            ),
          ],
          points: [
            "Drag the handle; the original Gauteng boundary stays fixed.",
          ],
        },
      ),
      step(
        "size-border",
        "A boundary has its own meaning",
        "Zoom to Gauteng and read its outline as an administrative boundary. The bracket and pointer guide attention; they are annotations, not new geography.",
        [layer.id],
        {
          fit: ["za-gauteng"],
          scale: "region",
          spotlight: ["za-gauteng"],
          marks: [
            mark("bracket", "za-gauteng", "Small geographic extent"),
            mark("pointer", "za-gauteng", "Gauteng"),
          ],
          panel: reading.id,
        },
      ),
      step(
        "size-recap",
        "Choose a measure before drawing a conclusion",
        "The lesson compares real geographic extents with a movable teaching copy.",
        [layer.id],
        {
          fit: ["ZA"],
          panel: reading.id,
          recap: true,
          points: [
            "Northern Cape is the largest province by land area.",
            "Gauteng is the smallest province by land area.",
            "A population or income comparison needs its own sourced measurements.",
          ],
        },
      ),
    ],
  };
}

function distance(): Content {
  const places = placesLayerSchema.parse({
    id: "distance-cities",
    kind: "places",
    title: "Nairobi and nearby reference cities",
    unit: "",
    places: cities("KE", ["Nairobi", "Naivasha", "Eldoret"]),
    labels: "all",
    display: "dots",
    sources: [geo],
    asOf: facts.retrievedAt,
  });
  const rings = zonesLayerSchema.parse({
    id: "nairobi-rings",
    kind: "zones",
    title: "Distance from Nairobi · illustrative",
    unit: "km",
    style: "rings",
    color: "amber",
    zones: [25, 50, 100].map((radiusKm) => ({
      id: "ring-" + radiusKm,
      anchor: "nairobi",
      radiusKm,
      label: radiusKm + " km from city reference point",
      detail:
        "A geodesic distance band. It is not a travel-time contour, service boundary or road route.",
      value: radiusKm,
    })),
    sources: [geo],
    asOf: null,
    options: {
      howToRead:
        "Rings show geographic distance from an approximate city anchor, not driving time or service availability.",
    },
  });
  const polygon = zonesLayerSchema.parse({
    id: "study-envelope",
    kind: "zones",
    title: "Illustrative study envelope",
    unit: "",
    style: "fill",
    color: "purple",
    zones: [],
    polygons: [
      {
        id: "rift-study",
        anchors: ["nairobi", "naivasha", "eldoret"],
        label: "Illustrative teaching envelope",
        detail:
          "A polygon constructed between three city anchors for a planning exercise. It is not an official region, protected area, service boundary or transport corridor.",
        value: null,
      },
    ],
    sources: [geo],
    asOf: null,
    options: {
      opacity: 0.25,
      howToRead:
        "The purple envelope is a clearly illustrative polygon, not a surveyed boundary.",
    },
  });
  const notes = panel(
    "distance-reading",
    "panel",
    "What each distance tool tells you",
    [geo],
    {
      text: "The measurement line estimates surface distance between its handles. The rings show equal distances from Nairobi's approximate city reference point. Neither accounts for a road network, traffic, hills, access restrictions or transport schedules. Terrain provides context; a journey-time answer needs separately sourced route and travel information.",
    },
  );
  return {
    layers: [places, rings, polygon],
    components: [notes],
    steps: [
      step(
        "distance-rings",
        "Equal distance does not mean equal access",
        "These 25, 50 and 100 km rings share the same Nairobi reference point. A place on a ring is that far away geographically; the ring says nothing about how long a journey takes.",
        [places.id, rings.id],
        {
          fit: ["nairobi", "naivasha"],
          panel: notes.id,
          points: ["Click a ring to read its radius and limitations."],
        },
      ),
      step(
        "distance-measure",
        "Try moving the measurement",
        "The line measures between Nairobi and Naivasha, using city reference points. Drag either handle or use its arrow keys. Only the teaching measurement moves; the real city coordinates stay fixed.",
        [places.id, rings.id],
        {
          fit: ["nairobi", "naivasha"],
          panel: notes.id,
          marks: [
            mark("measure", "nairobi", "Geographic distance", "naivasha"),
          ],
          points: ["The displayed distance changes as you move a handle."],
        },
      ),
      step(
        "distance-terrain",
        "Bring in terrain and a study area",
        "Terrain helps explain why a straight distance alone cannot describe a journey. The purple triangle is an illustrative envelope between the three city anchors, useful for discussing a study area. It is not an official boundary.",
        [places.id, polygon.id],
        {
          fit: ["nairobi", "naivasha", "eldoret"],
          basemap: "terrain",
          view: "tilted",
          bearing: -10,
          panel: notes.id,
          reveal: true,
          revealOrder: [places.id, polygon.id],
          points: ["Select the purple envelope to inspect its meaning."],
        },
      ),
      step(
        "distance-recap",
        "Ask the right geographic question",
        "Use each tool for the question it can answer.",
        [places.id, rings.id, polygon.id],
        {
          fit: ["nairobi", "naivasha", "eldoret"],
          panel: notes.id,
          recap: true,
          points: [
            "A ring answers how far a point lies from an anchor.",
            "A movable measure compares geographic distances.",
            "Actual travel time needs route and transport data; the polygon is illustrative.",
          ],
        },
      ),
    ],
  };
}

function detailedHeatmap(): Content {
  const layer = gridLayerSchema.parse({
    ...NAIROBI_GRID,
    id: "nairobi-population-grid",
    kind: "grid",
    title: "Nairobi · population estimates at 100 m",
    unit: "people per cell",
    palette: "heat",
    maximum: 1000,
    sources: [WORLDPOP_SOURCE],
    asOf: "2025",
    options: {
      opacity: 0.8,
      howToRead:
        "Each pixel is a native WorldPop grid cell. Colours use a logarithmic scale; values at or above 1,000 share the top colour. Modelled people per cell, not measured household locations.",
    },
  });
  const city = placesLayerSchema.parse({
    id: "heatmap-reference",
    kind: "places",
    title: "Nairobi reference point",
    unit: "",
    display: "dots",
    places: cities("KE", ["Nairobi"]),
    labels: "auto",
    sources: [geo],
    asOf: facts.retrievedAt,
  });
  const reading = panel(
    "heatmap-reading",
    "panel",
    "How to read a detailed population grid",
    [WORLDPOP_SOURCE],
    {
      asOf: "2025 model estimates · R2025A release",
      text: "WorldPop allocates estimated population to 3-arc-second grid squares, roughly 100 metres wide near the equator. This small example contains 265 × 241 native cells around Nairobi, not the whole county or country. Warm colours mean more estimated people per cell; a logarithmic scale keeps low and high values visible. Click any cell to inspect its value. Missing cells remain missing, zero remains zero, and zooming in never adds detail beyond the native cells. The grid is modelled, not a live population feed or a count of individual households.",
    },
  );
  return {
    layers: [layer, city],
    components: [reading],
    steps: [
      step(
        "heatmap-overview",
        "A real grid, not county colouring",
        "This heatmap uses WorldPop's 2025 population estimates in roughly 100-metre cells around Nairobi. The warm patches come from individual grid values, not from smoothing a county total or a handful of city markers.",
        [layer.id, city.id],
        {
          fit: [layer.id],
          panel: reading.id,
          points: [
            "Open On this map to see the scale and change colours or opacity.",
            "This is a bounded local sample, not all of Nairobi County.",
          ],
        },
      ),
      step(
        "heatmap-cells",
        "Zoom in until the cells are visible",
        "The camera moves close to Nairobi's reference point. Squares stay distinct because the map retains native cells. Click a square to inspect its estimated people count and use Ask AI about this cell to discuss it.",
        [layer.id, city.id],
        {
          fit: ["nairobi"],
          scale: "auto",
          basemap: "detailed",
          panel: reading.id,
          points: [
            "Click away from the city dot to select a grid cell.",
            "A cell is not a building, household or exact person location.",
          ],
        },
      ),
      step(
        "heatmap-background",
        "Use imagery as context",
        "Lower the heatmap opacity to compare the estimates with the satellite background. The population grid is dated 2025; the imagery can have a different date. Neither is live, and visible buildings do not prove a cell's population value.",
        [layer.id, city.id],
        {
          fit: [layer.id],
          basemap: "satellite",
          panel: reading.id,
          points: [
            "Change opacity and colours in On this map.",
            "Try selecting both a coloured cell and a transparent cell.",
          ],
        },
      ),
      step(
        "heatmap-recap",
        "Detail still has a limit",
        "A detailed heatmap needs real local data and a clear explanation of what its colours mean.",
        [layer.id, city.id],
        {
          fit: [layer.id],
          panel: reading.id,
          recap: true,
          points: [
            "The values are WorldPop Global2 R2025A modelled population for 2025.",
            "The native grid is about 100 m near the equator; zooming adds no new evidence.",
            "Cell values, missing data, licence and colour scale remain inspectable.",
          ],
        },
      ),
    ],
  };
}

function kenyaEconomyStory(): Content {
  const research = (title: string) => {
    const found = economyExplanation.sources.find((s) =>
      s.title.includes(title),
    );
    if (!found) throw new Error("Missing economy source: " + title);
    return found;
  };
  const survey = research("Economic Survey 2026");
  const boundaries = research("county outlines");
  const ktda = research("Toror");
  const flowersSource = research("Flower Council");
  const cement = research("Bamburi");
  const digital = research("Safaricom");
  const tourismSource = research("Tourism Board");
  const energySource = research("KenGen");
  const trainingSource = research("Limuru");
  const skillsSource = research("Accredited courses");
  const averageSource = research("County value-added shares");
  const kericho = economyExplanation.regions.Kericho;
  const narok = economyExplanation.regions.Narok;
  const kiambu = economyExplanation.regions.Kiambu;
  const reference = freight();
  const originalHubs = reference.layers.find((l) => l.kind === "places")!;
  if (originalHubs.kind !== "places") throw new Error("Missing city anchors");
  const hubs = placesLayerSchema.parse({
    ...originalHubs,
    title: "Selected business areas · city references",
    sources: [geo, cement, digital, flowersSource, energySource, ports],
    places: originalHubs.places.map((p) => ({
      ...p,
      category:
        p.id === "nairobi" ? "company" : p.id === "naivasha" ? "farm" : "port",
      detail:
        p.id === "nairobi"
          ? "Nairobi business context: digital services, manufacturing and inland trade. Approximate city point, not a company headquarters or factory entrance."
          : p.id === "naivasha"
            ? "Naivasha regional reference: flower growing, nearby Olkaria geothermal operations and inland trade. Not an exact farm, plant or depot address."
            : "Mombasa city reference: port trade, cement production and coastal tourism. Not an exact terminal, factory or hotel address.",
    })),
  });
  const imports = reference.layers.find((l) => l.kind === "links")!;
  if (imports.kind !== "links") throw new Error("Missing trade connections");
  const exports = linksLayerSchema.parse({
    ...imports,
    id: "economy-exports",
    title: "Exports towards the coast · schematic",
    color: "amber",
    links: imports.links.map((link) => ({
      ...link,
      id: "export-" + link.id,
      from: link.to,
      to: link.from,
      label: "Inland depot → Mombasa",
      detail:
        "KPA documents export consolidation at inland depots. Schematic relationship, not an exact route or measured trade volume.",
    })),
  });
  const outline = areasLayerSchema.parse({
    id: "economy-country",
    kind: "areas",
    title: "Kenya",
    style: "outline",
    color: "grey",
    unit: "",
    areas: [
      {
        id: "KE",
        label: "Kenya",
        value: null,
        category: "",
        detail: "National context for the business examples.",
      },
    ],
    sources: [boundaries],
    asOf: null,
  });
  const region = (
    id: string,
    title: string,
    areaId: string,
    name: string,
    detail: string,
    evidence: WebSource,
  ) =>
    areasLayerSchema.parse({
      id,
      kind: "areas",
      title,
      style: "highlight",
      color: "teal",
      unit: "",
      labels: "names",
      areas: [
        {
          id: areaId,
          label: name,
          value: null,
          category: "Documented regional example",
          detail,
        },
      ],
      sources: [boundaries, evidence],
      asOf: null,
      options: {
        howToRead:
          "The county locates a documented example. It is not a land-use zone, exclusive industry boundary or measure of output or workers.",
      },
    });
  const teaRegion = region(
    "economy-tea-region",
    "Kericho · tea example",
    kericho,
    "Kericho County",
    "KTDA documents Toror tea factory in this county. The county is not the factory site or its catchment boundary.",
    ktda,
  );
  const tourismRegion = region(
    "economy-tourism-region",
    "Narok · tourism example",
    narok,
    "Narok County",
    "KTB identifies the Narok/Maasai Mara tourism circuit. This is the county outline, not the Maasai Mara reserve boundary.",
    tourismSource,
  );
  const trainingRegion = region(
    "economy-training-region",
    "Kiambu · training example",
    kiambu,
    "Kiambu County",
    "TVETA lists Limuru Technical and Vocational College in Kiambu. This county highlight is not a campus footprint.",
    trainingSource,
  );
  const relation = (
    id: string,
    title: string,
    from: string,
    to: string,
    label: string,
    detail: string,
    evidence: WebSource,
  ) =>
    linksLayerSchema.parse({
      id,
      kind: "links",
      title,
      unit: "",
      curved: true,
      animated: true,
      color: "teal",
      dash: "dashed",
      links: [
        {
          id: id + "-link",
          from,
          to,
          label,
          detail,
          value: null,
          physical: false,
          via: [],
          directed: true,
        },
      ],
      sources: [evidence],
      asOf: null,
      options: {
        arrows: "end",
        width: 3,
        howToRead:
          "A qualitative business relationship. This is not surveyed route geometry, an exclusive supplier link or a volume measurement.",
      },
    });
  const teaLinks = relation(
    "economy-tea-trade",
    "Tea to market · schematic",
    kericho,
    "mombasa",
    "Tea processing → coastal trading gateway",
    "Illustrates a tea value chain and coastal trading context. Not Toror's verified transport alignment or an individual shipment.",
    ktda,
  );
  const energyLinks = relation(
    "economy-power-business",
    "Power supports production · schematic",
    "naivasha",
    "nairobi",
    "Geothermal region → business activity",
    "Olkaria is near Naivasha. This illustrates power as a business input, not an exact transmission line or exclusive supply relationship.",
    energySource,
  );
  const employmentLayer = (informal: boolean) =>
    areasLayerSchema.parse({
      id: informal ? "economy-informal-work" : "economy-employment",
      kind: "areas",
      title: informal
        ? "Informal employment · national total"
        : "Recorded employment · national total",
      style: "heat",
      palette: "blues",
      labels: "values",
      unit: "million workers",
      areas: [
        {
          id: "KE",
          label: "Kenya",
          value: informal ? 18.1 : 21.6,
          category: "National observation",
          detail: informal
            ? "Informal employment is a subset of the recorded total, not additional jobs. Excludes small-scale agriculture."
            : "Modern and informal employment, excluding small-scale agriculture. Not a count of all employed Kenyans or a local employment estimate.",
        },
      ],
      frames: economyExplanation.employment.slice(0, -1).map((row) => ({
        label: row.year,
        values: [{ id: "KE", value: informal ? row.informal : row.total }],
      })),
      sources: [survey, research("Economic Survey 2025")],
      asOf: "2025",
      options: {
        howToRead:
          "One national observation per year; it is not allocated to counties. Figures are rounded to one decimal million and exclude small-scale agriculture.",
        format: {
          style: "number",
          compact: false,
          approximate: true,
          decimals: 1,
        },
      },
    });
  const employment = employmentLayer(false),
    informal = employmentLayer(true);
  const shares = areasLayerSchema.parse({
    id: "economy-county-shares",
    kind: "areas",
    title: "Production share · 2020–2024 average",
    style: "heat",
    palette: "oranges",
    unit: "% of national GVA",
    labels: "values",
    areas: economyExplanation.countyShares.map((row) => ({
      id: facts.counties.find((c) => c.name === row.name)!.id,
      label: row.name,
      value: row.value,
      category: "Selected county",
      detail:
        "Share of national gross value added, averaged over 2020–2024. Other counties are omitted, not zero. Not a wage, job or skills measure.",
    })),
    sources: [averageSource],
    asOf: "2020–2024 average",
    options: {
      howToRead:
        "Four sourced production shares. Orange means a larger GVA share, not more workers or higher household income.",
      format: {
        style: "percent",
        compact: false,
        approximate: false,
        decimals: 1,
      },
    },
  });
  const tableRow = (id: string, cells: string[], mapRef = "") => ({
    id,
    cells,
    mapRef,
  });
  const products = panel(
    "economy-products",
    "table",
    "Food and export products",
    [
      survey,
      research("Crop value chains"),
      research("Tea Board"),
      flowersSource,
    ],
    {
      text: "Selected products, with different purposes. This is not a ranking across incompatible units.",
      columns: ["Products", "What they supply"],
      rows: [
        tableRow(
          "food",
          [
            "Maize and other food crops",
            "Food for households and inputs for processing",
          ],
          "KE",
        ),
        tableRow(
          "export-crops",
          ["Tea and coffee", "Processed crops sold locally and overseas"],
          kericho,
        ),
        tableRow(
          "fresh",
          [
            "Flowers and fresh produce",
            "Quality-sensitive products for buyers",
          ],
          "naivasha",
        ),
        tableRow(
          "tea-output",
          ["Made tea · 2024", "598.47 million kg nationwide"],
          "KE",
        ),
      ],
    },
  );
  const flow = (
    id: string,
    title: string,
    sources: WebSource[],
    items: [string, string, string][],
  ) =>
    panel(id, "flow", title, sources, {
      text: "A simplified production chain; connections show roles, not measured quantities or exact routes.",
      nodes: items.map(([label, detail, mapRef], i) => ({
        id: id + "-" + i,
        label,
        detail,
        mapRef,
      })),
      edges: items.slice(1).map((_, i) => ({
        id: id + "-edge-" + i,
        source: id + "-" + i,
        target: id + "-" + (i + 1),
        label: "",
        value: null,
      })),
    });
  const teaChain = flow(
    "economy-tea-chain",
    "From tea leaves to a sale",
    [ktda, research("Tea Board"), ports],
    [
      [
        "Grow and collect",
        "Crop care, harvesting and leaf collection",
        kericho,
      ],
      [
        "Process and check",
        "Black-tea manufacture, quality and packing",
        kericho,
      ],
      [
        "Sell and move",
        "Trading and logistics connect the product to buyers",
        "mombasa",
      ],
    ],
  );
  const flowerChain = flow(
    "economy-flower-chain",
    "Freshness is part of the product",
    [flowersSource],
    [
      ["Grow", "Cultivation in a documented growing region", "naivasha"],
      ["Grade, pack and cool", "Handling protects quality", "naivasha"],
      [
        "Reach buyers",
        "Logistics must preserve the product; Nairobi is regional context, not an exact airport route",
        "nairobi",
      ],
    ],
  );
  const makers = panel(
    "economy-business-examples",
    "table",
    "Businesses and what they provide",
    [ktda, cement, digital, energySource],
    {
      text: "Named examples, not a ranking of the largest businesses. Select a row to find its wider area.",
      columns: ["Business", "Product or service"],
      rows: [
        tableRow(
          "toror",
          ["Toror / KTDA", "Black-tea processing · Kericho"],
          kericho,
        ),
        tableRow(
          "bamburi",
          ["Bamburi", "Cement · Mombasa and Athi River near Nairobi"],
          "mombasa",
        ),
        tableRow(
          "safaricom",
          ["Safaricom", "Calls, data and M-PESA · national services"],
          "nairobi",
        ),
        tableRow(
          "kengen",
          ["KenGen", "Geothermal electricity · Olkaria near Naivasha"],
          "naivasha",
        ),
      ],
    },
  );
  const powerChain = flow(
    "economy-power-chain",
    "Power is a production input",
    [energySource, flowersSource, digital],
    [
      [
        "Geothermal steam",
        "Steamfield equipment, controls and maintenance",
        "naivasha",
      ],
      [
        "Generate electricity",
        "Energy conversion at Olkaria, in the wider Naivasha region",
        "naivasha",
      ],
      [
        "Support production",
        "Power enables machinery, cooling and communications; not an exclusive supply link",
        "nairobi",
      ],
    ],
  );
  const jobs = panel(
    "economy-jobs-chart",
    "chart",
    "Recorded employment · national observations",
    [survey, research("Economic Survey 2025")],
    {
      text: "Millions of workers; small-scale agriculture excluded. Informal employment is included in the total: do not add the two series.",
      chartType: "line",
      asOf: "2024 and 2025",
      series: [
        {
          name: "Modern + informal total",
          unit: "million workers",
          points: economyExplanation.employment.map((r) => ({
            label: r.year,
            value: r.total,
            mapRef: "KE",
          })),
        },
        {
          name: "Informal subset",
          unit: "million workers",
          points: economyExplanation.employment.map((r) => ({
            label: r.year,
            value: r.informal,
            mapRef: "KE",
          })),
        },
      ],
    },
  );
  const skills = panel(
    "economy-skills",
    "table",
    "Skills behind the work",
    [skillsSource, trainingSource, ktda, energySource],
    {
      text: "Examples of relevant skill families, not measured shortages or vacancies. Select a row to locate its context.",
      columns: ["Work", "Relevant skills"],
      rows: [
        tableRow(
          "crop-skills",
          [
            "Farming and processing",
            "Crop care, food handling, quality checks",
          ],
          kericho,
        ),
        tableRow(
          "technical-skills",
          [
            "Manufacturing and power",
            "Welding, electrical work, plant maintenance",
          ],
          "naivasha",
        ),
        tableRow(
          "service-skills",
          ["Business services", "ICT, accounting, communication"],
          "nairobi",
        ),
        tableRow(
          "tourism-skills",
          [
            "Tourism and hospitality",
            "Food production, hospitality, customer service",
          ],
          "mombasa",
        ),
        tableRow(
          "training-example",
          [
            "Limuru TVC · Kiambu",
            "Electrical installation, welding, building, ICT, supply-chain courses",
          ],
          kiambu,
        ),
      ],
    },
  );
  const ranking = panel(
    "economy-share-ranking",
    "ranking",
    "Selected county production shares",
    [averageSource],
    {
      text: "2020–2024 average share of national GVA. These are not job or household-income shares.",
      columns: ["County", "GVA share"],
      asOf: "2020–2024 average",
      rows: shares.areas.map((a) => ({
        id: "economic-rank-" + a.id,
        cells: [a.label, a.value + "%"],
        value: a.value,
        unit: "% of national GVA",
        year: "2020–2024",
        mapRef: a.id,
      })),
    },
  );
  const views: Partial<TourStep>[] = [
    {
      layers: [outline.id, hubs.id, teaRegion.id],
      fit: ["KE"],
      scale: "country",
      spotlight: ["KE"],
      basemap: "detailed",
      marks: [mark("pulse", "nairobi", "Goods and services")],
      callouts: [
        {
          anchor: "naivasha",
          title: "Connected activities",
          text: "Farms, power, transport and business support one another.",
        },
      ],
    },
    {
      layers: [teaRegion.id, hubs.id],
      fit: [kericho, "naivasha"],
      scale: "region",
      panel: products.id,
      basemap: "terrain",
      marks: [mark("bracket", kericho, "One growing-area example")],
    },
    {
      layers: [teaRegion.id, hubs.id, teaLinks.id],
      fit: [kericho, "mombasa"],
      scale: "region",
      panel: teaChain.id,
      basemap: "detailed",
      reveal: true,
      revealOrder: [teaRegion.id, teaLinks.id],
      marks: [
        mark("arrow", kericho, "Processing connects to markets", "mombasa"),
      ],
    },
    {
      layers: [hubs.id],
      fit: ["naivasha"],
      scale: "region",
      panel: flowerChain.id,
      basemap: "satellite",
      marks: [mark("pulse", "naivasha", "Growing-area reference")],
      callouts: [
        {
          anchor: "naivasha",
          title: "Freshness matters",
          text: "Growing, handling and cooling are all part of this business.",
        },
      ],
    },
    {
      layers: [hubs.id, imports.id],
      fit: ["nairobi", "mombasa"],
      scale: "region",
      panel: makers.id,
      basemap: "detailed",
      marks: [mark("bracket", "mombasa", "Manufacturing and trade")],
      callouts: [
        {
          anchor: "nairobi",
          title: "Inputs become products",
          text: "Cement feeds construction; food processing connects farms with customers.",
        },
      ],
    },
    {
      layers: [hubs.id],
      fit: ["nairobi"],
      scale: "region",
      panel: makers.id,
      basemap: "satellite",
      marks: [mark("pulse", "nairobi", "Services are production too")],
      callouts: [
        {
          anchor: "nairobi",
          title: "Safaricom example",
          text: "Calls, data and payments support businesses across Kenya.",
        },
      ],
    },
    {
      layers: [tourismRegion.id, hubs.id],
      fit: [narok, "mombasa"],
      scale: "region",
      basemap: "detailed",
      callouts: [
        {
          anchor: narok,
          title: "Narok and the Mara area",
          text: "Guides, accommodation and visitor services.",
        },
        {
          anchor: "mombasa",
          title: "Coastal tourism",
          text: "Visitor spending also reaches food, transport and other suppliers.",
        },
      ],
    },
    {
      layers: [hubs.id, energyLinks.id],
      fit: ["naivasha", "nairobi"],
      scale: "region",
      panel: powerChain.id,
      basemap: "terrain",
      reveal: true,
      marks: [
        mark("arrow", "naivasha", "Power supports businesses", "nairobi"),
      ],
    },
    {
      layers: [hubs.id, imports.id, exports.id],
      fit: ["mombasa", "nairobi", "naivasha"],
      scale: "region",
      basemap: "detailed",
      reveal: true,
      revealOrder: [imports.id, exports.id],
      callouts: [
        {
          anchor: "mombasa",
          title: "Inputs in, products out",
          text: "Different arrow directions explain two-way trade; they are not cargo measurements.",
        },
      ],
    },
    {
      layers: [employment.id, hubs.id],
      fit: ["KE"],
      scale: "country",
      panel: jobs.id,
      year: "2024",
      basemap: "plain",
    },
    {
      layers: [informal.id, hubs.id],
      fit: ["KE"],
      scale: "country",
      panel: jobs.id,
      year: "2025",
      basemap: "plain",
      callouts: [
        {
          anchor: "KE",
          title: "A subset of recorded work",
          text: "18.1 million informal workers are included in the 21.6 million total.",
        },
      ],
    },
    {
      layers: [trainingRegion.id, hubs.id],
      fit: [kiambu],
      scale: "region",
      panel: skills.id,
      basemap: "detailed",
      marks: [mark("bracket", kiambu, "Verified training example")],
      callouts: [
        {
          anchor: kiambu,
          title: "Limuru TVC · county context",
          text: "Practical and business courses connect skills with work.",
        },
      ],
    },
    {
      layers: [shares.id, hubs.id],
      fit: [
        shares.areas.find((a) => a.label === "Nairobi City County")!.id,
        facts.counties.find((c) => c.name === "Nakuru County")!.id,
        kiambu,
      ],
      scale: "region",
      panel: ranking.id,
      basemap: "plain",
    },
    {
      layers: [hubs.id, imports.id, exports.id],
      fit: ["mombasa", "nairobi", "naivasha"],
      scale: "region",
      basemap: "detailed",
      marks: [
        mark("measure", "nairobi", "Distance is one part of cost", "naivasha"),
      ],
      task: {
        prompt:
          "Click the coastal gateway connecting inland businesses to sea trade.",
        answers: ["mombasa"],
        explain:
          "Mombasa connects port handling and inland trade. Product quality, power, skills and dependable logistics also matter to businesses.",
      },
    },
    {
      layers: [teaRegion.id, hubs.id, imports.id],
      fit: ["KE"],
      scale: "country",
      basemap: "detailed",
      marks: [
        mark("pulse", "nairobi", "Businesses and work"),
        mark("arrow", kericho, "Products reach markets", "mombasa"),
      ],
    },
  ];
  const steps = economyExplanation.storyboard.sections.map((section, index) => {
    const paragraphs = section.paragraphs.map((id) =>
      economyExplanation.script.paragraphs.find((p) => p.id === id)!,
    );
    const urls = new Set(paragraphs.flatMap((p) => p.sourceUrls));
    return step(
      section.id,
      section.title,
      paragraphs.map((p) => p.text).join(" "),
      [],
      {
        ...views[index],
        chapter:
          index < 4
            ? "What Kenya produces"
            : index < 9
              ? "Businesses and connections"
              : index < 12
                ? "Jobs and skills"
                : "Connect the whole economy",
        goal: section.goal,
        detail: paragraphs.map((p) => p.detail).join("\n\n"),
        points: section.points,
        recap: section.recap,
        sources: economyExplanation.sources.filter((s) => urls.has(s.url)),
        baseLabels: "few",
      },
    );
  });
  return {
    layers: [
      outline,
      hubs,
      teaRegion,
      tourismRegion,
      trainingRegion,
      teaLinks,
      energyLinks,
      imports,
      exports,
      employment,
      informal,
      shares,
    ],
    components: [
      products,
      teaChain,
      flowerChain,
      makers,
      powerChain,
      jobs,
      skills,
      ranking,
    ],
    steps,
  };
}

function rustenburgWater(): Content {
  const reservoirs = placesLayerSchema.parse(
    waterSnapshot.layers.find((layer) => layer.kind === "places"),
  );
  const pipes = shapesLayerSchema.parse({
    ...waterSnapshot.layers.find((layer) => layer.kind === "shapes"),
    labels: "none",
  });
  const reservoir = reservoirs.places[0];
  const pipe = pipes.shapes[0];
  const project: WebSource = {
    title:
      "DWS · Rustenburg bulk water infrastructure commissioning · 9 January 2026",
    url: "https://www.gov.za/news/media-statements/minister-pemmy-majodina-commissions-major-water-infrastructure-secure-supply",
    date: "2026-01-09",
  };
  const evidence = panel(
    "water-evidence",
    "table",
    "What the records establish",
    [...reservoirs.sources, ...pipes.sources, project],
    {
      columns: ["Evidence", "What it says", "Limit"],
      rows: [
        {
          id: "inventory",
          cells: [
            "DWA2011 geometry",
            "14 water-facility points and 92 bulk-pipeline features intersect this local query.",
            "Historical, partial inventory; not today's complete distribution network.",
          ],
          mapRef: reservoir.id,
        },
        {
          id: "project",
          cells: [
            "DWS · 9 January 2026",
            "Reported 23.4 km bulk pipeline from Kortbegrip to Bethanie and Modikoe reservoirs, using 560 mm and 400 mm pipes.",
            "This report supplies endpoints and diameters, not a surveyed alignment in this example.",
          ],
          mapRef: "",
        },
        {
          id: "supply",
          cells: [
            "Vaalkop project",
            "The notice describes upgraded raw-water pumping from Vaalkop Dam to the treatment works.",
            "A commissioning notice is not an individual pipe's maintenance log.",
          ],
          mapRef: "",
        },
        {
          id: "materials",
          cells: [
            "Materials and maintenance",
            "Inspect source fields per asset; the example does not supply missing values.",
            "Do not transfer a scheme-wide material or project date to a selected pipe.",
          ],
          mapRef: pipe.id,
        },
      ],
      sources: [...reservoirs.sources, ...pipes.sources, project],
      asOf: "2011 inventory; 9 January 2026 project notice",
      text: "The blue lines are imported source geometry. Line crossings do not establish a junction, and no direction of flow is inferred. The newer project is described separately; its alignment has not been matched to these historical segments. Click any pipe or reservoir for its record.",
    },
  );
  const layers = [reservoirs.id, pipes.id];
  return {
    layers: [reservoirs, pipes],
    components: [evidence],
    steps: [
      step(
        "water-overview",
        "A real local network, with a date",
        "These are actual reservoir points and bulk-pipeline features from the public DWA2011 inventory around Rustenburg. They are historical mapped records, not a complete current pipe network. Lines can extend beyond the local query boundary.",
        layers,
        {
          fit: [],
          scale: "region",
          basemap: "detailed",
          panel: evidence.id,
          points: [
            "Click a blue pipeline or reservoir to inspect its source record.",
            "Source geometry is retained; roads are not substituted for pipes.",
          ],
        },
      ),
      step(
        "water-reservoir",
        "Inspect a reservoir record",
        "Zoom to a reservoir. Its record may include a reservoir number, scheme, historical condition or maintenance frequency. A 2011 operational label does not establish today's condition. A maintenance frequency does not tell us when work last happened.",
        layers,
        {
          fit: [reservoir.id],
          scale: "auto",
          basemap: "satellite",
          panel: evidence.id,
          callouts: [
            {
              anchor: reservoir.id,
              title: "Reservoir record",
              text: "Click the marker for dated attributes and the original GIS record.",
            },
          ],
          marks: [
            {
              kind: "circle",
              target: reservoir.id,
              to: "",
              text: "Storage record",
              color: "blue",
            },
          ],
        },
      ),
      step(
        "water-pipe",
        "Follow the mapped pipe geometry",
        "The highlighted feature follows the source's bulk-pipe geometry. Inspect it for any recorded material or diameter. If a field is absent, the app says it is not recorded. Proximity to a reservoir does not prove connectivity, supply direction or present operating status.",
        layers,
        {
          fit: [pipe.id],
          scale: "auto",
          basemap: "detailed",
          panel: evidence.id,
          callouts: [
            {
              anchor: pipe.id,
              title: "Mapped bulk pipe",
              text: "Click the blue line to inspect this particular source record.",
            },
          ],
        },
      ),
      step(
        "water-recap",
        "Combine the map with newer evidence",
        "A useful water-system explanation combines mapped assets, official supply reports and dated asset records. The 2026 notice describes new infrastructure, but it does not update every 2011 feature or supply missing maintenance logs. Ask AI to research a selected asset or expand the supply chain.",
        layers,
        {
          fit: [],
          scale: "region",
          panel: evidence.id,
          recap: true,
          points: [
            "The map shows 14 water-facility records and 92 bulk-pipeline features from a historical public inventory.",
            "The January 2026 DWS notice describes Vaalkop pumping and the Kortbegrip–Bethanie–Modikoe project separately.",
            "Current completeness, unmatched alignments and asset-specific materials/maintenance remain explicit evidence gaps.",
          ],
        },
      ),
    ],
  };
}

const builders: Record<ExampleLessonId, () => Content> = {
  "kenya-economy-story": kenyaEconomyStory,
  "rustenburg-water": rustenburgWater,
  "nairobi-heatmap": detailedHeatmap,
  "kenya-population": population,
  "kenya-freight": freight,
  "sa-electricity": electricity,
  "sa-government": governmentLesson,
  "east-africa-time": time,
  "sa-province-size": provinceSize,
  "kenya-distance": distance,
};

export function exampleLessonCommands(id: ExampleLessonId) {
  const content = builders[id]();
  const commands: TeachingCommand[] = [
    { type: "clear_board" },
    ...content.layers.map((layer) => ({ type: "set_layer" as const, layer })),
    ...content.components.map((component) => ({
      type: "upsert_component" as const,
      component,
    })),
    { type: "set_tour", steps: content.steps },
  ];
  if (id === "kenya-economy-story") {
    const doc = reduceTeaching(emptyTeachingDocument, commands);
    const tour = adaptLegacyTour(doc)!;
    for (const [i, section] of tour.sections.entries()) {
      const panel = doc.components.find((c) => c.id === section.scene.panelId);
      const reveal = section.scene.layers
        .filter((id) => id !== "economy-country")
        .at(-1);
      if (reveal && [1, 2, 3, 4, 6, 8, 9, 10, 12].includes(i)) {
        section.scene.layers = section.scene.layers.filter(
          (id) => id !== reveal,
        );
        section.teachingActions.push({
          id: section.id + "-reveal",
          operation: "map.teach.reveal",
          trigger: "onEnter",
          targetId: null,
          args: { layerIds: [reveal] },
        });
      }
      if (panel?.nodes.length) {
        section.teachingActions.push({
          id: section.id + "-start",
          operation: "map.teach.highlight",
          trigger: "onEnter",
          targetId: null,
          args: { componentId: panel.id, targets: [panel.nodes[0].id] },
        });
        if (panel.nodes.length > 1)
          section.teachingActions.push({
            id: section.id + "-follow",
            operation: "map.teach.highlight",
            trigger: "onNext",
            targetId: null,
            args: {
              componentId: panel.id,
              targets: [
                panel.nodes[1].id,
                ...panel.edges
                  .filter((e) => e.source === panel.nodes[0].id)
                  .map((e) => e.id),
              ],
            },
          });
      }
      if (i === 2 || i === 11)
        section.teachingActions.push({
          id: section.id + "-think",
          operation: "map.teach.checkpoint",
          trigger: "onNext",
          targetId: null,
          args: {
            prompt:
              i === 2
                ? "Follow the chain: which businesses help tea reach a buyer? You can select a stage before continuing."
                : "Pick a type of work. Which skills help someone do it? Explore the examples before moving on.",
          },
        });
    }
    commands.push({
      type: "set_intelligence",
      intelligence: {
        ...structuredClone(emptyIntelligence),
        tour,
        registry: {
          features: registryFeatures(doc),
          networks: [],
          datasets: content.layers
            .filter(
              (l) =>
                l.kind === "areas" && l.areas.some((a) => a.value !== null),
            )
            .map((l) => {
              if (l.kind !== "areas") throw new Error("Area dataset required");
              return {
                id: l.id + "-dataset",
                title: l.title,
                unit: l.unit || "reported value",
                definition:
                  l.title +
                  "; " +
                  (l.options?.howToRead ??
                    "Use the cited definition and reference period"),
                period: l.asOf ?? "See sources",
                boundaryVersion: "Bundled reference boundaries",
                classification: "observed",
                rows: l.areas.map((a) => ({
                  featureId: a.id,
                  value: a.value,
                  denominator: null,
                })),
                sourceRefs: l.sources,
                assumptions: [],
              };
            }),
        },
      },
    });
  }
  return commands;
}

export function exampleLessonDocument(id: ExampleLessonId) {
  return reduceTeaching(emptyTeachingDocument, exampleLessonCommands(id));
}
