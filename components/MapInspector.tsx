"use client";
import { Columns2, Focus, Sparkles, X } from "lucide-react";
import { useTeaching } from "@/lib/teaching-store";
import { areaName } from "@/lib/map-geometry";
import { activeFrame, areaValues } from "@/lib/map-style";
import { formatMapNumber } from "@/lib/map-tool-options";
import { PopulationGridDetails } from "./PopulationGrid";

/** Details for whatever is selected on the map, with a way to ask about it. */
export default function MapInspector() {
  const doc = useTeaching((s) => s.document);
  const comparePick = useTeaching((s) => s.comparePick);
  const learnerFrame = useTeaching((s) => s.frame);
  const year =
    doc.mapView?.year ?? doc.tour.steps[doc.tour.current]?.year ?? "";
  const { source, element } = doc.selection;
  if (!element) return null;
  const layer = doc.layers.find((l) => l.id === source);
  if (layer?.kind === "grid")
    return <PopulationGridDetails layer={layer} element={element} />;
  if (source && !layer) return null; // A panel item; the panel shows its own details.
  let title = areaName(element),
    detail = "",
    facts: string[] = [],
    location: { url: string; precise: boolean } | null = null,
    zoom = [element];
  // A place on the map, or a country or region.
  const name = (ref: string) =>
    doc.layers
      .flatMap((l) => (l.kind === "places" ? l.places : []))
      .find((p) => p.id === ref)?.label ??
    doc.intelligence?.registry.features.find((f) => f.id === ref)?.label ??
    areaName(ref);
  const registered = doc.intelligence?.registry.features.find(
    (f) => f.id === element,
  );
  if (registered) {
    title = registered.label;
    detail = registered.detail;
    facts = [
      registered.classification,
      ...registered.attributes.map(
        (a) => a.name + ": " + (a.value ?? "Not recorded"),
      ),
    ];
    if (registered.sourceRefs[0])
      location = {
        url: registered.sourceRefs[0].url,
        precise: registered.classification === "observed",
      };
  }
  if (layer?.kind === "areas") {
    const a = layer.areas.find((x) => x.id === element)!;
    title = a.label === a.id ? areaName(a.id) : a.label;
    detail = a.detail;
    const frame = activeFrame(layer, learnerFrame, year),
      currentValue = areaValues(layer, frame).get(element) ?? null;
    if (currentValue !== null)
      facts.push(
        (a.approximate ? "≈ " : "") +
          formatMapNumber(currentValue, layer.unit, layer.options),
      );
    else if (layer.style === "heat") facts.push("No published value");
    if (frame || layer.asOf) facts.push(frame || layer.asOf!);
    if (a.category) facts.push(a.category);
  }
  if (layer?.kind === "places") {
    const p = layer.places.find((x) => x.id === element)!;
    title = p.label;
    detail = p.detail;
    if (p.value !== null)
      facts.push(
        (p.approximate ? "≈ " : "") +
          formatMapNumber(p.value, layer.unit, layer.options),
      );
    facts.push(p.category.replace("-", " & "));
    location = { url: p.sourceUrl, precise: p.precision === "exact" };
  }
  if (layer?.kind === "links") {
    const k = layer.links.find((x) => x.id === element)!;
    title = k.label || name(k.from) + " → " + name(k.to);
    detail = k.detail;
    facts.push([k.from, ...k.via, k.to].map(name).join(" → "));
    if (k.value !== null)
      facts.push(
        k.value.toLocaleString() + (layer.unit ? " " + layer.unit : ""),
      );
    facts.push(
      k.physical
        ? "Schematic connection; exact physical alignment is not shown"
        : "Relationship, not a route",
    );
    zoom = [k.from, ...k.via, k.to];
  }
  if (layer?.kind === "zones") {
    const z = layer.zones.find((x) => x.id === element),
      polygon = layer.polygons?.find((p) => p.id === element);
    if (z) {
      title = z.label;
      detail = z.detail;
      facts.push(z.radiusKm.toLocaleString() + " km around " + name(z.anchor));
      if (z.value !== null)
        facts.push(formatMapNumber(z.value, layer.unit, layer.options));
      zoom = [z.anchor];
    } else if (polygon) {
      title = polygon.label;
      detail = polygon.detail;
      facts.push(
        "Illustrative envelope joining verified locations; not a surveyed boundary",
      );
      zoom = polygon.anchors;
    }
  }
  let image: { src: string; credit: string } | null = null;
  if (layer?.kind === "notes") {
    const n = layer.notes.find((x) => x.id === element)!;
    title = n.title;
    detail = n.text;
    zoom = [n.anchor];
    if (n.figure) facts.push(n.figure);
    if (n.image) image = { src: n.image, credit: n.credit };
  }
  if (layer?.kind === "shapes") {
    const s = layer.shapes.find((x) => x.id === element)!;
    title = s.label;
    detail = s.detail;
    if (s.value !== null)
      facts.push(
        s.value.toLocaleString() + (layer.unit ? " " + layer.unit : ""),
      );
    facts.push(
      s.asset
        ? "Source-mapped geometry · " +
            (s.asset.source.date ?? "record date unavailable")
        : s.geometry.type.includes("Line")
          ? "Real route from OpenStreetMap"
          : "Real outline from OpenStreetMap",
    );
  }
  const asset =
    layer?.kind === "places"
      ? layer.places.find((item) => item.id === element)?.asset
      : layer?.kind === "shapes"
        ? layer.shapes.find((item) => item.id === element)?.asset
        : null;
  const evidence =
    layer?.kind === "places"
      ? layer.places.find((item) => item.id === element)?.evidence
      : layer?.kind === "shapes"
        ? layer.shapes.find((item) => item.id === element)?.evidence
        : null;
  if (asset && location) location = { ...location, url: asset.source.url };
  // Areas can be compared with each other across every areas layer.
  const isArea =
    (!layer || layer.kind === "areas") &&
    /^(?:[A-Z]{2}|[a-z]{2}-)/.test(element);
  const comparing =
    isArea && comparePick && comparePick !== element ? comparePick : null;
  const rows = comparing
    ? doc.layers.flatMap((l) => {
        if (l.kind !== "areas") return [];
        const a = l.areas.find((x) => x.id === comparing),
          b = l.areas.find((x) => x.id === element);
        if (!a && !b) return [];
        const show = (x: typeof a) =>
          !x
            ? "–"
            : x.value !== null
              ? x.value.toLocaleString() + (l.unit ? " " + l.unit : "")
              : x.category || "–";
        return [{ id: l.id, title: l.title, a: show(a), b: show(b) }];
      })
    : [];
  const store = useTeaching.getState();
  return (
    <aside className="map-inspector" aria-label="Selected on the map">
      <button
        className="icon-button map-inspector-close"
        aria-label="Close details"
        onClick={() =>
          store.apply([{ type: "select", source: null, element: null }])
        }
      >
        <X size={14} />
      </button>
      {layer && <span className="map-inspector-layer">{layer.title}</span>}
      <h3>{title}</h3>
      {!!facts.length && (
        <p className="map-inspector-facts">{facts.join(" · ")}</p>
      )}
      {image && (
        <figure className="map-inspector-photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image.src} alt={title} loading="lazy" />
          {image.credit && <figcaption>{image.credit}</figcaption>}
        </figure>
      )}
      {detail && <p>{detail}</p>}
      {asset && (
        <section className="asset-record" aria-label="Source asset record">
          <strong>{asset.kind} · source record</strong>
          <p className="map-inspector-small">
            Record date: {asset.source.date ?? "Not supplied"}. Retrieved:{" "}
            {asset.retrievedAt.slice(0, 10)}. Record dates describe the source;
            they are not last-maintenance dates.
          </p>
          <dl>
            {asset.fields.map((field, index) => (
              <div key={field.label + index}>
                <dt>{field.label}</dt>
                <dd>{field.value}</dd>
              </div>
            ))}
          </dl>
          {asset.missing.length > 0 && (
            <ul>
              {asset.missing.map((missing) => (
                <li key={missing}>{missing}</li>
              ))}
            </ul>
          )}
          <a href={asset.source.url} target="_blank" rel="noreferrer">
            View this asset's source record
          </a>
        </section>
      )}
      {!!evidence?.length && (
        <section className="asset-record" aria-label="Researched asset facts">
          <strong>Researched facts</strong>
          <dl>
            {evidence.map((fact, index) => (
              <div key={index}>
                <dt>
                  {fact.label} ·{" "}
                  {fact.scope === "asset"
                    ? "This asset"
                    : fact.scope === "scheme"
                      ? "Whole scheme"
                      : "Wider area"}
                </dt>
                <dd>{fact.value}</dd>
                <dd>
                  <a href={fact.source.url} target="_blank" rel="noreferrer">
                    {fact.source.title}
                  </a>
                  {fact.source.date
                    ? " · " + fact.source.date
                    : " · date not supplied"}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {comparing && (
        <table className="map-inspector-compare">
          <caption>Compared</caption>
          <thead>
            <tr>
              <th />
              <th>{areaName(comparing)}</th>
              <th>{title}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <th>{r.title}</th>
                <td>{r.a}</td>
                <td>{r.b}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={3}>No figures on the map for these two.</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      {location && (
        <p className="map-inspector-small">
          {location.precise ? "Published location" : "Approximate location"} ·{" "}
          <a href={location.url} target="_blank" rel="noreferrer">
            Location source
          </a>
        </p>
      )}
      {!!layer?.sources.length && (
        <details>
          <summary>Sources ({layer.sources.length})</summary>
          {layer.sources.map((s) => (
            <a key={s.url} href={s.url} target="_blank" rel="noreferrer">
              {s.title}
              {s.date ? " · " + s.date : ""}
            </a>
          ))}
        </details>
      )}
      <div className="map-inspector-actions">
        <button
          className="ask"
          onClick={() =>
            store.ask(
              asset
                ? `Explain the selected asset "${title}" (${element}) from "${layer?.title}". Keep the existing map. Research its supply role, operator, material, diameter and last maintenance using this record ${asset.source.url} and newer official sources. Record date: ${asset.source.date ?? "not supplied"}. Distinguish asset-specific facts from scheme-wide facts and say what is not recorded.`
                : `Tell me more about ${title}${layer ? ` (from "${layer.title}")` : ""}.`,
            )
          }
        >
          <Sparkles size={12} /> Ask AI about this
        </button>
        <button onClick={() => store.apply([{ type: "focus_map", ids: zoom }])}>
          <Focus size={12} /> Zoom to
        </button>
        {isArea &&
          (comparePick ? (
            <button onClick={() => store.setComparePick(null)}>
              <Columns2 size={12} /> Stop comparing
            </button>
          ) : (
            <button
              onClick={() => store.setComparePick(element)}
              title="Then click another area on the map"
            >
              <Columns2 size={12} /> Compare with…
            </button>
          ))}
      </div>
    </aside>
  );
}
