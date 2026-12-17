import { shortNumber } from "./map-geometry";

/** A currency symbol written before its number: $, US$, R (rand), €, £, ¥, ₹, ₦, ₵, KSh; also run into a scale ("Rbn", "Rm"). */
const CURRENCY =
  /^(?:[A-Z]{0,3}\$|R(?=$|[\s/]|(?:bn|mn|m|k)\b)|€|£|¥|₹|₦|₵|KSh(?=$|[\s/]|(?:bn|mn|m|k)\b))/;
/** A unit that starts with a scale word is a sum ("billion"), not a price ("per m³"). */
const SCALE = /^(?:thousand|million|billion|trillion|bn|mn|m|k)\b/i;
// A whole word: "m" is a million, "m³" a volume.
const SIZES: [RegExp, number][] = [
  [/^(?:thousand|k)(?=$|\s)/i, 1e3],
  [/^(?:million|mn|m)(?=$|\s)/i, 1e6],
  [/^(?:billion|bn)(?=$|\s)/i, 1e9],
  [/^(?:trillion|tn)(?=$|\s)/i, 1e12],
];

/**
 * Headline numbers as people read them: 19.8%, R18.1 billion, US$3.2 billion,
 * R7.80 per kL, 1 725 ML/day, 4.8 m. `target` is the number a counting-up
 * headline ends on, so its decimals do not change on the way.
 */
export function headlineText(value: number, unit: string, target = value) {
  const u = unit.trim();
  if (u.includes("%"))
    return value.toLocaleString(undefined, { maximumFractionDigits: 1 }) + "%";
  const currency = u.match(CURRENCY)?.[0] ?? "";
  let rest = u.slice(currency.length).trim();
  let size = currency ? Math.abs(value) : value;
  // A large figure is shortened with its own scale (427.2 bn), so the unit's scale word goes: a raw amount keeps
  // its value (427,184,325,997 "US$ bn"), and one already counted in that scale is multiplied out (25,000 "US$ million").
  const scale = SIZES.find(([word]) => word.test(rest));
  if (scale && Math.abs(target) >= 1e4) {
    if (Math.abs(target) < scale[1]) size *= scale[1];
    rest = rest.replace(scale[0], "").trim();
  }
  // A price (R7.80 per kL) keeps its cents; a sum (R18.1 billion) is rounded.
  const cents = !!currency && !SCALE.test(rest) && !scale && !Number.isInteger(target);
  const text =
    Math.abs(size) >= 1e4
      ? shortNumber(size)
      : size.toLocaleString(
          undefined,
          cents
            ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
            : { maximumFractionDigits: 1 },
        );
  const tail = !rest ? "" : rest.startsWith("/") ? rest : " " + rest;
  return (currency && value < 0 ? "-" : "") + currency + text + tail;
}
