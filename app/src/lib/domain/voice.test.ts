import { describe, it, expect } from "vitest";
import {
  parseVoice, parseMasriNumber, customerSafe, roleCan,
  VOICE_EXAMPLES_BY_ROLE, type VoiceIntent,
} from "./voice";

const pos = (s: string) => { const v = parseVoice(s); expect(v.kind).toBe("pos-add"); return v as Extract<VoiceIntent, { kind: "pos-add" }>; };
const query = (s: string) => { const v = parseVoice(s); expect(v.kind).toBe("query"); return v as Extract<VoiceIntent, { kind: "query" }>; };

describe("masri + english numbers", () => {
  it("spoken compounds", () => {
    expect(parseMasriNumber("اتناشر ونص")).toBe(12.5);
    expect(parseMasriNumber("مية وخمسين")).toBe(150);
    expect(parseMasriNumber("خمس مية")).toBe(500);
    expect(parseMasriNumber("خمسمية")).toBe(500);
    expect(parseMasriNumber("عشرين ألف")).toBe(20000);
    expect(parseMasriNumber("ألفين")).toBe(2000);
    expect(parseMasriNumber("اتنين إلا ربع")).toBe(1.75);
    expect(parseMasriNumber("خمسة وعشرين")).toBe(25);
    expect(parseMasriNumber("٢٥٠")).toBe(250);
    expect(parseMasriNumber("two and a half")).toBe(2.5);
    expect(parseMasriNumber("five hundred")).toBe(500);
    expect(parseMasriNumber("كنافة")).toBeNull();
  });
});

describe("pos-add quantities", () => {
  it("weights and fractions", () => {
    expect(pos("ضيف نص كيلو كنافة بالقشطة").qtyMilli).toBe(500);
    expect(pos("ضيف كيلو ونص بسبوسة").qtyMilli).toBe(1500);
    expect(pos("ضيف كيلو إلا ربع بسبوسة").qtyMilli).toBe(750);
    expect(pos("ضيف ربع كيلو جلاش").qtyMilli).toBe(250);
    expect(pos("ضيف تلت كيلو هريسة").qtyMilli).toBe(333);
    expect(pos("ضيف ٢٥٠ جرام بقلاوة").qtyMilli).toBe(250);
    expect(pos("ضيف خمسمية جرام مشبك").qtyMilli).toBe(500);
    expect(pos("ضيف كيلوين بسبوسة").qtyMilli).toBe(2000);
    expect(pos("نص كيلو كنافة").qtyMilli).toBe(500); // اختصار كاشير
  });
  it("pieces, boxes, duals, english", () => {
    expect(pos("ضيف علبتين مشكل").qtyMilli).toBe(2000);
    expect(pos("ضيف تلات قطع جاتوه").qtyMilli).toBe(3000);
    expect(pos("ضيف اتنين إكلير").qtyMilli).toBe(2000);
    expect(pos("add half a kilo kunafa").qtyMilli).toBe(500);
    expect(pos("add two boxes of dates").items[0].unit).toBe("box");
    expect(pos("add 250 grams baklava").qtyMilli).toBe(250);
  });
  it("multi-item in one breath", () => {
    const v = pos("ضيف نص كيلو كنافة وعلبة مشكل");
    expect(v.items).toHaveLength(2);
    expect(v.items[0].qtyMilli).toBe(500);
    expect(v.items[1].unit).toBe("box");
    expect(pos("add half a kilo kunafa and a mixed box").items).toHaveLength(2);
  });
  it("ambiguity is clarified, never guessed", () => {
    expect(parseVoice("ضيف").kind).toBe("clarify");
    expect(parseVoice("ضيف صفر كيلو كنافة").kind).toBe("clarify");
    const big = parseVoice("ضيف مية كيلو كنافة");
    expect(big.kind).toBe("clarify");
    if (big.kind === "clarify") expect(big.options[0]).toContain("جرام");
    expect(pos("ضيف مية كيلو كنافة متأكد").qtyMilli).toBe(100000);
    const bare = parseVoice("كنافة");
    expect(bare.kind).toBe("clarify");
    if (bare.kind === "clarify") expect(bare.options).toHaveLength(2);
  });
});

describe("queries", () => {
  it("heavy work questions, ar + en", () => {
    expect(query("بيعنا كام النهاردة").topic).toBe("sales");
    expect(query("بيعنا كام النهاردة والهامش كام؟").topic).toBe("margin");
    expect(query("الهالك كام؟").topic).toBe("waste");
    expect(query("إيه اللي قربت صلاحيته تخلص؟").topic).toBe("expiry");
    expect(query("الخامات اللي قربت تخلص إيه؟").topic).toBe("reorder");
    expect(query("أحسن فرع مين؟").topic).toBe("best-branch");
    expect(query("وصلنا للهدف فين؟").topic).toBe("target");
    expect(query("التحويلات المستنية فين؟").topic).toBe("transfers");
    expect(query("ننتج إيه بكرة؟").topic).toBe("forecast");
    expect(query("الدرج والوردية واقفين فين؟").topic).toBe("shift");
    expect(query("الرسايل المفتوحة إيه؟").topic).toBe("messages");
    expect(query("طلبات التورت اللي تسليمها النهاردة إيه؟").topic).toBe("cakes");
    expect(query("how much did we sell today").topic).toBe("sales");
    expect(query("what is the waste today").topic).toBe("waste");
    expect(query("which cakes are due today").topic).toBe("cakes");
  });
  it("stock and price carry the product", () => {
    expect(query("باقي الكنافة كام في الفرع؟").productQuery).toContain("كنافه");
    expect(query("بكام كيلو البسبوسة؟").topic).toBe("price");
    expect(query("how much basbousa is left").topic).toBe("stock");
  });
});

describe("pin-gated actions", () => {
  it("production parses batches and product cleanly", () => {
    const v = parseVoice("انتج تلات تشغيلات بسبوسة");
    expect(v.kind).toBe("production");
    if (v.kind === "production") { expect(v.batches).toBe(3); expect(v.productQuery).toBe("بسبوسه"); expect(v.needsPin).toBe(true); }
    const en = parseVoice("produce three batches of basbousa");
    if (en.kind === "production") expect(en.batches).toBe(3); else expect.unreachable();
    expect(parseVoice("انتج").kind).toBe("clarify");
    expect(parseVoice("انتج خمسين تشغيلة بسبوسة").kind).toBe("clarify");
  });
  it("transfer and cake keep their target hint", () => {
    const t = parseVoice("اعتمد تحويل المطافي");
    expect(t.kind).toBe("transfer-approve");
    if (t.kind === "transfer-approve") { expect(t.needsPin).toBe(true); expect(t.branchQuery).toContain("المطافي"); }
    expect(parseVoice("approve the pending transfer").kind).toBe("transfer-approve");
    const c = parseVoice("جهز تورتة أحمد");
    expect(c.kind).toBe("cake-advance");
    if (c.kind === "cake-advance") expect(c.nameQuery).toContain("احمد");
    // سؤال عن التورت مش أمر تقديم
    expect(parseVoice("التورت اللي للتحضير كام؟").kind).toBe("query");
  });
});

describe("control + follow-ups", () => {
  it("cancel / undo / repeat / confirm / customer mode", () => {
    const act = (s: string) => { const v = parseVoice(s); return v.kind === "control" ? v.action : v.kind; };
    expect(act("إلغاء")).toBe("cancel");
    expect(act("بلاش")).toBe("cancel");
    expect(act("cancel")).toBe("cancel");
    expect(act("تراجع")).toBe("undo");
    expect(act("قول تاني")).toBe("repeat");
    expect(act("أيوه")).toBe("confirm");
    expect(act("في زبون واقف")).toBe("customer-on");
    expect(act("الزبون مشي")).toBe("customer-off");
    expect(act("بتعمل إيه؟")).toBe("help");
  });
  it("context: same again and change quantity", () => {
    const last = pos("ضيف نص كيلو كنافة");
    const again = parseVoice("زود واحد كمان", { lastIntent: last });
    expect(again.kind).toBe("pos-add");
    const changed = parseVoice("خليه ربع كيلو", { lastIntent: last });
    expect(changed.kind).toBe("pos-add");
    if (changed.kind === "pos-add") expect(changed.qtyMilli).toBe(250);
    expect(parseVoice("زود واحد كمان").kind).not.toBe("pos-add"); // من غير سياق ما يخترعش
  });
});

describe("navigation, roles, customer safety", () => {
  it("screens ar + en, bare or with verb", () => {
    const nav = (s: string) => { const v = parseVoice(s); return v.kind === "navigate" ? v.screen : v.kind; };
    expect(nav("افتح الكاشير")).toBe("pos");
    expect(nav("وديني المخزون")).toBe("inventory");
    expect(nav("open settings")).toBe("settings");
    expect(nav("الكاشير")).toBe("pos");
  });
  it("role scoping", () => {
    expect(roleCan("FACTORY", pos("ضيف نص كيلو كنافة"))).toBe(false);
    expect(roleCan("FACTORY", parseVoice("انتج تشغيلة بسبوسة"))).toBe(true);
    expect(roleCan("FACTORY", query("بيعنا كام"))).toBe(false);
    expect(roleCan("CASHIER", parseVoice("انتج تشغيلة بسبوسة"))).toBe(false);
    expect(roleCan("CASHIER", parseVoice("اعتمد التحويل"))).toBe(false);
    expect(roleCan("CASHIER", query("الهامش كام"))).toBe(false);
    expect(roleCan("CASHIER", query("بيعنا كام"))).toBe(true);
    expect(roleCan("OWNER", parseVoice("اعتمد التحويل"))).toBe(true);
    expect(roleCan("ADMIN", query("أحسن فرع مين"))).toBe(true);
  });
  it("customer present: only price/stock/expiry spoken", () => {
    for (const t of ["margin", "waste", "forecast", "sales", "messages", "cakes", "best-branch", "target", "reorder", "transfers", "discount", "returns", "briefing", "decisions"])
      expect(customerSafe(t)).toBe(false);
    // الوردية مفتوحة/مقفولة والمعلقات عدد بس — من غير رقم درج ولا أسماء
    for (const t of ["stock", "expiry", "price", "shift", "held"]) expect(customerSafe(t)).toBe(true);
  });
  it("unknown guides, empty is safe", () => {
    expect(parseVoice("الجو حلو النهاردة أوي").kind).toBe("unknown");
    expect(parseVoice("").kind).toBe("unknown");
  });
  it("owner heavy questions: decisions, briefing, expenses, weakest, yesterday, suppliers", () => {
    const topic = (q: string) => { const v = parseVoice(q); return v.kind === "query" ? v.topic : v.kind; };
    expect(topic("إيه اللي مستني قراري؟")).toBe("decisions");
    expect(topic("كلمني عن النهاردة")).toBe("briefing");
    expect(topic("مصروفات الشهر كام؟")).toBe("expenses");
    expect(topic("مين أضعف فرع؟")).toBe("weakest-branch");
    expect(topic("بيعنا امبارح كام؟")).toBe("yesterday");
    expect(topic("علينا كام للموردين؟")).toBe("suppliers");
    expect(topic("what needs my decision?")).toBe("decisions");
    expect(topic("give me today's briefing")).toBe("briefing");
    // أرقام الإدارة ما تتسمعش بره الإدارة؛ المصنع والكاشير لكل واحد ملخصه وقراراته هو
    for (const q of ["إيه اللي مستني قراري؟", "كلمني عن النهاردة"]) {
      expect(roleCan("CASHIER", parseVoice(q))).toBe(true);
      expect(roleCan("OWNER", parseVoice(q))).toBe(true);
    }
    expect(roleCan("CASHIER", parseVoice("مصروفات الشهر كام؟"))).toBe(false);
    expect(roleCan("OWNER", parseVoice("مصروفات الشهر كام؟"))).toBe(true);
    expect(roleCan("FACTORY", parseVoice("إيه اللي مستني قراري؟"))).toBe(true);
    expect(roleCan("FACTORY", parseVoice("كلمني عن النهاردة"))).toBe(true);
    expect(roleCan("FACTORY", parseVoice("مصروفات الشهر كام؟"))).toBe(false);
  });
  it("manager heavy work: unclosed shifts, transfers, send message (بكرة inside must not hijack)", () => {
    const topic = (q: string) => { const v = parseVoice(q); return v.kind === "query" ? v.topic : v.kind; };
    expect(topic("مين ما قفلش ورديته؟")).toBe("shift");
    expect(topic("الورديات المفتوحة إيه؟")).toBe("shift");
    expect(topic("who has not closed their shift?")).toBe("shift");
    expect(topic("التحويلات المستنية فين؟")).toBe("transfers");
    const msg = parseVoice("ابعت رسالة للكل إن فيه اجتماع بكرة");
    expect(msg.kind).toBe("message-send");
    if (msg.kind === "message-send") { expect(msg.scope).toBe("all"); expect(msg.text).toContain("اجتماع بكرة"); }
    const branch = parseVoice("ابعت رسالة لفرع ميدان المطافي إن الكنافة قربت تخلص");
    expect(branch.kind).toBe("message-send");
    if (branch.kind === "message-send") expect(branch.scope).toBe("branch");
    expect(parseVoice("ابعت رسالة للكل").kind).toBe("clarify");
    expect(roleCan("ADMIN", msg)).toBe(true);
  });
  it("factory heavy work: branch needs, transfer create, message text not hijacked by branch name", () => {
    const topic = (q: string) => { const v = parseVoice(q); return v.kind === "query" ? v.topic : v.kind; };
    expect(topic("الفروع ناقصها إيه؟")).toBe("branch-needs");
    expect(topic("what do the branches need?")).toBe("branch-needs");
    expect(roleCan("FACTORY", parseVoice("الفروع ناقصها إيه؟"))).toBe(true);
    const tr = parseVoice("حوّل خمسة كيلو بسبوسة لفرع ميدان المطافي");
    expect(tr.kind).toBe("transfer-create");
    if (tr.kind === "transfer-create") {
      expect(tr.qtyMilli).toBe(5000);
      expect(tr.branchQuery).toContain("ميدان المطافي");
    }
    expect(parseVoice("transfer five kilos of basbousa to the Fire Station branch").kind).toBe("transfer-create");
    // من غير كمية ما يخترعش رقم — يسأل
    expect(parseVoice("حوّل بسبوسة لفرع ميدان المطافي").kind).toBe("clarify");
    // «إن» جوه اسم الفرع (ميدان) ما تخطفش نص الرسالة
    const msg = parseVoice("ابعت رسالة لفرع ميدان المطافي إن الكنافة هتوصل بعد ساعة");
    expect(msg.kind).toBe("message-send");
    if (msg.kind === "message-send") expect(msg.text).toBe("الكنافة هتوصل بعد ساعة");
  });
  it("cashier heavy work: multi-item, held, discount, returns, transfer request/receive, waste, cake deliver", () => {
    const multi = pos("ضيف نص كيلو كنافة وربع كيلو بسبوسة وتلات قطع جاتوه شوكولاتة");
    expect(multi.items).toHaveLength(3);
    expect(multi.items.map((i) => i.qtyMilli)).toEqual([500, 250, 3000]);
    const topic = (q: string) => { const v = parseVoice(q); return v.kind === "query" ? v.topic : v.kind; };
    expect(topic("المعلقات إيه؟")).toBe("held");
    expect(topic("what held invoices do I have?")).toBe("held");
    expect(topic("حد الخصم بتاعي كام؟")).toBe("discount");
    expect(topic("المرتجعات النهاردة كام؟")).toBe("returns");
    expect(topic("ورديتي مفتوحة؟")).toBe("shift");
    expect(topic("عندنا كنافة؟")).toBe("stock");
    expect(topic("إيه اللي مستني تصرفي؟")).toBe("decisions");
    expect(topic("هدف فرعنا وصلنا لفين؟")).toBe("target");
    expect(topic("how much did we sell yesterday?")).toBe("yesterday");
    expect(parseVoice("علّق الفاتورة").kind).toBe("pos-hold");
    expect(parseVoice("رجع المعلقة").kind).toBe("pos-recall");
    expect(parseVoice("شيل الكنافة من الفاتورة").kind).toBe("pos-remove");
    const disc = parseVoice("اعمل خصم خمسة في المية");
    expect(disc.kind).toBe("pos-discount");
    if (disc.kind === "pos-discount") expect(disc.pct).toBe(5);
    const req = parseVoice("اطلب خمسة كيلو بسبوسة من المصنع");
    expect(req.kind).toBe("transfer-create");
    if (req.kind === "transfer-create") expect(req.qtyMilli).toBe(5000);
    expect(parseVoice("request five kilos of basbousa from the factory").kind).toBe("transfer-create");
    expect(parseVoice("اطلب تحويل بسبوسة").kind).toBe("clarify"); // من غير كمية ما يخترعش
    expect(parseVoice("استلمت التحويل").kind).toBe("transfer-receive");
    const waste = parseVoice("سجّل هالك نص كيلو كنافة عشان صلاحيتها خلصت");
    expect(waste.kind).toBe("waste-record");
    if (waste.kind === "waste-record") { expect(waste.qtyMilli).toBe(500); expect(waste.reason).toContain("صلاحيتها"); }
    expect(parseVoice("سجل هالك نص كيلو كنافة").kind).toBe("clarify"); // سبب لازم
    expect(parseVoice("record waste half a kilo kunafa because it expired").kind).toBe("waste-record");
    const deliver = parseVoice("سلم تورتة أم يوسف");
    expect(deliver.kind).toBe("cake-deliver");
    if (deliver.kind === "cake-deliver") expect(deliver.nameQuery).toContain("يوسف");
    expect(parseVoice("deliver the ready cake").kind).toBe("cake-deliver");
    // سؤال التسليم مش أمر تسليم، وتجهيز المصنع لسه تقديم
    expect(parseVoice("طلبات التورت اللي تسليمها النهاردة إيه؟").kind).toBe("query");
    expect(parseVoice("جهز تورتة أم يوسف").kind).toBe("cake-advance");
    // قفل الوردية عدّ أعمى باللمس — الصوت يودّي للشاشة
    const close = parseVoice("اقفل الوردية");
    expect(close.kind).toBe("navigate");
    if (close.kind === "navigate") expect(close.screen).toBe("shifts");
    for (const q of ["المعلقات إيه؟", "علّق الفاتورة", "اطلب خمسة كيلو بسبوسة من المصنع", "استلمت التحويل", "سلم تورتة أم يوسف", "هدف فرعنا وصلنا لفين؟", "بيعنا امبارح كام؟"])
      expect(roleCan("CASHIER", parseVoice(q)), q).toBe(true);
    expect(roleCan("FACTORY", parseVoice("سلم تورتة أم يوسف"))).toBe(false);
    expect(roleCan("FACTORY", parseVoice("علّق الفاتورة"))).toBe(false);
    expect(roleCan("CASHIER", parseVoice("الهامش كام؟"))).toBe(false);
  });
  it("every role example parses to a real intent in both languages", () => {
    for (const [role, examples] of Object.entries(VOICE_EXAMPLES_BY_ROLE)) {
      for (const e of examples) {
        expect(parseVoice(e.command).kind, `${role}: ${e.command}`).not.toBe("unknown");
        expect(parseVoice(e.commandEn).kind, `${role}: ${e.commandEn}`).not.toBe("unknown");
        expect(roleCan(role, parseVoice(e.command)), `${role}: ${e.command}`).toBe(true);
      }
    }
  });
});

describe("إصلاحات مثبتة: تمن/مركّب/نفي/كمية كبيرة/دور مجهول", () => {
  it("تمن كيلو ثُمن، وتمن الصنف سعر", () => {
    expect(pos("ضيف تمن كيلو كنافة").qtyMilli).toBe(125);
    expect(query("تمن الكنافة كام").topic).toBe("price");
    expect(query("سعر تمن كيلو الكنافة كام").productQuery).toContain("كنافه");
  });
  it("كميات مركبة ما تتكسرش على و", () => {
    expect(pos("ضيف خمسة وعشرين كيلو كنافة").qtyMilli).toBe(25000);
    expect(pos("ضيف مية وخمسين جرام كنافة").qtyMilli).toBe(150);
    expect(pos("ضيف اتنين كيلو ونص كنافة").qtyMilli).toBe(2500);
    expect(pos("ضيف واحد ونص كيلو كنافة").qtyMilli).toBe(1500);
    expect(pos("ضيف كيلو ونص ونص كنافة").qtyMilli).toBe(2000);
    const multi = pos("ضيف نص كيلو كنافة وربع كيلو بسبوسة");
    expect(multi.items).toHaveLength(2);
  });
  it("عدد جوه اسم الصنف يفضل في الاسم", () => {
    expect(pos("ضيف نص كيلو بسبوسة خمس نجوم").productQuery).toContain("خمس نجوم");
  });
  it("نفي صريح ما يتنفذش", () => {
    for (const q of ["ما تضيفش كنافة", "لا تضيف كنافة", "مش عايز كنافة"])
      expect(parseVoice(q).kind, q).toBe("control");
  });
  it("حارس كمية كبيرة في التحويل والهالك، ومن غير بديل جرام للقطع", () => {
    expect(parseVoice("حوّل مية كيلو بسبوسة لفرع المطافي").kind).toBe("clarify");
    expect(parseVoice("سجل هالك مية كيلو كنافة عشان تلف").kind).toBe("clarify");
    const pieces = parseVoice("ضيف خمسين قطعة جاتوه");
    expect(pieces.kind).toBe("clarify");
    if (pieces.kind === "clarify") expect(pieces.options.join(" ")).not.toContain("جرام");
    expect(parseVoice("حوّل مية كيلو بسبوسة لفرع المطافي متأكد").kind).toBe("transfer-create");
  });
  it("دور مجهول مرفوض افتراضيًا، وإعلان عام للإدارة بس", () => {
    expect(roleCan("GUEST", pos("ضيف نص كيلو كنافة"))).toBe(false);
    expect(roleCan("", parseVoice("افتح الكاشير"))).toBe(false);
    expect(roleCan("CASHIER", parseVoice("ابعت رسالة للكل إن فيه اجتماع بكرة"))).toBe(false);
    expect(roleCan("FACTORY", parseVoice("افتح الكاشير"))).toBe(false);
  });
  it("فعلي الإنتاج وفرع الهالك بيتلقطوا صراحة", () => {
    const prod = parseVoice("انتج تشغيلة بسبوسة فعلي ٤٨");
    expect(prod.kind).toBe("production");
    if (prod.kind === "production") { expect(prod.batches).toBe(1); expect(prod.actualQtyMilli).toBe(48000); }
    const waste = parseVoice("سجل هالك نص كيلو كنافة في فرع المطافي عشان تلف");
    expect(waste.kind).toBe("waste-record");
    if (waste.kind === "waste-record") expect(waste.branchQuery).toContain("المطافي");
  });
});

describe("إصلاحات أرقام الصوت: hundred/thousand وتكرار رقم+كلمة وفعلي بالكلمات", () => {
  it("one hundred/thousand مش 101/1001", () => {
    expect(parseMasriNumber("one hundred")).toBe(100);
    expect(parseMasriNumber("one thousand")).toBe(1000);
    expect(parseMasriNumber("one thousand five hundred")).toBe(1500);
    expect(parseMasriNumber("five hundred thousand")).toBe(500000);
    expect(parseMasriNumber("two hundred fifty")).toBe(250);
    expect(parseMasriNumber("مية ألف")).toBe(100000);
    expect(parseMasriNumber("خمس مية ألف")).toBe(500000);
  });
  it("رقم وكلمة نفس القيمة جنب بعض بيتحسبوا مرة", () => {
    expect(parseMasriNumber("5 خمسة")).toBe(5);
    expect(parseMasriNumber("خمسة 5")).toBe(5);
    expect(parseMasriNumber("100 مية")).toBe(100);
    expect(parseMasriNumber("مية 100")).toBe(100);
    expect(parseMasriNumber("5 خمس مية")).toBe(500);
  });
  it("فعلي الإنتاج بالكلمات ما يزوّدش التشغيلات ولا يلوث اسم الصنف", () => {
    const ar = parseVoice("انتج تشغيلتين بسبوسة فعلي تمانية وأربعين");
    expect(ar.kind).toBe("production");
    if (ar.kind === "production") {
      expect(ar.batches).toBe(2);
      expect(ar.actualQtyMilli).toBe(48000);
      expect(ar.productQuery).toContain("بسبوس");
      expect(ar.productQuery).not.toContain("تمانية");
    }
    const en = parseVoice("produce two batches of basbousa actual forty eight");
    expect(en.kind).toBe("production");
    if (en.kind === "production") {
      expect(en.batches).toBe(2);
      expect(en.actualQtyMilli).toBe(48000);
    }
    const hundred = parseVoice("انتج تشغيلة كنافة فعلي مية");
    expect(hundred.kind).toBe("production");
    if (hundred.kind === "production") {
      expect(hundred.batches).toBe(1);
      expect(hundred.actualQtyMilli).toBe(100000);
    }
  });
});

describe("صوت ١٠١: قرار وشراء وجرد ونفاد", () => {
  it("اعتماد القرار بـPIN وسيناريو", () => {
    const v = parseVoice("اعتمد قرار بكرة هامش");
    expect(v.kind).toBe("ops-action");
    if (v.kind === "ops-action") { expect(v.action).toBe("decision-approve"); expect(v.needsPin).toBe(true); expect(v.scenario).toBe("margin"); }
  });
  it("طلب شراء واستلامه بـPIN", () => {
    for (const [cmd, action] of [["اعمل طلب شراء", "purchase-order"], ["استلمت طلب شراء", "purchase-receive"]] as const) {
      const v = parseVoice(cmd);
      expect(v.kind).toBe("ops-action");
      if (v.kind === "ops-action") { expect(v.action).toBe(action); expect(v.needsPin).toBe(true); }
    }
  });
  it("نفاد بكمية صريحة وجرد أعمى", () => {
    const s = parseVoice("سجل نفاد كنافة ٢ كيلو");
    expect(s.kind).toBe("ops-action");
    if (s.kind === "ops-action") { expect(s.action).toBe("stockout"); expect(s.qtyMilli).toBe(2000); }
    const c = parseVoice("عديت البسبوسة ١٢ كيلو");
    expect(c.kind).toBe("ops-action");
    if (c.kind === "ops-action") { expect(c.action).toBe("count-line"); expect(c.qtyMilli).toBe(12000); }
    for (const cmd of ["ابدأ جرد", "اعتمد الجرد"]) {
      const v = parseVoice(cmd);
      expect(v.kind).toBe("ops-action");
      if (v.kind === "ops-action") expect(v.needsPin).toBe(true);
    }
  });
  it("أسئلة ٩٦-١٠٠", () => {
    for (const [cmd, topic] of [["قارن سيناريوهات بكرة", "scenarios"],
      ["الخطة المعتمدة وصلت لفين", "plan-status"], ["ندم الخطط", "regret"],
      ["طلبات التوصيل المفتوحة", "delivery"], ["حالة الفاتورة الإلكترونية", "eta"],
      ["فواتير أوفلاين ما اتزامنتش", "offline"]] as const) {
      const v = parseVoice(cmd);
      expect(v.kind).toBe("query");
      if (v.kind === "query") expect(v.topic).toBe(topic);
    }
  });
  it("تخفيض آخر يوم بسبب ومصروف بـPIN", () => {
    const m = parseVoice("تخفيض آخر يوم ٢٠٪ عشان الصلاحية");
    expect(m.kind).toBe("ops-action");
    if (m.kind === "ops-action") { expect(m.action).toBe("markdown"); expect(m.pct).toBe(20); }
    const e = parseVoice("سجل مصروف كهربا ٥٠٠");
    expect(e.kind).toBe("ops-action");
    if (e.kind === "ops-action") { expect(e.action).toBe("expense"); expect(e.amountPiasters).toBe(50000); expect(e.needsPin).toBe(true); }
  });
});
