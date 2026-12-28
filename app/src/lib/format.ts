// Arabic-Indic digits everywhere (١٢٣) — one numeral system for the whole product.
const AR = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
export const ar = (v: number | string): string =>
  String(v).replace(/[0-9]/g, (d) => AR[Number(d)]).replace(/\./g, "٫");

/** Money in EGP: whole pounds, grouped. Unit (ج) is shown once by the caller/panel. */
export const money = (v: number): string =>
  ar(Math.round(v).toLocaleString("en-US").replace(/,/g, "٬"));

export const num = (v: number, dec = 0): string =>
  ar(v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec }).replace(/,/g, "٬"));

export const pct = (v: number, dec = 0): string => `${ar(v.toFixed(dec))}٪`;

/** قرش ← جنيه معروض (من غير كسور لو صحيح). */
export const egp = (piasters: number): string => money(Math.round(piasters / 100));
/** qtyMilli ← كمية معروضة حسب وحدة البيع. */
export const qtyLabel = (qtyMilli: number, sellBy: string): string => {
  if (sellBy === "WEIGHT") {
    const kg = qtyMilli / 1000;
    return `${num(kg, Number.isInteger(kg) ? 0 : 1)} كجم`;
  }
  return `${ar(Math.round(qtyMilli / 1000))} ${sellBy === "BOX" ? "علبة" : "قطعة"}`;
};
export const unitLabel = (sellBy: string): string =>
  sellBy === "WEIGHT" ? "كجم" : sellBy === "BOX" ? "علبة" : "قطعة";
/** أرقام عربية أو لاتينية من إدخال المستخدم ← رقم. */
export const parseNum = (s: string): number =>
  Number(s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/٫/g, ".").replace(/[^0-9.]/g, "")) || 0;

export const ingredientQtyLabel = (qtyMilli: number, baseUnit: string): string => {
  const v = qtyMilli / 1000;
  const unit = baseUnit === "LITER" ? "لتر" : baseUnit === "PIECE" ? "عدد" : "كجم";
  return `${num(v, Number.isInteger(v) ? 0 : 1)} ${unit}`;
};
