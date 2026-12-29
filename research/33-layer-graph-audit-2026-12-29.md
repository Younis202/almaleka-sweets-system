# الملكة — تدقيق الطبقات والخرائط (Layer Graph Audit) — 2026-12-29

> تدقيق **قراءة فقط** من الكود نفسه في `~/workspace/almaleka/app`، مش من ادعاءات الـresearch.
> ما اتعدّلش كود تطبيق، ما اتعملش push، وما اتشغّلتش اختبارات ولا build — لأن اختبار
> `security.test.ts` بيكتب في قاعدة التطوير الحقيقية (شوف §12)، والتدقيق ده read-only.
> كل رقم تحت محسوب من الفايل سيستم، وكل ادعاء مربوط بـ`file:line` (المسارات نسبية لـ`app/`).
> قاعدة البيانات اتفحصت بـSQLite read-only بس.

---

## 0) الحكم في سطرين

ده **نظام حقيقي بقلب معاملاتي محترم** — FEFO، transactions، idempotency، قيود مزدوجة،
سلسلة تدقيق، صلاحيات فرع — مش واجهة تجميلية. لكنه النهارده **ديمو/بايلوت على خادم واحد
SQLite**، مش نظامًا مركزيًا لأربعة مواقع على Postgres، وفيه **ثغرتين P0 في الفلوس**
(سعر يتلعب فيه من العميل + تأكيد PIN اختياري فعليًا) لازم يتقفلوا قبل أي تشغيل حقيقي
ولو على فرع واحد.

### أرقام مثبتة من الفايل سيستم

| الحاجة | العدد | الدليل |
|---|---|---|
| Routes صفحات | 3 (`/`، `/login`، `/change-pin`) | `src/app/**/page.tsx` |
| API routes | 2 (`POST /api/sales`، `POST /api/sync`) | `src/app/api/*/route.ts` |
| شاشات داخلية (SPA) | 11 | `src/components/shell.tsx:31-44` |
| Components | 14 ملف `.tsx` + `use-action.ts` | `src/components/` |
| Server Actions | **40** | `src/app/actions.ts` (export async function) |
| Domain services (infra) | **26** دالة مصدّرة | `src/lib/infra/services.ts` (868 سطر) |
| Prisma models | **34** | `prisma/schema.prisma` (536 سطر) |
| Indexes / unique | 19 `@@index` + 20 `@unique` | `prisma/schema.prisma` |
| CHECK constraints في SQLite | **0** | فحص `sqlite_master` read-only |
| Migrations | **مفيش** (`prisma/migrations` غير موجود) | الفايل سيستم |
| اختبارات | 7 ملفات / **60** حالة `it()` (ما اتشغّلتش هنا) | `src/**/*.test.ts` |
| QA scripts (Playwright) | 33 `qa-*.mjs` من 37 سكربت | `scripts/` |
| كود يدوي `src/` | 49 ملف / 11,109 سطر (منها اختبارات 937 وقواميس i18n ‏1,359) | عدّ مباشر |
| قواميس i18n | ~1,351 مدخل في 4 ملفات، 1,327 مفتاح فريد (24 مكرر) + CORE inline | `src/lib/i18n-dict-*.ts` |
| Dependencies إنتاج | 9 بس | `package.json` |
| قاعدة الديمو الحالية | 11,207 فاتورة بذرة، 22,939 سطر، 4 قيود مجمعة، حدث تدقيق واحد (seed)، 0 رسائل، 0 مفاتيح جهاز | SQLite read-only |
| سلامة القاعدة | `integrity_check=ok`، FK check نضيف، قيود متوازنة مدين=دائن | SQLite read-only |

ملحوظة صدق: أرقام «٤٤/٤٩ اختبار» في README والذاكرة قديمة — الحالي 60 حالة مكتوبة.
وكونها مكتوبة مش معناه إنها خضراء النهارده؛ التدقيق ده ما شغّلهاش عمدًا.

---

## 1) الخريطة الكلية — مين بينده مين فعلًا

```mermaid
flowchart TD
  subgraph Client["المتصفح — كل الشاشات Client Components"]
    Login["/login + /change-pin"]
    Shell["Shell — 11 شاشة SPA<br/>shell.tsx 1032 سطر"]
    Screens["Pos / Production / Branches / Cakes<br/>Inventory / Shifts / Executive<br/>Accounting / Settings+Catalog / OpsPlan"]
    Voice["VoiceControl + Executive ask<br/>Web Speech ar-EG"]
    Queue["طابور أوفلاين localStorage<br/>+ مفتاح ECDSA في IndexedDB"]
    I18n["I18nProvider — ترجمة DOM<br/>MutationObserver + قاموس"]
  end
  subgraph Server["Next.js 16 — عملية واحدة"]
    Page["GET / — requireUser + loadSnapshot"]
    Actions["40 Server Action<br/>actions.ts 389 سطر"]
    ApiSales["POST /api/sales"]
    ApiSync["POST /api/sync"]
    Queries["loadSnapshot — queries.ts 483 سطر<br/>Snapshot واحد لكل الشاشات"]
    Services["26 service — services.ts 868 سطر<br/>guard + assertBranch + transaction"]
    Auth["auth.ts — PIN scrypt + جلسات DB<br/>rate limit + step-up grants"]
    Audit["writeAudit — سلسلة hash<br/>داخل نفس الـtransaction"]
  end
  subgraph Domain["Domain نقي — قابل للاختبار"]
    Core["core.ts — RBAC/FEFO/خصم/مرتجع"]
    Ops["ops.ts — توقع EWMA + MAPE"]
    VoiceD["voice.ts — قواعد مصري"]
    Acc["accounting.ts — قيود مزدوجة + ETA status"]
    Dev["devices.ts — scale/ESC-POS/barcode"]
  end
  DB[("SQLite ملف واحد WAL<br/>34 موديل — Prisma 7 better-sqlite3")]

  Login --> Actions
  Page --> Queries --> DB
  Page --> Shell --> Screens
  Shell --> Voice
  Screens -->|"useAction + router.refresh"| Actions
  Screens --> ApiSales
  Queue --> ApiSync
  Actions --> Auth
  Actions --> Services
  ApiSales --> Services
  ApiSync --> Services
  Services --> Core
  Services --> Acc
  Services --> Audit
  Services --> DB
  Queries --> Ops
  Voice --> VoiceD
  Voice --> Actions
  I18n -.->|"بيعدّل نصوص DOM بعد الرندر"| Shell
```

**النمط المعماري بصراحة:** مونوليث Next.js واحد، قراءة واحدة ضخمة (`Snapshot`) بتتوزع
على كل الشاشات، وكتابة عبر Server Actions + APIين للبيع/المزامنة. مفيش طبقة API عامة،
مفيش realtime، مفيش كاش، مفيش queue خلفي. ده اختيار معقول لحجم محل، بس حدوده واضحة
في §3 و§11.

---

## 2) طبقة الواجهة — صفحات / شاشات / أدوار

```mermaid
flowchart LR
  Root["GET /"] --> Gate{"جلسة صالحة؟"}
  Gate -->|لا| Login["/login — كود موظف + PIN"]
  Gate -->|"mustChangePin ومش demo"| ChangePin["/change-pin"]
  Gate -->|نعم| Entry{"الدور؟"}
  Entry -->|"OWNER / ADMIN"| Gate2["بوابة: بسيط Executive<br/>أو كل حاجة Full"]
  Entry -->|CASHIER| PosFirst["يفتح على الكاشير"]
  Entry -->|FACTORY| ProdFirst["يفتح على الإنتاج"]
  Gate2 --> Full["Shell الكامل — ريل أيقونات"]
  PosFirst --> Full
  ProdFirst --> Full
  Full --> S1["today — حالة اليوم<br/>3 نسخ: مالك/مصنع/كاشير"]
  Full --> S2["pos — الكاشير"]
  Full --> S3["production — الإنتاج + OpsPlan"]
  Full --> S4["branches — الفروع والتحويلات"]
  Full --> S5["cakes — طلبات التورت"]
  Full --> S6["inventory — المخزون والصلاحية"]
  Full --> S7["shifts — الورديات والقفل"]
  Full --> S8["executive — المراسلات + اسأل"]
  Full --> S9["owner — تقارير المالك"]
  Full --> S10["accounting — محاسبة وأجهزة وETA"]
  Full --> S11["settings — إعدادات ومستخدمون وكتالوج"]
```

### مين يشوف إيه في التنقل (`shell.tsx:32-44`) — إخفاء واجهة، مش حماية

| الشاشة | OWNER | ADMIN | FACTORY | CASHIER |
|---|:-:|:-:|:-:|:-:|
| حالة اليوم / فروع / تورت / مخزون / مراسلات | ✓ | ✓ | ✓ | ✓ |
| الكاشير / الورديات | ✓ | ✓ | — | ✓ |
| الإنتاج والوصفات | ✓ | ✓ | ✓ | — |
| تقارير المالك / المحاسبة / الإعدادات | ✓ | ✓ | — | — |

الحماية الحقيقية مش هنا: دي في `assertCan` + `assertBranch` في الـservices (§6)
وفي حجب حقول الـSnapshot (§3). إخفاء الشاشة لوحده ما يحميش — والكود فاهم ده في
معظم الأماكن، بس مش كلها (شوف مخاطر P1-1).

### ملاحظات طبقة الواجهة

- **مفيش routing لكل شاشة:** الشاشة state في `shell.tsx:68-78` وبتتحفظ في
  `sessionStorage`. يعني مفيش deep link، زر الرجوع ما بيرجعش شاشة، ومشاركة رابط
  لطلب تورتة معين مستحيلة. مقبول لكاشير، مؤلم للإدارة.
- **كل الشاشات مستوردة statically** في `shell.tsx:15-25` — كود المحاسبة والإعدادات
  بينزل لمتصفح الكاشير حتى لو الشاشة مخفية. مش تسريب بيانات (البيانات محجوبة في
  الـSnapshot) بس وزن bundle ومساحة هجوم أكبر من اللازم.
- **الصوت مش موجود في وضع «بسيط» ولا البوابة** — `VoiceControl` بيترندر في هيدر
  الـFull بس (`shell.tsx` header). ادعاء «الصوت في كل صفحة» مش دقيق حرفيًا.
- **مفيش PWA:** لا manifest ولا service worker في المشروع كله. الأوفلاين بيشتغل
  بس لو الصفحة مفتوحة أصلًا؛ reload من غير نت = شاشة ميتة (§8).
- البحث العلوي (`shell.tsx:98-125`) تنقّل بالكلمات المفتاحية + اسم صنف/زبون،
  مش بحث بيانات حقيقي — بيوديك شاشة وخلاص.

---

## 3) الـSnapshot — قلب القراءة ونقطة الخطر

`loadSnapshot(user)` في `queries.ts:31-483` بيبني كائن واحد فيه كل حاجة تقريبًا
(`types.ts:71-95`): فروع، أصناف بمخزون كل فرع، وصفات، إنتاج، تحويلات، تورت،
ورديات، مخزون، مستخدمون، مبيعات حديثة، معلقات، رسائل، OR، محاسبة، إعدادات،
موردون، مصروفات، تدقيق. كل أكشن ناجح بيعمل `router.refresh()` (`use-action.ts:73`)
= إعادة بناء الـSnapshot كله من الصفر.

```mermaid
flowchart TD
  U["SessionUser: role + branchId"] --> LS["loadSnapshot"]
  LS --> P1["17 استعلام متوازي<br/>queries.ts:43-63"]
  LS --> P2["لكل فرع: 5 aggregates<br/>+ هالك أسبوع"]
  LS --> P3["7 أيام + 25 يوم aggregates<br/>كل يوم استعلام لوحده"]
  LS --> P4["لكل وردية من 30: ‏3 aggregates"]
  LS --> P5["OR: raw SQL تجميع 28 يوم<br/>+ إنتاج + مشتريات"]
  P1 --> Scope{"حجب حسب الدور/الفرع"}
  P2 --> Scope
  P3 --> Scope
  P4 --> Scope
  P5 --> Scope
  Scope --> Snap["Snapshot JSON للعميل"]
  Snap --> All["كل الشاشات بتقرأ منه"]
```

### ✅ اللي متحقق منه

- حجب حقيقي في أماكن كتير: وصفات/إنتاج الكاشير `[]` (`queries.ts:376`)، محاسبة
  وتدقيق ومصروفات للإدارة بس (`queries.ts:464` وما حولها)، تليفون وفلوس التورتة
  صفر للمصنع، مخزون الكاشير فرعه (+المصنع) بس، رسائل مفلترة بالقناة/الفرع/المسؤول،
  أرصدة موردين للإدارة بس (`queries.ts:330`).
- المنتهي مستبعد من مخزون البيع (`queries.ts` stockByProductBranch).

### ⚠️ الضعيف / التسريبات المتبقية

1. **المصنع يشوف إيراد الأكثر مبيعًا:** `ops.bestSellers` فيها `revenuePiasters`
   وحصة ٪ من كل الفروع (`queries.ts:285-290`) ومش بتتصفّر للمصنع — بينما مبيعات
   الفروع بتتصفّر له صراحة. تناقض داخلي.
2. **الكاشير يشوف مبيعات فرعه في `owner.rows`** (الهامش صفر بس رقم المبيعات
   موجود) + توقع/أكثر مبيعًا لفرعه بالإيراد. ممكن يكون مقصودًا تشغيليًا، بس
   يتوثق كقرار مش يتساب صدفة.
3. **كل الأدوار تشوف قائمة كل المستخدمين** (اسم/دور/فرع/نشط) — للإسناد في
   المراسلات، بس برضه خريطة تنظيمية كاملة لأي حساب.
4. **المصنع يشوف اسم زبون التورتة** (التليفون والفلوس محجوبين) — غالبًا لازم
   للتحضير/الكتابة، يتوثق.
5. **ADMIN مربوط بفرع وضعه ملخبط:** `branchScope` بيتحسب لأي دور غير OWNER
   (`queries.ts:34`)، لكن حقول `privileged` عالمية. مدير فرع واحد هيشوف
   محاسبة وتدقيق وإعدادات ETA الكل، وبيانات مقصوصة في أماكن تانية. يا ADMIN
   عالمي بالتعريف يا يتعمل دور مدير فرع — النص نص ده خطر.
6. **سقوف صامتة بتخفي شغل حقيقي:** تورت `take:60` مرتبة بميعاد الاستلام
   تصاعديًا من غير فلتر حالة (`queries.ts:47`) — بعد 60 طلب تاريخي، الطلبات
   الجديدة **مش هتظهر أصلًا**. رسائل `take:80` مرتبة `status asc`
   (`queries.ts:61`) — أبجديًا ACKED/DONE قبل OPEN، فالمنتهي يزحم المفتوح.
   نفس النمط: تحويلات 30، إنتاج 40، ورديات 30، مصروفات 20، قيود 25 (والواجهة
   بتسمي الـ25 «قيد مسجل» كأنهم الكل — `accounting.tsx`).
7. **أداء:** 40 موضع استعلام في الملف، وبحلقات الفروع/الأيام/الورديات الحمل
   الفعلي ~150+ استعلام لكل تحميل صفحة ولكل refresh بعد أي أكشن. مخزون
   `inventoryBatches` والمستخدمون والأصناف من غير سقف. على SQLite وخادم واحد
   وبيانات ديمو ده ماشي؛ على سنة تشغيل حقيقية هيبقى عنق الزجاجة الأول.
8. **توقيت الخادم هو الحقيقة:** `startOfDay` بتوقيت عملية Node، والـraw SQL
   بيجمع بـ`date(...,'localtime')` (`queries.ts:181`). لو الخادم UTC (أي VPS)
   «النهاردة» هتتزحزح عن يوم المحل. مفيش `TZ=Africa/Cairo` مضبوط في أي ملف نشر.

---

## 4) المكونات — خريطة الاعتماد

```mermaid
flowchart TD
  Shell["shell.tsx 1032<br/>Shell + Today×3 + Owner + Gate"]
  Shell --> Pos["pos.tsx 678"]
  Shell --> Prod["production.tsx 257"]
  Shell --> Branches["branches.tsx 342"]
  Shell --> Cakes["cakes.tsx 270"]
  Shell --> Inv["inventory.tsx 281"]
  Shell --> Shifts["shifts.tsx 203"]
  Shell --> Exec["executive.tsx 335<br/>+ answerQuestion"]
  Shell --> AccC["accounting.tsx 206"]
  Shell --> Settings["settings.tsx 290"]
  Shell --> VoiceC["voice.tsx 250"]
  Shell --> OpsP["ops-panel.tsx 122"]
  Prod --> OpsP
  Settings --> Catalog["catalog.tsx 191"]
  Pos --> Shared["shared.tsx 174<br/>Panel/Kpi/أزرار"]
  Prod --> Shared
  Branches --> Shared
  Cakes --> Shared
  Inv --> Shared
  Shifts --> Shared
  AccC --> Shared
  Catalog --> Shared
  Settings --> Shared
  Pos --> UseAction["use-action.ts 20"]
  Branches --> UseAction
  Cakes --> UseAction
  Inv --> UseAction
  Shifts --> UseAction
  Prod --> UseAction
  Exec --> UseAction
  Catalog --> UseAction
  Settings --> UseAction
```

- `shell.tsx` و`pos.tsx` لوحدهم 1,710 سطر — أكبر سطح صيانة، وجواهم منطق شغل
  (بحث، تنبيهات، طابور، توقيع، طباعة) مش بس عرض.
- مكونات بتستورد من `domain/core.ts` اللي بيستورد `node:crypto` (`core.ts:1`) —
  `cakes/production/settings/pos`. بيتبنى لأن `auditHash` مش بيتنادى على العميل،
  بس دي حدود طبقات مخرومة: الدومين «النقي» مش نقي، وأي استخدام غلط هيوقع البناء
  أو يسرّب كود خادم.
- `shared.tsx` هو نظام التصميم الفعلي (Panel/Kpi/StatusBars...) — نقطة قوة.
  بس فيه كلاسات نصوص بتتعدل عالميًا في `globals.css:62` (`.text-[16px]` بقت
  17px) — حيلة بتخلي قراءة الكود كاذبة عن المقاس الحقيقي.

---

## 5) طبقة الكتابة — Actions وAPI وServices

```mermaid
flowchart LR
  subgraph Entry["مداخل الكتابة"]
    A1["Auth actions ×6<br/>login/logout/changePin<br/>verifyPin/managerPin/deviceKey"]
    A2["تشغيل ×14<br/>إنتاج/تحويل×4/تورت×3<br/>وردية×2/هالك/تسوية/مصروف/شراء"]
    A3["كاشير ×4<br/>مرتجع/تعليق/استدعاء/إلغاء معلقة"]
    A4["إدارة ×13<br/>إعدادات/مستخدمون×3/سعر/هدف<br/>خصوصية/إلغاء تورتة/دفع مورد<br/>صنف/مورد/فرع/وصفة"]
    A5["مراسلات ×3<br/>create/ack/done"]
    API1["POST /api/sales"]
    API2["POST /api/sync"]
  end
  subgraph Svc["services.ts — 26 دالة"]
    S1["createSale / syncOfflineSales"]
    S2["createProductionBatch"]
    S3["transfer create/approve/receive/resolveDiff"]
    S4["cake create/advance/collect/cancel"]
    S5["shift open/close"]
    S6["waste / adjust / expense / purchase"]
    S7["saleReturn / hold / recall / cancelHeld"]
    S8["paySupplier / createProduct/Supplier/Branch/Recipe"]
  end
  A2 --> S2 & S3 & S4 & S5 & S6
  A3 --> S7
  A4 --> S8
  API1 --> S1
  API2 --> S1
  A1 -.->|"منطق مباشر في actions.ts<br/>مش في services"| DB[("SQLite")]
  A5 -.->|"منطق مباشر في actions.ts"| DB
  Svc --> DB
```

### ملاحظات بنيوية

- **23 من 40 أكشن** بيعدّوا على services؛ الباقي (auth، مستخدمون، إعدادات،
  أسعار، مراسلات، خصوصية، جهاز) منطقهم مكتوب جوه `actions.ts` مباشرة على Prisma.
  نتيجته تفاوت في الانضباط: مثلًا `messageAckAction` بيحدّث من غير transaction
  ولا تدقيق، و`anonymizeOldPhonesAction` بيعدّل بره الـtransaction وبعدين يكتب
  التدقيق في transaction تانية (مش ذري)، و`registerDeviceKeyAction` من غير تدقيق
  ولا سقف عدد مفاتيح ولا إلغاء.
- كل أكشن تشغيلي بيعدي على `actor()` (`actions.ts:144-149`): جلسة + بوابة PIN
  مؤقت، وبعدين `revalidatePath("/")`. مفيش validation library — التحقق يدوي
  متوزع، ومعظمه كويس، بس مفيش schema واحد للمدخلات فالثغرات بتتسرب من الفجوات
  (شوف P0-1).
- الـAPIين فيهم فحص Origin وContent-Type وسقف 512KB (`api/sales/route.ts:8-19`)،
  بس Origin الغايب مسموح، و`new URL(origin)` بره الـtry — Origin مشوّه = 500،
  و`host` header موثوق كما هو ورا أي بروكسي.
- أخطاء الـservices بترجع للعميل بنصها (`fail()` في `actions.ts`) — رسائل عربية
  مقصودة للمستخدم، بس أخطاء Prisma الخام (FK مثلًا عند تحويل لصنف مش موجود)
  هتتسرب بنفس الطريق.

---

## 6) الدومين والخدمات — تدفقات الشغل الحقيقية

```mermaid
flowchart TD
  subgraph Sale["بيع"]
    Cart["سلة POS"] --> CS["createSale"]
    CS --> Disc{"خصم فوق حد الدور؟"}
    Disc -->|"من غير موافقة مدير"| Reject1["رفض"]
    Disc -->|تمام| FEFO1["deductFefo لكل سطر<br/>منتهي مستبعد + decrement مشروط"]
    FEFO1 --> SaleRow["Sale + Lines + Payments<br/>idempotencyKey فريد"]
    SaleRow --> J1["قيد splitSaleJournal"]
    SaleRow --> AU1["حدث تدقيق"]
  end
  subgraph Prod["إنتاج"]
    Recipe["وصفة × تشغيلات"] --> CP["createProductionBatch"]
    CP --> FEFO2["استهلاك خامات FEFO من المصنع"]
    FEFO2 --> InvIn["تشغيلة منتج بصلاحية<br/>من عمر الصنف"]
    InvIn --> J2["قيد productionJournal"]
  end
  subgraph Transfer["تحويل"]
    TC["create — PENDING<br/>من غير حجز مخزون"] --> TA["approve — خصم FEFO من المصدر<br/>مش المنشئ إلا OWNER"]
    TA --> TR["receive — إدخال للمستلم<br/>بفرق أو مطابق"]
    TR --> TD["resolveDiff — قيد هالك بالنقص"]
  end
  subgraph Cake["تورتة"]
    CC["create + عربون<br/>قيد التزام"] --> CA["advance NEW→PREP→READY"]
    CA --> CD["collect — تسليم + قبض باقي<br/>العربون يبقى إيراد"]
    CC --> CX["cancel — رد ≤ العربون<br/>READY: الرد للإدارة"]
  end
```

### ✅ متحقق منه بقوة

- `deductFefo` (`services.ts:28-63`): استبعاد المنتهي، ترتيب صلاحية، و
  `updateMany` مشروط بالكمية المتاحة — سباق آخر قطعة ما بيعدّيش حتى بره SQLite.
- البيع: idempotency مربوط بالمستخدم والفرع، حدود خصم لكل دور
  (`core.ts:194-206`)، دفع مقسم لازم يساوي الإجمالي (`core.ts:207-221`)،
  مرتجع مجمّع البنود ومحكوم بما اتدفع بنفس الطريقة ويرجع مخزون لتشغيلات
  البيع الصالحة بس.
- معظم العمليات: transaction واحدة فيها الحركة + القيد + التدقيق. دي أهم
  خاصية في النظام ومتحققة فعلًا في الـservices.
- عزل فرع: `assertBranch` في 19 موضع، وكاشير/مصنع من غير فرع مرفوض تشغيلًا.

### ⚠️ ضعيف / ناقص وظيفيًا

1. **البيع مش مربوط بوردية:** `shiftId: shift?.id ?? null` (`services.ts:117`) —
   كاشير يبيع من غير وردية مفتوحة، والكاش ده ما يدخلش أي عدّ أعمى. نفس الشيء
   للمرتجع (`services.ts:653`).
2. **ورديات متداخلة بتعدّ مرتين:** الفتح ممنوع لنفس المستخدم بس؛ مستخدمين في
   نفس الفرع يفتحوا معًا، وقفل الوردية بيجمع مصروفات/عربونات **الفرع كله** في
   النافذة الزمنية (`services.ts` closeShift) — فتتحسب في ورديتين.
3. **مصروف من غير فرع يهرب من الدرج:** `assertBranch` بيعدّي لو `branchId`
   فاضي، فكاشير يعمل مصروف branchless (`services.ts:589`) ما يخصمش من ورديته.
   ونفس النمط في أي مدخل اختياري الفرع.
4. **طريقة قبض التورتة مش مسجلة:** عربون وباقي وردّ كلهم مفترضين كاش في القيد
   وفي حساب الدرج. فيزا/محفظة هتبوّظ العدّ.
5. **تحويل:** إنشاء من غير تحقق وجود صنف/فرع (FK error خام)، من غير حجز،
   والاعتماد بياخد `batches[0]?.expiresAt` من قائمة **فيها المنتهي**
   بينما الخصم بيستبعده — صلاحية منقولة ممكن تكون غلط/منتهية. التكلفة متوسط
   مرجح وتشغيلة واحدة عند الاستلام (فقدان تتبع FEFO الأصلي). مفيش إلغاء تحويل.
6. **إنتاج:** وصفة/صنف غير نشط مش مفحوص، فرع الإنتاج مش لازم يكون مصنعًا
   (ADMIN ينتج في محل)، ناتج فعلي لحد ضعف المتوقع بيخلق مخزون من الهوا
   بتكلفة خامات ثابتة من غير اعتماد إضافي.
7. **تسوية موجبة من غير قيد** — شوف §10. وبتدخل بصلاحية جديدة كاملة، يعني
   منتهي ممكن «يتصحّى» بتسوية.
8. **هالك/مصروف/شراء بسقوف مفيش:** كاشير يهلك أي كمية بسبب مكتوب، ومصنع
   يشتري بأي مبلغ ويغيّر تكلفة الخامة لآخر سعر شراء فورًا. مفيش اعتماد مبالغ.
9. **مفيش تعديل/إلغاء لمعظم الكيانات:** لا إنشاء/تعديل خامة أصلًا (الخامات
   من البذرة بس!)، لا تعديل وصفة (و`Recipe.productId @unique` بيمنع نسخ)،
   لا تعطيل صنف/مورد/فرع، لا تعديل دور/فرع مستخدم، لا إلغاء شراء/مصروف،
   لا قيد عكسي. الغلطة التشغيلية الواحدة ما ليهاش طريق تصحيح نظيف.
10. **مستخدم جديد ما يعرفش كود دخوله:** `loginCode` عشوائي بيتولد
    (`actions.ts` userCreate) ومش بيظهر في أي شاشة ولا DTO — الدخول بالاسم
    هو الطريق الفعلي، والاسم مش فريد في الـschema.

---

## 7) بحوث العمليات (OR)

```mermaid
flowchart LR
  Sales28["بيع 28 يوم كامل<br/>raw SQL: يوم×صنف×فرع<br/>صافي مرتجع وخصم"] --> Series["سلاسل يومية<br/>فلوس + كمية صنف + كمية فرع"]
  Series --> F["forecastTomorrow<br/>EWMA α=0.3 × عامل يوم أسبوع<br/>محصور 0.6–1.6"]
  F --> Gate{"≥7 أيام و≥4 أيام بيع؟"}
  Gate -->|لا| Null["null — مفيش توقع متلفق"]
  Gate -->|نعم| Plan["خطة بكرة"]
  ProdRuns["تشغيلات فعلية"] --> LW["هالك متعلم<br/>≥3 تشغيلات"]
  Plan --> SB["تشغيلات مقترحة<br/>بعد مخزون وفائض وفي الطريق"]
  LW --> SB
  Consume["استهلاك وصفات 28 يوم"] --> Reorder["إعادة طلب خامات<br/>تغطية 14 يوم"]
  F --> BT["backtest MAPE<br/>آخر 7 أيام"]
  SB --> Panel["OpsPlan + صوت + Executive"]
  Reorder --> Panel
  BT --> Panel
```

### الحكم

دي أنضف طبقة «ذكاء» في المشروع لأنها **صادقة**: بوابة بيانات، MAPE معروض،
هالك متعلم من فعلي مش نظري (`ops.ts:26-63`)، وسكربت دليل على نسخة قاعدة
(`scripts/or-evidence.mts`). حدودها اللي لازم تتقال:

- الطلب المكتوم مش محسوب: يوم نفد فيه الصنف = صفر بيع = «طلب قليل» عند النموذج.
- مفيش مواسم/رمضان/أعياد/سعر/عروض، ومفيش فترة ثقة — رقم واحد وMAPE للفلوس
  بس مش لكل صنف.
- التشغيلات المقترحة مش بتشوف توفر الخامات ولا طاقة المصنع ولا زمن توريد.
- إعادة الطلب على استهلاك الوصفة النظري، ومخزون خامات شامل كل الفروع
  والمنتهي (الشراء أصلًا ما بيسجلش صلاحية خامة — `expiresAt` فاضي دايمًا).
- الـraw SQL فيه فرع Postgres شكلي مكسور — §11.

---

## 8) الصوت

```mermaid
sequenceDiagram
  participant U as المستخدم
  participant V as VoiceControl
  participant P as parseVoice (قواعد)
  participant S as Snapshot
  participant A as Server Action
  U->>V: كلام ar-EG أو كتابة
  V->>P: نص
  P-->>V: intent + readback
  alt سؤال
    V->>S: إجابة من البيانات المحملة
    V-->>U: عرض + نطق (إلا مواضيع حساسة بوضع زبون)
  else إضافة للفاتورة / تنقل
    V-->>U: قراءة راجعة
    U->>V: تأكيد شاشة
    V->>V: posAdd / go(screen)
  else إنتاج / اعتماد تحويل / تقديم تورتة
    V-->>U: قراءة راجعة + PIN
    U->>V: PIN
    V->>A: verifyPinAction ← step-up token
    V->>A: أكشن + token
    A-->>V: نتيجة
  end
```

### ✅ متحقق منه

قواعد مقيدة بمفردات المجال وأرقام مصري (`voice.ts`)، قراءة راجعة، تأكيد شاشة،
PIN للعمليات الثقيلة، بديل كتابة، ورفض صلاحية قبل التنفيذ للكاشير/المصنع في
أوامر مش بتاعتهم. مفيش بيع صوتي مباشر — الإضافة للسلة بس.

### ⚠️ ضعيف

1. **اعتماد أعمى:** «اعتمد التحويل» بيختار أول PENDING في الـSnapshot
   (`voice.tsx:130`) والقراءة الراجعة ما بتقولش منين لفين ولا بكام. نفس الشيء
   تقديم تورتة: أول طلب، من غير اسم/ميعاد في التأكيد.
2. **إنتاج صوتي بيخترع الناتج:** `actualQtyMilli = yield × batches`
   (`voice.tsx:127`) — هالك صفر مفترض ومتسجل كحقيقة، وده بيلوث الهالك المتعلم
   في OR نفسه.
3. **وضع زبون واقف ناقص:** `customerSafe` بيمنع هامش/هالك/توقع بس
   (`voice.ts:61`) — مبيعات اليوم ونقدية الدرج وعربونات بتتقال بصوت عادي،
   والإجابة معروضة على الشاشة أصلًا.
4. **التعرف سحابي عمليًا:** Web Speech في Chrome بيبعت الصوت لخدمة المتصفح؛
   مفيش إفصاح للمستخدم، ومفيش شغل أوفلاين، ودقة مايك المحل غير مقاسة.
5. `interimResults=true` و`handle` بيتنادى على كل نتيجة مرحلية (`voice.tsx`
   listen) — أوامر/نطق متكرر أثناء الكلام.
6. مثال الواجهة «نص كيلو كنافة وعلبه بسبوسة» أمر متعدد الأصناف، والبارسر
   بيفهم صنف واحد — المثال بيعد بحاجة مش موجودة.

---

## 9) الأوفلاين والمزامنة

```mermaid
sequenceDiagram
  participant POS as POS (متصفح)
  participant LS as localStorage
  participant IDB as IndexedDB (مفتاح خاص)
  participant API as POST /api/sync
  participant SVC as syncOfflineSales
  participant DB as SQLite
  POS->>API: بيع أونلاين /api/sales
  alt الشبكة وقعت
    POS->>IDB: توقيع ECDSA P-256 + prevHash
    POS->>LS: حفظ في الطابور
    Note over POS,LS: لو التوقيع فشل: بيتحفظ من غير توقيع
  end
  POS->>API: عند رجوع النت: الطابور كله
  API->>SVC: sales[]
  loop كل فاتورة بالترتيب
    SVC->>DB: مفتاح جهاز مسجل لنفس المستخدم؟
    SVC->>SVC: تحقق توقيع + سلسلة hash + وقت منطقي
    SVC->>DB: createSale (خصم FEFO دلوقتي)
    SVC->>DB: تقدّم lastQueueHash
  end
  SVC-->>POS: نتيجة لكل فاتورة
  POS->>LS: شيل الناجح، سيب الفاشل
```

### ✅ متحقق منه

تصميم توقيع وسلسلة بجد: مفتاح خاص غير قابل للاستخراج لكل مستخدم، توقيع يشمل
السعر والخصم والدفعات (`offline.ts:5-24` و`pos.tsx:42-57`)، موافقة مدير مش
مقبولة أوفلاين (`services.ts:172`)، idempotency بيبلع إعادة الإرسال، ووقت
الفاتورة محصور ±(ساعة/30 يوم).

### ⚠️ ضعيف — وده أخطر جزء تشغيليًا

1. **فاتورة مسمومة بتقفل الطابور كله:** لو فاتورة فشلت (مخزون خلص عند
   المزامنة مثلًا)، `lastQueueHash` ما بيتقدمش، فكل اللي بعدها هيفشل
   بـ«السلسلة مقطوعة» للأبد. مفيش dead-letter ولا إصلاح ولا تخطي بمراجعة.
2. **فشل التوقيع بيتحفظ برضه:** `.catch(() => sale)` (`pos.tsx:219`) —
   فاتورة من غير توقيع هتترفض عند المزامنة حتمًا، والواجهة قالت «اتحفظت».
3. **خصم المدير بيتلوث في الطابور:** لو النت وقع بعد أخذ token الخصم،
   الفاتورة بتتخزن وفيها `discountToken` نصيًا في localStorage، والمزامنة
   بتتجاهله وترفض الخصم فوق الحد — فاتورة مسمومة تانية.
4. **السعر الموقع مش سعر صحيح:** التوقيع يثبت إن الجهاز قال السعر، مش إن
   السعر هو سعر الكتالوج. أي حد معاه جلسة كاشير يقدر يوقّع سعر قرش واحد
   من الكونسول. مفيش حد انحراف عن سعر حالي/تاريخي.
5. **مسار المكررة بيقدّم السلسلة من غير تحقق:** لو الفاتورة موجودة، التوقيع
   والسلسلة ما بيتحققوش، و`lastQueueHash` بيتكتب من قيمة العميل
   (`services.ts:176-180`).
6. الطابور plaintext في localStorage على جهاز مشترك، ومفيش تشفير ولا قفل
   بPIN، ومفيش PWA فالصفحة لازم تفضل مفتوحة. المخزون بيُخصم وقت المزامنة
   مش وقت البيع، فبيع أوفلاين ممكن يفشل بعد ما الزبون مشي بالبضاعة.
7. تسجيل مفتاح جهاز: أي مستخدم مسجل، عدد لا نهائي، من غير تدقيق ولا شاشة
   إلغاء/مراجعة أجهزة.

---

## 10) المحاسبة وETA

```mermaid
flowchart LR
  Sale["بيع/مرتجع"] --> J["postJournal<br/>balanced؟ وإلا رفض"]
  Cake["عربون/تسليم/إلغاء"] --> J
  Prod["إنتاج"] --> J
  Waste["هالك/فرق تحويل/تسوية نقص"] --> J
  Purch["شراء/دفع مورد"] --> J
  Exp["مصروف"] --> J
  J --> JE[("JournalEntry + Lines<br/>حسابات نصية ثابتة")]
  JE --> Trial["ميزان مراجعة<br/>groupBy account"]
  ETA["إعدادات ETA<br/>taxId/branch/activity/cert"] --> Status["etaStatus<br/>غير مهيأة / جاهزة للاختبار"]
  Status -.->|"مفيش إرسال"| Nowhere["لا API ولا ختم ولا UUID"]
```

### ✅ متحقق منه

قيود متوازنة إجباريًا (`services.ts:9`) من أحداث حقيقية، عربون التزام مش إيراد،
مرتجع بقيد عكسي مع هالك غير المرجع للمخزون، وETA **صريحة**: الحالة عمرها ما
بتبقى «متصلة» في الكود (`accounting.ts:25-32`) والواجهة بتقول غير مهيأة.

### ⚠️ ضعيف

1. **تسوية الزيادة من غير قيد:** `adjustJournal` الموجب موجود في الدومين بس
   الخدمة بتناديه للنقص بس (`services.ts:548`). مخزون بيزيد في الدفتر
   التشغيلي ومش في GL. ادعاء research/26 إن «التسوية لها قيد» مش صحيح للنص
   الموجب.
2. **تكلفة التحويل بتروح «موردين»:** عمالة وتغليف ومصروفات إنتاج بتتقيّد دائن
   `٢٠١٠ موردون` (`accounting.ts` productionJournal) — مستحقات موردين وهمية
   بتكبر، ودفع المورد محكوم بالمشتريات فمش هيعرف يصفيها.
3. كل حاجة كاش افتراضيًا: مصروف، عربون، باقي تورتة، رد إلغاء. وبنك المورد
   بيروح حساب «بنك/محفظة» بتاع الفيزا.
4. مفيش: ضريبة قيمة مضافة فعليًا (حساب VAT معرّف ومش مستخدم)، أرصدة افتتاحية
   حقيقية (قيود البذرة تجميعية موسومة)، إقفال فترة، قيد عكسي/تصحيح، دليل
   حسابات كبيانات، تقارير فترة بتاريخ، أو تصدير محاسبي. ميزان المراجعة
   «متوازن» لأنه مجموع قيود متوازنة — مش دليل إن GL بيطابق المخزون/الدرج.
5. ETA: شهادة رقمية مجرد toggle بيعلّمه المستخدم بنفسه. لا تسجيل POS، لا
   أكواد أصناف، لا توقيع، لا طابور إرسال. الوضع الحالي صادق في التسمية
   وده يحسب له — بس أي كلام عن «جاهزية ETA» بره «غير مهيأة» يبقى ادعاء.

---

## 11) البيانات — Prisma وSQLite وادعاء Postgres

```mermaid
flowchart TD
  subgraph Org["تنظيم وهوية"]
    Branch["Branch"] --> User["User"]
    User --> Session["Session"]
    User --> AuditEvent["AuditEvent"]
    User --> DeviceKey["DeviceKey — userId من غير FK"]
    User --> StepUpGrant["StepUpGrant — من غير FK"]
    RateLimit["RateLimit"]
    Setting["Setting"]
  end
  subgraph Catalog["كتالوج ووصفات"]
    Category["Category"] --> Product["Product"]
    Product --> Recipe["Recipe — واحد لكل صنف"]
    Recipe --> RecipeLine["RecipeLine"]
    Ingredient["Ingredient"] --> RecipeLine
  end
  subgraph Stock["مخزون"]
    InventoryBatch["InventoryBatch<br/>صنف أو خامة أو ولا حاجة"]
    StockMovement["StockMovement — append-only بالاتفاق"]
    ProductionBatch["ProductionBatch"]
    Transfer["Transfer + Lines"]
  end
  subgraph Sales["بيع وورديات"]
    Shift["Shift"] --> Sale["Sale"]
    Sale --> SaleLine["SaleLine"]
    Sale --> SalePayment["SalePayment"]
    Sale --> SaleReturn["SaleReturn + Lines"]
    HeldInvoice["HeldInvoice — cart JSON"]
    CakeOrder["CakeOrder"]
    Expense["Expense"]
  end
  subgraph Money["فلوس ورسائل"]
    Supplier["Supplier"] --> Purchase["Purchase + Lines<br/>من غير branchId"]
    Supplier --> SupplierPayment["SupplierPayment"]
    JournalEntry["JournalEntry"] --> JournalLine["JournalLine"]
    WorkMessage["WorkMessage<br/>منشئ/مسؤول من غير FK"]
  end
```

الـ34 موديل: Branch, User, Session, AuditEvent, Category, Product, Ingredient,
Recipe, RecipeLine, ProductionBatch, InventoryBatch, StockMovement, Transfer,
TransferLine, CakeOrder, Shift, Sale, SalePayment, SaleReturn, SaleReturnLine,
HeldInvoice, SaleLine, Expense, Supplier, SupplierPayment, Purchase,
PurchaseLine, Setting, JournalEntry, JournalLine, RateLimit, DeviceKey,
StepUpGrant, WorkMessage.

### ✅ متحقق منه

فلوس قرش صحيح وكميات milli في كل حتة — قرار سليم ومتسق. مفاتيح فريدة على
الأكواد وidempotency والجلسات. دفتر حركة مخزون بسطر لكل خصم/إضافة. سلسلة
تدقيق hash بـseq فريد.

### ⚠️ ضعيف

- **مفيش CHECK constraints خالص:** كميات/فلوس سالبة، حالة غريبة،
  `InventoryBatch` بصنف وخامة معًا أو من غير الاتنين، سطر قيد مدين ودائن معًا —
  كلها ممكنة على مستوى القاعدة، والحماية كود تطبيق بس.
- **FK ناقصة** في حقول فاعل كتير: DeviceKey/StepUpGrant/WorkMessage/
  HeldInvoice/SaleReturn.branchId/SupplierPayment.createdById/JournalEntry
  وغيرها — يتامى ممكنين ومسح مستخدم مش محكوم.
- `Int` في Postgres = 32-bit: سقف ~21.4 مليون جنيه للخانة الواحدة. بيع واحد
  مش هيوصله، بس مجاميع/قيود تجميعية ممكن. في SQLite الـInt أوسع، فالاختبار
  الحالي ما بيكشفش ده.
- أكواد `count()+1` (`services.ts:23-24`) و`seq` التدقيق `last+1`
  (`audit.ts:15-16`): آمنين عمليًا تحت كاتب SQLite واحد، وسباق حقيقي على
  Postgres متعدد الكتاب — تعارض unique وفشل عمليات مشروعة.
- مفيش `updatedAt`/version لمعظم الكيانات — مفيش optimistic locking،
  والتعديلات المتزامنة last-write-wins في أماكن زي حالة التورتة/المعلقة.

### ادعاء «Postgres مركزي جاهز» — الحكم: **مش جاهز، ومش قريب من drop-in**

| الادعاء | الواقع في الكود |
|---|---|
| deploy/README: «Postgres 17 مركزي، ٤ مواقع حقيقة واحدة» | compose نفسه بيقول العكس بصراحة: خادم واحد SQLite (`deploy/docker-compose.yml:1-3`) |
| «غيّر provider وadapter وmigrate deploy» | مفيش migrations أصلًا؛ و`@prisma/adapter-pg` مش في dependencies |
| «الكود جاهز للفرعين في الاستعلامات» (research/32) | الـraw SQL بيستخدم `?` placeholders (`queries.ts:184-193`) — Postgres في Prisma بيحتاج `$1`؛ الفرع ده عمره ما اشتغل |
| نفس المخطط يتنقل | `db.ts` مربوط بـbetter-sqlite3 وPRAGMA WAL؛ البذرة والاختبارات وbackup مربوطين بـSQLite |
| تعدد كتاب | nextCode + audit seq + فحوص read-then-write (دفع مورد، فتح وردية، مرتجع) سباقات على Postgres |

SQLite نفسه مش عيب: لخادم واحد في محل أو VPS صغير بـWAL وsynchronous=FULL
(`db.ts:28-36`) هو اختيار محترم. العيب إن **الوثائق بتتكلم بلغتين** — README
وdeploy/README بيبيعوا مركزي، وcompose بيقول الحقيقة. قبل العميل ما يسمع
أي وعد تعدد فروع، لازم مشروع Postgres حقيقي: migrations، adapter، إصلاح
raw SQL، تسلسل أكواد/تدقيق آمن، واختبارات تكامل على Postgres نفسها.

---

## 12) الأمان وRBAC

```mermaid
sequenceDiagram
  participant U as مستخدم
  participant A as loginAction
  participant DB as SQLite
  U->>A: كود + PIN
  A->>DB: rate limit؟ (كود+IP وكود لوحده)
  A->>A: scrypt verify (وهمي لو مش موجود)
  alt غلط
    A->>DB: تسجيل فشل — 5 = قفل 10 دقايق
  else صح
    A->>DB: جلسة tokenHash + كوكي httpOnly Lax
    A->>DB: حدث تدقيق auth.login
  end
  Note over U,DB: كل أكشن: جلسة ← بوابة PIN مؤقت ← assertCan ← assertBranch
  Note over U,DB: عمليات حساسة: PIN ← step-up token مرة واحدة 5 دقايق
```

مصفوفة الصلاحيات (`core.ts:19-29`): OWNER الكل، ADMIN كل التشغيل والإدارة
(ما عدا إنشاء/إيقاف مالك ومدير)، FACTORY إنتاج/تحويل/هالك/تسوية/شراء/مصروف/
تقديم تورتة، CASHIER بيع/تورت/وردية/تحويل طلب واستلام/هالك/مصروف/خصم محدود/
مرتجع/تعليق. 23 صلاحية معرفة.

### ✅ متحقق منه

scrypt بملح لكل مستخدم + timingSafeEqual، جلسات DB قابلة للإلغاء وبتتلغي مع
تغيير/تصفير PIN وإيقاف المستخدم، rate limit ثابت في القاعدة، PIN ضعيف مرفوض
ومالك/مدير 6+، PIN مكرر بين المستخدمين مرفوض، step-up token مرة واحدة مربوط
بالمستخدم والعملية، هيدرز أمان كاملة (CSP/frame/nosniff/HSTS/COOP/Permissions)
في `next.config.ts:4-14`، و`.dockerignore` بيمنع القاعدة والأسرار من الصورة.

### 🔴 P0 — ثغرات فلوس مؤكدة من قراءة الكود

1. **سعر البيع يتلعب فيه أونلاين:** `/api/sales` بيمرر جسم الطلب خام
   لـ`createSale` (`api/sales/route.ts:20-26`)، و`createSale` لو لقى
   `offline:true` بياخد `unitPricePiasters` من العميل بدل سعر الكتالوج
   (`services.ts:94-98`). أي كاشير مسجل يقدر يبيع أي صنف بقرش واحد من غير
   توقيع جهاز ولا خصم مدير. الإصلاح: الخادم يفرض `offline:false` في مسار
   الأونلاين، والسعر الأوفلاين يتحقق منه بحد انحراف/تاريخ أسعار.
2. **تأكيد PIN اختياري فعليًا:** الإنتاج واعتماد التحويل وتقديم التورتة
   بيتحققوا من step-up **بس لو التوكن اتبعت** (`actions.ts:115,122,141` —
   `if (stepUpToken !== undefined)`). نداء الأكشن من غير توكن = تنفيذ من غير
   PIN. الصوت بيبعت توكن، بس الحماية مش موجودة على الباب نفسه.

### ⚠️ باقي المخاطر الأمنية مرتبة

- **بذرة بأرقام معروفة ضعيفة** لكل الأدوار (`prisma/seed.ts:53-60`، ومكررة في
  سكربتات QA) + `ALMALEKA_DEMO_MODE` بيلغي بوابة تغيير الرقم. فيه حارس
  إنتاج (`auth.ts:82-85`) بس لو البذرة اتزرعت في إنتاج من غير demo mode،
  أول واحد يدخل بالرقم المعروف يبقى المالك ويغيّره. مفيش bootstrap إنتاج
  منفصل عن بذرة الديمو.
- **موافقة الخصم مش مربوطة بحاجة:** token المدير مش مربوط بفاتورة/مبلغ/فرع،
  صالح 5 دقايق لأي خصم لحد 50%، وبيتحرق قبل تحقق البيع فالبيع الفاشل بيضيّعه.
  و`discountById` بيتسجل الكاشير مش المدير الموافق — مين وافق مجهول في السجل.
  أي PIN مدير/مالك بيقبل، من غير تعريف مين.
- **step-up مش مربوط بالكيان:** توكن «transfer-approve» يعتمد أي تحويل،
  وتوكن إنتاج أي وصفة بأي عدد.
- **قفل حساب كخدمة تعطيل:** حد الفشل على الكود لوحده يعني أي حد يقفل حساب
  المالك 10 دقايق بـ5 محاولات. و`x-forwarded-for` موثوق من غير بروكسي معروف.
- **PIN فريد عالميًا = أوراكل وكلفة:** إنشاء/تغيير/تصفير بيجرب الرقم ضد كل
  المستخدمين بـscrypt لكل واحد — تسريب «الرقم مستخدم» وبطء بيزيد مع الفريق.
- جلسة 12 ساعة من غير idle timeout ولا قائمة أجهزة/جلسات للإلغاء الانتقائي،
  ولا 2FA (قرار منتج موثق، بس يتقال).
- **XSS في طباعة الإيصال:** `document.write` باسم صنف/فرع من غير escape
  (`pos.tsx:234`) — اسم صنف خبيث من مدير يتنفذ في نافذة الطباعة بنفس الأصل.
  وCSP فيها `unsafe-inline` للسكريبت والستايل.
- سلسلة التدقيق hash من غير توقيع خارجي: اللي يقدر يكتب القاعدة يقدر يعيد
  بناء السلسلة كلها. ومفيش شاشة تحقق/تصدير للسلسلة أصلًا — `verifyAuditChain`
  مستخدمة في الاختبارات بس.
- اختبار الأمان بيكتب في قاعدة التطوير الحقيقية (`security.test.ts` rate
  limit على `db` الافتراضية) — تلوث بيانات وسبب إن التدقيق ده ما شغّلش tests.

---

## 13) الأجهزة

```mermaid
flowchart LR
  Scale["ميزان Web Serial<br/>connectSerialScale"] -->|"قراءة في شاشة المحاسبة بس"| AccUI["عرض وزن"]
  Scale -.->|"مش مربوط"| POSW["وزن في الكاشير — يدوي"]
  Printer["طابعة Web USB"] -->|"requestDevice بس"| Test["«اتعرفت» — من غير طباعة"]
  Drawer["درج ESC/POS"] -->|"بايتات بتتحسب وتترمي"| Void["void escposReceipt"]
  Barcode["باركود HID"] --> POSB["wedge inline في pos.tsx<br/>مطابقة بكود الصنف"]
  BrowserPrint["طباعة متصفح HTML"] --> Receipt["إيصال 80مم فعلي"]
```

الحكم: الباركود وطباعة المتصفح شغالين فعلًا. الميزان بيقرأ في شاشة المحاسبة
بس ومش واصل لوزن الكاشير، وزر «اختبر الطباعة» بيختار جهاز USB وخلاص، وزر
الدرج بيعد البايتات، وأمر ESC/POS في POS بيتحسب ويترمي (`pos.tsx:249`).
`BarcodeWedge` و`drawerKick` كود ميت. التسمية في الواجهة «جاهزة على التوصيل»
أقرب للصدق من «شغالة»، بس أزرار الاختبار بتدي إحساس إنجاز أكبر من الحقيقة.
مفيش إعدادات أجهزة محفوظة — `DEFAULT_DEVICES` ثابتة وحالة enabled وهمية.

---

## 14) النشر والنسخ الاحتياطي

```mermaid
flowchart TD
  subgraph Now["الموجود فعلًا"]
    Docker["Dockerfile node:22-alpine<br/>build ثم نسخ التطبيق كله"]
    Compose["compose: خادم واحد<br/>SQLite على volume<br/>127.0.0.1:3000"]
    Push["prisma db push عند كل إقلاع"]
    Backup["backup.sh — تشفير إجباري<br/>sqlite3 .backup + openssl"]
  end
  subgraph Missing["المش موجود"]
    Mig["migrations + rollback"]
    Sched["جدولة نسخ + نسخة بره الخادم"]
    Restore["سكربت/اختبار استرجاع"]
    TLS["Caddy/Nginx + شهادة في الحزمة"]
    Health["healthcheck + لوجز + تنبيه"]
    CI["CI / lint / typecheck gate"]
  end
  Docker --> Compose --> Push
  Backup -.->|"بيقرأ prisma/dev.db<br/>مش ملف الـvolume"| WrongDB["نسخة من قاعدة غلط في نشر compose"]
```

### الحكم

- compose صادق ومقيد على localhost — بداية كويسة. بس `db push` عند كل إقلاع
  من غير migrations ولا نسخة قبل الترحيل = تغيير schema ممكن يمسح/يكسر
  بيانات إنتاج من غير طريق رجوع.
- **`backup.sh` بياخد نسخة من `prisma/dev.db` دايمًا** (سطر 7) بينما compose
  بيحط القاعدة في `/data/almaleka.db` — النسخة الاحتياطية في النشر الحقيقي
  هتبقى من ملف تاني أو فاضية. فرع `pg_dump` موجود شكليًا وغير مختبر.
- مفيش جدولة، ولا رفع خارجي، ولا استرجاع مكتوب/مختبَر، ولا احتفاظ غير حذف
  أقدم من 30 يوم محليًا. نسخ `app/backups/*.db` الحالية 3 نسخ يدوية غير مشفرة
  من قاعدة الديمو.
- الصورة بتشتغل root، وبتشيل التطبيق كله بما فيه سكربتات QA اللي فيها بيانات
  دخول الديمو، ومفيش healthcheck. مفيش CI ولا lint script في `package.json`.

---

## 15) i18n — عربي أساسي وإنجليزي كامل شكليًا

```mermaid
flowchart LR
  AR["واجهة عربية RTL مكتوبة في الكود"] --> Provider["I18nProvider"]
  Provider -->|"locale=en"| Dict["قاموس عبارات ~1,459 مدخل<br/>أطول عبارة أولًا regex واحد"]
  Dict --> DOM["MutationObserver على body كله<br/>استبدال نصوص وattributes"]
  Provider --> Format["format.ts — أرقام/وحدات<br/>متغير global"]
  Provider --> Dir["lang/dir + عنوان + loader"]
  Data["بيانات مستخدم: أسماء/رسائل/أصناف"] -.->|"بتتترجم لو طابقت قاموس"| DOM
```

- اللي شغال: تبديل RTL/LTR وأرقام ووحدات وصوت إنجليزي بأوامر مترجمة لقواعد
  عربي. تغطية القاموس واسعة فعلًا.
- اللي خطر: ترجمة DOM بعد الرندر ضد نموذج React — أي نص بيانات يطابق عبارة
  قاموس بيتبدل (اسم زبون/رسالة شغل)، و`data-no-i18n` مستخدم 5 مرات بس.
  قيم الـinputs مش بتتترجم، ورسائل الخادم بتتترجم بالصدفة لو في القاموس.
  كل mutation في الصفحة بتشغّل مسح ترجمة. ده حل عرض ناجح، مش بنية i18n
  قابلة للصيانة — وأي شاشة جديدة هتحتاج صيد عبارات يدويًا في القاموس.
- تواريخ/أسماء أيام جاية من الخادم بالعربي وبتتترجم بالقاموس، فالإنجليزي
  معتمد على اكتمال القاموس مش على locale حقيقي في مصدر البيانات.

---

## 16) تقييم الحداثة بصراحة

| البعد | الحكم |
|---|---|
| إصدارات | حديثة فعلًا: Next 16، React 19، TypeScript 5.9، Tailwind 4، Prisma 7، Vitest 4 |
| اعتماديات | 9 إنتاج بس — سطح توريد صغير، نقطة قوة. overrides غريبة (`effect`/`mysql2`) من غير شرح |
| معمارية | مونوليث snapshot — بسيط ومفهوم، بس قراءة عملاقة لكل تفاعل ومفيش حدود API |
| تحقق مدخلات | يدوي متوزع، مفيش schema validation — وده مصدر P0-1 |
| حالة عميل | useState + router.refresh — مفيش cache/query layer، كل أكشن = snapshot كامل |
| أوفلاين | توقيع وسلسلة متقدمين، بس من غير PWA وطابور مسموم بيقفل الكل |
| صوت | قواعد محلية سريعة + Web Speech سحابي — مش AI، ومش لازم يكون |
| OR | EWMA كلاسيكي صادق بـbacktest — مناسب للحجم، مش تعلم آلي ولا يدعي |
| أمان | أساس قوي (scrypt/جلسات/هيدرز/step-up) وثغرتين تنفيذ P0 |
| بيانات | SQLite WAL اختيار سليم لخادم واحد؛ Postgres ادعاء غير منفذ |
| جودة | 60 اختبار مكتوب + 33 سكربت QA بصري، بس مفيش CI ولا lint ولا e2e في بوابة |
| رصد | مفيش لوجز منظمة/مقاييس/تتبع أخطاء/health — العمى التشغيلي كامل |
| قابلية توسع | فرع/خادم واحد: تمام. 4 مواقع متزامنة: محتاج مشروع نقل حقيقي |

الخلاصة: **تقنية حديثة، معمارية محافظة، تنفيذ متفاوت.** مش «أحدث حاجة في كل
طبقة» ومش محتاج يكون — محتاج يقفل ثغرات الفلوس ويصدق في حدود النشر.

---

## 17) المخاطر مرتبة

### P0 — قبل أي فلوس حقيقية

| # | الخطر | الدليل |
|---|---|---|
| P0-1 | بيع بسعر العميل عبر `offline:true` في API الأونلاين + سعر أوفلاين موقع بلا حد | `api/sales/route.ts:20-26`، `services.ts:94-98` |
| P0-2 | step-up PIN اختياري عند حذف التوكن (إنتاج/اعتماد تحويل/تورتة) | `actions.ts:115,122,141` |
| P0-3 | بذرة ديمو بأرقام معروفة + demo mode يلغي بوابة PIN؛ مفيش bootstrap إنتاج | `prisma/seed.ts:53-60`، `core.ts:47-50` |
| P0-4 | نسخة احتياطية من ملف غلط في نشر compose + db push بلا migrations/استرجاع | `scripts/backup.sh:7`، `deploy/docker-compose.yml:10` |

### P1 — قبل تعدد فروع / اعتماد يومي

| # | الخطر |
|---|---|
| P1-1 | تسريبات Snapshot متبقية (إيراد مصنع، ADMIN نص-مقيد، قائمة مستخدمين) — §3 |
| P1-2 | طابور أوفلاين مسموم بيقفل المزامنة كلها + فاتورة بلا توقيع بتتحفظ كأنها سليمة — §9 |
| P1-3 | بيع/مرتجع من غير وردية + ورديات متداخلة تعدّ مرتين + مصروف بلا فرع — §6 |
| P1-4 | تسوية موجبة بلا قيد + عمالة إنتاج في مستحقات موردين + كاش افتراضي لكل قبض — §10 |
| P1-5 | سقوف Snapshot صامتة تخفي تورت/رسائل/تحويلات جديدة — §3 |
| P1-6 | Postgres غير منفذ رغم ادعاءات README/deploy — §11 |
| P1-7 | موافقة خصم/step-up غير مربوطة بكيان/مبلغ وموافق مجهول في السجل — §12 |
| P1-8 | مفيش طريق تصحيح: خامة/وصفة/صنف/شراء/مصروف/قيد — §6 |

### P2 — جودة وثقة

اعتماد صوتي أعمى وناتج إنتاج مخترع ووضع زبون ناقص (§8)؛ أجهزة اختبار وهمي
(§13)؛ i18n بيعدل بيانات مستخدم (§15)؛ XSS إيصال + CSP unsafe-inline (§12)؛
قفل حساب تعطيلي وPIN أوراكل (§12)؛ أداء snapshot (~150 استعلام/refresh)؛
سباقات count/seq عند أي تعدد كتاب (§11)؛ توقيت خادم غير مضبوط على القاهرة (§3).

### P3 — ناقص منتج

PWA وتثبيت كاشير، realtime/إشعارات، تقارير بتاريخ وتصدير، بحث خادم وpagination،
إدارة أجهزة/جلسات، تحقق سلسلة تدقيق من الواجهة، CRM/ولاء/توصيل، رواتب وحضور،
VAT وETA فعلي، نسخ مجدول خارجي واسترجاع مختبر، CI ومراقبة.

---

## 18) قائمة الإصلاح بالأولوية

### قبل البايلوت بفلوس حقيقية

1. اقفل P0-1: الخادم يفرض `offline:false` أونلاين، ويرفض/يحد انحراف سعر
   الأوفلاين عن سعر معروف وقت البيع، مع اختبار هجومي.
2. اقفل P0-2: step-up إجباري في الأكشن نفسه (مش اختياري بالحذف)، ومربوط
   بالكيان والمبلغ.
3. Bootstrap إنتاج منفصل: مالك أول برقم قوي يختاره، بذرة ديمو ما تشتغلش
   على قاعدة إنتاج، وشيل بيانات دخول QA من الصورة.
4. صلّح backup يقرأ `DATABASE_URL` الفعلي، واعمل استرجاع مختبر على بيئة
   نضيفة، وجدولة + نسخة بره الخادم.
5. اربط البيع والمرتجع بوردية مفتوحة، وامنع تداخل ورديات الفرع أو اعزل
   حساب كل وردية بمستخدمها، وامنع مصروف كاشير بلا فرع.
6. قيد تسوية الزيادة + حساب تحويل إنتاج منفصل عن موردين + طريقة قبض تورتة.

### قبل تعدد الفروع

7. مشروع Postgres حقيقي أو قرار SQLite خادم واحد مكتوب بصراحة في كل وثيقة:
   migrations، adapter، إصلاح raw SQL، أكواد/تدقيق آمنين للتزامن، اختبارات
   على Postgres.
8. Snapshot مقسم حسب الشاشة/الدور أو استعلامات مخصصة + pagination وفلتر
   حالة قبل الـtake، وضبط TZ القاهرة في النشر.
9. طابور أوفلاين: dead-letter ومراجعة بشرية، رفض حفظ غير الموقع، وPWA.
10. CRUD تصحيحي: خامات، نسخ وصفات، تعطيل، إلغاء/عكس بقيود، إدارة أجهزة
    وجلسات.

### بعدها

11. صوت: قراءة راجعة بالتفاصيل، ناتج فعلي يسأل عنه، وضع زبون يشمل المبيعات
    والدرج، وإفصاح تعرف سحابي.
12. أجهزة: ميزان في POS، طباعة/درج فعليين أو حذف أزرار الاختبار الوهمية.
13. i18n بمفاتيح ترجمة حقيقية تدريجيًا، وCI + lint + اختبار أمان معزول
    القاعدة + لوجز/health.

---

## 19) ما يستحق يتحافظ عليه

عشان الصورة ما تبقاش سودا: قلب النظام ده معمول بضمير — خصم FEFO مشروط،
transactions بتجمع حركة وقيد وتدقيق، idempotency، حدود خصم، مرتجع محكوم،
عربون التزام، OR بيقول «مش عارف» لما البيانات قليلة، ETA بتقول «غير مهيأة»،
وcompose بيقول «خادم واحد بصراحة». المشاكل اللي فوق أغلبها **فجوات تنفيذ
وحدود ادعاء**، مش غياب أساس. اقفل الـP0 وصدّق الوثائق مع الكود، ويبقى عندك
بايلوت فرع واحد محترم فعلًا.
