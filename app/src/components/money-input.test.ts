import { describe, expect, it } from "vitest";
import {
  bpsOf, intOk, milliOf, moneyOk, moneyOkOrEmpty, piastersOf, pinDigits, qtyOk,
} from "./money-input";

describe("money inputs never round or flip silently", () => {
  it("accepts clean money in both digit sets", () => {
    expect(moneyOk("10")).toBe(true);
    expect(moneyOk("10.5")).toBe(true);
    expect(moneyOk("١٠٫٥٠")).toBe(true);
    expect(moneyOk("1,000.25")).toBe(true);
    expect(moneyOk("0")).toBe(true);
  });
  it("rejects what parseNum used to swallow", () => {
    expect(moneyOk("-50")).toBe(false); // was flipped to +50
    expect(moneyOk("12abc34")).toBe(false); // was 1234
    expect(moneyOk("10.999")).toBe(false); // was rounded to 11 EGP
    expect(moneyOk("1.2.3")).toBe(false);
    expect(moneyOk("")).toBe(false);
    expect(moneyOk(".5")).toBe(false);
    expect(moneyOk("5.")).toBe(false);
    expect(moneyOkOrEmpty("")).toBe(true);
    expect(moneyOkOrEmpty("10.999")).toBe(false);
  });
  it("quantities allow milli precision only", () => {
    expect(qtyOk("0.250")).toBe(true);
    expect(qtyOk("0.0004")).toBe(false); // was rounded to 0 or 1 milli
    expect(intOk("٧٢٠")).toBe(true);
    expect(intOk("10.5")).toBe(false);
    expect(intOk("-5")).toBe(false);
  });
  it("converts exactly without float", () => {
    expect(piastersOf("4.35")).toBe(435);
    expect(piastersOf("١٠٫٥")).toBe(1050);
    expect(piastersOf("")).toBe(0);
    expect(piastersOf("10.999")).toBe(0);
    expect(milliOf("2.75")).toBe(2750);
    expect(bpsOf("7.5")).toBe(750);
  });
  it("PIN keeps Arabic-Indic digits as digits", () => {
    expect(pinDigits("١٢٣٤")).toBe("1234");
    expect(pinDigits("12a34")).toBe("1234");
    expect(pinDigits("123456789")).toBe("12345678");
  });
});
