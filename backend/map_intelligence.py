"""Bounded adapter to the same Turf/graph engine used by the browser.

Only the active request's document is passed to Node. No research cache, database,
arbitrary script execution or model-selected executable is involved.
"""
import asyncio
import json
import os
import shutil
import subprocess
import weakref
from pathlib import Path
from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parent.parent
CONTRACT = json.loads((ROOT / "backend/intelligence-contract.json").read_text(encoding="utf-8"))


def _without_compiler_fields(schema):
    """Narrated beats and running map effects are written by the scene compiler and
    the player, never by an AI author: keep them out of the authoring tools."""
    if isinstance(schema, list):
        return [_without_compiler_fields(item) for item in schema]
    if not isinstance(schema, dict):
        return schema
    result = {key: _without_compiler_fields(value) for key, value in schema.items()}
    properties = result.get("properties")
    if isinstance(properties, dict) and ("beats" in properties or "effects" in properties):
        for name in ("beats", "effects"):
            properties.pop(name, None)
        if isinstance(result.get("required"), list):
            result["required"] = [r for r in result["required"] if r not in ("beats", "effects")]
    return result


CONTRACT = _without_compiler_fields(CONTRACT)
VALIDATORS = [Draft202012Validator(schema) for schema in CONTRACT["groups"].values()]
MAX_WORKER_INPUT = 1200000
MAX_WORKER_OUTPUT = 1000000
WORKER_STARTUP_TIMEOUT = 45
WORKER_EXECUTION_TIMEOUT = 20


class MapWorkerError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


class MapWorker:
    """One bounded Node engine, serialized within its owning event loop."""

    def __init__(self):
        self.process = None
        self.lock = asyncio.Lock()

    async def _stop(self):
        process, self.process = self.process, None
        if process is None:
            return
        if process.stdin:
            process.stdin.close()
        if process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
        try:
            await asyncio.wait_for(process.wait(), timeout=5)
        except (TimeoutError, ProcessLookupError):
            pass

    async def close(self):
        async with self.lock:
            await self._stop()

    async def _line(self):
        try:
            output = await self.process.stdout.readuntil(b"\n")
        except asyncio.LimitOverrunError:
            raise MapWorkerError("MAP_WORKER_RESOURCE_LIMIT", "Map analysis output exceeded its resource limit") from None
        except asyncio.IncompleteReadError:
            raise MapWorkerError("MAP_WORKER_UNAVAILABLE", "Map analysis engine stopped before completing the operation") from None
        if len(output) > MAX_WORKER_OUTPUT + 1:
            raise MapWorkerError("MAP_WORKER_RESOURCE_LIMIT", "Map analysis output exceeded its resource limit")
        try:
            return json.loads(output)
        except (ValueError, UnicodeError):
            raise MapWorkerError("MAP_WORKER_INVALID_OUTPUT", "Map analysis engine returned an invalid response") from None

    async def _start(self):
        if self.process is not None and self.process.returncode is None:
            return
        await self._stop()
        binary = shutil.which("node")
        if not binary:
            raise MapWorkerError("MAP_WORKER_UNAVAILABLE", "Map analysis requires Node.js 22.13 or later on the teaching-service host")

        async def spawn():
            self.process = await asyncio.create_subprocess_exec(
                binary, "--experimental-strip-types", "--disable-warning=ExperimentalWarning",
                str(ROOT / "scripts/intelligence-worker.mjs"), "--persistent", cwd=str(ROOT),
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL, limit=MAX_WORKER_OUTPUT + 1,
                env={**os.environ, "NODE_OPTIONS": "--max-old-space-size=192"},
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
            if await self._line() != {"ready": True}:
                raise MapWorkerError("MAP_WORKER_INVALID_OUTPUT", "Map analysis engine failed its startup check")

        try:
            await asyncio.wait_for(spawn(), timeout=WORKER_STARTUP_TIMEOUT)
        except asyncio.CancelledError:
            await self._stop()
            raise
        except TimeoutError:
            await self._stop()
            raise MapWorkerError("MAP_WORKER_RESOURCE_LIMIT", "Map analysis engine startup exceeded its resource limit") from None
        except (OSError, MapWorkerError) as error:
            await self._stop()
            if isinstance(error, MapWorkerError):
                raise
            raise MapWorkerError("MAP_WORKER_UNAVAILABLE", "Map analysis engine could not start") from None

    async def start(self):
        async with self.lock:
            await self._start()

    async def request(self, data):
        if len(data) > MAX_WORKER_INPUT:
            raise MapWorkerError("MAP_INPUT_TOO_LARGE", "Active map data is too large")
        async with self.lock:
            await self._start()

            async def exchange():
                self.process.stdin.write(data + b"\n")
                await self.process.stdin.drain()
                result = await self._line()
                if not isinstance(result, dict) or not isinstance(result.get("ok"), bool) or not isinstance(result.get("commands"), list):
                    raise MapWorkerError("MAP_WORKER_INVALID_OUTPUT", "Map analysis engine returned an invalid response")
                return result

            try:
                return await asyncio.wait_for(exchange(), timeout=WORKER_EXECUTION_TIMEOUT)
            except asyncio.CancelledError:
                # A response from a cancelled request must never be read by the next caller.
                await self._stop()
                raise
            except TimeoutError:
                await self._stop()
                raise MapWorkerError("MAP_WORKER_RESOURCE_LIMIT", "Map operation could not complete within its resource limit") from None
            except (OSError, MapWorkerError) as error:
                await self._stop()
                if isinstance(error, MapWorkerError):
                    raise
                raise MapWorkerError("MAP_WORKER_UNAVAILABLE", "Map analysis engine stopped before completing the operation") from None


_WORKERS = weakref.WeakKeyDictionary()


async def _worker_lifetime(loop, worker):
    try:
        yield worker
    finally:
        await worker.close()
        if _WORKERS.get(loop) is worker:
            _WORKERS.pop(loop, None)


async def get_map_worker():
    loop = asyncio.get_running_loop()
    worker = _WORKERS.get(loop)
    if worker is None:
        worker = MapWorker()
        # asyncio.run also shuts down async generators, preventing child-process
        # leaks in callers and tests that create a fresh event loop per operation.
        worker.lifetime = _worker_lifetime(loop, worker)
        await anext(worker.lifetime)
        _WORKERS[loop] = worker
    return worker


async def warm_map_worker():
    await (await get_map_worker()).start()


async def close_map_worker():
    worker = _WORKERS.get(asyncio.get_running_loop())
    if worker is not None:
        await worker.lifetime.aclose()


DESCRIPTIONS = {
    "map_navigate": "Navigate the existing map, resolve administrative parent/children already registered, set camera/background/detail, save or restore views. Resolve named places with find_places or country reference first. Does not research a new lesson.",
    "map_compose": "Create and update reusable sourced features, layers, datasets, joins, styles, filters, marker clusters and thematic maps. Registry attributes are typed name/value pairs. Register factual geometry only from researched data. Dataset joins use verified stable feature IDs.",
    "network_operate": "Create or inspect evidenced physical/conceptual networks, calculate paths and traces, or render connections. Physical edges require actual continuous geometry matching point junctions. Crossings and proximity do not establish connectivity. Traversal preserves original direction and semantics.",
    "geo_analyze": "Compute bounded vector predicates, geodesic measurements, buffers, proximity, spatial joins, region aggregation, clustering, grids and coverage using Turf; calculate routes only over a valid weighted network. Results include units, assumptions and source coverage. Inspect results before explaining them. Rings never imply travel time. No invented geometry or numeric measurements.",
    "map_compare": "Use real dated frames, calculate compatible dataset changes and explicit-denominator normalization, rank regions, make synchronized swipe/split comparisons, or show clearly labeled hypothetical scenarios. Missing years stay missing.",
    "map_teach": "Author and play a complete researched, scene-based tour with presentSteps. Each section has objective, full explanation, citations, reproducible scene, ordered typed teaching actions and local interactions. Registry objects and layers must exist before referenced. Also annotate, spotlight, reveal, checkpoint, apply or bookmark scenes. Prefer useful teaching actions to cosmetic camera changes.",
    "map_inspect_state": "Read compact current scene, selection, camera, visible layers, filters and registered objects. Use to resolve here/this and preserve useful state for follow-ups. Routine user map events run locally without GPT.",
}


def compact_schema(schema):
    """Share repeated tool-schema fragments through local JSON Schema refs."""
    if "$defs" in schema:
        return schema
    from collections import Counter
    counts = Counter()
    def key(node):
        if not isinstance(node, dict) or not (
            isinstance(node.get("type"), str)
            or isinstance(node.get("anyOf"), list)
            or isinstance(node.get("oneOf"), list)
        ):
            return None
        encoded = json.dumps(node, sort_keys=True, separators=(",", ":"))
        return encoded if len(encoded) >= 180 else None
    def count(node):
        if isinstance(node, dict):
            identity = key(node)
            if identity:
                counts[identity] += 1
            for value in node.values():
                count(value)
        elif isinstance(node, list):
            for value in node:
                count(value)
    count(schema)
    definitions, names = {}, {}
    def render(node, expand=False):
        if isinstance(node, list):
            return [render(value) for value in node]
        if not isinstance(node, dict):
            return node
        identity = key(node)
        if not expand and identity and counts[identity] > 1:
            if identity not in names:
                name = "shared" + str(len(names))
                names[identity] = name
                definitions[name] = render(node, True)
            return {"$ref": "#/$defs/" + names[identity]}
        return {name: render(value) for name, value in node.items()}
    result = render(schema, True)
    if definitions:
        result["$defs"] = definitions
    return result


def tool_definitions(strict_schema):
    return [{"type": "function", "name": name, "strict": True,
             "description": DESCRIPTIONS[name], "parameters": compact_schema(strict_schema(schema))}
            for name, schema in CONTRACT["groups"].items()]


async def operate(document, request, runtime=None):
    if not any(validator.is_valid({"request": request}) for validator in VALIDATORS):
        return {"ok": False, "commands": [], "error": "Invalid typed map operation"}
    if request.get("operation") in ("geo.calculateRoute", "geo.calculateIsochrone") and request.get("args", {}).get("networkId") == "routing-service":
        from backend.routing import route
        import copy
        result = await route(document, request)
        if not result.get("ok"):
            return result
        first = await operate(document, {"operation": "map.addFeature", "args": {"feature": result["feature"]}}, runtime)
        if not first.get("ok"):
            return first
        working = copy.deepcopy(document)
        working["intelligence"] = first["commands"][0]["intelligence"]
        identity = result["feature"]["id"]
        second = await operate(working, {"operation": "map.addLayer", "args": {"layer": {"id": identity + "-layer", "title": result["feature"]["label"], "featureIds": [identity], "style": "fill" if request["operation"].endswith("Isochrone") else "line", "color": "blue", "unit": "", "valueField": None}}}, runtime)
        if not second.get("ok"):
            return second
        return {"ok": True, "commands": [*first["commands"], *second["commands"], {"type": "toggle_layer", "id": identity + "-layer", "visible": True}], "result": result["result"], "_citable": result["_citable"]}
    from backend.reference import country_reference
    import re
    refs = set(re.findall(r'"([A-Z]{2}|[a-z]{2}-[a-z0-9-]+)"', json.dumps(request)))
    country_sources = {code: country_reference(code).get("sources", []) for code in {r[:2].upper() for r in refs}}
    data = json.dumps({"document": document, "request": request, "runtime": runtime, "boundarySources": country_sources}, ensure_ascii=False).encode()
    try:
        return await (await get_map_worker()).request(data)
    except MapWorkerError as error:
        return {"ok": False, "commands": [], "error": str(error), "errorCode": error.code,
                "retryable": error.code != "MAP_INPUT_TOO_LARGE"}
