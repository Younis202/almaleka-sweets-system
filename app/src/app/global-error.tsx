"use client";
/** عطل الـroot layout نفسه: صفحة بهوية الملكة وخطوطها المضمّنة
 *  (Inter للإنجليزي وPlex Arabic للعربي) بدل صفحة Next الافتراضية. */
import { useEffect, useState } from "react";
import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/ibm-plex-sans-arabic/700.css";
import "./fonts-en.css";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [en, setEn] = useState(false);
  useEffect(() => {
    setEn(localStorage.getItem("almaleka-locale") === "en");
    console.error(error);
  }, [error]);
  return (
    <html lang={en ? "en" : "ar"} dir={en ? "ltr" : "rtl"}>
      <body style={{
        margin: 0, minHeight: "100dvh", display: "grid", placeItems: "center",
        background: "#F3F4F6", color: "#1A1A1A",
        fontFamily: en
          ? '"Inter Variable","IBM Plex Sans Arabic",system-ui,sans-serif'
          : '"IBM Plex Sans Arabic","Inter Variable",system-ui,sans-serif',
      }}>
        <main style={{ padding: 32, maxWidth: 560 }}>
          <p style={{ color: "#8B1A2F", fontWeight: 800, fontSize: 20, margin: "0 0 12px", letterSpacing: en ? "-.02em" : 0 }}>
            {en ? "Almaleka Sweets" : "حلواني الملكة"}
          </p>
          <h1 style={{ fontSize: 32, lineHeight: 1.3, margin: "0 0 12px", letterSpacing: en ? "-.02em" : 0 }}>
            {en ? "Something broke while loading" : "حصلت مشكلة في تحميل الشاشة"}
          </h1>
          <p style={{ color: "#4B5563", fontSize: 16, lineHeight: 1.6, margin: "0 0 24px" }}>
            {en ? "Your saved work is safe. Try again." : "شغلك المتسجل محفوظ. جرّب تاني."}
          </p>
          <button onClick={reset} style={{
            minHeight: 52, padding: "12px 28px", border: 0, borderRadius: 8,
            background: "#8B1A2F", color: "#FFFFFF", fontSize: 16, fontWeight: 700,
            fontFamily: "inherit", cursor: "pointer",
          }}>
            {en ? "Reload the screen" : "حمّل الشاشة تاني"}
          </button>
        </main>
      </body>
    </html>
  );
}
