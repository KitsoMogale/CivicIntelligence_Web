"""Optional configured routing engine; never substitutes a circle for an isochrone."""
import copy
import os
from datetime import datetime, timezone
from urllib.parse import urlsplit
import httpx


def point(document, identity):
    for feature in document.get("intelligence", {}).get("registry", {}).get("features", []):
        if feature["id"] == identity and feature["geometry"]["type"] == "Point":
            if feature["classification"] in ("illustrative", "scenario"):
                raise ValueError("Routing needs resolved real locations")
            return feature["geometry"]["coordinates"], feature["sourceRefs"]
    for layer in document["layers"]:
        for place in layer.get("places", []):
            if place["id"] == identity:
                return [place["longitude"], place["latitude"]], layer["sources"]
    raise ValueError("Resolve the routing endpoint before requesting a route")


async def route(document, request, client=None):
    a = request["args"]
    key = os.getenv("ORS_API_KEY", "")
    base = os.getenv("ROUTING_SERVICE_URL", "https://api.openrouteservice.org").rstrip("/")
    if not key and not os.getenv("ROUTING_SERVICE_URL"):
        return {"ok": False, "commands": [], "error": "Road routing and polygon isochrones need a configured routing engine. Use an evidenced network for graph routes; a distance ring cannot provide travel time."}
    address = urlsplit(base)
    if address.scheme not in ("https", "http") or address.username or address.password or address.query or address.fragment:
        raise ValueError("Routing service configuration is invalid")
    origin, evidence = point(document, a["from"])
    profile = a.get("profile") or "driving-car"
    if profile not in ("driving-car", "cycling-regular", "foot-walking"):
        raise ValueError("Unsupported routing profile")
    isochrone = request["operation"] == "geo.calculateIsochrone"
    if not isochrone and a.get("metric") == "cost":
        raise ValueError("The routing provider supplies distance and time, not monetary costs. Use a network with sourced cost weights.")
    if isochrone:
        suffix, body = "/v2/isochrones/" + profile, {"locations": [origin], "range": [a["seconds"]], "range_type": "time"}
    else:
        destination, extra = point(document, a["to"])
        evidence = [*evidence, *extra]
        suffix, body = "/v2/directions/" + profile + "/geojson", {"coordinates": [origin, destination], "instructions": False}
    owned = client is None
    client = client or httpx.AsyncClient(timeout=20, follow_redirects=False)
    try:
        async with client.stream("POST", base + suffix, headers={"Authorization": key} if key else {}, json=body) as response:
            response.raise_for_status()
            raw = bytearray()
            async for chunk in response.aiter_bytes():
                raw.extend(chunk)
                if len(raw) > 700000:
                    raise ValueError("Routing result exceeds the geographic scope limit")
        import json
        data = json.loads(raw)
        features = data.get("features", [])
        if not features:
            raise ValueError("Routing engine returned no result")
        feature = features[0]
        expected = ("Polygon", "MultiPolygon") if isochrone else ("LineString", "MultiLineString")
        if feature.get("geometry", {}).get("type") not in expected:
            raise ValueError("Routing engine returned unsupported geometry")
        stamp = datetime.now(timezone.utc).date().isoformat()
        source = {"title": "openrouteservice calculated " + ("travel-time area" if isochrone else "route"), "url": "https://openrouteservice.org/", "date": stamp}
        sources = list({s["url"]: s for s in [*evidence, source]}.values())
        summary = feature.get("properties", {}).get("summary", {})
        attrs = [{"name": "profile", "value": profile}, {"name": "calculatedOn", "value": stamp}]
        for name in ("distance", "duration"):
            if isinstance(summary.get(name), (int, float)):
                attrs.append({"name": name + ("_m" if name == "distance" else "_s"), "value": summary[name]})
        if isochrone:
            attrs.append({"name": "range_seconds", "value": a["seconds"]})
        identity = "routing-" + ("isochrone" if isochrone else "route")
        return {"ok": True, "feature": {"id": identity, "label": "Calculated " + (str(a["seconds"] / 60) + " minute travel-time area" if isochrone else "road route"),
            "detail": "Modelled from the routing provider's network and travel profile; not a live traffic, guaranteed journey time or utility service boundary.",
            "geometry": feature["geometry"], "attributes": attrs, "parentId": None, "classification": "computed", "sourceRefs": sources},
            "result": {"profile": profile, "summary": summary, "sourceRefs": sources, "asOf": stamp, "limitations": ["Routing model and network coverage apply; this is not a live traffic estimate."]}, "_citable": [source]}
    finally:
        if owned:
            await client.aclose()
