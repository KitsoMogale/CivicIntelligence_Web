"""On-demand geoBoundaries gbOpen ADM2 imports, with stable IDs and attribution.

Never synthesises districts or assigns them national statistics. A missing release
is an explicit gap. Downloads are bounded, cached, and restricted to provider hosts.
"""
import asyncio
import hashlib
import json
import os
import re
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from backend.reference import AREA_IDS, _BY_NAME, _plain, find_country

_CACHE = {}
_LOCKS = {}
MAX_BYTES = 24_000_000
PROVIDERS = {"www.geoboundaries.org", "geoboundaries.org", "github.com", "raw.githubusercontent.com", "media.githubusercontent.com", "objects.githubusercontent.com"}


async def _json(client, url):
    for _ in range(5):
        parsed = urlsplit(url)
        if parsed.scheme != "https" or parsed.hostname not in PROVIDERS or parsed.username or parsed.password:
            raise ValueError("Boundary download must come from geoBoundaries or its public repository")
        async with client.stream("GET", url) as response:
            if response.is_redirect:
                url = str(response.url.join(response.headers["location"]))
                continue
            response.raise_for_status()
            raw = bytearray()
            async for chunk in response.aiter_bytes():
                raw.extend(chunk)
                if len(raw) > MAX_BYTES:
                    raise ValueError("Boundary release is too large for an interactive lesson")
            return json.loads(raw)
    raise ValueError("Too many boundary download redirects")


def normalise_collection(code, metadata, collection):
    if collection.get("type") != "FeatureCollection" or not isinstance(collection.get("features"), list) or len(collection["features"]) > 20000:
        raise ValueError("Invalid boundary collection")
    licence = str(metadata.get("boundaryLicense") or "CC BY 4.0")[:160]
    iso3 = metadata.get("boundaryISO", "")
    url = "https://www.geoboundaries.org/api/current/gbOpen/" + iso3 + "/ADM2/" if re.fullmatch(r"[A-Z]{3}", str(iso3)) else "https://www.geoboundaries.org/"
    source = {"title": ("geoBoundaries gbOpen · " + code + " ADM2 · " + licence)[:240], "url": url, "date": str(metadata.get("boundaryYearRepresented") or "")[:80] or None}
    features, seen = [], set()
    for f in collection["features"]:
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        if g.get("type") not in ("Polygon", "MultiPolygon") or not g.get("coordinates"):
            continue
        name = str(p.get("shapeName") or p.get("name") or "").strip()[:180]
        if not name:
            continue
        identity = str(p.get("shapeID") or "") or name + json.dumps(g, separators=(",", ":"))
        ident = code.lower() + "-adm2-" + hashlib.sha256(identity.encode()).hexdigest()[:20]
        if ident in seen:
            raise ValueError("Duplicate boundary identity")
        seen.add(ident)
        features.append({"type": "Feature", "geometry": g, "properties": {"entityId": ident, "name": name, "country": code, "level": 2, "boundaryYear": source["date"]}})
    if not features:
        raise ValueError("No district boundaries in this release")
    return {"type": "FeatureCollection", "features": features, "source": source, "licence": licence, "divisionLabel": str(metadata.get("boundaryCanonical") or "Second-level divisions")[:100], "boundaryYear": source["date"], "note": "Reference boundaries for teaching, not a legal boundary claim. ADM2 names and functions differ by country; use this release's actual labels. No regional statistics are implied."}


def register(collection):
    for f in collection["features"]:
        p = f["properties"]
        AREA_IDS.add(p["entityId"])
        matches = _BY_NAME.setdefault((p["country"], _plain(p["name"])), [])
        if p["entityId"] not in matches:
            matches.append(p["entityId"])
    return collection


async def boundary_collection(query):
    country = find_country(query)
    if not country or not re.fullmatch(r"[A-Z]{3}", country.get("iso3", "")):
        raise ValueError("No geoBoundaries ISO country code is available")
    code = country["code"]
    if code in _CACHE:
        return register(_CACHE[code])
    async with _LOCKS.setdefault(code, asyncio.Lock()):
        if code in _CACHE:
            return register(_CACHE[code])
        folder = Path(os.getenv("CIVIC_BOUNDARY_CACHE", str(Path(tempfile.gettempdir()) / "civic-boundaries-v1")))
        path = folder / (code + "-adm2.json")
        try:
            if time.time() - path.stat().st_mtime < 30 * 86400 and path.stat().st_size <= MAX_BYTES:
                cached = json.loads(path.read_text(encoding="utf-8"))
                # Revalidate the cached shape structure and IDs, not just its existence.
                if cached.get("type") == "FeatureCollection" and all(f["properties"]["country"] == code and f["properties"]["entityId"].startswith(code.lower() + "-adm2-") for f in cached["features"]):
                    _CACHE[code] = register(cached)
                    return _CACHE[code]
        except (OSError, ValueError, KeyError, TypeError):
            pass
        async with httpx.AsyncClient(timeout=35, headers={"User-Agent": "CivicIntelligence/0.2 (educational boundary reference)"}) as client:
            metadata = await _json(client, "https://www.geoboundaries.org/api/current/gbOpen/" + country["iso3"] + "/ADM2/")
            if not isinstance(metadata, dict) or not metadata.get("simplifiedGeometryGeoJSON") or metadata.get("boundaryISO") != country["iso3"] or metadata.get("boundaryType") != "ADM2":
                raise ValueError("geoBoundaries has no open ADM2 release for this country")
            raw = await _json(client, metadata["simplifiedGeometryGeoJSON"])
        result = normalise_collection(code, metadata, raw)
        _CACHE[code] = register(result)
        try:
            folder.mkdir(parents=True, exist_ok=True)
            temporary = path.with_suffix(".tmp")
            temporary.write_text(json.dumps(result, separators=(",", ":")), encoding="utf-8")
            temporary.replace(path)
        except OSError:
            pass
        return result


async def administrative_boundaries(country, offset=0, limit=250):
    try:
        data = await boundary_collection(country)
    except (ValueError, httpx.HTTPError, KeyError, TypeError):
        return {"error": "ADM2 boundaries could not be retrieved. The country may have no gbOpen release, or the provider is unavailable. Use the existing first-level map and state the gap."}
    offset, limit = max(0, int(offset)), min(250, max(1, int(limit)))
    features = data["features"][offset:offset + limit]
    return {"level": 2, "divisionLabel": data.get("divisionLabel"), "areas": [{"id": f["properties"]["entityId"], "name": f["properties"]["name"]} for f in features], "total": len(data["features"]), "nextOffset": offset + limit if offset + limit < len(data["features"]) else None, "boundaryYear": data["boundaryYear"], "sources": [data["source"]], "note": data["note"]}


async def restore_boundary_refs(document):
    """Reload imported IDs when an existing browser lesson reaches a restarted service."""
    codes = set(re.findall(r'"([a-z]{2})-adm2-[a-z0-9-]+"', json.dumps(document)))
    for code in codes:
        await administrative_boundaries(code.upper(), 0, 1)
