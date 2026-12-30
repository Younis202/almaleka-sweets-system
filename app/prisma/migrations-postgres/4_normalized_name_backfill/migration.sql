-- تعبئة normalizedName للصفوف القديمة بتطبيع عربي قريب من normalizeName
-- (NFKC وضغط المسافات الدقيق بيكمله backfill وقت التشغيل في dbReady).
-- تعارض (اسمان بيطبعوا لنفس القيمة): أول صف بس ياخدها والباقي يفضل
-- فاضي للمراجعة — الهجرة ما بتقعش ولا بتكتب فوق قيمة موجودة.

WITH norm AS (
  SELECT "id" AS nid, lower(trim(regexp_replace(translate("name",'إأآىةؤئ','ااايهوي'),'[\u064b-\u065f\u0670\u0640]','','g'))) AS n FROM "Branch" WHERE "normalizedName" IS NULL
)
UPDATE "Branch" SET "normalizedName" = norm.n
FROM norm
WHERE "Branch"."id" = norm.nid AND "Branch"."normalizedName" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Branch" t2 WHERE t2."normalizedName" = norm.n)
  AND "Branch"."id" = (SELECT MIN(norm2.nid) FROM norm norm2 WHERE norm2.n = norm.n);

WITH norm AS (
  SELECT "id" AS nid, lower(trim(regexp_replace(translate("name",'إأآىةؤئ','ااايهوي'),'[\u064b-\u065f\u0670\u0640]','','g'))) AS n FROM "User" WHERE "normalizedName" IS NULL
)
UPDATE "User" SET "normalizedName" = norm.n
FROM norm
WHERE "User"."id" = norm.nid AND "User"."normalizedName" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "User" t2 WHERE t2."normalizedName" = norm.n)
  AND "User"."id" = (SELECT MIN(norm2.nid) FROM norm norm2 WHERE norm2.n = norm.n);

WITH norm AS (
  SELECT "id" AS nid, lower(trim(regexp_replace(translate("name",'إأآىةؤئ','ااايهوي'),'[\u064b-\u065f\u0670\u0640]','','g'))) AS n FROM "Product" WHERE "normalizedName" IS NULL
)
UPDATE "Product" SET "normalizedName" = norm.n
FROM norm
WHERE "Product"."id" = norm.nid AND "Product"."normalizedName" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Product" t2 WHERE t2."normalizedName" = norm.n)
  AND "Product"."id" = (SELECT MIN(norm2.nid) FROM norm norm2 WHERE norm2.n = norm.n);

WITH norm AS (
  SELECT "id" AS nid, lower(trim(regexp_replace(translate("name",'إأآىةؤئ','ااايهوي'),'[\u064b-\u065f\u0670\u0640]','','g'))) AS n FROM "Ingredient" WHERE "normalizedName" IS NULL
)
UPDATE "Ingredient" SET "normalizedName" = norm.n
FROM norm
WHERE "Ingredient"."id" = norm.nid AND "Ingredient"."normalizedName" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Ingredient" t2 WHERE t2."normalizedName" = norm.n)
  AND "Ingredient"."id" = (SELECT MIN(norm2.nid) FROM norm norm2 WHERE norm2.n = norm.n);

WITH norm AS (
  SELECT "id" AS nid, lower(trim(regexp_replace(translate("name",'إأآىةؤئ','ااايهوي'),'[\u064b-\u065f\u0670\u0640]','','g'))) AS n FROM "Supplier" WHERE "normalizedName" IS NULL
)
UPDATE "Supplier" SET "normalizedName" = norm.n
FROM norm
WHERE "Supplier"."id" = norm.nid AND "Supplier"."normalizedName" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Supplier" t2 WHERE t2."normalizedName" = norm.n)
  AND "Supplier"."id" = (SELECT MIN(norm2.nid) FROM norm norm2 WHERE norm2.n = norm.n);
