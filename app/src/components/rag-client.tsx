"use client";
/** عميل «اسأل السيستم» — السؤال بيروح لخادم المحل نفسه ويرجع بإجابة
 *  ومصادرها. مفيش خدمة خارجية، ولو الشبكة واقعة بنقول كده بصراحة
 *  بدل ما نخترع إجابة. */
import type { RagCitation, RagResult } from "@/lib/domain/rag";

export type AskResponse = RagResult & { corpusSize?: number };

export async function askRag(q: string, locale: "ar" | "en",
  customerPresent = false): Promise<AskResponse | null> {
  try {
    const res = await fetch("/api/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ q, locale, customerPresent }),
      // خادم واقف ما يعلّقش الصوت على busy للأبد — مهلة وصدق بعدها
      signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
        ? AbortSignal.timeout(20000) : undefined,
    });
    const data = await res.json().catch(() => null) as
      (AskResponse & { ok?: boolean }) | null;
    if (!res.ok || !data?.ok) return null;
    return data;
  } catch {
    return null; // أوفلاين: اللي بينادي بيقع على إجابته المحلية أو يقول الحقيقة
  }
}

/** هل السؤال ده شغل RAG (وصفة/خامة/عميل/تدقيق/ازاي) ولا موضوع
 *  الصوت والبسيط بيجاوبوه أصلًا من الـsnapshot؟ */
export function looksLikeRagQuestion(q: string): boolean {
  return /وصف|مكونات|مقادير|خام|مورد|عميل|زبون|تدقيق|سجل التعديل|ازاي|إزاي|كيف|طريقة|مساعدة|مرتب|راتب|توصيل|نقاط|ولاء|عربون|recipe|ingredient|supplier|customer|audit|how do|how does|how to|salary|payroll|delivery|loyalty|deposit/i
    .test(q);
}

/** مصادر الإجابة حبوب صغيرة تحتها — نفس هوية الحبوب في السيستم،
 *  على الغامق (بطل البسيط) أو الفاتح (لوح الصوت). */
export function RagCitations({ citations, dark, locale = "ar" }: {
  citations: RagCitation[]; dark?: boolean; locale?: "ar" | "en";
}) {
  if (!citations.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 mt-4"
      aria-label={locale === "en" ? "Answer sources" : "مصادر الإجابة"}>
      {citations.map((c) => (
        <span key={`${c.kind}:${c.id}`}
          className={`inline-flex items-center gap-2 rounded-[10px] px-4 py-2 text-base font-semibold leading-snug ${dark
            ? "bg-white/12 text-white/85"
            : "bg-panel text-grey"}`}>
          <span className={dark ? "text-white font-bold" : "text-accent font-bold"}>
            [{locale === "en" ? c.n : c.n.toLocaleString("ar-EG")}]
          </span>
          <span data-no-i18n>{c.label}</span>
          <span className={dark ? "text-white/70" : "text-faint"}>· {c.detail}</span>
        </span>
      ))}
    </div>
  );
}
