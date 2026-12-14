"use client";
import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { useTeaching } from "@/lib/teaching-store";
import { operateMap, registryFeatures } from "@/lib/map-intelligence";
import { areaFeatures } from "@/lib/map-geometry";
import { countryProfile } from "@/lib/country-profiles";
import { getSources } from "@/lib/knowledge";
import { emptyIntelligence, registeredFeatureSchema } from "@/lib/tour-schema";

/** Learners operate the same checked tools as the AI, without model requests. */
export default function SpatialTools({ close }: { close: () => void }) {
  const s = useTeaching();
  const features = useMemo(() => registryFeatures(s.document), [s.document]);
  const [from, setFrom] = useState(
    s.document.selection.element ?? features[0]?.id ?? "",
  );
  const [to, setTo] = useState(features[1]?.id ?? "");
  const [km, setKm] = useState(20);
  const [operation, setOperation] = useState("geo.measureDistance");
  const [result, setResult] = useState<unknown>(null);
  const [error, setError] = useState("");
  const areaIds = [
    ...new Set(
      s.document.layers.flatMap((l) =>
        l.kind === "areas" ? l.areas.map((a) => a.id) : [],
      ),
    ),
  ]
    .slice(0, 60)
    .join(",");
  useEffect(() => {
    let alive = true;
    const wanted = areaIds
      .split(",")
      .filter(
        (id) =>
          id &&
          !useTeaching
            .getState()
            .document.intelligence?.registry.features.some((f) => f.id === id),
      );
    if (!wanted.length) return;
    areaFeatures(wanted)
      .then((boundaries) => {
        if (!alive) return;
        const current = useTeaching.getState(),
          intelligence = structuredClone(
            current.document.intelligence ?? emptyIntelligence,
          );
        for (const [id, feature] of boundaries) {
          if (intelligence.registry.features.some((f) => f.id === id)) continue;
          const profile = countryProfile(id.slice(0, 2).toUpperCase());
          const sources =
            id.length === 2
              ? [
                  {
                    title: "Natural Earth country reference geometry",
                    url: "https://www.naturalearthdata.com/",
                    date: null,
                  },
                ]
              : getSources([profile.boundary.sourceId])
                  .filter((s) => !!s.url && /^https?:/.test(s.url))
                  .map((s) => ({
                    title: s.title.slice(0, 240),
                    url: s.url!,
                    date: profile.boundary.year || null,
                  }));
          if (!sources.length) continue;
          const parsed = registeredFeatureSchema.safeParse({
            id,
            label: feature.properties?.name || id,
            detail:
              "Simplified reference boundary. Measurements inherit its source year and geographic precision.",
            geometry: feature.geometry,
            attributes: [],
            parentId: id.length > 2 ? id.slice(0, 2).toUpperCase() : null,
            classification: "observed",
            sourceRefs: sources,
          });
          if (parsed.success) {
            intelligence.registry.features.push(parsed.data);
            if (JSON.stringify(intelligence).length > 450000)
              intelligence.registry.features.pop();
          }
        }
        try {
          current.apply([{ type: "set_intelligence", intelligence }]);
        } catch {
          /* Keep the existing usable point/shape tools if this import exceeds limits. */
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [areaIds]);
  function run() {
    if (
      !from ||
      (!to && !["geo.measureArea", "geo.createBuffer"].includes(operation))
    ) {
      setError("Choose the features for this calculation first.");
      return;
    }
    const args =
      operation === "geo.measureArea"
        ? { featureIds: [from] }
        : operation === "geo.createBuffer"
          ? {
              featureIds: [from],
              otherIds: [],
              distanceKm: km,
              resultId: "learner-buffer",
            }
          : {
              featureIds: [from],
              otherIds: [to],
              ...(operation === "geo.withinDistance" ? { distanceKm: km } : {}),
            };
    const output = operateMap(s.document, { operation, args }, s.mapRuntime);
    if (!output.ok) {
      setError(output.error ?? "This calculation could not run");
      return;
    }
    try {
      if (output.commands.length) s.apply(output.commands);
      setError("");
      setResult({
        ...(output.result as object),
        limitations: output.limitations,
      });
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "The result could not be displayed",
      );
    }
  }
  return (
    <aside className="spatial-tools" aria-label="Map analysis tools">
      <header>
        <strong>Explore the geography</strong>
        <button
          className="icon-button"
          aria-label="Close map tools"
          onClick={close}
        >
          <X size={16} />
        </button>
      </header>
      <p>
        Calculate from the features in this lesson. Results cover the supplied
        data.
      </p>
      {!features.length ? (
        <p>
          This lesson has no resolved point or shape data for calculations yet.
          Ask the AI to load relevant features first.
        </p>
      ) : (
        <>
          <label>
            Calculation
            <select
              aria-label="Calculation"
              value={operation}
              onChange={(e) => setOperation(e.target.value)}
            >
              <option value="geo.measureDistance">
                Distance between points
              </option>
              <option value="geo.withinDistance">Within a distance</option>
              <option value="geo.measureArea">Area of a boundary</option>
              <option value="geo.createBuffer">Distance buffer</option>
              <option value="geo.within">Inside a boundary</option>
              <option value="geo.intersects">
                Do these features intersect?
              </option>
            </select>
          </label>
          <label>
            First feature
            <select
              aria-label="First feature"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            >
              {features.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          {!["geo.measureArea", "geo.createBuffer"].includes(operation) && (
            <label>
              Second feature
              <select
                aria-label="Second feature"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              >
                {features.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {["geo.withinDistance", "geo.createBuffer"].includes(operation) && (
            <label>
              Distance in kilometres
              <input
                type="number"
                min="0.1"
                max="2000"
                step="0.1"
                value={km}
                onChange={(e) => setKm(Number(e.target.value))}
              />
            </label>
          )}
          <button onClick={run}>Calculate</button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {result != null && (
        <CalculationResult
          result={result as Record<string, any>}
          features={features}
        />
      )}
    </aside>
  );
}
function CalculationResult({
  result,
  features,
}: {
  result: Record<string, any>;
  features: ReturnType<typeof registryFeatures>;
}) {
  const name = (id: string) => features.find((f) => f.id === id)?.label ?? id;
  return (
    <section aria-label="Calculation result" className="calculation-result">
      <strong>What the calculation shows</strong>
      {typeof result.area === "number" && (
        <p>
          {result.area.toLocaleString(undefined, { maximumFractionDigits: 2 })}{" "}
          {result.unit}
        </p>
      )}
      {Array.isArray(result.values) && (
        <ul>
          {result.values.slice(0, 12).map((row: any, i: number) => (
            <li key={i}>
              {name(row.featureId ?? row.id)}
              {row.otherId ? " → " + name(row.otherId) : ""}:{" "}
              {Number(row.distance ?? row.value).toLocaleString(undefined, {
                maximumFractionDigits: 2,
              })}{" "}
              {result.unit}
            </li>
          ))}
        </ul>
      )}
      {Array.isArray(result.matches) && (
        <ul>
          {result.matches.slice(0, 12).map((row: any, i: number) => (
            <li key={i}>
              {name(row.featureId)} / {name(row.otherId)}:{" "}
              {row.matches ? "Yes" : "No"}
            </li>
          ))}
        </ul>
      )}
      {result.values?.length === 0 && (
        <p>No supplied features match this distance.</p>
      )}
      {result.method && <p>{result.method}</p>}
      {result.limitations?.map((text: string) => (
        <p key={text}>{text}</p>
      ))}
      {result.sourceRefs?.map((source: { url: string; title: string }) => (
        <a key={source.url} href={source.url} target="_blank" rel="noreferrer">
          {source.title}
        </a>
      ))}
    </section>
  );
}
