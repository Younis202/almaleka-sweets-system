import type { Metadata, Viewport } from "next";
import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/ibm-plex-sans-arabic/500.css";
import "@fontsource/ibm-plex-sans-arabic/600.css";
import "@fontsource/ibm-plex-sans-arabic/700.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans/700.css";
import "./globals.css";
import { cookies } from "next/headers";
import { I18nProvider } from "@/lib/i18n";
import { setFormatLocale } from "@/lib/format";

export const metadata: Metadata = {
  title: "الملكة — نظام الحلويات",
  description: "نظام تشغيل حلواني الملكة: فروع، إنتاج، كاشير، طلبات تورت",
  applicationName: "الملكة",
  appleWebApp: { capable: true, title: "الملكة", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "rgb(100 31 49)",
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // اللغة من الكوكي على السيرفر: أول رسم يطلع بنفس لغة العميل —
  // مفيش قلبة اتجاه ولا أرقام عربية بتتفلش قبل الإنجليزي.
  const locale = (await cookies()).get("almaleka-locale")?.value === "en" ? "en" : "ar";
  setFormatLocale(locale);
  return (
    <html lang={locale} dir={locale === "en" ? "ltr" : "rtl"}>
      <body><I18nProvider initialLocale={locale}>{children}</I18nProvider></body>
    </html>
  );
}
