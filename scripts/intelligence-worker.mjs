// Bounded JSON operations over stdin. No shell, eval or model-supplied code.
import { operateMap } from "../lib/map-intelligence.ts";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { emptyIntelligence } from "../lib/tour-schema.ts";
const persistent = process.argv.includes("--persistent");
const maxInput = 1200000;

async function execute(input) {
  try {
    // Every request owns a freshly parsed document; no lesson state is retained.
    const value = JSON.parse(input);
    const citable = [];
    const navigation = {};
    // Read only checked, bundled boundary files; never accept a model-supplied path.
    if (
      /^(geo\.|map\.drill|map\.(?:addLayer|updateLayer|createHeatmap|createBubbleMap|createFlowMap)$)/.test(
        value.request?.operation ?? "",
      )
    ) {
      const refs = new Set();
      const collect = (item) => {
        if (
          typeof item === "string" &&
          /^(?:[A-Z]{2}|[a-z]{2}-[a-z0-9-]+)$/.test(item)
        )
          refs.add(item);
        else if (Array.isArray(item)) item.forEach(collect);
        else if (item && typeof item === "object")
          Object.values(item).forEach(collect);
      };
      collect(value.request.args);
      const profiles = JSON.parse(
        await readFile(
          new URL("../data/country-profiles.json", import.meta.url),
          "utf8",
        ),
      );
      const known =
        value.document.intelligence ?? structuredClone(emptyIntelligence);
      const existing = new Set(known.registry.features.map((f) => f.id));
      const publicRoot = path.resolve("public");
      const register = (f, id, parentId, sources) => {
        if (existing.has(id) || !sources.length) return;
        known.registry.features.push({
          id,
          label: f.properties?.name || id,
          detail:
            "Bundled simplified reference boundary. Use its source year and attribution; not a legal demarcation claim.",
          geometry: f.geometry,
          attributes: [],
          parentId,
          classification: "observed",
          sourceRefs: sources,
        });
        existing.add(id);
        citable.push(...sources);
      };
      for (const code of new Set(
        [...refs].map((id) => id.slice(0, 2).toUpperCase()),
      )) {
        const profile = profiles.find((p) => p.code === code);
        if (!profile) continue;
        const sources = value.boundarySources?.[code] ?? [];
        const wanted = [...refs].filter(
          (id) => id.slice(0, 2).toUpperCase() === code,
        );
        if (wanted.includes(code)) {
          const world = JSON.parse(
            await readFile(
              path.join(publicRoot, "data/countries.geojson"),
              "utf8",
            ),
          );
          const f = world.features.find((f) => f.properties?.code === code);
          if (f)
            register(f, code, null, [
              {
                title: "Natural Earth country reference geometry",
                url: "https://www.naturalearthdata.com/",
                date: null,
              },
            ]);
        }
        const file = profile.boundary?.file;
        if (!file) continue;
        const resolved = path.resolve(publicRoot, "." + file);
        if (!resolved.startsWith(publicRoot + path.sep))
          throw new Error("Invalid bundled boundary path");
        const data = JSON.parse(await readFile(resolved, "utf8"));
        if (
          value.request.operation === "map.drillDown" &&
          wanted.includes(code)
        ) {
          navigation.children = data.features
            .filter((f) => f.properties?.entityId)
            .map((f) => ({
              id: f.properties.entityId,
              label: f.properties.name || f.properties.entityId,
            }));
          navigation.sources = sources;
          citable.push(...sources);
          navigation.year = profile.boundary.year;
        }
        for (const f of data.features) {
          const id = f.properties?.entityId;
          if (id && wanted.includes(id)) register(f, id, code, sources);
        }
      }
      value.document.intelligence = known;
    }
    const result = operateMap(
      value.document,
      value.request,
      value.runtime,
      navigation,
    );
    if (citable.length && result.ok) {
      result._citable = [...new Map(citable.map((s) => [s.url, s])).values()];
      if (!result.commands.some((c) => c.type === "set_intelligence"))
        result.commands.unshift({
          type: "set_intelligence",
          intelligence: value.document.intelligence,
        });
    }
    return result;
  } catch {
    return {
      ok: false,
      commands: [],
      error: "Invalid map operation request",
    };
  }
}

if (persistent) process.stdout.write('{"ready":true}\n');
let pending = Buffer.alloc(0);
try {
  for await (const chunk of process.stdin) {
    pending = Buffer.concat([pending, chunk]);
    if (persistent) {
      let newline;
      while ((newline = pending.indexOf(10)) !== -1) {
        if (newline > maxInput) throw new Error("Map request too large");
        const input = pending.subarray(0, newline).toString("utf8");
        pending = pending.subarray(newline + 1);
        process.stdout.write(JSON.stringify(await execute(input)) + "\n");
      }
    }
    if (pending.length > maxInput) throw new Error("Map request too large");
  }
  if (!persistent)
    process.stdout.write(
      JSON.stringify(await execute(pending.toString("utf8"))),
    );
  else if (pending.length) throw new Error("Incomplete map request");
} catch {
  // End a malformed/oversized stream. The bounded host adapter starts a clean worker.
  process.exitCode = 1;
}
