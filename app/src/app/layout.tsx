import type { Metadata, Viewport } from "next";
import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/ibm-plex-sans-arabic/500.css";
import "@fontsource/ibm-plex-sans-arabic/600.css";
import "@fontsource/ibm-plex-sans-arabic/700.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans/700.css";
import "./fonts.css"; /* Thmanyah مضمّن base64 (OFL) — صفر dependency، pull لوحده يشتغل. */
import "./globals.css";
import { cookies } from "next/headers";
import { I18nProvider } from "@/lib/i18n";
import { setFormatLocale } from "@/lib/format";
import { APP_BUILD } from "@/lib/version";

/* شفاء الكاش القديم (يونس 2026-12-31، كمبيوتره 127.0.0.1 بعد التاب):
 * نسخ قديمة كانت بتخزّن ملفات JS في المتصفح سنة immutable، فالمتصفح
 * فضل يشغّل كود عميل قديم (من غير زرار ملء الشاشة) على HTML جديد =
 * hydration mismatch و«مفيش حاجة اتغيرت» مهما عمل pull، ومسح كاش جهاز
 * واحد ما بيصلّحش باقي الأجهزة/الأصول. السكربت ده جوه HTML السيرفر
 * نفسه (مش ملف متخزن): لو المتصفح زار نسخة أقدم، بيجيب ملفات الكود
 * الحالية من الشبكة غصب عن الكاش (cache:"reload" بيحدّث نسخة الكاش)،
 * يمسح Cache Storage ويلغي service workers، ويعيد التحميل مرة واحدة
 * بس لكل نسخة. بروفايل نضيف: بيختم النسخة ويمشي من غير أي إعادة. */
const HEAL_STALE_BUILD = `(function(){try{var th=localStorage.getItem("almaleka-theme");if(th==="dark"||th==="light"){document.documentElement.dataset.theme=th;document.cookie="almaleka-theme="+th+";path=/;max-age=31536000;samesite=lax";}
var V=${JSON.stringify(APP_BUILD)};
var b=localStorage.getItem("almaleka-build");
var prior=b||localStorage.getItem("almaleka-locale")||localStorage.getItem("almaleka-theme")||localStorage.getItem("almaleka-login-code");
if(b===V)return;
localStorage.setItem("almaleka-build",V);
if(!prior||sessionStorage.getItem("almaleka-healed-"+V))return;
sessionStorage.setItem("almaleka-healed-"+V,"1");
var bust=fetch(location.href,{cache:"no-store",credentials:"same-origin"})
.then(function(r){return r.text()})
.then(function(html){
var urls={},m,re=/\\/_next\\/static\\/[^"'\\\\\\s]+\\.(?:js|css)/g;
while((m=re.exec(html)))urls[m[0]]=1;
return Promise.allSettled(Object.keys(urls).map(function(u){
return fetch(u,{cache:"reload",credentials:"same-origin"});}));
}).catch(function(){});
var purge=Promise.allSettled([
(window.caches?caches.keys().then(function(ks){
return Promise.all(ks.map(function(k){return caches.delete(k)}))}):Promise.resolve()),
(navigator.serviceWorker?navigator.serviceWorker.getRegistrations().then(function(rs){
return Promise.all(rs.map(function(r){return r.unregister()}))}):Promise.resolve())
]);
Promise.allSettled([bust,purge]).then(function(){location.reload()});
}catch(e){}})();`;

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
  themeColor: "#8B1A2F",
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // اللغة من الكوكي على السيرفر: أول رسم يطلع بنفس لغة العميل —
  // مفيش قلبة اتجاه ولا أرقام عربية بتتفلش قبل الإنجليزي.
  const jar = await cookies();
  const locale = jar.get("almaleka-locale")?.value === "en" ? "en" : "ar";
  // الثيم من الكوكي على السيرفر: أول رسم غامق لو اختاره قبل كده — صفر وميض.
  const theme = jar.get("almaleka-theme")?.value === "dark" ? "dark" : "light";
  setFormatLocale(locale);
  return (
    <html lang={locale} dir={locale === "en" ? "ltr" : "rtl"} data-theme={theme} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: HEAL_STALE_BUILD }} /></head>
      <body>
        <I18nProvider initialLocale={locale}>{children}</I18nProvider>
      </body>
    </html>
  );
}
