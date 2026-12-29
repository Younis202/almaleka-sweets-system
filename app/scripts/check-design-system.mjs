// قفل مرجعية الملكة: ممنوع ظل/لون/راديوس/خط مرمي بره التوكنز.
// الاستثناء الوحيد: إيصال الطباعة الحرارية (مستند ورقي مستقل) في pos.tsx.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
const files=[]; (function walk(d){for(const e of readdirSync(d)){const p=join(d,e);statSync(p).isDirectory()?walk(p):p.endsWith(".tsx")&&files.push(p)}})("src");
const radii=new Set([14,16,18,20,22,24,26,28,32]);
const type=new Set([16,17,18,19,20,21,22,23,24,25,26,28,29,30,32,34,36,38,40,52,56,58,76,104]);
let bad=[];
for(const f of files){const s=readFileSync(f,"utf8");
 if(/shadow-\[/.test(s)) bad.push(`${f}: arbitrary shadow — استخدم ds-press/ds-elev-*`);
 for(const m of s.matchAll(/rounded-\[(\d+)px\]/g)) if(!radii.has(+m[1])) bad.push(`${f}: radius ${m[1]} بره السلم`);
 for(const m of s.matchAll(/text-\[(\d+)px\]/g)) if(!type.has(+m[1])) bad.push(`${f}: type ${m[1]} بره السلم`);
 const hex=[...s.matchAll(/#[0-9a-fA-F]{6}\b/g)].map(m=>m[0]);
 const allowed=f.endsWith("pos.tsx")?hex.filter(h=>!["#2b141d","#7c2d43","#7a5c68","#ead9de"].includes(h.toLowerCase())):hex;
 if(allowed.length) bad.push(`${f}: hex مرمي ${allowed.join(" ")} — استخدم توكن لون`);
}
if(bad.length){console.error(bad.join("\n"));process.exit(1)}
console.log(`design reference OK — ${files.length} ملف، صفر قيم مرمية`);
