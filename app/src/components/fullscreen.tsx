"use client";
/** ملء الشاشة / تثبيت كتطبيق: على التاب المتصفح بياكل الشاشة بشريط العنوان.
 *  الزر يطلب Fullscreen API، ولو التثبيت متاح يعرضه — المثبّت بيفتح
 *  fullscreen من الـmanifest من غير أي شريط متصفح. */
import { useEffect, useState } from "react";
import { Maximize, Minimize, Download } from "lucide-react";

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

export default function FullscreenButton({ rail = false }: { rail?: boolean }) {
  const [fs, setFs] = useState(false);
  const [install, setInstall] = useState<InstallPrompt | null>(null);

  useEffect(() => {
    const onFs = () => setFs(Boolean(document.fullscreenElement));
    const onPrompt = (e: Event) => { e.preventDefault(); setInstall(e as InstallPrompt); };
    document.addEventListener("fullscreenchange", onFs);
    window.addEventListener("beforeinstallprompt", onPrompt);
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).then((r) => r.update()).catch(() => {});
    return () => { document.removeEventListener("fullscreenchange", onFs); window.removeEventListener("beforeinstallprompt", onPrompt); };
  }, []);

  // Never conditionally disappear: server renders this button, so a client
  // tree without it (standalone detection) shifts siblings and breaks
  // hydration (Younis's tablet, 2026-12-30). In standalone it still works
  // as a fullscreen toggle.
  const cls = rail
    ? "w-[52px] h-[52px] sm:w-[58px] sm:h-[58px] xl:w-[58px] xl:h-[58px] rounded-[20px] grid place-items-center bg-panel2 text-grey hover:text-ink shrink-0"
    : "h-[54px] w-[54px] rounded-full grid place-items-center bg-panel text-grey ds-elev-card hover:text-ink shrink-0";
  const act = async () => {
    if (install && !fs) { await install.prompt(); const c = await install.userChoice; if (c.outcome === "accepted") setInstall(null); return; }
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen({ navigationUI: "hide" } as FullscreenOptions);
    } catch { /* متصفح رافض — التثبيت هو الحل الدائم */ }
  };
  const label = fs ? "اخرج من ملء الشاشة" : install ? "ثبّت الملكة كتطبيق" : "ملء الشاشة";
  return (
    <button type="button" onClick={act} title={label} aria-label={label} className={cls}>
      {fs ? <Minimize size={rail ? 29 : 24} /> : install ? <Download size={rail ? 29 : 24} /> : <Maximize size={rail ? 29 : 24} />}
    </button>
  );
}
