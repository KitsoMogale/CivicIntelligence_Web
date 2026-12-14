/** A map period must be backed by a layer's dated observations or frames. */
export function layerHasYear(
  layer: { asOf?: string | null; frames?: { label: string }[] },
  year: string,
) {
  const years = [...new Set(layer.asOf?.match(/\b\d{4}\b/g) ?? [])];
  return (
    layer.asOf === year ||
    (years.length === 1 && years[0] === year) ||
    !!layer.frames?.some((frame) => frame.label === year)
  );
}

export function availableMapYear(
  layers: Parameters<typeof layerHasYear>[0][],
  year: string | null | undefined,
) {
  return year && layers.some((layer) => layerHasYear(layer, year))
    ? year
    : null;
}
