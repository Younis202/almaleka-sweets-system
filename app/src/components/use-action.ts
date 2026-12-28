"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/app/actions";

export type Notify = (msg: string, isError?: boolean) => void;

/** تشغيل أكشن سيرفر: نجاح = رسالة + تحديث البيانات، فشل = رسالة الخطأ زي ما هي. */
export function useAction(notify: Notify) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<ActionResult>, onOk?: () => void) => {
    start(async () => {
      const r = await fn();
      if (r.ok) { if (r.message) notify(r.message); onOk?.(); router.refresh(); }
      else notify(r.error, true);
    });
  };
  return { pending, run, refresh: () => router.refresh() };
}
