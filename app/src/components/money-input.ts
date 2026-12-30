/** إدخال فلوس/كميات صارم: الرقم اللي العامل كتبه هو اللي يتنفذ بالحرف.
 *  parseNum القديم كان بيبلع أي حاجة: «-٥٠» تبقى ٥٠، «12abc34» تبقى
 *  ١٢٣٤، و«١٠٫٩٩٩» تتقرب ١١ جنيه صامتًا. هنا: أرقام عربية/إنجليزية
 *  وفاصلة عشرية واحدة وحد أقصى لخانات الكسر حسب الوحدة — غير كده
 *  الزر يتعطل والرقم يفضل قدام العامل يصلّحه، ما يتقربش من وراه. */
const norm = (s: string): string => s
  .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
  .replace(/٫/g, ".").replace(/[٬,]/g, "").replace(/\s/g, "");

/** رقم عشري نضيف بحد خانات كسر: فلوس ٢ (قرش)، كمية ٣ (ملي)، نسبة ٢ (نقطة أساس). */
export const numOk = (s: string, maxDp: number): boolean => {
  const t = norm(s);
  if (!/^\d+(\.\d+)?$/.test(t)) return false;
  const dp = t.includes(".") ? t.split(".")[1].length : 0;
  return dp <= maxDp;
};
export const moneyOk = (s: string): boolean => numOk(s, 2);
export const moneyOkOrEmpty = (s: string): boolean => s.trim() === "" || moneyOk(s);
export const qtyOk = (s: string): boolean => numOk(s, 3);
export const qtyOkOrEmpty = (s: string): boolean => s.trim() === "" || qtyOk(s);
export const pctOk = (s: string): boolean => numOk(s, 2);
export const pctOkOrEmpty = (s: string): boolean => s.trim() === "" || pctOk(s);
export const intOk = (s: string): boolean => /^\d+$/.test(norm(s));
export const intOkOrEmpty = (s: string): boolean => s.trim() === "" || intOk(s);

/** تحويل نصي دقيق لوحدة صغرى (قرش/ملي/نقطة أساس) من غير float:
 *  «٤٫٣٥» → ٤٣٥ بالظبط، والفاضي صفر. المدخل المرفوض ما يوصلش هنا
 *  لأن الزر معطّل بـ*Ok، ولو وصل يرجع صفر مش رقم متقرب. */
const scaled = (s: string, dp: number): number => {
  if (!numOk(s, dp)) return 0;
  const [whole, frac = ""] = norm(s).split(".");
  return Number(whole) * 10 ** dp + Number(frac.padEnd(dp, "0") || "0");
};
export const piastersOf = (s: string): number => scaled(s, 2);
export const milliOf = (s: string): number => scaled(s, 3);
export const bpsOf = (s: string): number => scaled(s, 2);

/** رقم سري: الأرقام العربية بتتحول لإنجليزية بدل ما تتمسح صامتًا،
 *  وأي حرف تاني بيترفض من الحقل نفسه. */
export const pinDigits = (s: string): string => s
  .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
  .replace(/\D/g, "").slice(0, 8);
