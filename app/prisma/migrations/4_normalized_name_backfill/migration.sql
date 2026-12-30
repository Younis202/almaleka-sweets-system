-- تعبئة normalizedName للصفوف القديمة بتطبيع عربي قريب من normalizeName
-- (NFKC وضغط المسافات الدقيق بيكمله backfill وقت التشغيل في dbReady).
-- تعارض (اسمان بيطبعوا لنفس القيمة): أول صف بس ياخدها والباقي يفضل
-- فاضي للمراجعة — الهجرة ما بتقعش ولا بتكتب فوق قيمة موجودة.
-- التطبيع على مرحلتين عشان عمق replace المتداخل ما يوقعش محلل SQLite.

WITH stage1 AS (
  SELECT "id" AS nid, replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace("name",'إ','ا'),'أ','ا'),'آ','ا'),'ى','ي'),'ة','ه'),'ؤ','و'),'ئ','ي'),char(1611),''),char(1612),''),char(1613),''),char(1614),''),char(1615),''),char(1616),''),char(1617),''),char(1618),'') AS n1 FROM "Branch" WHERE "normalizedName" IS NULL
), norm AS (
  SELECT nid, lower(trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(n1,char(1619),''),char(1620),''),char(1621),''),char(1622),''),char(1623),''),char(1624),''),char(1625),''),char(1626),''),char(1627),''),char(1628),''),char(1629),''),char(1630),''),char(1631),''),char(1648),''),char(1600),''))) AS n FROM stage1
)
UPDATE "Branch" SET "normalizedName" = (SELECT n FROM norm WHERE norm.nid = "Branch"."id")
WHERE "normalizedName" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Branch" t2
                  WHERE t2."normalizedName" = (SELECT n FROM norm WHERE norm.nid = "Branch"."id"))
  AND "id" = (SELECT MIN(norm2.nid) FROM norm norm2
              WHERE norm2.n = (SELECT n FROM norm WHERE norm.nid = "Branch"."id"));

WITH stage1 AS (
  SELECT "id" AS nid, replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace("name",'إ','ا'),'أ','ا'),'آ','ا'),'ى','ي'),'ة','ه'),'ؤ','و'),'ئ','ي'),char(1611),''),char(1612),''),char(1613),''),char(1614),''),char(1615),''),char(1616),''),char(1617),''),char(1618),'') AS n1 FROM "User" WHERE "normalizedName" IS NULL
), norm AS (
  SELECT nid, lower(trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(n1,char(1619),''),char(1620),''),char(1621),''),char(1622),''),char(1623),''),char(1624),''),char(1625),''),char(1626),''),char(1627),''),char(1628),''),char(1629),''),char(1630),''),char(1631),''),char(1648),''),char(1600),''))) AS n FROM stage1
)
UPDATE "User" SET "normalizedName" = (SELECT n FROM norm WHERE norm.nid = "User"."id")
WHERE "normalizedName" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "User" t2
                  WHERE t2."normalizedName" = (SELECT n FROM norm WHERE norm.nid = "User"."id"))
  AND "id" = (SELECT MIN(norm2.nid) FROM norm norm2
              WHERE norm2.n = (SELECT n FROM norm WHERE norm.nid = "User"."id"));

WITH stage1 AS (
  SELECT "id" AS nid, replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace("name",'إ','ا'),'أ','ا'),'آ','ا'),'ى','ي'),'ة','ه'),'ؤ','و'),'ئ','ي'),char(1611),''),char(1612),''),char(1613),''),char(1614),''),char(1615),''),char(1616),''),char(1617),''),char(1618),'') AS n1 FROM "Product" WHERE "normalizedName" IS NULL
), norm AS (
  SELECT nid, lower(trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(n1,char(1619),''),char(1620),''),char(1621),''),char(1622),''),char(1623),''),char(1624),''),char(1625),''),char(1626),''),char(1627),''),char(1628),''),char(1629),''),char(1630),''),char(1631),''),char(1648),''),char(1600),''))) AS n FROM stage1
)
UPDATE "Product" SET "normalizedName" = (SELECT n FROM norm WHERE norm.nid = "Product"."id")
WHERE "normalizedName" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Product" t2
                  WHERE t2."normalizedName" = (SELECT n FROM norm WHERE norm.nid = "Product"."id"))
  AND "id" = (SELECT MIN(norm2.nid) FROM norm norm2
              WHERE norm2.n = (SELECT n FROM norm WHERE norm.nid = "Product"."id"));

WITH stage1 AS (
  SELECT "id" AS nid, replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace("name",'إ','ا'),'أ','ا'),'آ','ا'),'ى','ي'),'ة','ه'),'ؤ','و'),'ئ','ي'),char(1611),''),char(1612),''),char(1613),''),char(1614),''),char(1615),''),char(1616),''),char(1617),''),char(1618),'') AS n1 FROM "Ingredient" WHERE "normalizedName" IS NULL
), norm AS (
  SELECT nid, lower(trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(n1,char(1619),''),char(1620),''),char(1621),''),char(1622),''),char(1623),''),char(1624),''),char(1625),''),char(1626),''),char(1627),''),char(1628),''),char(1629),''),char(1630),''),char(1631),''),char(1648),''),char(1600),''))) AS n FROM stage1
)
UPDATE "Ingredient" SET "normalizedName" = (SELECT n FROM norm WHERE norm.nid = "Ingredient"."id")
WHERE "normalizedName" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Ingredient" t2
                  WHERE t2."normalizedName" = (SELECT n FROM norm WHERE norm.nid = "Ingredient"."id"))
  AND "id" = (SELECT MIN(norm2.nid) FROM norm norm2
              WHERE norm2.n = (SELECT n FROM norm WHERE norm.nid = "Ingredient"."id"));

WITH stage1 AS (
  SELECT "id" AS nid, replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace("name",'إ','ا'),'أ','ا'),'آ','ا'),'ى','ي'),'ة','ه'),'ؤ','و'),'ئ','ي'),char(1611),''),char(1612),''),char(1613),''),char(1614),''),char(1615),''),char(1616),''),char(1617),''),char(1618),'') AS n1 FROM "Supplier" WHERE "normalizedName" IS NULL
), norm AS (
  SELECT nid, lower(trim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(n1,char(1619),''),char(1620),''),char(1621),''),char(1622),''),char(1623),''),char(1624),''),char(1625),''),char(1626),''),char(1627),''),char(1628),''),char(1629),''),char(1630),''),char(1631),''),char(1648),''),char(1600),''))) AS n FROM stage1
)
UPDATE "Supplier" SET "normalizedName" = (SELECT n FROM norm WHERE norm.nid = "Supplier"."id")
WHERE "normalizedName" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Supplier" t2
                  WHERE t2."normalizedName" = (SELECT n FROM norm WHERE norm.nid = "Supplier"."id"))
  AND "id" = (SELECT MIN(norm2.nid) FROM norm norm2
              WHERE norm2.n = (SELECT n FROM norm WHERE norm.nid = "Supplier"."id"));
