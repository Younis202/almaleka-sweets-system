// Locale-aware formatting: Arabic (Arabic-Indic digits, RTL) is the base;
// English flips digits/units to Western. The i18n provider sets the locale.
export type Locale = "ar" | "en";
let current: Locale = "ar";
export const setFormatLocale = (l: Locale) => { current = l; };
export const formatLocale = (): Locale => current;

const AR = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
export const ar = (v: number | string): string =>
  current !== "en" && (v === 0 || v === "0") ? "صفر\u00a0"
  : current === "en"
    ? String(v).replace(/[٠-٩]/g, (d) => String(AR.indexOf(d))).replace(/٫/g, ".").replace(/٬/g, ",")
    : String(v).replace(/[0-9]/g, (d) => AR[Number(d)]).replace(/\./g, "٫");

export const money = (v: number): string =>
  current === "en" ? Math.round(v).toLocaleString("en-US")
  : ar(Math.round(v).toLocaleString("en-US").replace(/,/g, "٬"));

export const num = (v: number, dec = 0): string =>
  current === "en"
    ? v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec })
    : ar(v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec }).replace(/,/g, "٬"));

export const pct = (v: number, dec = 0): string =>
  v === 0 ? (current === "en" ? "0%" : "صفر\u00a0٪")
  : current === "en" ? `${v.toFixed(dec)}%` : `${ar(v.toFixed(dec))}٪`;

export const egp = (piasters: number): string => money(Math.round(piasters / 100));
export const qtyLabel = (qtyMilli: number, sellBy: string): string => {
  if (sellBy === "WEIGHT") {
    const kg = qtyMilli / 1000;
    // ربع الكيلو ربع — ما يتقربش ل٠٫٣ في قراءة راجعة ولا مخزون
    const dec = Number.isInteger(kg) ? 0 : Math.round(kg * 10) === kg * 10 ? 1 : Math.round(kg * 100) === kg * 100 ? 2 : 3;
    return `${num(kg, dec)} ${current === "en" ? "kg" : "كجم"}`;
  }
  const unit = sellBy === "BOX" ? (current === "en" ? "box" : "علبة") : (current === "en" ? "piece" : "قطعة");
  return `${ar(Math.round(qtyMilli / 1000))} ${unit}`;
};
export const unitLabel = (sellBy: string): string =>
  sellBy === "WEIGHT" ? (current === "en" ? "kg" : "كجم")
  : sellBy === "BOX" ? (current === "en" ? "box" : "علبة")
  : (current === "en" ? "piece" : "قطعة");
export const parseNum = (s: string): number =>
  Number(s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/٫/g, ".").replace(/[^0-9.]/g, "")) || 0;

export const ingredientQtyLabel = (qtyMilli: number, baseUnit: string): string => {
  const v = qtyMilli / 1000;
  const unit = baseUnit === "LITER" ? (current === "en" ? "L" : "لتر")
    : baseUnit === "PIECE" ? (current === "en" ? "pcs" : "عدد")
    : (current === "en" ? "kg" : "كجم");
  return `${num(v, Number.isInteger(v) ? 0 : 1)} ${unit}`;
};
