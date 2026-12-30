import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const appDir = path.resolve(__dirname, "../../..");

// Regression (Younis tablet, 2026-12-30): VS Code devtunnel rewrites Origin
// to localhost:3123 while x-forwarded-host stays the tunnel host. Next
// compares ORIGIN host against allowedOrigins, so allowing only the tunnel
// host never matched and login died with Invalid Server Actions request.
describe("devtunnel origin + hydration regressions", () => {
  it("dev allowedOrigins include the rewritten localhost origin", () => {
    const cfg = readFileSync(path.join(appDir, "next.config.ts"), "utf8");
    expect(cfg).toContain('"localhost:3123"');
    expect(cfg).toContain('"127.0.0.1:3123"');
    expect(cfg).toContain("dev ?");
  });
  it("fullscreen button never conditionally disappears (hydration)", () => {
    const src = readFileSync(path.join(appDir, "src/components/fullscreen.tsx"), "utf8");
    expect(src).not.toContain("return null");
    expect(src).not.toContain("setStandalone");
  });
});
