import { describe, expect, it } from "vitest";
import { CODE128_PATTERNS, code128Widths } from "./code128";

describe("code128", () => {
  it("has 106 patterns that each add up to 11 modules", () => {
    expect(CODE128_PATTERNS).toHaveLength(106);
    for (const p of CODE128_PATTERNS) expect([...p].reduce((a, d) => a + Number(d), 0), p).toBe(11);
  });
  it("draws start + data + check + stop (the standard example PJJ123C: (104 + 48 + 2·42 + 3·42 + 4·17 + 5·18 + 6·19 + 7·35) mod 103 = 55)", () => {
    const w = code128Widths("PJJ123C");
    // start 11 + 7 chars * 11 + check 11 + stop 13
    expect(w.reduce((a, b) => a + b, 0)).toBe(11 + 7 * 11 + 11 + 13);
    expect(w.slice(-13, -7).join("")).toBe(CODE128_PATTERNS[55]);
  });
  it("refuses characters it cannot draw", () => expect(() => code128Widths("é")).toThrow());
});
