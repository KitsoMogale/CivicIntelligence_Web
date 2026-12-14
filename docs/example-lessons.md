# Ten map explanations to try

Open **Learn → Examples** in the map toolbar, then choose a lesson. Each has
four steps, except the Kenya economy story, which has 15 sections in four chapters. Use **Next**, **Back**, **Play**, or **Show everything** to explore. Reopen that example to restart it at section 1.
Opening a lesson is one change: **Undo** brings back the previous lesson.

These are ready-made explanations using the same checked commands available
to the AI teacher. They open without an AI request. **Ask AI** and **Go deeper**
send the current lesson and selection to the configured teacher for follow-up.

| Example                                | What it explains                                                                                       | What to try                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Kenya's economy, step by step          | Industries, products, named businesses, employment, skills and the connections that support production | Follow one idea at a time; use Read more, Sources and More visuals only when you want detail.   |
| Rustenburg's water network             | Historical reservoir points and bulk-pipeline geometry, with newer project evidence kept separate      | Click pipes and reservoirs to inspect source fields, dates and missing maintenance information. |
| Nairobi, cell by cell                  | Real WorldPop 2025 population estimates in a roughly 100-metre native grid                             | Zoom in, inspect cell values, change colours/opacity and compare with the background map.       |
| Where do Kenyans live?                 | Four selected county populations from the 2019 census                                                  | Read the colour scale, select ranking rows and answer the map question.                         |
| From the coast to the interior         | Mombasa's documented inland-depot connections                                                          | Follow animated arrows, select a connection and explore the process diagram.                    |
| Three ways to make electricity         | Three South African stations and their published July 2024 installed capacities                        | Compare bubbles, filter fuel categories and use chart links to locate a station.                |
| Why three capitals?                    | South Africa's capital roles and the distinction between the two named courts                          | Follow the institution icons and spotlight, select diagram nodes and try satellite focus.       |
| Population across time                 | National population totals for Kenya, Uganda and Tanzania in 2000, 2010, 2020 and 2024                 | Use the year slider and playback, then pan/zoom four linked map views.                          |
| A big province is not a big population | Northern Cape and Gauteng's geographic extents                                                         | Move a same-scale Gauteng outline without changing its real boundary.                           |
| Distance is not travel time            | Geographic distance around Nairobi and a clearly illustrative study envelope                           | Move measurement handles, inspect distance rings and view terrain.                              |

To try AI control directly, open **Three ways to make electricity**, choose
**Ask AI**, and ask: “Keep this lesson and its four steps. Hide only the coal
category.” The teacher can change the existing map without rebuilding it.

## Data and meaning

- **Kenya's economy, step by step** follows a full researched script across **15 sections**: the overall economy; food and export crops; tea processing; flowers and handling; manufacturing and construction inputs; services; tourism; electricity; trade; total recorded employment; informal work; skills and training; county production shares; business constraints; and a final synthesis. The script and storyboard are saved in `data/kenya-economy-explanation.json` and use the same authoring contract as live AI lessons. Population grids, census comparisons and land-size demonstrations belong to the separate population/geography examples and are not part of this economy story.

  Named business examples are Toror/KTDA (black tea in Kericho), Bamburi (cement in Mombasa and Athi River near Nairobi), Safaricom (calls, data and M-PESA), and KenGen (Olkaria geothermal operations near Naivasha). They illustrate activities, not a ranking of Kenya's largest firms. The [Tea Board's 2024 report](https://teaboard.or.ke/images/downloads/performance-highlights/TEA_INDUSTRY_PERFORMANCE_REPORT_2024.pdf) reports **598.47 million kg of made tea**; this is processed output, not green-leaf weight or the latest harvest. Kenya Flower Council documents the Naivasha flower economy, and Kenya Tourism Board identifies the coastal and Narok/Maasai Mara circuits. County highlights locate examples; they are not farm catchments, factory footprints or the reserve boundary. City markers remain approximate. Product, processing and electricity diagrams explain relationships; dashed map links do not claim surveyed routes, exclusive suppliers or measured volumes.

  [KNBS Economic Survey 2026](https://www.knbs.or.ke/wp-content/uploads/2026/04/2026-Economic-Survey.pdf) reports approximately **21.6 million** people in modern and informal employment in 2025, compared with **20.8 million** in 2024, **excluding small-scale agriculture**. The **18.1 million** informal workers in 2025 are a subset of that total, not additional workers. Values and the 2024 informal observation (17.4 million) are rounded to one decimal million. The slider changes national observations; no local job density is inferred. TVETA verifies a Kiambu training example at Limuru TVC; the skills table lists relevant skill families, not measured shortages or vacancies.

  The county map retains KNBS's **2020–2024 average** shares of national GVA: Nairobi 27.5%, Kiambu 5.6%, Nakuru 5.1% and Mombasa 4.8%. A separate optional detail gives Nairobi's **27.4% share in 2024**. Other counties are omitted, not zero. These are production shares, not household income, employment or skill levels. The final map task and draggable measurement connect industries with the practical needs of trade. Only the current section's panel opens by default.

- **Rustenburg's water network** retains 14 water-facility records and 92 bulk-pipeline
  features intersecting `[27.15, -25.8, 27.4, -25.5]`, retrieved on 21 November
  2026 from the [DPME Waternetwork service](https://dpmegis.dpme.gov.za/arcgis/rest/services/Waternetwork/MapServer).
  The service labels these layers **DWA2011**. This is a partial historical
  inventory, not the complete current distribution network or maintenance
  register. Entire source features can extend outside the query box. Attributes,
  record links and missing maintenance dates remain inspectable. The service
  metadata does not specify a redistribution licence; attribution is retained.
  The [9 January 2026 DWS notice](https://www.gov.za/news/media-statements/minister-pemmy-majodina-commissions-major-water-infrastructure-secure-supply)
  separately describes Vaalkop pumping and the 23.4 km Kortbegrip–Bethanie–Modikoe
  project. Its diameters/endpoints do not supply an exact alignment or update
  the material/maintenance of each historical segment.

- The detailed Nairobi heatmap is a pinned [WorldPop Global2 R2025A population grid](https://hub.worldpop.org/doi/10.5258/SOTON/WP00839),
  CC BY 4.0, retrieved on 21 November 2026. Its 265 × 241 cells cover a small
  area around Nairobi, not the entire county. Native resolution is 3 arc-seconds,
  approximately 100 metres at the equator. It shows modelled people per cell,
  using a logarithmic colour scale. Missing values remain distinct from zero;
  cell inspection retains numeric values above the top colour threshold.
  The example works from a local snapshot. The AI's `get_population_grid` tool
  can request other small areas and supported years through WorldPop's API.
  The R2025A release's years after 2025 are projections. Zooming adds no new data.

- County counts come from the [KNBS 2019 census](https://repository.knbs.or.ke/entities/publication/2521aa6d-1c77-4929-b238-f2d4db65ceab).
  Four counties are deliberately selected; blank counties do not mean zero people.
- Freight connections follow [Kenya Ports Authority's inland-depot description](https://www.kpa.co.ke/Ports/InlandContainerDepots).
  The dashed arcs are schematic. They do not claim an exact rail path or cargo volume.
- Plant capacities use [Eskom's July 2024 plant-mix table](https://www.eskom.co.za/wp-content/uploads/2024/07/GX-0001-Generation-Plant-Mix-Rev-29.pdf).
  Station coordinates use the bundled [WRI database v1.3](https://datasets.wri.org/dataset/globalpowerplantdatabase),
  CC BY 4.0. A historical installed capacity is different from current available power or generation.
- Government roles follow [South African Government](https://www.gov.za/about-sa/south-africa-glance-1)
  and [Department of Justice](https://www.justice.gov.za/about/sa-courts.html) sources.
  City markers are approximate city centres, not exact building or terminal entrances.
- National population uses the [World Bank SP.POP.TOTL series](https://data.worldbank.org/indicator/SP.POP.TOTL),
  retrieved on 20 November 2026. The four observations are retained in
  [the lesson facts snapshot](../data/example-lesson-facts.json). No intervening years
  or within-country distribution is inferred.
- Province shapes use the app's simplified [geoBoundaries 2020 ADM1 release](https://www.geoboundaries.org/api/current/gbOpen/ZAF/ADM1/),
  originally OCHA/MDB, CC BY 3.0 IGO. They are reference shapes, not a legal demarcation.
- City coordinates use [GeoNames](https://download.geonames.org/export/dump/), CC BY 4.0.
  Distance rings and the study polygon are teaching geometry. They do not describe
  travel times, actual service coverage or official boundaries.

The examples use ordinary layers, panels, tours and annotations defined in
[the shared teaching contract](../lib/teaching.ts). Their definitions are in
[example-lessons.ts](../lib/example-lessons.ts), rather than a separate map renderer.

## Checks

Validate the sourced lessons and their actual boundary IDs:

```sh
node --import tsx --test tests/example-lessons.test.ts
```

With the app running locally, open the lessons in a real browser test:

```sh
npm run test:examples -- http://127.0.0.1:3301
```

Browser background tiles are mocked to avoid automated requests to public tile
servers. The tests render real boundary files and exercise the actual lesson UI.

The original seven lessons were verified on 20 November 2026: the production
build and TypeScript passed, all four content/geometry checks passed, and ten
browser scenarios passed, including all 28 lesson steps, Undo and the mobile
picker. A live **gpt-6-luna** request
successfully filtered the electricity example's coal category while preserving
its layers and four-step tour.

The detailed heatmap was verified on 21 November 2026: the production build,
TypeScript, 30 related JavaScript tests and 58 API tests passed. Six browser
scenarios checked recovery after a failed request, native cell values, colour
and opacity controls, all four steps, background changes and mobile controls.
A separate browser check confirmed that the grid corners match the map's
projected coordinates. Background tiles were mocked for these browser checks.

Live **gpt-6-luna** requests created a WorldPop grid and restyled the same grid
while preserving its bounds and tour. A fresh 2020 raster request also passed
through the app's API; one native cell agreed with WorldPop's independent point
API to within 0.01 people. This tested a different year and area from the bundled
2025 example.

Run the focused browser checks with the app running locally:

```sh
npm run test:heatmap -- http://127.0.0.1:3301
```

The infrastructure work was verified on 21 November 2026 with 34 related
JavaScript tests and 64 API tests. Four browser scenarios exercised the actual
example UI, reservoir and pipe selection, record details, maintenance gaps and
an asset follow-up. Background tiles and font requests were mocked; native
infrastructure geometry and records came from the pinned public inventory.
Live **gpt-6-luna** checks imported local network features, researched newer
municipal documents and built an eight-step lesson. A live selected-pipe
follow-up added an explicitly area-level fact while preserving its geometry,
original record and tour. These checks validate the workflow, not every
generated engineering claim or the completeness of the historical inventory.

```sh
npm run test:infrastructure -- http://127.0.0.1:3301
```

The script-first workflow has a separate browser check:

```sh
npm run test:explanations -- http://127.0.0.1:3301
```

It opens all 15 sections through the picker, checks actual rendered county
geometry, production-chain diagrams and both trade directions, exercises the employment year
slider, the distance handle and map question, tests
folded detail and sources, and checks follow-up context, phone navigation and
restart from section 1. Every section has relevant visible map content.
Background imagery and the follow-up reply are mocked; lesson geometry and
source references are real. Backend tests check the research/script/storyboard
order, source rejection, narration preservation and incomplete-tour handling.
A live `gpt-6-luna` Rustenburg request also completed the stages, used web
research and real network imports, and kept engineering details outside the
main story. This verifies the workflow rather than certifying every generated
claim.
