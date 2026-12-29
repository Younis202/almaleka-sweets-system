// يتحقق إن مخطط Postgres توأم SQLite بالحرف (provider بس مختلف).
import { readFileSync } from "node:fs";
const a = readFileSync("prisma/schema.prisma", "utf8");
const b = readFileSync("prisma/schema.postgres.prisma", "utf8");
const twin = a.replace('provider = "sqlite"', 'provider = "postgresql"')
  .replace('output   = "../src/generated/prisma"', 'output   = "../src/generated/prisma-pg"');
if (twin !== b) {
  console.error("schema.postgres.prisma مش توأم schema.prisma — حدّثه"); process.exit(1);
}
console.log("schema twin ok");
