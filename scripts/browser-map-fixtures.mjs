// OSM policy prohibits automated panning/zooming against its public tile server.
// Generate a neutral 256px PNG locally; integration tests still render the real boundary assets.
import { deflateSync } from "node:zlib";
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const tag = Buffer.from(type),
    length = Buffer.alloc(4),
    crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])));
  return Buffer.concat([length, tag, data, crc]);
}
const header = Buffer.alloc(13);
header.writeUInt32BE(256, 0);
header.writeUInt32BE(256, 4);
header[8] = 8;
header[9] = 6;
const raw = Buffer.alloc(256 * (1 + 256 * 4));
for (let y = 0; y < 256; y++)
  for (let x = 0; x < 256; x++) {
    const offset = y * 1025 + 1 + x * 4;
    raw[offset] = 224;
    raw[offset + 1] = 232;
    raw[offset + 2] = 220;
    raw[offset + 3] = 255;
  }
const tile = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", header),
  chunk("IDAT", deflateSync(raw)),
  chunk("IEND", Buffer.alloc(0)),
]);
export async function mockStreetTiles(context, status = () => 200) {
  await context.route("https://tile.openstreetmap.org/**", (route) => {
    const code = status();
    return route.fulfill({
      status: code,
      contentType: code === 200 ? "image/png" : "text/plain",
      body: code === 200 ? tile : "Simulated offline tile",
      headers: { "access-control-allow-origin": "*" },
    });
  });
}

// Imagery tests also stay local: never automate tile traffic to public providers.
export async function mockSatelliteTiles(context, status = () => 200) {
  await context.route("https://tiles.maps.eox.at/**", (route) => {
    const code = status(route.request());
    return route.fulfill({
      status: code,
      contentType: code === 200 ? "image/png" : "text/plain",
      body: code === 200 ? tile : "Simulated unavailable imagery",
      headers: { "access-control-allow-origin": "*" },
    });
  });
}

export const isMapTilerImagePath = (path) =>
  /^\/tiles\/satellite-v2\/\d+\/\d+\/\d+(?:\.(?:jpg|png|webp))?$/.test(path);

export async function mockMapTiler(context, status = () => 200) {
  await context.route("https://api.maptiler.com/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const headers = { "access-control-allow-origin": "*" };
    if (path === "/tiles/satellite-v2/tiles.json")
      return route.fulfill({
        json: {
          tilejson: "2.2.0",
          name: "Satellite fixture",
          minzoom: 0,
          maxzoom: 22,
          tiles: [
            "https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}?key=fixture",
          ],
          attribution:
            '<a href="https://www.maptiler.com/copyright/">© MapTiler</a> · Test imagery provider',
        },
        headers,
      });
    if (path === "/resources/logo.svg")
      return route.fulfill({
        contentType: "image/svg+xml",
        headers,
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="85" height="20"><text x="0" y="15">MapTiler</text></svg>',
      });
    if (isMapTilerImagePath(path)) {
      const code = status();
      return route.fulfill({
        status: code,
        contentType: code === 200 ? "image/png" : "text/plain",
        body: code === 200 ? tile : "Simulated imagery error",
        headers,
      });
    }
    // A mistyped tileset must fail instead of being accepted by a broad mock.
    return route.fulfill({
      status: 404,
      body: "Unknown MapTiler fixture path",
      headers,
    });
  });
}

/** Learning is the home view; reference-map tests start in "Explore data". */
export async function startInExplore(context) {
  await context.addInitScript(() => {
    const key = "civic-teaching-canvas-v1";
    if (!localStorage.getItem(key))
      localStorage.setItem(
        key,
        JSON.stringify({
          state: {
            document: {
              components: [],
              connections: [],
              selectedComponent: null,
              selectedElement: null,
              viewport: { x: 30, y: 30, zoom: 0.8 },
            },
            active: false,
          },
          version: 1,
        }),
      );
  });
}
