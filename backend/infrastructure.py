"""Bounded public network inventories, kept as sourced features rather than AI coordinates.

OSM supports local water, power, transport and oil/gas assets. The optional
South African government adapter provides explicitly historical DWA2011 water
features. Neither provider is a current maintenance register or a hydraulic model.
"""
import asyncio
import copy
import math
from datetime import datetime, timezone
from urllib.parse import urlencode

from backend.shapes import _overpass, simplify

DWS_BASE = "https://dpmegis.dpme.gov.za/arcgis/rest/services/Waternetwork/MapServer"
DWS_LAYERS = {0: "Abstraction works", 1: "Pump station", 2: "Reservoir", 5: "Water treatment works", 7: "Bulk water pipeline"}
OSM_SOURCE = {"title": "OpenStreetMap local infrastructure · ODbL", "url": "https://www.openstreetmap.org/copyright", "date": None}
FILTERS = {
    "water": ['["man_made"="pipeline"]["substance"~"^(water|drinking_water|raw_water|potable_water)$"]', '["man_made"~"^(reservoir_covered|water_tower|water_works|pumping_station)$"]', '["man_made"="storage_tank"]["content"~"water"]', '["landuse"="reservoir"]', '["water"="reservoir"]', '["waterway"="dam"]'],
    "power": ['["power"~"^(plant|generator|substation|line|minor_line|cable)$"]'],
    "transport": ['["railway"~"^(rail|station)$"]', '["highway"~"^(motorway|trunk|primary)$"]', '["aeroway"="aerodrome"]', '["harbour"="yes"]'],
    "oil-gas": ['["man_made"="pipeline"]["substance"~"^(gas|oil|fuel|natural_gas)$"]', '["industrial"~"^(refinery|oil|gas)$"]'],
}
FIELDS = {"material": "Material", "diameter": "Diameter (mm unless specified)", "operator": "Operator", "owner": "Owner", "substance": "Contents", "content": "Contents", "capacity": "Capacity (as recorded)", "start_date": "Construction/start date", "last_inspection": "Last inspection (not maintenance)", "check_date": "Mapping check date (not maintenance)", "last_maintenance": "Last maintenance", "maintenance:date": "Maintenance date", "location": "Location", "pressure": "Pressure (as recorded)", "ref": "Reference", "name": "Name", "description": "Description", "disused": "Disused", "construction": "Construction", "water": "Water feature", "power": "Power feature"}
DWS_FIELDS = {"SchName": "Scheme name", "SchNum": "Scheme number", "ResNum": "Reservoir number", "ResStatus": "Reservoir status (2011)", "ResClass": "Reservoir class", "BulkStatus": "Pipeline status (2011)", "BulkClass": "Pipeline class", "BulkType": "Pipeline type (2011)", "RefNeed": "Refurbishment need (2011)", "OMOcc": "Maintenance frequency (2011; not last maintenance)", "Observation": "Observed condition (2011)", "AssetMan": "Asset management recorded (2011)", "Incidents": "Incident frequency (2011)", "RESERVOIR_DESC": "Reservoir description", "BULK_PIPE_DESC": "Pipeline description", "material": "Material", "diameter": "Diameter", "last_maintenance": "Last maintenance"}


def validate_request(bounds, network, provider, offset, limit):
    if not isinstance(bounds, list) or len(bounds) != 4 or any(type(n) not in (int, float) or not math.isfinite(n) for n in bounds):
        raise ValueError("Use finite [west,south,east,north] bounds from a verified locality")
    w, s, e, n = bounds
    if not (-180 <= w < e <= 180 and -80 <= s < n <= 80) or e-w > 0.8+1e-8 or n-s > 0.8+1e-8:
        raise ValueError("Choose a local area no larger than 0.8 degrees per side")
    if network not in FILTERS or provider not in ("openstreetmap", "za-dws-2011") or provider == "za-dws-2011" and network != "water":
        raise ValueError("Choose a supported network and provider; DWA2011 covers South African water only")
    if type(offset) is not int or not 0 <= offset <= 2000 or type(limit) is not int or not 1 <= limit <= 120:
        raise ValueError("Use offset 0-2000 and limit 1-120")


def _record(kind, source, properties, labels, retrieved):
    fields = [{"label": label, "value": str(properties[key]).strip()[:500]} for key, label in labels.items() if key in properties and properties[key] is not None and str(properties[key]).strip()]
    # Inventory zero/sentinel fields and ordinary edit timestamps are not maintenance facts.
    missing = []
    for keys, label in [(('material',), "Material not recorded"), (('diameter',), "Diameter not recorded"), (('last_maintenance', 'maintenance:date'), "Last maintenance date not recorded")]:
        if not any(properties.get(k) is not None and str(properties[k]).strip() for k in keys):
            missing.append(label)
    return {"kind": kind, "source": source, "retrievedAt": retrieved, "fields": fields[:24], "missing": missing}


async def _osm(bounds, network, client):
    w, s, e, n = bounds
    box = f"({s},{w},{n},{e})"
    query = '[out:json][timeout:20];(' + ''.join('nwr' + f + box + ';' for f in FILTERS[network]) + ');out meta geom 501;'
    elements = await _overpass(client, query)
    rows = []
    for element in sorted(elements, key=lambda x: (x.get('type', ''), x.get('id', 0))):
        tags = element.get("tags") or {}
        # A generic pumping_station could pump sewage or fuel. Retain its unqualified name.
        kind = tags.get('man_made') or tags.get('water') or tags.get('power') or tags.get('railway') or tags.get('highway') or 'Infrastructure'
        kind = kind.replace('_', ' ')
        identity = f"osm-{element.get('type')}-{element.get('id')}"
        url = f"https://www.openstreetmap.org/{element.get('type')}/{element.get('id')}"
        source = {"title": "OpenStreetMap · " + kind, "url": url, "date": element.get('timestamp')}
        geometry = None
        if element.get('type') == 'node':
            geometry = {"type": "Point", "coordinates": [element.get('lon'), element.get('lat')]}
        elif element.get('type') == 'way':
            coords = [[p['lon'], p['lat']] for p in element.get('geometry', []) if 'lon' in p and 'lat' in p]
            if len(coords) >= 2:
                is_area = coords[0] == coords[-1] and len(coords) >= 4 and tags.get('man_made') != 'pipeline' and not tags.get('power') in ('line', 'minor_line', 'cable') and not tags.get('railway') == 'rail' and not tags.get('highway')
                geometry = {"type": "Polygon" if is_area else "LineString", "coordinates": [coords] if is_area else coords}
        # Relations without assembled topology are omitted, never joined with invented segments.
        if geometry:
            rows.append({"id": identity, "label": str(tags.get('name:en') or tags.get('name') or tags.get('ref') or kind.capitalize())[:180], "kind": kind, "geometry": geometry, "properties": tags, "source": source, "dataset": OSM_SOURCE, "labels": FIELDS})
    relations = sum(element.get('type') == 'relation' for element in elements)
    return rows, len(elements) >= 501, ([f"{relations} relation features omitted because assembled topology is unavailable"] if relations else [])


async def _dws(bounds, offset, limit, client):
    async def layer_rows(layer, kind):
        source = {"title": f"DPME / DWA2011 · {kind} · historical inventory", "url": f"{DWS_BASE}/{layer}", "date": "2011"}
        params = {"f": "geojson", "where": "1=1", "geometry": ','.join(map(str, bounds)), "geometryType": "esriGeometryEnvelope", "inSR": "4326", "outSR": "4326", "spatialRel": "esriSpatialRelIntersects", "outFields": "*", "orderByFields": "OBJECTID ASC", "resultOffset": 0, "resultRecordCount": 501}
        try:
            response = await client.get(f"{DWS_BASE}/{layer}/query", params=params, timeout=25, follow_redirects=False)
            response.raise_for_status()
            if len(response.content) > 8_000_000:
                raise ValueError("Inventory response too large")
            data = response.json()
            if data.get('error') or data.get('type') != 'FeatureCollection':
                raise ValueError("Inventory unavailable")
            rows = []
            for feature in data.get('features', [])[:501]:
                properties = feature.get('properties') or {}
                identity = properties.get('OBJECTID')
                if identity is None or not feature.get('geometry'):
                    continue
                name = properties.get('RESERVOIR_DESC') or properties.get('BULK_PIPE_DESC') or properties.get('SchName') or ''
                label = f"{kind} · {str(name).strip()}" if str(name).strip() else f"{kind} · DWA record {identity}"
                record_source = {**source, "url": f"{DWS_BASE}/{layer}/query?" + urlencode({"objectIds": identity, "outFields": "*", "outSR": 4326, "f": "pjson"})}
                rows.append({"id": f"dwa2011-{layer}-{identity}", "label": label[:180], "kind": kind, "geometry": feature['geometry'], "properties": properties, "source": record_source, "dataset": source, "labels": DWS_FIELDS})
            return rows, bool(data.get('exceededTransferLimit') or len(rows) >= 501), None
        except Exception:
            return [], False, f"{kind} inventory unavailable"
    parts = await asyncio.gather(*(layer_rows(layer, kind) for layer, kind in DWS_LAYERS.items()))
    return [row for rows, _, _ in parts for row in rows], any(truncated for _, truncated, _ in parts), [error for _, _, error in parts if error]


async def local_infrastructure(bounds, network, provider, offset, limit, client, store):
    try:
        validate_request(bounds, network, provider, offset, limit)
    except ValueError as error:
        return {"error": str(error)}
    try:
        rows, scan_limit, warnings = await (_dws(bounds, offset, limit, client) if provider == 'za-dws-2011' else _osm(bounds, network, client))
    except Exception:
        return {"error": "The public infrastructure service did not respond. Explain the data gap; do not invent pipe alignments."}
    rows.sort(key=lambda r: r['id'])
    retrieved = datetime.now(timezone.utc).isoformat()
    selected = rows[offset:offset + limit]
    points, shapes, sources, preview = [], [], {}, []
    omitted = 0
    for row in selected:
        geometry = row['geometry']
        asset = _record(row['kind'], row['source'], row['properties'], row['labels'], retrieved)
        detail = f"{row['kind']}. " + ('Historical DWA2011 inventory; current existence and condition are unverified.' if provider == 'za-dws-2011' else 'Mapped in OpenStreetMap; coverage and present operating status are unverified.')
        common = {"id": row['id'], "label": row['label'], "detail": detail, "value": None, "asset": asset}
        if geometry.get('type') == 'Point':
            coordinates = geometry.get('coordinates', [])
            if len(coordinates) < 2 or any(type(p) not in (int,float) or not math.isfinite(p) for p in coordinates[:2]) or not -180 <= coordinates[0] <= 180 or not -85 <= coordinates[1] <= 85:
                omitted += 1
                continue
            points.append({**common, "longitude": coordinates[0], "latitude": coordinates[1], "precision": "exact", "category": 'water' if network == 'water' else 'power' if network == 'power' else 'oil-gas' if network == 'oil-gas' else 'rail', "sourceUrl": row['dataset']['url']})
        else:
            geometry = simplify(geometry, max_points=max(80, min(400, 12000 // max(1,len(selected)))))
            if not geometry:
                omitted += 1
                continue
            ref = 'infra-shape-' + str(len(store) + 1)
            store[ref] = {"geometry": geometry, "asset": asset}
            shapes.append({**common, "ref": ref, "geometry": geometry})
        sources[row['dataset']['url']] = row['dataset']
        preview.append({"id": row['id'], "label": row['label'], "kind": row['kind'], "source": row['source'], "fields": asset['fields'][:10], "missing": asset['missing']})
    data_ref = 'infra-data-' + str(len(store) + 1)
    base = {"sources": list(sources.values()), "asOf": '2011 historical inventory' if provider == 'za-dws-2011' else 'OpenStreetMap snapshot ' + retrieved[:10]}
    store[data_ref] = {**base, "places": points, "shapes": shapes}
    layers = []
    if points:
        layers.append({"kind": "places", "dataRef": data_ref, "id": data_ref + '-assets', "title": network.title() + ' assets' + (' · 2011 inventory' if provider == 'za-dws-2011' else ''), "unit": '', "display": 'icons', "ranked": False, "labels": 'none', "labelSize": 'small', "labelPlace": 'auto', "color": 'blue', "places": [], **base})
    if shapes:
        layers.append({"kind": "shapes", "dataRef": data_ref, "id": data_ref + '-network', "title": network.title() + ' mapped network' + (' · 2011 inventory' if provider == 'za-dws-2011' else ''), "unit": '', "style": 'auto', "labels": 'none', "color": 'blue', "dash": 'auto', "shapes": [], **base})
    return {"provider": provider, "network": network, "bounds": bounds, "retrievedAt": retrieved, "returned": len(points)+len(shapes), "availableInScan": len(rows), "scanLimitReached": scan_limit, "nextOffset": offset+limit if offset+limit < len(rows) else None, "omittedGeometry": omitted, "warnings": warnings, "features": preview, "layers": layers, "sources": list(sources.values()), "_citable": [item['source'] for item in preview], "note": "Use set_layer with each template's dataRef to import ALL returned features; leave places/shapes empty. Geometry and source attributes are attached by the server. IDs in features work for fit, callouts and selections. This is a partial public inventory, not a complete network or hydraulic model. Crossings/proximity do not prove connectivity or flow direction. Maintenance frequency, an OSM edit date, a scheme-wide project and commissioning are not an asset's last-maintenance date. Search official records for newer supply, materials and maintenance evidence; keep each claim's asset scope and date. Never replace missing pipes with road routes or guessed lines."}


def hydrate_infrastructure(layer, store):
    """Bulk import is resolved on the server; the AI cannot replace imported geometry."""
    ref = layer.get('dataRef')
    if not ref:
        return layer
    dataset = store.get(ref)
    kind = layer.get('kind')
    if not isinstance(dataset, dict) or kind not in ('places','shapes') or kind not in dataset:
        raise ValueError('Unknown infrastructure dataRef; call get_local_infrastructure first')
    return {**layer, kind: copy.deepcopy(dataset[kind]), "sources": list({s['url']:s for s in [*layer.get('sources',[]), *dataset['sources']]}.values()), "asOf": dataset['asOf']}
