"""Live lessons: the agent researches, drives the map and narrates in a loop; the learner can message, click or stop."""
import asyncio
import copy
import json

import httpx
import pytest

from backend import live_agent as L
from backend.test_storyboard_pipeline import EMPTY, GoesQuiet, mock_openai, scene


def step_events(calls=(), text=""):
    """One model step: optional text, then function calls."""
    output, events = [], []
    if text:
        message = {"type": "message", "id": "msg_1", "role": "assistant", "status": "completed",
                   "content": [{"type": "output_text", "text": text, "annotations": []}]}
        events.append({"type": "response.output_text.delta", "delta": text})
        output.append(message)
    for n, (name, args) in enumerate(calls):
        item = {"type": "function_call", "id": f"fc_{n}", "call_id": f"call_{name}_{n}", "name": name,
                "arguments": json.dumps(args), "status": "completed"}
        events += [{"type": "response.output_item.added", "item": {**item, "arguments": ""}},
                   {"type": "response.output_item.done", "item": item}]
        output.append(item)
    events.append({"type": "response.completed", "response": {"status": "completed", "output": output}})
    return events


def live_scene(ident, pattern, data, text, cue="overview", targets=(), focus=()):
    s = scene(ident, pattern, data, [(text, cue, targets)], focus)
    for k in ("claim", "detail", "number"):
        s.pop(k, None)
    return {**s, "chapter": "Where the money is made", "drawings": [], "panel": None}


def payload(message="Explain Kenya's GDP"):
    return {"message": message, "history": [], "context": {"country": "KE"}, "canvas": copy.deepcopy(EMPTY)}


async def collect(session, until, timeout=10):
    """Events from the session until one of type `until` (inclusive)."""
    events = []
    while True:
        event = await asyncio.wait_for(session.out.get(), timeout)
        if event is None:
            return events
        events.append(event)
        if event["type"] == until:
            return events


def test_the_agent_shows_scenes_as_it_goes_fixes_refused_ones_and_asks_where_next(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    rounds = [
        lambda body: step_events([("show_scene", live_scene("where", "concentration", ["ke-gdp"], "Nairobi stands out.",
                                                            "number", ["ke-nairobi"], ["ke-nairobi"])),
                                  ("show_scene", live_scene("broken", "distribution", ["missing-data"], "Cannot be drawn."))],
                                 text="Let me show you where Kenya's output comes from."),
        lambda body: step_events([("ask_user", {"question": "Where next?", "options": ["Mining", "That's enough"]})]),
        lambda body: step_events([("ask_user", {"question": "Where next?", "options": ["Farming", "That's enough"]})]),
        lambda body: step_events(text="Farming it is."),
    ]

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            session = L.LiveSession(payload(), client, client)
            runner = asyncio.create_task(session.run())
            first = await collect(session, "waiting")
            session.send({"text": "Farming"})
            second = await collect(session, "waiting")
            runner.cancel()
            rest = await collect(session, "done")
            return session, first, second, rest
    session, first, second, rest = asyncio.run(run())
    kinds = [e["type"] for e in first]
    assert kinds[0] == "session" and "delta" in kinds and kinds.index("lesson") < kinds.index("ask")
    lesson = next(e for e in first if e["type"] == "lesson")
    assert lesson["live"]["scene"] == 0 and any(c["type"] == "set_layer" for c in lesson["commands"])
    assert [e for e in first if e["type"] == "ask"][0]["options"] == ["Farming", "That's enough"]
    # The refused scene came back to the agent with its reason, in the next step.
    outputs = {i["call_id"]: json.loads(i["output"]) for i in seen[1]["input"] if i.get("type") == "function_call_output"}
    assert "shown" in outputs["call_show_scene_0"] and "could not be drawn" in outputs["call_show_scene_1"]["error"]
    # Its first question came after overviews only, so it was sent on to a real place first; asked again, it stands.
    held = [json.loads(i["output"]) for i in seen[2]["input"]
            if i.get("type") == "function_call_output" and i.get("call_id") == "call_ask_user_0"]
    assert held and held[0]["error"].startswith("Not yet") and "Mining" not in json.dumps([e for e in first if e["type"] == "ask"])
    # The learner's answer is the next turn's input.
    assert {"role": "user", "content": "Farming"} in seen[3]["input"]
    assert any(e["type"] == "delta" and e["text"] == "Farming it is." for e in second)
    assert rest[-1]["type"] == "done" and rest[-1]["stats"]["scenes"] == 1
    assert {t["name"] for t in seen[0]["tools"] if t.get("name")} >= {"show_scene", "look_at_map", "ask_user", "find_features",
                                                                      "get_population_grid", "extract_table"}


def test_stop_cancels_the_step_and_the_next_message_carries_on(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    release = asyncio.Event()

    class Slow(httpx.AsyncByteStream):
        async def __aiter__(self):
            await release.wait()
            yield b""

    rounds = [lambda body: Slow(), lambda body: step_events(text="Carrying on.")]

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            session = L.LiveSession(payload(), client, client)
            runner = asyncio.create_task(session.run())
            await collect(session, "working")
            await asyncio.sleep(0.2)
            session.send({"stop": True})
            stopped = await collect(session, "waiting")
            session.send({"click": "ke-nairobi"})
            after = await collect(session, "waiting")
            runner.cancel()
            await collect(session, "done")
            return stopped, after
    stopped, after = asyncio.run(run())
    assert any(e["type"] == "stopped" for e in stopped)
    assert any(e.get("text") == "Carrying on." for e in after)
    assert {"role": "user", "content": "(I clicked ke-nairobi on the map.)"} in seen[1]["input"]


def test_look_at_map_sends_the_agent_a_picture_of_the_scene(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []
    rounds = [
        lambda body: step_events([("show_scene", live_scene("people", "distribution", ["ke-population"], "Where people live."))]),
        lambda body: step_events([("look_at_map", {})]),
        lambda body: step_events(text="Looks clear."),
    ]

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai(rounds, seen))) as client:
            session = L.LiveSession(payload(), client, client)
            runner = asyncio.create_task(session.run())
            await collect(session, "waiting")
            runner.cancel()
            await collect(session, "done")
    asyncio.run(run())
    picture = next(i for i in seen[2]["input"] if isinstance(i.get("content"), list))
    assert picture["role"] == "user" and picture["content"][1]["image_url"].startswith("data:image/png;base64,")


def test_live_routes_refuse_bad_requests(monkeypatch):
    from fastapi.testclient import TestClient
    from backend.main import app
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    client = TestClient(app)
    assert client.post("/live", content="{}").status_code == 400
    assert client.post("/live/nope/message", json={"text": "hi"}).status_code == 404
    assert client.post("/live", content=json.dumps(payload()), headers={"origin": "https://evil.example"}).status_code == 403


def test_a_long_session_keeps_only_the_newest_picture_and_shortens_old_results(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(L, "COMPACT_CHARS", 1000)

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(500))) as client:
            session = L.LiveSession(payload(), client, client)
            picture = {"type": "input_image", "image_url": "data:image/png;base64,AAAA"}
            session.input += [{"role": "user", "content": [{"type": "input_text", "text": "map"}, picture]},
                              {"type": "function_call_output", "call_id": "old", "output": "x" * 5000},
                              {"role": "user", "content": [{"type": "input_text", "text": "map"}, picture]}]
            session.input += [{"role": "user", "content": f"message {n}"} for n in range(12)]
            session._compact()
            await session.close()
            return session.input
    items = asyncio.run(run())
    pictures = [i for i in items if isinstance(i.get("content"), list) and any(c.get("type") == "input_image" for c in i["content"])]
    assert len(pictures) == 1
    old = next(i for i in items if i.get("call_id") == "old")
    assert len(old["output"]) < 1700 and old["output"].endswith("names its IDs)")


def test_each_step_lists_the_datasets_the_agent_can_show(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    seen = []

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai([lambda body: step_events(text="Hello.")], seen))) as client:
            session = L.LiveSession(payload(), client, client)
            runner = asyncio.create_task(session.run())
            await collect(session, "waiting")
            runner.cancel()
            await collect(session, "done")
    asyncio.run(run())
    notes = [i["content"] for i in seen[0]["input"] if i.get("role") == "developer"]
    listing = next(n for n in notes if n.startswith("Datasets show_scene can use"))
    assert "- ke-gdp, regions:" in listing


def test_a_learner_who_leaves_ends_the_session_at_once(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    release = asyncio.Event()

    class Slow(httpx.AsyncByteStream):
        async def __aiter__(self):
            await release.wait()
            yield b""

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai([lambda body: Slow()], []))) as client:
            session = L.LiveSession(payload(), client, client)
            runner = asyncio.create_task(session.run())
            await collect(session, "working")
            await asyncio.sleep(0.2)
            runner.cancel()  # what the endpoint does when the browser disconnects
            rest = await collect(session, "done", timeout=5)
            await asyncio.wait_for(asyncio.gather(runner, return_exceptions=True), 5)
            return rest, session
    rest, session = asyncio.run(run())
    assert not any(e["type"] in ("stopped", "waiting") for e in rest) and rest[-1]["type"] == "done"
    assert session.closed
