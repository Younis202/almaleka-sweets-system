import { db, dbReady } from "./db";
import { createSummaryMessage, escalateStaleUrgent, cairoDateKeyNow } from "./services";

/** مجدول خادمي داخلي: ملخص صباحي/قفل + تصعيد عاجل، بـclaim ذري
 *  (summaryKey الفريد وescalatedAt) وcatch-up عند الإقلاع — فات
 *  معاده والسيرفر واقع يتعمل أول ما يقوم، من غير تكرار. */
const g = globalThis as unknown as { almalekaScheduler?: boolean };

async function tick() {
  try {
    await dbReady();
    const owner = await db.user.findFirst({
      where: { role: "OWNER", active: true },
      select: { id: true, role: true, branchId: true, name: true } });
    if (!owner) return;
    const actor = { id: owner.id, role: owner.role, branchId: owner.branchId };
    const settings = await db.setting.findMany({ where: { key: { in:
      ["ops.summaryHourCairo", "ops.closeHourCairo"] } } });
    const hourOf = (k: string, dflt: number) => {
      const v = Number(settings.find((s) => s.key === k)?.value);
      return Number.isFinite(v) && v >= 0 && v <= 23 ? v : dflt;
    };
    const cairoHour = Number(new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Cairo", hour: "2-digit", hourCycle: "h23" })
      .format(new Date()));
    if (cairoHour >= hourOf("ops.summaryHourCairo", 7))
      await createSummaryMessage(db, actor as never, { kind: "MORNING" })
        .catch(() => undefined);
    if (cairoHour >= hourOf("ops.closeHourCairo", 23)) {
      const shops = await db.branch.findMany({
        where: { kind: "SHOP", active: true }, select: { id: true } });
      for (const shop of shops)
        await createSummaryMessage(db, actor as never,
          { kind: "CLOSE", branchId: shop.id }).catch(() => undefined);
    }
    await escalateStaleUrgent(db, owner.id).catch(() => 0);
    void cairoDateKeyNow;
  } catch (e) {
    console.error("[almaleka] scheduler tick failed:", e);
  }
}

export function startScheduler() {
  if (g.almalekaScheduler) return; // HMR/إقلاع مكرر: interval واحد بس
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  g.almalekaScheduler = true;
  void tick(); // catch-up
  const t = setInterval(() => void tick(), 5 * 60_000);
  if (typeof t.unref === "function") t.unref();
}
