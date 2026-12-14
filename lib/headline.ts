import { shortNumber } from "./map-geometry";

/** A currency symbol written before its number: $, US$, R (rand), €, £, ¥, ₹, ₦, ₵, KSh; also run into a scale ("Rbn", "Rm"). */
const CURRENCY =
  /^(?:[A-Z]{0,3}\$|R(?=$|[\s/]|(?:bn|mn|m|k)\b)|€|£|¥|₹|₦|₵|KSh(?=$|[\s/]|(?:bn|mn|m|k)\b))/;
/** A unit that starts with a scale word is a sum ("billion"), not a price ("per m³"). */
const SCALE = /^(?:thousand|million|billion|trillion|bn|mn|m|k)\b/i;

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
  const rest = u.slice(currency.length).trim();
  const size = currency ? Math.abs(value) : value;
  // A price (R7.80 per kL) keeps its cents; a sum (R18.1 billion) is rounded.
  const cents = !!currency && !SCALE.test(rest) && !Number.isInteger(target);
  const text =
    Math.abs(value) >= 1e4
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
