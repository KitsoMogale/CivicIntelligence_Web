import asyncio
import copy
import json

import pytest

from backend import map_intelligence as engine


EMPTY = {"layers": [], "components": [], "tour": {"steps": [], "current": -1},
         "hidden": [], "selection": {"source": None, "element": None},
         "focus": {"ids": [], "version": 0}}


def encoded(operation="map.inspectState", args=None, document=None):
    return json.dumps({"document": copy.deepcopy(EMPTY if document is None else document),
                       "request": {"operation": operation, "args": args or {}},
                       "runtime": None, "boundarySources": {}}).encode()


def test_persistent_worker_reuses_pid_isolates_documents_and_restarts_after_crash():
    async def run():
        worker = engine.MapWorker()
        try:
            first = await worker.request(encoded())
            assert first["ok"], first
            process = worker.process
            feature = {"id": "source-city", "label": "Source city", "detail": "Published location",
                       "geometry": {"type": "Point", "coordinates": [20, -30]}, "attributes": [],
                       "parentId": None, "classification": "observed",
                       "sourceRefs": [{"title": "Source", "url": "https://example.org/city", "date": None}]}
            added = await worker.request(encoded("map.addFeature", {"feature": feature}))
            assert added["ok"], added
            assert worker.process.pid == process.pid
            # A fresh document must not inherit the preceding request's registry.
            visible = await worker.request(encoded("map.getVisibleFeatures"))
            assert visible["ok"] and visible["result"]["features"] == []
            assert worker.process.pid == process.pid
            process.kill()
            await process.wait()
            restarted = await worker.request(encoded())
            assert restarted == first
            assert worker.process.pid != process.pid
        finally:
            process = worker.process
            await worker.close()
            assert worker.process is None
            if process is not None:
                assert process.returncode is not None
    asyncio.run(run())


class Input:
    def __init__(self):
        self.written = asyncio.Event()
        self.closed = False

    def write(self, data):
        self.written.set()

    async def drain(self):
        pass

    def close(self):
        self.closed = True


class Process:
    def __init__(self, output=b'{"ready":true}\n'):
        self.stdin = Input()
        self.stdout = asyncio.StreamReader(limit=engine.MAX_WORKER_OUTPUT + 1)
        self.stdout.feed_data(output)
        self.returncode = None
        self.killed = False
        self.done = asyncio.Event()

    def kill(self):
        self.killed = True
        self.returncode = -9
        self.stdout.feed_eof()
        self.done.set()

    async def wait(self):
        await self.done.wait()
        return self.returncode


def test_oversized_input_is_rejected_before_starting_a_process(monkeypatch):
    monkeypatch.setattr(engine, "MAX_WORKER_INPUT", 128)
    async def run():
        worker = engine.MapWorker()
        with pytest.raises(engine.MapWorkerError) as caught:
            await worker.request(b"x" * 129)
        assert caught.value.code == "MAP_INPUT_TOO_LARGE"
        assert worker.process is None
    asyncio.run(run())


@pytest.mark.parametrize("response, code", [
    (b"not-json\n", "MAP_WORKER_INVALID_OUTPUT"),
    (b'{"ok":true}\n', "MAP_WORKER_INVALID_OUTPUT"),
    (b"x" * 130, "MAP_WORKER_RESOURCE_LIMIT"),
])
def test_bad_worker_output_is_bounded_and_worker_is_replaced(monkeypatch, response, code):
    monkeypatch.setattr(engine, "MAX_WORKER_OUTPUT", 128)
    async def run():
        processes = []
        async def spawn(*args, **kwargs):
            payload = response if not processes else b'{"ok":true,"commands":[]}\n'
            process = Process(b'{"ready":true}\n' + payload)
            processes.append(process)
            return process
        monkeypatch.setattr(engine.asyncio, "create_subprocess_exec", spawn)
        worker = engine.MapWorker()
        try:
            with pytest.raises(engine.MapWorkerError) as caught:
                await worker.request(encoded())
            assert caught.value.code == code
            assert worker.process is None and processes[0].killed
            assert await worker.request(encoded()) == {"ok": True, "commands": []}
            assert len(processes) == 2
        finally:
            await worker.close()
    asyncio.run(run())


def test_cancellation_kills_pending_worker_and_next_request_starts_cleanly(monkeypatch):
    async def run():
        processes = []
        async def spawn(*args, **kwargs):
            output = b'{"ready":true}\n'
            if processes:
                output += b'{"ok":true,"commands":[]}\n'
            process = Process(output)
            processes.append(process)
            return process
        monkeypatch.setattr(engine.asyncio, "create_subprocess_exec", spawn)
        worker = engine.MapWorker()
        try:
            await worker.start()
            pending = asyncio.create_task(worker.request(encoded()))
            await processes[0].stdin.written.wait()
            pending.cancel()
            with pytest.raises(asyncio.CancelledError):
                await pending
            assert processes[0].killed and processes[0].stdin.closed
            assert worker.process is None
            assert (await worker.request(encoded()))["ok"]
            assert len(processes) == 2
        finally:
            await worker.close()
    asyncio.run(run())


@pytest.mark.parametrize("phase", ["startup", "operation"])
def test_startup_and_execution_have_separate_bounded_timeouts(monkeypatch, phase):
    monkeypatch.setattr(engine, "WORKER_STARTUP_TIMEOUT", 0.02)
    monkeypatch.setattr(engine, "WORKER_EXECUTION_TIMEOUT", 0.02)
    async def run():
        process = Process(b"" if phase == "startup" else b'{"ready":true}\n')
        async def spawn(*args, **kwargs):
            return process
        monkeypatch.setattr(engine.asyncio, "create_subprocess_exec", spawn)
        worker = engine.MapWorker()
        with pytest.raises(engine.MapWorkerError) as caught:
            await worker.request(encoded())
        assert caught.value.code == "MAP_WORKER_RESOURCE_LIMIT"
        assert process.killed and worker.process is None
    asyncio.run(run())


def test_asyncio_run_closes_its_default_worker(monkeypatch):
    processes = []
    async def run():
        async def spawn(*args, **kwargs):
            process = Process(b'{"ready":true}\n{"ok":true,"commands":[]}\n')
            processes.append(process)
            return process
        monkeypatch.setattr(engine.asyncio, "create_subprocess_exec", spawn)
        worker = await engine.get_map_worker()
        assert (await worker.request(encoded()))["ok"]
        assert worker is await engine.get_map_worker()
    asyncio.run(run())
    assert processes[0].killed
    assert not engine._WORKERS
