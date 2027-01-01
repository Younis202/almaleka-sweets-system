import type { MetadataRoute } from "next";

/** PWA: installed on tablet/phone it opens fullscreen like an app —
 *  no browser address bar eating the screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "حلواني الملكة — نظام التشغيل",
    short_name: "الملكة",
    description: "نظام تشغيل حلواني الملكة: فروع، إنتاج، كاشير، طلبات تورت",
    lang: "ar",
    dir: "rtl",
    start_url: "/",
    scope: "/",
    display: "fullscreen",
    display_override: ["fullscreen", "standalone", "minimal-ui"],
    orientation: "any",
    background_color: "#8B1A2F",
    theme_color: "#8B1A2F",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
