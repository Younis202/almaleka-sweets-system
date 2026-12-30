// Locale-aware formatting: Arabic (Arabic-Indic digits, RTL) is the base;
// English flips digits/units to Western. The i18n provider sets the locale.
export type Locale = "ar" | "en";
let current: Locale = "ar";
export const setFormatLocale = (l: Locale) => { current = l; };
export const formatLocale = (): Locale => current;

const AR = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
/** تنسيق أرقام بلغة صريحة — شاشات SSR (الدخول) ما تعتمدش على
 *  متغير عام بيتبدل بين الطلبات فيعمل hydration mismatch. */
export const arFor = (locale: Locale, v: number | string): string =>
  locale === "en"
    ? String(v).replace(/[٠-٩]/g, (d) => String(AR.indexOf(d))).replace(/٫/g, ".").replace(/٬/g, ",")
    : String(v).replace(/[0-9]/g, (d) => AR[Number(d)]).replace(/\./g, "٫");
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

/** جنيه بالقرش بالظبط: المستحق اللي فيه قروش ما يتقربش لجنيه كامل
 *  في العرض وبعدين يتصرف/يتسجل برقم تاني — اللي باين هو اللي بيتنفذ.
 *  الجنيه الكامل يفضل زي ما هو من غير كسر. */
export const egp = (piasters: number): string => {
  const sign = piasters < 0 ? "-" : "";
  const abs = Math.abs(Math.round(piasters));
  const pounds = Math.floor(abs / 100), rem = abs % 100;
  const whole = pounds.toLocaleString("en-US");
  if (!rem) return sign + (current === "en" ? whole : ar(whole.replace(/,/g, "٬")));
  const frac = String(rem).padStart(2, "0");
  return current === "en" ? `${sign}${whole}.${frac}`
    : `${sign}${ar(whole.replace(/,/g, "٬"))}٫${ar(frac)}`;
};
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
  const dec = Number.isInteger(v) ? 0 : Math.round(v * 10) === v * 10 ? 1
    : Math.round(v * 100) === v * 100 ? 2 : 3;
  return `${num(v, dec)} ${unit}`;
};
