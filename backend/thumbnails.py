"""Small pictures of compiled scenes, so the AI critic can see what the learner sees.

A schematic renderer (Pillow, Web Mercator): country outlines for orientation,
then the scene's layers (shaded areas, places, flows, routes), its circled
targets, the headline number and the title. It is not the browser's map, but
it shows composition: whether the map is empty, crowded, repeated or off-target.
"""
import base64
import io
import json
import math
from functools import lru_cache

from PIL import Image, ImageDraw, ImageFont

from backend.catalog import COUNTRY_PROFILES, ROOT

W, H = 480, 300
BACKGROUND, LAND, BORDER = (15, 26, 29), (28, 43, 46), (70, 90, 92)
RAMPS = {
    "heat": [(31, 78, 90), (47, 122, 107), (127, 176, 105), (233, 196, 106), (240, 138, 75)],
    "blues": [(22, 50, 74), (31, 95, 139), (61, 143, 198), (124, 192, 234), (201, 232, 251)],
    "greens": [(18, 58, 42), (31, 107, 70), (58, 154, 95), (124, 201, 138), (201, 239, 199)],
    "purples": [(42, 24, 64), (79, 45, 122), (123, 82, 179), (173, 139, 224), (224, 207, 247)],
    "oranges": [(64, 34, 15), (122, 60, 19), (192, 98, 30), (240, 151, 74), (252, 210, 156)],
    "reds": [(61, 18, 16), (122, 31, 26), (189, 58, 44), (234, 122, 99), (249, 194, 179)],
}
_PROFILE = {p["code"]: p for p in COUNTRY_PROFILES}
# The named colours of found features (lib/map-geometry.ts NAMED), for their looks.
LOOK_RGB = {"red": (229, 96, 77), "orange": (240, 138, 75), "amber": (240, 177, 60), "yellow": (241, 214, 92),
            "green": (92, 191, 106), "teal": (63, 191, 176), "blue": (90, 165, 230), "indigo": (125, 139, 234),
            "purple": (182, 139, 232), "pink": (233, 139, 191), "brown": (176, 125, 85), "grey": (154, 168, 165)}


def _font(size):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


@lru_cache(maxsize=1)
def _countries():
    data = json.loads((ROOT / "public/data/countries.geojson").read_text(encoding="utf-8"))
    return {f["properties"]["code"]: f["geometry"] for f in data["features"] if f.get("geometry")}


@lru_cache(maxsize=32)
def _regions(code):
    boundary = (_PROFILE.get(code) or {}).get("boundary") or {}
    files = boundary.get("files") or ([boundary["file"]] if boundary.get("file") else [])
    shapes = {}
    for file in files:
        path = ROOT / "public" / file.lstrip("/")
        if path.exists():
            for f in json.loads(path.read_text(encoding="utf-8"))["features"]:
                if f["properties"].get("entityId") and f.get("geometry"):
                    shapes[f["properties"]["entityId"]] = f["geometry"]
    return shapes


def geometry(ref):
    if len(ref) == 2 and ref.isupper():
        return _countries().get(ref)
    return _regions(ref[:2].upper()).get(ref)


def _rings(g):
    if not g:
        return []
    if g["type"] == "Polygon":
        return [g["coordinates"][0]]
    if g["type"] == "MultiPolygon":
        return [p[0] for p in g["coordinates"]]
    return []


def _lines(g):
    if not g:
        return []
    return [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"] if g["type"] == "MultiLineString" else []


def _merc(lon, lat):
    lat = max(-85, min(85, lat))
    return (lon + 180) / 360, (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2


class View:
    def __init__(self, bounds):
        x0, y1 = _merc(bounds[0], bounds[1])
        x1, y0 = _merc(bounds[2], bounds[3])
        pad_x, pad_y = (x1 - x0) * 0.08 + 1e-6, (y1 - y0) * 0.08 + 1e-6
        x0, x1, y0, y1 = x0 - pad_x, x1 + pad_x, y0 - pad_y, y1 + pad_y
        scale = min(W / (x1 - x0), (H - 30) / (y1 - y0))
        self.scale, self.x0, self.y0 = scale, x0 - (W / scale - (x1 - x0)) / 2, y0 - ((H - 30) / scale - (y1 - y0)) / 2

    def __call__(self, lon, lat):
        x, y = _merc(lon, lat)
        return (x - self.x0) * self.scale, (y - self.y0) * self.scale


def _bounds(points):
    if not points:
        return None
    lons, lats = [p[0] for p in points], [p[1] for p in points]
    span = max(max(lons) - min(lons), max(lats) - min(lats), 0.6)
    cx, cy = (max(lons) + min(lons)) / 2, (max(lats) + min(lats)) / 2
    return [cx - span / 2, cy - span / 2, cx + span / 2, cy + span / 2] if span == 0.6 else [min(lons), min(lats), max(lons), max(lats)]


def _anchor(doc, ref):
    for layer in doc["layers"]:
        for p in layer.get("places", []):
            if p["id"] == ref:
                return p["longitude"], p["latitude"]
        for s in layer.get("shapes", []):
            if s["id"] == ref:
                pts = [pt for r in _rings(s["geometry"]) + _lines(s["geometry"]) for pt in r]
                if pts:
                    return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
    pts = [pt for r in _rings(geometry(ref)) for pt in r]
    if pts:
        return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
    return None


def render_scene(doc, section):
    """A PNG (bytes) of one scene after all its beats."""
    scene = section["scene"]
    shown = list(dict.fromkeys([*scene["layers"], *[l for a in section["teachingActions"] if a["operation"] == "map.teach.reveal"
                                                    for l in a["args"]["layerIds"]]]))
    layers = [l for l in doc["layers"] if l["id"] in shown]
    targets = list(scene["camera"]["targets"])
    for a in section["teachingActions"]:
        if a["operation"] == "map.navigate":
            targets = a["args"]["camera"]["targets"] or targets
    points = []
    for ref in targets or [x["id"] for l in layers for x in l.get("areas", [])][:60]:
        g = geometry(ref)
        points += [pt for r in _rings(g) for pt in r]
        if not g and _anchor(doc, ref):
            points.append(_anchor(doc, ref))
    if not points:
        points = [(p["longitude"], p["latitude"]) for l in layers for p in l.get("places", [])]
    view = View(_bounds(points) or [-20, -40, 55, 40])
    image = Image.new("RGB", (W, H), BACKGROUND)
    draw = ImageDraw.Draw(image, "RGBA")
    for code, g in _countries().items():
        for ring in _rings(g):
            xy = [view(*p) for p in ring[:: max(1, len(ring) // 300)]]
            if len(xy) > 2 and any(0 <= x <= W and 0 <= y <= H for x, y in xy[:: max(1, len(xy) // 20)]):
                draw.polygon(xy, fill=LAND, outline=BORDER)
    for layer in layers:
        if layer["kind"] == "areas":
            values = [a["value"] for a in layer["areas"] if a["value"] is not None]
            lo, hi = (min(values), max(values)) if values else (0, 1)
            ramp = RAMPS.get(layer.get("palette") if layer.get("palette") in RAMPS else "heat")
            for a in layer["areas"]:
                if layer["style"] in ("highlight", "outline"):
                    fill, line = ((240, 199, 94, 70) if layer["style"] == "highlight" else None), (255, 212, 121)
                elif a["value"] is None:
                    fill, line = (86, 97, 95, 160), (120, 130, 128)
                else:
                    t = (a["value"] - lo) / (hi - lo) if hi > lo else 1
                    i = min(len(ramp) - 2, int(t * (len(ramp) - 1)))
                    c = [int(ramp[i][k] + (ramp[i + 1][k] - ramp[i][k]) * (t * (len(ramp) - 1) - i)) for k in range(3)]
                    fill, line = (*c, 210), (190, 210, 200)
                for ring in _rings(geometry(a["id"])):
                    xy = [view(*p) for p in ring[:: max(1, len(ring) // 200)]]
                    if len(xy) > 2:
                        draw.polygon(xy, fill=fill, outline=line)
        elif layer["kind"] == "places":
            vals = [p["value"] for p in layer["places"] if p.get("value")]
            top = max(vals) if vals else None
            for p in layer["places"]:
                x, y = view(p["longitude"], p["latitude"])
                r = 3 + (14 * math.sqrt(p["value"] / top) if top and p.get("value") else 2)
                draw.ellipse([x - r, y - r, x + r, y + r], fill=(127, 209, 255, 150), outline=(15, 26, 29))
        elif layer["kind"] == "links":
            for k in layer["links"]:
                path = [_anchor(doc, r) for r in (k["from"], *k["via"], k["to"])]
                if all(path):
                    draw.line([view(*p) for p in path], fill=(233, 184, 114, 220), width=3 if layer.get("drawn") else 2)
        elif layer["kind"] == "zones":
            # Circles and rings around their centre (a corridor is shown at its middle); drawn areas round their corners.
            for z in layer["zones"]:
                at = _anchor(doc, z["anchor"])
                if at:
                    x, y = view(*at)
                    r = max(4, z["radiusKm"] / 111 * view.scale)
                    draw.ellipse([x - r, y - r, x + r, y + r], fill=(95, 209, 196, 40), outline=(95, 209, 196), width=2)
            for p in layer.get("polygons") or []:
                corners = [_anchor(doc, a) for a in p["anchors"]]
                if all(corners) and len(corners) >= 3:
                    draw.polygon([view(*c) for c in corners], fill=(95, 209, 196, 50), outline=(95, 209, 196))
        elif layer["kind"] == "shapes":
            for s in layer["shapes"]:
                # A found feature in the colour of its kind (grey when disused, fainter when planned).
                look = s.get("look") or {}
                rgb = (143, 155, 150) if look.get("status") == "disused" else LOOK_RGB.get(look.get("color"))
                alpha = 150 if look.get("status") == "planned" else 255
                width = max(2, round(look.get("width") or 3))
                for line in _lines(s["geometry"]):
                    draw.line([view(*p) for p in line[:: max(1, len(line) // 300)]], fill=(*(rgb or (142, 202, 230)), alpha), width=width)
                for ring in _rings(s["geometry"]):
                    fill = rgb or (154, 209, 160)
                    draw.polygon([view(*p) for p in ring[:: max(1, len(ring) // 300)]], fill=(*fill, 50 if alpha < 255 else 80), outline=fill)
    small, big = _font(12), _font(22)
    headline = None
    for a in section["teachingActions"]:
        if a["operation"] == "map.teach.annotate":
            for m in a["args"]["annotations"]:
                at = _anchor(doc, m["target"])
                if at:
                    x, y = view(*at)
                    draw.ellipse([x - 16, y - 16, x + 16, y + 16], outline=(255, 179, 71), width=3)
                    if m.get("text"):
                        draw.text((x + 18, y - 8), m["text"][:40], fill=(255, 243, 196), font=small)
        if a["operation"] == "map.teach.headline":
            headline = a["args"]
    if headline:
        text = f"{headline['value']:,.1f}{headline['unit'] if '%' in headline['unit'] else ' ' + headline['unit']}  {headline['label'][:50]}"
        draw.rectangle([8, 8, W - 8, 40], fill=(15, 26, 29, 230), outline=(240, 199, 94))
        draw.text((16, 14), text[:70], fill=(255, 212, 121), font=_font(15))
    draw.rectangle([0, H - 26, W, H], fill=(8, 14, 16))
    draw.text((8, H - 21), section["title"][:70], fill=(228, 236, 230), font=small)
    out = io.BytesIO()
    image.save(out, "PNG", optimize=True)
    return out.getvalue()


def contact_sheet(doc, sections, columns=2, limit=12):
    """Scenes side by side in one image (numbered), to show the whole lesson in one look."""
    shown = sections[:limit]
    rows = max(1, math.ceil(len(shown) / columns))
    sheet = Image.new("RGB", (columns * (W + 8) + 8, rows * (H + 8) + 8), (5, 8, 10))
    draw = ImageDraw.Draw(sheet)
    for i, section in enumerate(shown):
        tile = Image.open(io.BytesIO(render_scene(doc, section)))
        x, y = 8 + (i % columns) * (W + 8), 8 + (i // columns) * (H + 8)
        sheet.paste(tile, (x, y))
        draw.text((x + W - 26, y + H - 22), str(i + 1), fill=(255, 212, 121), font=_font(14))
    out = io.BytesIO()
    sheet.save(out, "PNG", optimize=True)
    return out.getvalue()


def data_url(png):
    return "data:image/png;base64," + base64.b64encode(png).decode()
