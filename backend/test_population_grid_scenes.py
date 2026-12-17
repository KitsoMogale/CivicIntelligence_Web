"""The population grid in storyboard lessons: the lesson AI can ask for WorldPop cells, and a scene draws them as a heat map."""
from backend.datasets import DatasetStore, register_tool_result
from backend.patterns import LessonCompiler
from backend.population_grid import SOURCE
from backend.storyboard import tools_for
from backend.test_network_scenes import applied, bit, layers_of, para

BOUNDS = [27.9, -26.3, 28.2, -26.0]
RESULT = {"provider": "worldpop", "year": 2025, "resolution": "100m", "bounds": BOUNDS, "width": 300, "height": 300,
          "totalEstimatedPeople": 4123456.7, "unit": "people per cell", "sources": [SOURCE],
          "note": "WorldPop Global2 R2025A model estimates.",
          "layer": {"kind": "grid", "provider": "worldpop", "year": 2025, "resolution": "100m", "bounds": BOUNDS,
                    "unit": "people per cell", "palette": "heat", "maximum": 1000, "sources": [SOURCE], "asOf": "2025"}}


def test_the_lesson_ai_can_ask_for_the_population_grid():
    assert "get_population_grid" in [t.get("name") for t in tools_for([])]


def test_a_found_grid_is_a_dataset_a_scene_draws_as_a_heat_map():
    store = DatasetStore()
    summary = register_tool_result("get_population_grid", {"bounds": BOUNDS, "year": 2025, "resolution": "100m"}, RESULT, store, "ZA")[0]
    assert summary["kind"] == "grid" and summary["totalPeople"] == 4123457 and summary["bounds"] == BOUNDS
    assert summary["classification"] == "modelled" and "distribution" in summary["suits"]
    compiler = LessonCompiler(store, {}, "ZA", {SOURCE["url"]})
    commands, section = compiler.compile(bit("people", "distribution", [para("Most people live south of the centre.", "overview")],
                                             data=[summary["id"]]))
    grid = next(l for l in layers_of(commands) if l["kind"] == "grid")
    assert grid["bounds"] == BOUNDS and grid["asOf"] == "2025" and grid["id"] in section["scene"]["layers"]
    applied(compiler, commands)  # the canvas contract accepts it, with its WorldPop source


def test_an_error_adds_no_dataset():
    assert register_tool_result("get_population_grid", {}, {"error": "Population grid unavailable"}, DatasetStore(), "ZA") == []
