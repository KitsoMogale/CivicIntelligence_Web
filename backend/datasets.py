"""Map-ready datasets for storyboard lessons.

The AI never types the numbers it maps. Every figure comes from a dataset held
here on the server: the learner's country gets an instant "data pack" from
bundled sources, the get_dataset tool adds others (other countries, peers,
trends, trade), and the results of the other research tools (places, shapes,
facilities, World Bank figures, regional history, tables) are registered as
datasets too. The AI sees compact summaries with IDs; the scene compiler binds
those IDs and attaches the full values, sources and dates.

A dataset is a dict:
  id, kind ("regions" | "countries" | "places" | "flows" | "series" | "shapes" | "features"),
  title, unit, period, country, classification ("observed" | "estimated" | "computed"),
  values {area id: number}                      regions, countries
  frames {label: {area id: number}}             regions, countries (other periods)
  items [{id, label, longitude, latitude, value, category, detail, sourceUrl, precision}]   places
  flows [{from, to, value, label}]              flows (from/to are area ids or ISO codes)
  points [{label, value}]                       series
  shapes [{id, label, ref, kind}]               shapes (geometry stays in the shape store)
  items and shapes [... feature, status, look]  features: real things of a few kinds from OpenStreetMap (find_features),
                                                drawn as icons, lines and outlines in the look of their kind and status
  sources [{title, url, date}], note
"""
import re

from backend.catalog import COUNTRY_PROFILES, REGIONS, read_data
from backend.reference import READABLE, _COUNTRY, _slug, country_facts, country_reference, find_country, site_ref, world_bank
from backend.region_stats import region_stats
from backend.shapes import BUNDLED as FACILITIES

try:
    ECONOMY = read_data("regional-economy.json")  # scripts/build-regional-economy.py
except FileNotFoundError:
    ECONOMY = {"countries": {}, "sources": {}}
try:
    FACTS = read_data("country-facts.json")
except FileNotFoundError:
    FACTS = {"countries": {}, "indicators": {}}
_PROFILE = {p["code"]: p for p in COUNTRY_PROFILES}
_NAMES = {}
for _r in REGIONS:
    _NAMES[READABLE.get(_r["entityId"], _r["entityId"])] = _r["name"]
    _NAMES[_r["entityId"]] = _r["name"]
PEER_INDICATORS = {
    "NY.GDP.MKTP.CD": ("gdp", "GDP", "current US$"),
    "NY.GDP.PCAP.CD": ("gdp-per-person", "GDP per person", "current US$"),
    "SP.POP.TOTL": ("population", "Population", "people"),
    "NY.GDP.MKTP.KD.ZG": ("gdp-growth", "GDP growth", "annual %"),
}
TOPICS = ["regional_economy", "regional_people", "region_history", "peers", "national_trend",
          "exports_by_partner", "exports_by_product", "cities", "power_stations", "airports"]


def area_name(ref):
    if ref in _COUNTRY:
        return _COUNTRY[ref]["name"]
    return _NAMES.get(ref, ref)


def division(code, plural=False):
    label = ((_PROFILE.get(code) or {}).get("boundary") or {}).get("divisionLabel") or "Regions"
    lower = label.split("/")[0].strip().lower()
    if lower in ("länder", "lander"):
        return "states" if plural else "state"
    # Labels are usually plural ("Counties", "Provinces"); make both forms.
    if lower.endswith("ies"):
        one = lower[:-3] + "y"
    elif lower.endswith("s") and not lower.endswith("ss"):
        one = lower[:-1]
    else:
        one = lower
    many = one[:-1] + "ies" if one.endswith("y") and one[-2:-1] not in "aeiou" else one + "s"
    return many if plural else one


def short(n):
    a = abs(n)
    if a >= 1e12:
        return f"{n / 1e12:.1f} trillion"
    if a >= 1e9:
        return f"{n / 1e9:.1f} bn"
    if a >= 1e6:
        return f"{n / 1e6:.1f} m"
    if a >= 1e4:
        return f"{round(n / 1e3)}k"
    return f"{n:,.1f}".rstrip("0").rstrip(".")


CONTENT = ("kind", "title", "unit", "period", "values", "frames", "second", "flows", "items", "points", "shapes", "grid")


def same_data(a, b):
    """The same figures for the same thing (labels added after storing, such as `plural`, do not count)."""
    return all(a.get(k) == b.get(k) for k in CONTENT)


class DatasetStore:
    """The datasets of one answer, by ID."""

    def __init__(self):
        self.items = {}

    def add(self, dataset):
        """Store a dataset; the same data added again (a repeated lookup) keeps its ID."""
        dataset.setdefault("frames", {})
        dataset.setdefault("classification", "observed")
        dataset.setdefault("note", "")
        base = re.sub(r"[^a-z0-9-]+", "-", dataset["id"].lower()).strip("-")[:60] or "data"
        ident, n = base, 2
        while ident in self.items and not same_data(self.items[ident], dataset):
            ident = f"{base}-{n}"
            n += 1
        dataset["id"] = ident
        self.items[ident] = dataset
        return ident

    def get(self, ident):
        return self.items.get(ident)

    def summary(self, ident):
        return summarize(self.items[ident])

    def catalogue(self):
        return [summarize(d) for d in self.items.values()]


def summarize(d):
    """What the AI needs to choose and narrate a dataset: never the full rows."""
    entry = {"id": d["id"], "kind": d["kind"], "title": d["title"], "unit": d.get("unit", ""), "period": d.get("period", "")}
    if d.get("classification") != "observed":
        entry["classification"] = d["classification"]
    if d["kind"] in ("regions", "countries"):
        values = [(k, v) for k, v in d["values"].items() if v is not None]
        values.sort(key=lambda kv: -kv[1])
        entry["coverage"] = len(values)
        entry["highest"] = [[k, area_name(k), v] for k, v in values[:3]]
        entry["lowest"] = [[k, area_name(k), v] for k, v in values[-2:]] if len(values) > 4 else []
        total = sum(v for _, v in values)
        if d.get("additive") and total:
            entry["total"] = round(total)
            entry["topShare"] = round(100 * values[0][1] / total, 1)
        if d.get("frames"):
            entry["frames"] = list(d["frames"])
    elif d["kind"] == "places":
        # Named assets first: "Berea Reservoir" says more than another "Water tower".
        items = sorted(d["items"], key=lambda i: (not named(i), -(i.get("value") or 0)))
        entry["count"] = len(items)
        entry["examples"] = [[i["id"], i["label"], i.get("value")] for i in items[:6 if d.get("infrastructure") else 4]]
        mapped = [i["id"] for i in items if i.get("footprint")]
        if mapped:
            # A close or detail shot of these shows the real building, works or road, not a pin.
            entry["outlinesMapped"] = mapped[:12]
    elif d["kind"] == "flows":
        flows = sorted(d["flows"], key=lambda f: -(f.get("value") or 0))
        entry["count"] = len(flows)
        entry["largest"] = [[f["to"], area_name(f["to"]), f.get("value")] for f in flows[:4]]
        if d.get("total"):
            entry["total"] = d["total"]
    elif d["kind"] == "series":
        entry["points"] = [[p["label"], p["value"]] for p in d["points"][:6]]
    elif d["kind"] == "shapes":
        shapes = sorted(d["shapes"], key=lambda x: not named(x)) if d.get("infrastructure") else d["shapes"]
        entry["shapes"] = [[x["id"], x["label"], x["kind"]] for x in shapes[:12]]
        if len(shapes) > 12:
            entry["count"] = len(shapes)
    elif d["kind"] == "features":
        # Some of every kind, the best first: [ID, label (with its status), kind, drawn as point, line or area].
        by_kind = {}
        for f in [*d.get("items", []), *d.get("shapes", [])]:
            by_kind.setdefault(f.get("feature") or "Feature", []).append(f)
        entry["count"] = sum(len(v) for v in by_kind.values())
        entry["byKind"] = {k: len(v) for k, v in by_kind.items()}
        queues, listed = [list(v) for v in by_kind.values()], []
        while len(listed) < 30 and any(queues):
            for q in queues:
                if q and len(listed) < 30:
                    listed.append(q.pop(0))
        entry["features"] = [[f["id"], f["label"], f.get("feature") or "",
                              f.get("kind") or ("point, outline mapped" if f.get("footprint") else "point")] for f in listed]
    elif d["kind"] == "grid":
        entry["bounds"] = d["grid"]["bounds"]
        if d.get("total"):
            entry["totalPeople"] = round(d["total"])
    entry["suits"] = suits(d)
    if d.get("note"):
        entry["note"] = d["note"][:220]
    return entry


def named(item):
    """Whether an asset has its own name (unnamed ones are labelled by their kind)."""
    kind = str((item.get("asset") or {}).get("kind") or "").strip().lower()
    return not kind or str(item.get("label") or "").strip().lower() != kind


def suits(d):
    """The scene patterns a dataset can carry, so the storyboard can vary them."""
    if d.get("infrastructure"):
        # A city's real pipes and facilities: the network pattern shows them together.
        return ["network", "zoom_in", "places"] if d["kind"] == "places" else ["network", "route"]
    if d["kind"] == "regions":
        if d.get("frames"):
            return ["change", "compare"]
        return ["distribution", "concentration", "number", "zoom_in"] if d.get("additive") else ["distribution", "contrast", "zoom_in"]
    if d["kind"] == "grid":
        # Where people live, cell by cell: alone, or under the places and lines it explains.
        return ["distribution", "concentration", "zoom_in", "places"]
    if d["kind"] == "features":
        lines = any(s.get("kind") == "line" for s in d.get("shapes") or [])
        return ["places", "zoom_in"] + (["route"] if lines else []) + (["network"] if lines and d.get("items") else [])
    return {"countries": ["establishing", "compare"], "places": ["places", "zoom_in", "value_chain"],
            "flows": ["flows"], "shapes": ["route"],
            "series": ["chart beside a map scene: pair it with a map dataset"]}.get(d["kind"], [])


def _regions(code):
    return [READABLE.get(r["entityId"], r["entityId"]) for r in REGIONS if r["country"] == code]


def _src(source, year=None):
    return {"title": source["title"][:240], "url": source["url"], "date": str(year) if year else None}


def regional_people(code, store):
    stats = region_stats(code)
    if "error" in stats:
        return []
    ids = []
    plural = division(code, plural=True)
    for ind in stats["indicators"]:
        values = {k: v for k, v in ind["values"].items() if v is not None}
        if len(values) < 3:
            continue
        ident = code.lower() + "-" + ind["id"].replace(code.lower() + "-", "")
        ids.append(store.add({
            "id": ident, "kind": "regions", "country": code,
            "title": f"{ind['name']} by {division(code)}", "unit": ind["unit"], "period": str(ind.get("period") or ""),
            "values": values, "sources": ind["sources"], "note": ind.get("note", "")[:300],
            "classification": "computed" if "alculated" in ind.get("note", "") else "observed",
            "additive": ind["unit"] in ("people", "km²") and "density" not in ind["id"],
            "plural": plural,
        }))
    return ids


def regional_economy(code, store):
    country = ECONOMY["countries"].get(code)
    if not country:
        return []
    ids, name = [], _COUNTRY[code]["name"]
    div, plural = division(code), division(code, plural=True)
    dose = country.get("dose")
    if dose:
        source = _src(ECONOMY["sources"]["dose"], dose["year"])
        regions = dose["regions"]
        values = {k: v["grp"] for k, v in regions.items() if v.get("grp")}
        if len(values) >= 3:
            ids.append(store.add({
                "id": f"{code.lower()}-gdp", "kind": "regions", "country": code, "additive": True,
                "title": f"Economic output (GDP) by {div}", "unit": "US$", "period": str(dose["year"]),
                "values": values, "sources": [source],
                "note": f"Gross regional product reported by {name}'s statistics office, converted to current US dollars (DOSE).",
            }))
        values = {k: v["grpPc"] for k, v in regions.items() if v.get("grpPc")}
        if len(values) >= 3:
            ids.append(store.add({
                "id": f"{code.lower()}-gdp-per-person", "kind": "regions", "country": code,
                "title": f"Output (GDP) per person by {div}", "unit": "US$ per person", "period": str(dose["year"]),
                "values": values, "sources": [source],
                "note": "Gross regional product per resident, current US dollars (DOSE).",
            }))
        for key, label in (("ag", "agriculture"), ("man", "industry (incl. manufacturing)"), ("serv", "services")):
            values = {k: v[key] for k, v in regions.items() if v.get(key) is not None}
            if len(values) >= 3:
                ids.append(store.add({
                    "id": f"{code.lower()}-{'industry' if key == 'man' else label}-share", "kind": "regions", "country": code,
                    "title": f"Share of output from {label} by {div}", "unit": "% of output", "period": str(dose["year"]),
                    "values": values, "sources": [source], "classification": "computed",
                    "note": "Each sector as a share of the three reported sectors (agriculture, industry, services); calculated by the app from DOSE.",
                }))
        if dose.get("frames"):
            latest = list(dose["frames"])[-1]
            ids.append(store.add({
                "id": f"{code.lower()}-gdp-per-person-trend", "kind": "regions", "country": code,
                "title": f"Output per person by {div} over time (constant 2015 US$)", "unit": "2015 US$ per person",
                "period": f"{list(dose['frames'])[0]}-{latest}",
                "values": dose["frames"][latest], "frames": dose["frames"], "sources": [_src(ECONOMY["sources"]["dose"], latest)],
                "note": "Real (inflation-adjusted) output per person in the years reported; earlier boundaries may differ.",
            }))
    kummu = country.get("kummu")
    if kummu and not dose:
        source = _src(ECONOMY["sources"]["kummu"], kummu["year"])
        ids.append(store.add({
            "id": f"{code.lower()}-gdp-per-person", "kind": "regions", "country": code,
            "title": f"GDP per person (PPP) by {div}", "unit": "international $ per person", "period": str(kummu["year"]),
            "values": kummu["regions"], "frames": kummu.get("frames", {}), "sources": [source],
            "note": "Purchasing-power-adjusted GDP per person in the years the statistics office reported"
                    + (f" ({kummu['reportedBy']})" if kummu.get("reportedBy") else "") + " (Kummu et al.).",
        }))
    for ident in ids:
        store.items[ident]["plural"] = plural
    return ids


def peers(code, store, indicator="NY.GDP.MKTP.CD", countries=None):
    """One national figure across the country and its neighbours (or a chosen list), from bundled World Bank data."""
    meta = PEER_INDICATORS.get(indicator) or (indicator.lower().replace(".", "-"), (FACTS.get("indicators", {}).get(indicator) or {}).get("name", indicator),
                                              (FACTS.get("indicators", {}).get(indicator) or {}).get("unit", ""))
    reference = country_reference(code)
    chosen = [c for c in (countries or []) if c in _COUNTRY]
    if not chosen:
        chosen = [code, *[n["code"] for n in reference.get("neighbours", [])]]
    values, years = {}, set()
    for c in chosen:
        figure = (FACTS["countries"].get(c, {}).get("figures") or {}).get(indicator)
        if figure:
            values[c], year = figure
            years.add(year)
    if len(values) < 3:
        return []
    period = str(max(years)) if len(years) == 1 else f"{min(years)}-{max(years)}"
    return [store.add({
        "id": f"peers-{meta[0]}", "kind": "countries", "country": code, "additive": meta[2] in ("current US$", "people"),
        "title": f"{meta[1]}: {_COUNTRY[code]['name']} and its neighbours" if not countries else meta[1],
        "unit": meta[2], "period": period, "values": values,
        "sources": [{"title": "World Bank · " + meta[1], "url": "https://data.worldbank.org/indicator/" + indicator, "date": period}],
        "note": "Latest published World Bank value for each country; years can differ." if len(years) > 1 else "",
    })]


def places_from_facts(code, store):
    facts = country_facts(code)
    if "error" in facts or not facts.get("biggestCities"):
        return []
    items = [{"id": _slug(c["name"])[:60] or "city", "label": c["name"], "longitude": c["longitude"], "latitude": c["latitude"],
              "value": c.get("population"), "category": "capital" if c.get("capital") else "city", "detail": "",
              "sourceUrl": c["sourceUrl"], "precision": "approximate"} for c in facts["biggestCities"][:15]]
    return [store.add({"id": f"{code.lower()}-cities", "kind": "places", "country": code, "title": f"Biggest cities of {_COUNTRY[code]['name']}",
                       "unit": "people", "period": "", "items": items, "sources": facts["sources"],
                       "note": "City-centre locations with approximate populations (GeoNames)."})]


def bundled_facilities(code, kind, store):
    data = (FACILITIES.get("kinds", {}).get(kind, {}) or {}).get(code)
    if not data:
        return []
    source = FACILITIES["sources"][kind]
    items = []
    for f in data["items"][:40]:
        detail = "; ".join(x for x in (f.get("fuel") and f["fuel"] + " power", f.get("since") and f"since {f['since']}",
                                        f.get("owner") and "owner: " + f["owner"], f.get("iata") and "IATA " + f["iata"]) if x)
        items.append({"id": _slug(f["name"])[:60] or kind, "label": f["name"], "longitude": f["longitude"], "latitude": f["latitude"],
                      "value": f.get("valueMW"), "category": f.get("category", kind), "detail": detail[:200],
                      "sourceUrl": f["sourceUrl"], "precision": "approximate"})
    title = "Largest power stations" if kind == "power" else "Airports with scheduled flights"
    return [store.add({"id": f"{code.lower()}-{'power-stations' if kind == 'power' else 'airports'}", "kind": "places", "country": code,
                       "title": f"{title} in {_COUNTRY[code]['name']}", "unit": "MW" if kind == "power" else "",
                       "period": "2021" if kind == "power" else "", "items": items,
                       "sources": [{"title": source["title"], "url": source["url"], "date": None}],
                       "note": "Capacity in megawatts (WRI Global Power Plant Database, data to 2021)." if kind == "power" else "OurAirports."})]


def data_pack(code, store):
    """Everything the bundled data can map instantly for the learner's country."""
    if code not in _COUNTRY:
        return []
    ids = []
    ids += regional_economy(code, store)
    ids += regional_people(code, store)
    ids += peers(code, store, "NY.GDP.MKTP.CD") + peers(code, store, "NY.GDP.PCAP.CD") + peers(code, store, "SP.POP.TOTL")
    ids += places_from_facts(code, store)
    ids += bundled_facilities(code, "power", store) + bundled_facilities(code, "airport", store)
    return ids


async def get_dataset(args, store, client):
    """The get_dataset research tool."""
    from backend.region_history import region_history
    from backend.trade import exports_by_partner, exports_by_product
    topic = args.get("topic")
    country = find_country(args.get("country") or "")
    if topic not in TOPICS:
        return {"error": "Unknown topic. Choose one of: " + ", ".join(TOPICS)}
    if not country:
        return {"error": "Unknown country. Use an ISO code such as KE."}
    code = country["code"]
    indicator = (args.get("indicator") or "").strip()
    ids = []
    if topic == "regional_economy":
        ids = regional_economy(code, store)
        if not ids:
            return {"error": f"No bundled regional economic figures for {country['name']}. Search its statistics office for "
                             "gross regional/county/state product and use extract_table on the published table."}
    elif topic == "regional_people":
        ids = regional_people(code, store)
    elif topic == "region_history":
        result = await region_history(code, indicator or "population")
        if "error" in result:
            return result
        frames = {f["label"]: {v["id"]: v["value"] for v in f["values"] if v["value"] is not None} for f in result["frames"]}
        frames = {k: v for k, v in frames.items() if len(v) >= 3}
        if not frames:
            return {"error": "Too few dated regional values to show change."}
        latest = list(frames)[-1]
        ids = [store.add({"id": f"{code.lower()}-{result['metric']}-history", "kind": "regions", "country": code,
                          "title": f"{result['name']} by {division(code)} over time", "unit": result["unit"],
                          "period": f"{list(frames)[0]}-{latest}", "values": frames[latest], "frames": frames,
                          "sources": result["sources"], "note": result["note"][:300]})]
    elif topic == "peers":
        chosen = [c["code"] for c in (find_country(x) for x in args.get("countries") or []) if c]
        ids = peers(code, store, indicator or "NY.GDP.MKTP.CD", chosen)
        if not ids and indicator:
            result = await world_bank(indicator, chosen or [code, *[n["code"] for n in country_reference(code).get("neighbours", [])]], client)
            ids = register_world_bank(result, store, code)
    elif topic == "national_trend":
        codes = [code, *[c["code"] for c in (find_country(x) for x in args.get("countries") or []) if c]]
        result = await world_bank(indicator or "NY.GDP.MKTP.KD.ZG", codes[:8], client, start=1995)
        ids = register_world_bank(result, store, code)
    elif topic == "exports_by_partner":
        result = await exports_by_partner(code, client)
        if "error" in result:
            return result
        flows = [{"from": code, "to": p["code"], "value": p["value"], "label": p["name"]} for p in result["partners"]]
        ids = [store.add({"id": f"{code.lower()}-export-partners", "kind": "flows", "country": code,
                          "title": f"{country['name']}'s goods exports by destination", "unit": "US$", "period": str(result["year"]),
                          "flows": flows, "total": result["world"], "sources": result["sources"], "note": result["note"]})]
        ids += [store.add({"id": f"{code.lower()}-export-partner-values", "kind": "countries", "country": code, "additive": True,
                           "title": f"Buyers of {country['name']}'s goods exports", "unit": "US$", "period": str(result["year"]),
                           "values": {p["code"]: p["value"] for p in result["partners"]}, "sources": result["sources"],
                           "note": result["note"]})]
    elif topic == "exports_by_product":
        result = await exports_by_product(code, client)
        if "error" in result:
            return result
        ids = [store.add({"id": f"{code.lower()}-export-products", "kind": "series", "country": code,
                          "title": f"{country['name']}'s main goods exports", "unit": "US$", "period": str(result["year"]),
                          "points": [{"label": p["name"][:60], "value": p["value"]} for p in result["products"]],
                          "sources": result["sources"], "note": result["note"]})]
    elif topic == "cities":
        ids = places_from_facts(code, store)
    elif topic in ("power_stations", "airports"):
        ids = bundled_facilities(code, "power" if topic == "power_stations" else "airport", store)
    if not ids:
        return {"error": "No data found for that topic and country."}
    return {"datasets": [store.summary(i) for i in ids],
            "note": "Use these dataset IDs in compose_lesson scenes. Values, sources and dates are attached by the server."}


def register_world_bank(result, store, code):
    if not isinstance(result, dict) or "error" in result or not result.get("values"):
        return []
    values = {c: (e.get("latest") or {}).get("value") for c, e in result["values"].items()}
    values = {c: v for c, v in values.items() if v is not None}
    ids = []
    frames = {}
    for c, e in result["values"].items():
        for point in e.get("series") or []:
            if point.get("value") is not None:
                frames.setdefault(str(point["year"]), {})[c] = point["value"]
    frames = {y: v for y, v in sorted(frames.items()) if len(v) >= min(3, len(values))}
    if len(values) >= 3:
        keep = list(frames)[-8:]
        ids.append(store.add({"id": "peers-" + result["indicator"].lower().replace(".", "-"), "kind": "countries", "country": code,
                              "title": result["name"], "unit": result["unit"], "period": "latest",
                              "values": values, "frames": {k: frames[k] for k in keep} if len(keep) >= 2 else {},
                              "sources": result["sources"], "note": result.get("note", "")[:200]}))
    focus = result["values"].get(code)
    if focus and focus.get("series"):
        points = [{"label": str(p["year"]), "value": p["value"]} for p in focus["series"] if p.get("value") is not None]
        if len(points) >= 3:
            ids.append(store.add({"id": f"{code.lower()}-" + result["indicator"].lower().replace(".", "-") + "-trend", "kind": "series",
                                  "country": code, "title": f"{result['name']}, {_COUNTRY[code]['name']}", "unit": result["unit"],
                                  "period": f"{points[0]['label']}-{points[-1]['label']}", "points": points,
                                  "sources": result["sources"]}))
    return ids


def register_tool_result(name, args, result, store, country=None):
    """Turn a research tool's result into datasets; returns their summaries for the AI."""
    if not isinstance(result, dict) or "error" in result:
        return []
    ids = []
    code = (find_country(args.get("country") or "") or {}).get("code") or country
    if name == "find_places":
        items = []
        for place in result.get("places", []):
            found = (place.get("results") or [None])[0]
            if found:
                # Its mapped outline or line, when research found one (a building, a works, a port, a stretch of road).
                footprint = ({"ref": site_ref(found["source"]["url"]), "shape": "line" if str(found["footprint"]).startswith("line") else "outline"}
                             if found.get("footprint") else None)
                items.append({"id": _slug(place["query"])[:60] or "place", "label": place["query"][:120],
                              "longitude": found["longitude"], "latitude": found["latitude"], "value": None,
                              "category": "other", "detail": found.get("name", "")[:200],
                              "sourceUrl": found["source"]["url"], "precision": found.get("precision", "approximate"),
                              # A city, an administrative area or an office stands for something larger than its point
                              # (an office with its building mapped is that building).
                              "broad": not footprint and (str(found.get("kind") or "").split("/")[0] in ("boundary", "place", "office")
                                                          or found.get("kind") == "amenity/townhall"),
                              **({"footprint": footprint} if footprint else {})})
        if items:
            ids.append(store.add({"id": "places", "kind": "places", "country": code, "title": "Places", "unit": "",
                                  "period": "", "items": items, "sources": [], "note": "Located with OpenStreetMap."}))
    elif name == "find_facilities":
        items = [{"id": _slug(f["name"])[:60] or "site", "label": f["name"], "longitude": f["longitude"], "latitude": f["latitude"],
                  "value": f.get("valueMW"), "category": f.get("category", "other"), "detail": f.get("detail", "")[:200],
                  "sourceUrl": f["sourceUrl"], "precision": "approximate"} for f in result.get("facilities", [])]
        if items:
            ids.append(store.add({"id": f"{(result.get('country') or code or 'xx').lower()}-{result.get('kind', 'sites')}", "kind": "places",
                                  "country": result.get("country") or code, "title": result.get("kind", "Facilities").replace("-", " ").title(),
                                  "unit": "MW" if result.get("kind") == "power" else "", "period": "", "items": items,
                                  "sources": result.get("sources", []), "note": result.get("note", "")[:200]}))
    elif name == "find_shapes":
        shapes = [{"id": _slug(s["query"] or s["name"])[:60] or "shape", "label": (s["query"] or s["name"])[:120],
                   "ref": s["ref"], "kind": s["kind"], "feature": s.get("feature") or ""} for s in result.get("shapes", []) if s.get("ref")]
        if shapes:
            ids.append(store.add({"id": "shapes", "kind": "shapes", "country": code, "title": "Real routes and outlines", "unit": "",
                                  "period": "", "shapes": shapes,
                                  "sources": [s["source"] for s in result.get("shapes", []) if s.get("source")]}))
    elif name == "get_local_infrastructure":
        net = result.get("network") or "infrastructure"
        stored = (result.get("_store") or {})
        places, shapes = stored.get("places") or [], stored.get("shapes") or []
        note = ("Historical 2011 national inventory; present condition unverified." if result.get("provider") == "za-dws-2011"
                else "Mapped in OpenStreetMap; coverage and operating status unverified.")
        if places:
            ids.append(store.add({"id": f"{net}-assets", "kind": "places", "country": code, "title": f"{net.title()} assets",
                                  "unit": "", "period": stored.get("asOf") or "", "sources": stored.get("sources") or [], "note": note,
                                  "infrastructure": True,
                                  "items": [{"id": _slug(p["id"])[:60] or "asset", "label": p["label"][:120], "longitude": p["longitude"],
                                             "latitude": p["latitude"], "value": None, "category": p.get("category", "other"),
                                             "detail": p.get("detail", "")[:200], "sourceUrl": p["sourceUrl"], "precision": "exact",
                                             "asset": p.get("asset")} for p in places]}))
        if shapes:
            ids.append(store.add({"id": f"{net}-network", "kind": "shapes", "country": code, "title": f"{net.title()} network",
                                  "unit": "", "period": stored.get("asOf") or "", "sources": stored.get("sources") or [], "note": note,
                                  "infrastructure": True,
                                  "shapes": [{"id": _slug(s["id"])[:60] or "line", "label": s["label"][:120], "ref": s["ref"],
                                              "kind": "line", "detail": s.get("detail", "")[:200], "asset": s.get("asset")} for s in shapes]}))
    elif name == "find_features":
        stored = result.get("_store") or {}
        items = stored.get("items") or []
        shapes = [{k: s[k] for k in ("id", "label", "ref", "kind", "feature", "status", "detail", "asset", "look") if k in s}
                  for s in stored.get("shapes") or [] if s.get("ref")]
        if items or shapes:
            ids.append(store.add({"id": stored.get("id") or "osm-features", "kind": "features", "country": code,
                                  "title": stored.get("title") or "Mapped features", "unit": "", "period": stored.get("period") or "",
                                  "sources": stored.get("sources") or [], "note": stored.get("note") or "",
                                  "pointsTitle": stored.get("pointsTitle") or "", "shapesTitle": stored.get("shapesTitle") or "",
                                  "items": items, "shapes": shapes}))
    elif name == "get_population_grid" and isinstance(result.get("layer"), dict):
        grid = result["layer"]
        ids.append(store.add({"id": f"population-grid-{grid['year']}-{grid['resolution']}", "kind": "grid", "country": code,
                              "title": f"Where people live ({grid['resolution']} cells, {grid['year']})",
                              "unit": "people per cell", "period": str(grid["year"]), "sources": result.get("sources") or [],
                              "classification": "modelled", "note": result.get("note") or "", "grid": grid,
                              "total": result.get("totalEstimatedPeople")}))
    elif name == "get_world_bank_data":
        ids += register_world_bank(result, store, code or "")
    elif name == "get_region_stats" and code:
        ids += regional_people(code, store)
    return [store.summary(i) for i in ids]


GET_DATASET_TOOL = {
    "type": "function", "name": "get_dataset", "strict": True,
    "description": ("Map-ready data with IDs for compose_lesson. Topics: regional_economy (GDP, GDP per person, sector shares and "
                    "trend by first-level region, for about 77 countries), regional_people (population, density, area, HDI, life "
                    "expectancy by region), region_history (indicator 'population', 'hdi' or 'life-expectancy' over time), peers "
                    "(a World Bank indicator such as NY.GDP.PCAP.CD across the country's neighbours or a list of countries), "
                    "national_trend (a World Bank indicator over time for the country and optional comparison countries), "
                    "exports_by_partner (goods exports by destination, UN Comtrade), exports_by_product (main goods exports), "
                    "cities, power_stations, airports. The learner's country already has a data pack: only call for other "
                    "countries or topics."),
    "parameters": {"type": "object", "properties": {
        "topic": {"type": "string", "enum": TOPICS},
        "country": {"type": "string", "description": "ISO alpha-2 code"},
        "indicator": {"type": "string", "description": "World Bank code for peers/national_trend, metric for region_history, otherwise empty"},
        "countries": {"type": "array", "items": {"type": "string"}, "maxItems": 12, "description": "Countries to compare (ISO codes), or empty for neighbours"},
    }, "required": ["topic", "country", "indicator", "countries"], "additionalProperties": False},
}
