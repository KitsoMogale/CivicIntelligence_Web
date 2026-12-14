"""Turn a published statistics table into a regional dataset for the map.

Country-specific figures (gross county product, poverty by province, election
results by state...) are usually tables in an HTML page, a CSV file or a PDF
report from the statistics office. extract_table reads such a page found by web
search, lists its tables, and, once the AI picks the table and columns, matches
the region names to the app's boundaries and registers a dataset. The AI never
retypes the numbers. Only pages already found by the research can be read.
"""
import csv
import difflib
import io
import ipaddress
import re
import unicodedata
from html.parser import HTMLParser
from urllib.parse import urlparse

from backend.catalog import REGIONS
from backend.reference import READABLE, USER_AGENT, _COUNTRY, find_country

MAX_BYTES = 6_000_000
GENERIC = {
    "county", "province", "provincia", "region", "regional", "state", "estado", "governorate", "department",
    "departement", "district", "prefecture", "oblast", "krai", "voivodeship", "canton", "municipality",
    "division", "territory", "republic", "autonomous", "special", "capital", "federal", "of", "the", "de",
    "del", "la", "le", "do", "da", "city", "parish", "island", "islands", "emirate", "zone", "area", "and",
}
TOTALS = {"total", "national", "all", "country", "grandtotal", "average", "mean"}

EXTRACT_TABLE_TOOL = {
    "type": "function", "name": "extract_table", "strict": True,
    "description": ("Map a statistics table from a page your web search found (HTML table, CSV or PDF report): for example gross "
                    "county product, poverty by province or votes by state. First call with value_column '' to list the page's "
                    "tables, their columns and which column holds region names; then call again with table, region_column and "
                    "value_column to get a dataset ID for compose_lesson."),
    "parameters": {"type": "object", "additionalProperties": False,
                   "required": ["url", "country", "table", "region_column", "value_column", "title", "unit", "year"],
                   "properties": {
                       "url": {"type": "string"}, "country": {"type": "string", "description": "ISO alpha-2 code"},
                       "table": {"type": "integer", "description": "Table number from the listing (0 to list)"},
                       "region_column": {"type": "string", "description": "Header of the column with region names, or empty"},
                       "value_column": {"type": "string", "description": "Header of the column to map, or empty to list tables"},
                       "title": {"type": "string"}, "unit": {"type": "string"}, "year": {"type": "string"}}},
}


def plain(name):
    text = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode().casefold()
    words = "".join(ch if ch.isalnum() else " " for ch in text).split()
    kept = [w for w in words if w not in GENERIC]
    return "".join(kept or words)


def matcher(code):
    regions = [(plain(r["name"]), READABLE.get(r["entityId"], r["entityId"])) for r in REGIONS if r["country"] == code]
    exact = {}
    for key, ident in regions:
        exact.setdefault(key, []).append(ident)

    def find(name):
        key = plain(name)
        if not key or key in TOTALS or len(key) < 3:
            return None
        if len(exact.get(key, [])) == 1:
            return exact[key][0]
        near = {ident for k, ident in regions if len(k) >= 4 and (k in key or key in k)}
        if len(near) == 1:
            return next(iter(near))
        scored = sorted(((difflib.SequenceMatcher(None, key, k).ratio(), ident) for k, ident in regions), reverse=True)
        if scored and scored[0][0] >= 0.84 and (len(scored) == 1 or scored[1][0] <= scored[0][0] - 0.08):
            return scored[0][1]
        return None
    return find


def number(text):
    """'1,234.5', '1 234,5', '(12)', '45%' -> float; '-', '..', '' -> None."""
    t = str(text).strip().replace(" ", " ").replace(" ", " ")
    negative = t.startswith("(") and t.endswith(")")
    t = re.sub(r"[^\d.,\-]", "", t)
    if not re.search(r"\d", t):
        return None
    if "," in t and "." in t:
        t = t.replace(",", "") if t.rfind(".") > t.rfind(",") else t.replace(".", "").replace(",", ".")
    elif "," in t:
        t = t.replace(",", "") if re.fullmatch(r"-?\d{1,3}(,\d{3})+", t) else t.replace(",", ".")
    elif re.fullmatch(r"-?\d{1,3}(\.\d{3}){2,}", t):
        t = t.replace(".", "")
    try:
        value = float(t)
    except ValueError:
        return None
    return -abs(value) if negative else value


class _Tables(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tables, self.stack, self.row, self.cell, self.span = [], [], None, None, 1

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self.stack.append([])
        elif tag == "tr" and self.stack:
            self.row = []
        elif tag in ("td", "th") and self.row is not None:
            self.cell = []
            try:
                self.span = max(1, min(10, int(dict(attrs).get("colspan") or 1)))
            except ValueError:
                self.span = 1
        elif tag == "br" and self.cell is not None:
            self.cell.append(" ")

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self.cell is not None and self.row is not None:
            self.row.extend([" ".join("".join(self.cell).split())[:200]] * self.span)
            self.cell = None
        elif tag == "tr" and self.row is not None and self.stack:
            if any(self.row):
                self.stack[-1].append(self.row)
            self.row = None
        elif tag == "table" and self.stack:
            table = self.stack.pop()
            if len(table) >= 3:
                self.tables.append(table)

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)


def html_tables(text):
    parser = _Tables()
    parser.feed(text)
    return parser.tables[:40]


def pdf_tables(content):
    """Rows of 'name  number number ...' from each page of a PDF report."""
    from pypdf import PdfReader
    reader = PdfReader(io.BytesIO(content))
    tables = []
    for page in reader.pages[:60]:
        rows = []
        for line in (page.extract_text() or "").splitlines():
            match = re.match(r"^\s*([A-Za-z][A-Za-z' .\-/()&]{2,60}?)\s+((?:\(?-?[\d][\d,. ]*%?\)?\s*){1,12})$", line)
            if match:
                values = re.findall(r"\(?-?\d[\d,.]*%?\)?", match.group(2))
                rows.append([match.group(1).strip(), *values])
        if len(rows) >= 5:
            width = max(len(r) for r in rows)
            tables.append([["Name", *[f"Value {i}" for i in range(1, width)]], *rows])
    return tables[:40]


def _safe(url):
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.port not in (None, 80, 443):
        return False
    host = parsed.hostname.lower()
    if host == "localhost" or host.endswith(".local") or host.endswith(".internal"):
        return False
    try:
        address = ipaddress.ip_address(host)
        return not (address.is_private or address.is_loopback or address.is_link_local or address.is_reserved)
    except ValueError:
        return True


async def _fetch(url, client):
    response = await client.get(url, headers={"User-Agent": USER_AGENT}, timeout=25, follow_redirects=True)
    response.raise_for_status()
    content = response.content[:MAX_BYTES]
    kind = response.headers.get("content-type", "").lower()
    if "pdf" in kind or url.lower().split("?")[0].endswith(".pdf") or content[:4] == b"%PDF":
        return pdf_tables(content)
    text = content.decode(response.encoding or "utf-8", errors="replace")
    if "csv" in kind or url.lower().split("?")[0].endswith(".csv"):
        return [list(csv.reader(io.StringIO(text)))[:400]]
    return html_tables(text)


def _column(header, wanted):
    wanted = (wanted or "").strip().lower()
    if not wanted:
        return None
    if wanted.isdigit() and int(wanted) < len(header):
        return int(wanted)
    for i, h in enumerate(header):
        if h.strip().lower() == wanted:
            return i
    for i, h in enumerate(header):
        if wanted in h.strip().lower():
            return i
    return None


async def extract_table(args, store, client, known=None):
    from backend.teacher import url_key
    url = str(args.get("url") or "").strip()
    country = find_country(args.get("country") or "")
    if not country:
        return {"error": "Give the country's ISO code."}
    if not _safe(url):
        return {"error": "That address cannot be read."}
    if known is not None and url_key(url) not in {url_key(u) for u in known}:
        return {"error": "Only pages found by your web search can be read. Search for the statistics page first."}
    try:
        tables = await _fetch(url, client)
    except Exception:
        return {"error": "The page could not be read. Try the HTML or CSV version of the table."}
    if not tables:
        return {"error": "No tables found on that page."}
    find = matcher(country["code"])
    if not (args.get("value_column") or "").strip():
        listing = []
        for index, table in enumerate(tables[:20], start=1):
            header, rows = table[0], table[1:]
            width = max(len(r) for r in table)
            matches = [sum(1 for r in rows if len(r) > c and find(r[c])) for c in range(min(width, 8))]
            best = max(range(len(matches)), key=lambda c: matches[c]) if matches else 0
            listing.append({"table": index, "rows": len(rows), "columns": header[:12],
                            "regionColumn": header[best] if best < len(header) else str(best),
                            "regionsMatched": matches[best] if matches else 0, "sample": [r[:8] for r in rows[:3]]})
        listing.sort(key=lambda t: -t["regionsMatched"])
        return {"tables": listing[:8], "note": "Call again with table, region_column and value_column (headers as listed)."}
    index = int(args.get("table") or 1)
    if not 1 <= index <= len(tables):
        return {"error": f"Choose a table between 1 and {len(tables)}."}
    table = tables[index - 1]
    header, rows = table[0], table[1:]
    region_col = _column(header, args.get("region_column"))
    value_col = _column(header, args.get("value_column"))
    if value_col is None:
        return {"error": "Value column not found. Columns: " + ", ".join(header[:12])}
    if region_col is None:
        counts = [sum(1 for r in rows if len(r) > c and find(r[c])) for c in range(min(len(header), 8))]
        region_col = max(range(len(counts)), key=lambda c: counts[c]) if counts else 0
    values, unmatched = {}, []
    for r in rows:
        if len(r) <= max(region_col, value_col):
            continue
        ident, value = find(r[region_col]), number(r[value_col])
        if ident and value is not None and ident not in values:
            values[ident] = value
        elif r[region_col] and value is not None and plain(r[region_col]) not in TOTALS:
            unmatched.append(r[region_col][:60])
    if len(values) < 3:
        return {"error": "Fewer than 3 regions matched the map's boundaries.", "unmatched": unmatched[:12]}
    year = str(args.get("year") or "")[:20]
    title = str(args.get("title") or header[value_col])[:160]
    ident = store.add({"id": f"{country['code'].lower()}-{title}", "kind": "regions", "country": country["code"],
                       "title": title, "unit": str(args.get("unit") or "")[:60], "period": year, "values": values,
                       "sources": [{"title": f"{_COUNTRY[country['code']]['name']} · {title}"[:240], "url": url, "date": year or None}],
                       "note": "Extracted from the published table by the app; check unusual values against the source.",
                       "additive": False})
    return {"datasets": [store.summary(ident)], "unmatched": unmatched[:12],
            "note": "Use the dataset ID in compose_lesson. Regions not listed had no matching boundary."}
