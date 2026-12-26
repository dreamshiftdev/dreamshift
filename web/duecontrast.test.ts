import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

const css = (file: string) => fs.readFileSync(new URL(file, import.meta.url), "utf8");
const [lightTokens, darkTokens] = css("./tokens.css").split('[data-theme="dark"]');

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("a to-do's due date reads in light and dark: WCAG AA 4.5:1", () => {
  const styles = css("./styles.css");
  for (const [theme, tokens] of [["light", lightTokens], ["dark", darkTokens]] as const) {
    assert.ok(tokens, `${theme} tokens`);
    const hexOf = (value: string) => {
      const name = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
      const hex = name ? new RegExp(`${name}:\\s*(#[0-9a-f]{6})\\b`, "i").exec(tokens)?.[1] : value;
      assert.ok(hex, `${value} in ${theme}`);
      return hex;
    };
    for (const tone of ["today", "overdue"]) {
      const color = new RegExp(`^\\.is-due\\.${tone} \\{[^}]*?color: ([^;]+);`, "m").exec(styles)?.[1];
      assert.ok(color, tone);
      const ratio = contrast(hexOf(color), hexOf("var(--bg)"));
      assert.ok(ratio >= 4.5, `${tone} in ${theme}: ${ratio.toFixed(2)}:1`);
    }
  }
});
