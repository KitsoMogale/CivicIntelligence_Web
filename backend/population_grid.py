"""Small, real WorldPop population rasters; the browser service decodes the cells."""
import math
import httpx

SOURCE = {"title": "WorldPop Global2 R2025A · modelled population · CC BY 4.0", "url": "https://hub.worldpop.org/doi/10.5258/SOTON/WP00839", "date": "2025 release"}

def validate_grid(bounds, year, resolution):
    if type(year) is not int or not 2015 <= year <= 2030 or resolution not in ("100m", "1km"):
        raise ValueError("Use a WorldPop year from 2015 to 2030 and 100m or 1km resolution")
    if not isinstance(bounds, list) or len(bounds) != 4 or any(type(n) not in (int, float) or not math.isfinite(n) for n in bounds):
        raise ValueError("Use finite [west, south, east, north] bounds")
    w, s, e, n = bounds
    maximum = 0.3 if resolution == "100m" else 3
    if not (-180 <= w < e <= 180 and -80 <= s < n <= 80) or e-w > maximum+1e-8 or n-s > maximum+1e-8:
        raise ValueError("Choose a smaller area: maximum " + str(maximum) + " degrees per side")
    return bounds

async def population_grid_reference(bounds, year=2025, resolution="100m", client=None):
    try:
        validate_grid(bounds, year, resolution)
    except ValueError as error:
        return {"error": str(error)}
    if client is None:
        async with httpx.AsyncClient(timeout=80, follow_redirects=False) as owned:
            return await population_grid_reference(bounds, year, resolution, owned)
    w, s, e, n = bounds
    try:
        catalog = await client.get("https://api.worldpop.org/v3/catalog", timeout=15)
        catalog.raise_for_status()
        metadata = catalog.json()
        if metadata.get("release") != "R2025A" or metadata.get("dataset") != "WorldPop Global2":
            raise ValueError("Population provider release changed")
        response = await client.post("https://api.worldpop.org/v3/raster", json={"geojson": {"type": "Polygon", "coordinates": [[[w,s],[e,s],[e,n],[w,n],[w,s]]]}, "year": year, "resolution": resolution, "describe": True}, timeout=80)
        response.raise_for_status()
        data = response.json()
        if data.get("data_year") != year or data.get("resolution") != resolution or not 1 <= data.get("width", 0) <= 512 or not 1 <= data.get("height", 0) <= 512:
            raise ValueError("Unexpected population grid metadata")
        return {"provider": "worldpop", "year": year, "resolution": resolution, "bounds": bounds, "width": data["width"], "height": data["height"], "totalEstimatedPeople": data.get("total_population"), "unit": "people per cell", "sources": [SOURCE], "_citable": [SOURCE], "note": "WorldPop Global2 R2025A model estimates; years after 2025 are projections. Not a census count, household location, GDP or individual-level data. Missing cells are not zero. No interpolation beyond native cells.", "layer": {"kind": "grid", "provider": "worldpop", "year": year, "resolution": resolution, "bounds": bounds, "unit": "people per cell", "palette": "heat", "maximum": 1000 if resolution == "100m" else 100000, "sources": [SOURCE], "asOf": str(year)}}
    except (httpx.HTTPError, ValueError, TypeError):
        return {"error": "Population grid unavailable for this area. Try a smaller area or explain the coverage gap."}
