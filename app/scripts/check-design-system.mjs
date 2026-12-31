// قفل مرجعية الملكة: ممنوع ظل/لون/راديوس/خط مرمي بره التوكنز.
// الاستثناء الوحيد: إيصال الطباعة الحرارية (مستند ورقي مستقل) في pos.tsx.
// الأبيض الصريح مسموح بس على سطح غامق (زرار/حقل بنص توكن، شريط تقدّم،
// حبة كمية الكاشير) — كارت أبيض عام مكانه bg-panel. الأسود الصريح ممنوع
// (الشفاف bg-black/xx للتعتيم بس). الحلقات والحدود والظلال من السلم بس.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
const files=[]; (function walk(d){for(const e of readdirSync(d)){const p=join(d,e);statSync(p).isDirectory()?walk(p):p.endsWith(".tsx")&&files.push(p)}})("src");
const radii=new Set([9,10,12,14,16,18,20,22,24,26,28,32]);
const type=new Set([12,13,14,15,16,17,18,19,20,22,24,26,28,30,32,34,36,40,56,76,104]);
const ringWidths=new Set(["1","2","4","8","[3px]"]);
const ringColors=new Set(["accent","accentlight","danger","pinksoft","black"]);
const borderOk=new Set(["b","0","panel2","t","s","e","hairline","t-0","s-0"]);
let bad=[];
for(const f of files){const s=readFileSync(f,"utf8");
 if(/shadow-\[/.test(s)) bad.push(`${f}: arbitrary shadow — استخدم ds-press/ds-elev-*`);
 for(const m of s.matchAll(/(?<![\w-])shadow-([a-z]+)/g))
   if(m[1]!=="none") bad.push(`${f}: shadow-${m[1]} بره السلم — ds-elev-*/ds-press بس`);
 for(const m of s.matchAll(/rounded-\[(\d+)px\]/g)) if(!radii.has(+m[1])) bad.push(`${f}: radius ${m[1]} بره السلم`);
 for(const m of s.matchAll(/text-\[(\d+)px\]/g)) if(!type.has(+m[1])) bad.push(`${f}: type ${m[1]} بره السلم`);
 // clamp للعناوين الكبيرة: حد أدنى مقروء وسقف البطل، مش خط نمل ولا مهرجان
 for(const m of s.matchAll(/text-\[clamp\((\d+)px,[^,]+,(\d+)px\)\]/g))
   if(+m[1]<14||+m[2]>104||+m[1]>+m[2]) bad.push(`${f}: clamp ${m[1]}–${m[2]} بره حدود العناوين`);
 for(const m of s.matchAll(/(?<![\w-])(?:[a-z-]+:)*ring-([^\s"`]+)/g)){
   const t=m[1];
   if(ringWidths.has(t)) continue;
   const color=t.split("/")[0];
   if(!ringColors.has(color)) bad.push(`${f}: ring-${t} بره سلم الحلقات`);
 }
 // حدود: فاصل صفوف panel2 بس — مفيش حدود كروت؛ CSS الطباعة (border-bottom:) بره
 for(const m of s.matchAll(/(?<![\w-])border-([a-z0-9]+(?:-[a-z0-9]+)?)(?![\w:-])/g))
   if(!borderOk.has(m[1])) bad.push(`${f}: border-${m[1]} — الحدود مش لغة الملكة`);
 if(/(?<![\w-])bg-black(?![\w/-])/.test(s)) bad.push(`${f}: bg-black صريح — التعتيم bg-black/xx بس`);
 if(/(?<![\w-])text-black(?![\w/-])/.test(s)) bad.push(`${f}: text-black — استخدم text-ink`);
 // bg-white الصريح جوه كل سلسلة كلاسات لوحدها
 for(const seg of s.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)){
   const cls=seg[1]??seg[2]??seg[3]??"";
   if(!/(?<![\w-])bg-white(?![\w/-])/.test(cls)) continue;
   if(/text-(accent|brand|ink)\b/.test(cls)) continue;      // زرار/حقل على غامق
   if(/rounded-full bg-white\b/.test(cls)) continue;         // شريط تقدّم/حبة كمية
   bad.push(`${f}: bg-white من غير سطح غامق — الكارت bg-panel: «${cls.slice(0,60)}»`);
 }
 const hex=[...s.matchAll(/#[0-9a-fA-F]{6}\b/g)].map(m=>m[0]);
 const allowed=f.endsWith("pos.tsx")?hex.filter(h=>!["#2b141d","#7c2d43","#7a5c68","#ead9de"].includes(h.toLowerCase())):hex;
 if(allowed.length) bad.push(`${f}: hex مرمي ${allowed.join(" ")} — استخدم توكن لون`);
}
for(const f of files){const s=readFileSync(f,"utf8");
 for(const m of s.matchAll(/(?<![\w-])text-(xs|sm|base|lg|xl|[2-9]xl)(?![\w-])/g)) bad.push(`${f}: text-${m[1]} بره سلم الخط`);
 for(const m of s.matchAll(/(?<![\w-])rounded-(sm|md|lg|xl|2xl|3xl)(?![\w-])/g)) if(m[1]!=="md"&&m[1]!=="xl") bad.push(`${f}: rounded-${m[1]} بره سلم الراديوس`);
}
if(bad.length){console.error(bad.join("\n"));process.exit(1)}
console.log(`design reference OK — ${files.length} ملف، صفر قيم مرمية`);
