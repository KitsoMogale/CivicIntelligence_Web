import asyncio
import copy
import httpx
import pytest
from backend.population_grid import validate_grid, population_grid_reference, SOURCE
from backend.teacher import apply_command, validate_document, TOOLS
from backend.test_teacher import EMPTY

def layer():
    return {"id": "nairobi-grid", "kind": "grid", "provider": "worldpop", "year": 2025, "resolution": "100m", "bounds": [36.72,-1.37,36.94,-1.17], "title": "Nairobi grid", "unit": "people per cell", "palette": "heat", "maximum": 1000, "sources": [SOURCE], "asOf": "2025"}

def test_grid_extent_and_date_limits():
    for bounds, year, resolution in [([0,0,3,3],2025,"100m"), ([37,-1,36,-2],2025,"100m"), ([0,0,0.1,0.1],2050,"100m"), ([0,0,float('nan'),1],2025,"100m")]:
        with pytest.raises(ValueError): validate_grid(bounds,year,resolution)

def test_grid_tool_returns_real_metadata_and_citable_layer_template():
    async def run():
        def respond(request):
            assert request.url.host == "api.worldpop.org"
            if request.url.path.endswith("/catalog"):
                return httpx.Response(200,json={"dataset":"WorldPop Global2","release":"R2025A"})
            return httpx.Response(200,json={"data_year":2025,"resolution":"100m","width":265,"height":241,"total_population":5037908.19})
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            return await population_grid_reference(layer()["bounds"],2025,"100m",client)
    result=asyncio.run(run())
    assert result["layer"]["kind"]=="grid" and result["width"]==265
    assert result["_citable"][0]["url"]==SOURCE["url"]
    assert "Missing cells are not zero" in result["note"]
    assert any(tool.get("name")=="get_population_grid" for tool in TOOLS)

def test_ai_grid_edits_preserve_tour_and_cannot_relabel_data():
    grid=layer()
    doc=apply_command(copy.deepcopy(EMPTY),{"type":"set_layer","layer":grid},known_urls={SOURCE["url"]})
    changed=apply_command(doc,{"type":"set_layer","layer":{**grid,"palette":"purples","options":{"opacity":0.4}}},known_urls={SOURCE["url"]})
    assert changed["tour"]==doc["tour"]
    validate_document(changed,strict=True)
    with pytest.raises(ValueError):
        apply_command(doc,{"type":"set_layer","layer":{**grid,"asOf":"2050"}})

def test_provider_failure_does_not_invent_grid_data():
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r:httpx.Response(503))) as client:
            return await population_grid_reference(layer()["bounds"],2025,"100m",client)
    assert "error" in asyncio.run(run())
