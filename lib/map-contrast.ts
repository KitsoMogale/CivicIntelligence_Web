const channels = (color: string) =>
  [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
function luminance(color: string) {
  const c = channels(color).map((v) => {
    const n = v / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
}
export function contrastRatio(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** Keep a known hue while making it visible against the dark map. */
export function readableMapColor(color: string) {
  if (!/^#[\da-f]{6}$/i.test(color)) return color;
  let result = color,
    amount = 0;
  const c = channels(color);
  while (contrastRatio(result, "#071013") < 3 && amount < 1) {
    amount += 0.08;
    result =
      "#" +
      c
        .map((v) =>
          Math.round(v + (255 - v) * amount)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("");
  }
  return result;
}
