import type { NextConfig } from "next";
// React/Turbopack need eval() in development only (call-stack reconstruction,
// HMR). Production CSP stays strict — no unsafe-eval ships to the client.
const dev = process.env.NODE_ENV !== "production";
// HSTS only behind real HTTPS: on an http LAN pilot it would pin browsers to
// https:// and lock the shop out. Set ALMALEKA_HTTPS=1 at the TLS proxy.
const https = process.env.ALMALEKA_HTTPS === "1";
const scriptSrc = dev ? "'self' 'unsafe-inline' 'unsafe-eval'" : "'self' 'unsafe-inline'";
const connectSrc = dev ? "'self' ws: wss:" : "'self'";
// Dev tunnels (VS Code port forwarding) serve the app from a different
// origin than localhost: Next rejects Server Actions / dev resources from
// unknown origins ("Invalid Server Actions request"). Allow tunnel origins
// in development only; production stays strict unless the operator lists
// real proxy origins in ALMALEKA_ALLOWED_ORIGINS (comma-separated hosts).
const extraOrigins = (process.env.ALMALEKA_ALLOWED_ORIGINS ?? "")
  .split(",").map((x) => x.trim()).filter(Boolean);
// Real VS Code devtunnel behavior (Younis, 2026-12-30): the tunnel rewrites
// the browser Origin to localhost:3123 while x-forwarded-host stays the
// tunnel host, so Next compares localhost:3123 vs *.devtunnels.ms and
// rejects unless the ORIGIN host (localhost:3123) is allowed. Allowing the
// tunnel host alone (round 66) therefore never matched. Dev only.
const tunnelOrigins = dev ? ["localhost:3123", "127.0.0.1:3123", "*.devtunnels.ms", "*.eun1.devtunnels.ms", "*.asse.devtunnels.ms", "*.uks1.devtunnels.ms", "*.use.devtunnels.ms", "*.usw2.devtunnels.ms"] : [];
const allowedOrigins = [...tunnelOrigins, ...extraOrigins];
const nextConfig: NextConfig = {
  poweredByHeader: false,
  ...(dev ? { allowedDevOrigins: allowedOrigins } : {}),
  experimental: { serverActions: { allowedOrigins } },
  async headers() {
    return [
      // Immutable year-long caching is production-only: dev chunk URLs are
      // stable, so immutable in dev pins tablets to OLD JS against NEW
      // server HTML — hydration mismatch + "nothing changed" (Younis,
      // 2026-12-31). Dev must always revalidate.
      { source: "/_next/static/:path*", headers: [
        { key: "Cache-Control", value: dev ? "no-store" : "public, max-age=31536000, immutable" },
      ]},
      { source: "/((?!_next/static/).*)", headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "Content-Security-Policy", value: `default-src 'self'; script-src ${scriptSrc}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src ${connectSrc}; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` },
        { key: "Permissions-Policy", value: "microphone=(self), usb=(self), serial=(self), camera=(), geolocation=(), payment=()" },
        ...(https ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        // Authenticated shop data must never sit in a shared/browser cache.
        { key: "Cache-Control", value: "no-store" },
      ]},
    ];
  },
};
export default nextConfig;
