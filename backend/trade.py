"""Exports by partner country and by product, from the UN Comtrade public API.

Looked up live at lesson time (no key needed; small, cached requests) rather
than redistributed. Values are reported goods exports in current US dollars.
Comtrade's terms of use apply to the data: cite "UN Comtrade" with the year.
"""
import asyncio
import re
import time
import weakref
from datetime import date

from backend.catalog import read_data
from backend.reference import USER_AGENT, _COUNTRY, find_country

PREVIEW = "https://comtradeapi.un.org/public/v1/preview/C/A/HS"
try:
    REFERENCE = read_data("trade-reference.json")  # scripts/build-trade-reference.py
except FileNotFoundError:
    REFERENCE = {"reporters": {}, "partners": {}, "hs2": {}}
# Current reporter code per country; every partner code (historic or alternative) per country.
_REPORTER = REFERENCE.get("reporters") or REFERENCE.get("m49") or {}
_ISO_BY_M49 = {int(code): iso for code, iso in (REFERENCE.get("partners") or {}).items()} or \
    {code: iso for iso, code in (REFERENCE.get("m49") or {}).items()}
_CACHE = {}
CACHE_SECONDS = 6 * 3600
SOURCE_URL = "https://comtradeplus.un.org/"
# The public preview API allows about one request per second (HTTP 429 beyond
# that) and one year per request. Requests start at least MIN_INTERVAL apart but
# may overlap, and identical requests in flight are shared.
MIN_INTERVAL = 1.6
RETRIES = 3
_LOCKS = weakref.WeakKeyDictionary()
_NEXT = [0.0]  # the earliest moment the next request may start
_INFLIGHT = {}


async def _slot():
    """Wait for this request's turn (one queue per event loop)."""
    loop = asyncio.get_running_loop()
    lock = _LOCKS.get(loop)
    if lock is None:
        lock = _LOCKS[loop] = asyncio.Lock()
    async with lock:
        while (wait := _NEXT[0] - time.monotonic()) > 0:
            await asyncio.sleep(wait)
        _NEXT[0] = time.monotonic() + MIN_INTERVAL


async def _fetch(client, key, params):
    for attempt in range(RETRIES + 1):
        await _slot()
        response = await client.get(PREVIEW, params=params, headers={"User-Agent": USER_AGENT}, timeout=20)
        if response.status_code != 429 or attempt == RETRIES:
            break
        # "Rate limit is exceeded. Try again in 2 seconds." Every queued request waits, not just this one:
        # retrying sooner only extends the block.
        match = re.search(r"in (\d+) second", response.text)
        delay = min(int(match.group(1)) if match else 2, 10) + 0.3
        _NEXT[0] = max(_NEXT[0], time.monotonic() + delay)
    response.raise_for_status()
    rows = response.json().get("data") or []
    _CACHE[key] = (time.monotonic(), rows)
    return rows


def _forget(key, done):
    if _INFLIGHT.get(key) is done:
        _INFLIGHT.pop(key, None)
    if not done.cancelled():
        done.exception()  # mark it seen: callers that gave up leave no "never retrieved" warning


async def _query(client, reporter, period, partner, command):
    key = (reporter, period, partner, command)
    hit = _CACHE.get(key)
    if hit and time.monotonic() - hit[0] < CACHE_SECONDS:
        return hit[1]
    params = {"reporterCode": reporter, "period": period, "flowCode": "X", "cmdCode": command,
              "customsCode": "C00", "motCode": 0, "partner2Code": 0}
    if partner is not None:
        params["partnerCode"] = partner
    task = _INFLIGHT.get(key)
    if task is None or task.done() or task.get_loop() is not asyncio.get_running_loop():
        task = _INFLIGHT[key] = asyncio.ensure_future(_fetch(client, key, params))
        task.add_done_callback(lambda done, key=key: _forget(key, done))
    # Shielded: one caller giving up does not cancel the request for the others.
    return await asyncio.shield(task)


async def _latest(client, reporter, partner, command):
    """The most recent year with reported exports (reporting lags one to three years)."""
    this_year = date.today().year
    for year in range(this_year - 1, this_year - 6, -1):
        rows = await _query(client, reporter, year, partner, command)
        if rows:
            return year, rows
    return None, []


def _source(country, year, what):
    return {"title": f"UN Comtrade · {country['name']} exports {what}, {year}", "url": SOURCE_URL, "date": str(year)}


async def exports_by_partner(query, client, top=12):
    """A country's goods exports to its main partners (current US$), latest reported year."""
    country = find_country(query)
    reporter = _REPORTER.get(country["code"]) if country else None
    if not reporter:
        return {"error": "No Comtrade code for this country."}
    try:
        year, rows = await _latest(client, reporter, None, "TOTAL")
    except Exception:
        return {"error": "UN Comtrade did not respond; use web search for export partners."}
    if not rows:
        return {"error": "No recent exports reported to UN Comtrade for this country."}
    world = next((r["primaryValue"] for r in rows if r.get("partnerCode") == 0), None)
    partners = []
    for r in sorted((r for r in rows if r.get("partnerCode") not in (0, None)), key=lambda r: -(r.get("primaryValue") or 0)):
        iso = _ISO_BY_M49.get(r["partnerCode"])
        if iso and iso in _COUNTRY and r.get("primaryValue"):
            partners.append({"code": iso, "name": _COUNTRY[iso]["name"], "value": round(r["primaryValue"])})
        if len(partners) >= top:
            break
    return {
        "country": country["code"], "year": year, "unit": "US$", "world": round(world) if world else None,
        "partners": partners,
        "note": "Goods exports as reported by the exporting country (customs basis), current US dollars. "
                "Services such as tourism are not included. Shares are of reported world exports.",
        "sources": [_source(country, year, "by partner")],
    }


async def exports_by_product(query, client, top=10):
    """A country's main goods exports by 2-digit HS chapter (current US$), latest reported year."""
    country = find_country(query)
    reporter = _REPORTER.get(country["code"]) if country else None
    if not reporter:
        return {"error": "No Comtrade code for this country."}
    try:
        year, rows = await _latest(client, reporter, 0, "AG2")
    except Exception:
        return {"error": "UN Comtrade did not respond; use web search for main exports."}
    if not rows:
        return {"error": "No recent exports reported to UN Comtrade for this country."}
    products = sorted(({"code": r["cmdCode"], "name": REFERENCE["hs2"].get(r["cmdCode"], "HS " + r["cmdCode"]),
                        "value": round(r["primaryValue"])} for r in rows if r.get("primaryValue")),
                      key=lambda p: -p["value"])[:top]
    return {
        "country": country["code"], "year": year, "unit": "US$", "products": products,
        "note": "Goods exports by HS chapter as reported to UN Comtrade, current US dollars.",
        "sources": [_source(country, year, "by product")],
    }
