// قفل نظام الملكة المعتمد (٨٥–٩١): لوحة OJO الرصينة — رمادي #F3F4F6،
// أبيض، فحم، قرمزي للعلامة والعاجل. راديوس ٨ (١٢ للوح الدخول)، حدود
// هيرلاين، ظلال من التوكنز بس، خط من السلم، صفر لون مرمي بره التوكنز.
// الاستثناءات: إيصال الطباعة الحرارية (مستند ورقي) في pos.tsx ولون
// ثيم المتصفح في layout.tsx. الأبيض الصريح على سطح غامق بس.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
const files = [];
(function walk(d) {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    statSync(p).isDirectory() ? walk(p) : p.endsWith(".tsx") && files.push(p);
  }
})("src");
const radii = new Set([8, 12]);
const type = new Set([12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 40, 44, 56, 64]);
const borderOk = new Set(["hairline", "accent", "danger", "transparent", "dashed",
  "t", "b", "s", "e", "0", "2", "4", "b-2", "s-4", "s-accent", "collapse", "bottom"]);
let bad = [];
for (const f of files) {
  const s = readFileSync(f, "utf8");
  for (const m of s.matchAll(/shadow-\[([^\]]+)\]/g))
    if (!m[1].startsWith("var(--shadow-")) bad.push(`${f}: arbitrary shadow ${m[1]} — استخدم توكن ظل`);
  for (const m of s.matchAll(/(?<![\w-])shadow-(sm|md|lg|xl|2xl|inner)\b/g))
    bad.push(`${f}: shadow-${m[1]} بره السلم — ds-elev-* بس`);
  for (const m of s.matchAll(/rounded-\[(\d+)px\]/g))
    if (!radii.has(+m[1])) bad.push(`${f}: radius ${m[1]} بره سلم ٨/١٢`);
  for (const m of s.matchAll(/(?<![\w-])rounded-(sm|md|3xl)\b/g))
    bad.push(`${f}: rounded-${m[1]} بره السلم — rounded-lg/full بس`);
  for (const m of s.matchAll(/text-\[(\d+)px\]/g))
    if (!type.has(+m[1])) bad.push(`${f}: type ${m[1]} بره سلم الخط`);
  for (const m of s.matchAll(/text-\[clamp\((\d+)px,[^,]+,(\d+)px\)\]/g))
    if (+m[1] < 16 || +m[2] > 104 || +m[1] > +m[2]) bad.push(`${f}: clamp ${m[1]}–${m[2]} بره حدود العناوين`);
  for (const m of s.matchAll(/(?<![\w-])(?:[a-z-]+:)*ring-([^\s"`]+)/g)) {
    const t = m[1];
    if (["1", "2", "4", "8", "[3px]"].includes(t)) continue;
    if (!["accent", "accentlight", "danger", "peachsoft", "black"].includes(t.split("/")[0]))
      bad.push(`${f}: ring-${t} بره سلم الحلقات`);
  }
  for (const m of s.matchAll(/(?<![\w-])border-([a-z0-9]+(?:-[a-z0-9]+)?)(?![\w:-])/g))
    if (!borderOk.has(m[1])) bad.push(`${f}: border-${m[1]} — حدود هيرلاين/قرمزي بس`);
  if (/(?<![\w-])bg-black(?![\w/-])/.test(s)) bad.push(`${f}: bg-black صريح — التعتيم bg-black/xx بس`);
  if (/(?<![\w-])text-black(?![\w/-])/.test(s)) bad.push(`${f}: text-black — استخدم text-ink`);
  if (/disabled:opacity-\d+/.test(s)) bad.push(`${f}: disabled:opacity بيبهّت النص — لون معطّل مقروء من التوكنز`);
  if (/placeholder:text-faint/.test(s)) bad.push(`${f}: placeholder باهت — placeholder:text-grey`);
  for (const seg of s.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)) {
    const cls = seg[1] ?? seg[2] ?? seg[3] ?? "";
    if (!/(?<![\w-])bg-white(?![\w/-])/.test(cls)) continue;
    if (/text-(accent|brand|ink)\b/.test(cls)) continue;
    if (/rounded-full bg-white\b/.test(cls)) continue;
    bad.push(`${f}: bg-white من غير سطح غامق — الكارت bg-panel: «${cls.slice(0, 60)}»`);
  }
  const hex = [...s.matchAll(/#[0-9a-fA-F]{6}\b/g)].map((m) => m[0]);
  const allowed = f.endsWith("pos.tsx")
    ? hex.filter((h) => !["#111827", "#8b1a2f", "#6b7280", "#e5e7eb"].includes(h.toLowerCase()))
    : f.endsWith("layout.tsx")
      ? hex.filter((h) => h.toLowerCase() !== "#8b1a2f")
    : f.endsWith("global-error.tsx")
      ? hex.filter((h) => !["#f3f4f6", "#1a1a1a", "#8b1a2f", "#4b5563", "#ffffff"].includes(h.toLowerCase()))
      : hex;
  if (allowed.length) bad.push(`${f}: hex مرمي ${allowed.join(" ")} — استخدم توكن لون`);
}
if (bad.length) { console.error(bad.join("\n")); process.exit(1); }
console.log(`design reference OK — ${files.length} ملف، صفر قيم مرمية بره نظام ٩٤`);
