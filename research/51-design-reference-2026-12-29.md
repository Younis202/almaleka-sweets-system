# مرجعية الملكة التصميمية — كل عنصر HTML له هوية واحدة (2026-12-29)

طلب يونس: كل نوع عنصر مستخدم في السيستم له مرجعية تصميمية بتاعتنا،
يتخصص بالمكان والحالة فوق المرجع، ومفيش حاجة generic/AI مرمية.

## المسح
21 ملف tsx. العناصر المستخدمة: div/span/button/b/p/input/h1-h3/section/
option/label/select/td/tr/i/article/header/aside/ol/li/textarea/small/
table/details/summary/datalist/dl/dt/dd/nav/main/svg.
العك اللي اتلقى: 21 صيغة ظل مختلفة مرمية، ألوان hex متناثرة
(نجاح/تحذير/نص صغير/ليل/شرايط منتجات)، راديوس بره السلم (12/30).

## المرجع (globals.css + shared.tsx)
- راديوس: tile 14 / control 16 / row 18 / nav 20 / card 22 / hero 26 /
  dialog 28 / panel 32 / pill.
- ظل: ds-press وds-press-lg وds-press-soft وds-press-dark (زراير بتتداس)،
  ds-elev-panel/card/accent/hero/pop/modal (ارتفاع).
- ألوان حالة: successsoft/successdeep/warnsoft/warndeep توكنز فاتح وغامق.
- شرايط بلاطات المنتجات: --c-strip-1..9 وPRODUCT_STRIP من shared.
- أساس كل عنصر: عناوين/فقرات/روابط/قوائم/dl/جداول/details/حقول/
  checkbox/radio/progress — هوية واحدة في CSS، والتخصيص فوقها.
- مكونات مرجعية في shared: ds.btnPrimary/btnAction/btnGhost/btnPill/
  input/card/row/hero، وPanel/StatRow/facts القائمة أصلًا.

## القفل
`npm run design:check` (scripts/check-design-system.mjs): يرفض أي ظل
arbitrary أو hex مرمي أو راديوس/خط بره السلم في أي ملف tsx.
الاستثناء الوحيد الموثق: إيصال الطباعة الحرارية في pos.tsx (مستند ورقي
مستقل بألوانه). الشكل المعتمد والكثافة والناف والكاشير ما اتلمسوش —
القيم اتوحدت على أقرب توكن من نفس العيلة.
