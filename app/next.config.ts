import type { NextConfig } from "next";
// React/Turbopack need eval() in development only (call-stack reconstruction,
// HMR). Production CSP stays strict — no unsafe-eval ships to the client.
const dev = process.env.NODE_ENV !== "production";
// HSTS only behind real HTTPS: on an http LAN pilot it would pin browsers to
// https:// and lock the shop out. Set ALMALEKA_HTTPS=1 at the TLS proxy.
const https = process.env.ALMALEKA_HTTPS === "1";
const scriptSrc = dev ? "'self' 'unsafe-inline' 'unsafe-eval'" : "'self' 'unsafe-inline'";
const connectSrc = dev ? "'self' ws: wss:" : "'self'";
const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/_next/static/:path*", headers: [
        { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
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
