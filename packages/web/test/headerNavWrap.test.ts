import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * There is no browser/layout engine in this project's test stack, so we can't
 * measure real rendered pixel positions. Instead we replay the CSS cascade
 * (top-level rules + any matching @media rules, in source order) for a given
 * selector at a given viewport width, which is enough to detect whether the
 * header nav is allowed to wrap instead of being forced onto one overflowing row.
 */

interface Rule {
  selectors: string[];
  declarations: Record<string, string>;
  mediaConditions: Array<{ feature: "max-width" | "min-width"; px: number }>;
  order: number;
}

function parseDeclarations(body: string): Record<string, string> {
  const declarations: Record<string, string> = {};
  for (const statement of body.split(";")) {
    const colonIndex = statement.indexOf(":");
    if (colonIndex === -1) continue;
    const prop = statement.slice(0, colonIndex).trim();
    const value = statement.slice(colonIndex + 1).trim();
    if (prop) declarations[prop] = value;
  }
  return declarations;
}

function parseMediaConditions(condition: string): Array<{ feature: "max-width" | "min-width"; px: number }> {
  const conditions: Array<{ feature: "max-width" | "min-width"; px: number }> = [];
  const regex = /(max-width|min-width)\s*:\s*(\d+(?:\.\d+)?)px/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(condition))) {
    conditions.push({ feature: match[1] as "max-width" | "min-width", px: Number(match[2]) });
  }
  return conditions;
}

function parseCss(css: string): Rule[] {
  const rules: Rule[] = [];
  let order = 0;
  let i = 0;

  function skipWhitespace() {
    while (i < css.length && /\s/.test(css[i])) i++;
  }

  function readBalancedBlock(): string {
    // assumes css[i] === "{"
    let depth = 0;
    const start = i;
    do {
      if (css[i] === "{") depth++;
      else if (css[i] === "}") depth--;
      i++;
    } while (depth > 0 && i < css.length);
    return css.slice(start + 1, i - 1);
  }

  function parseBlock(mediaConditions: Array<{ feature: "max-width" | "min-width"; px: number }>) {
    while (true) {
      skipWhitespace();
      if (i >= css.length) return;
      if (css[i] === "}") return;

      const headerStart = i;
      while (i < css.length && css[i] !== "{" && css[i] !== "}") i++;
      if (i >= css.length || css[i] === "}") return;

      const header = css.slice(headerStart, i).trim();
      const body = readBalancedBlock();

      if (header.startsWith("@media")) {
        const nestedConditions = [...mediaConditions, ...parseMediaConditions(header)];
        const nestedRules = parseCss(body);
        for (const nested of nestedRules) {
          rules.push({
            ...nested,
            mediaConditions: [...nestedConditions, ...nested.mediaConditions],
            order: order++,
          });
        }
      } else {
        rules.push({
          selectors: header.split(",").map((s) => s.trim()),
          declarations: parseDeclarations(body),
          mediaConditions,
          order: order++,
        });
      }
    }
  }

  parseBlock([]);
  return rules;
}

function computeStyle(rules: Rule[], selector: string, viewportPx: number): Record<string, string> {
  const applicable = rules
    .filter((rule) => rule.selectors.includes(selector))
    .filter((rule) =>
      rule.mediaConditions.every((condition) =>
        condition.feature === "max-width" ? viewportPx <= condition.px : viewportPx >= condition.px,
      ),
    )
    .sort((a, b) => a.order - b.order);

  const result: Record<string, string> = {};
  for (const rule of applicable) {
    Object.assign(result, rule.declarations);
  }
  return result;
}

function allowsWrapping(style: Record<string, string>): boolean {
  const flexWrap = style["flex-wrap"];
  const flexDirection = style["flex-direction"];
  return flexWrap === "wrap" || flexWrap === "wrap-reverse" || flexDirection === "column" || flexDirection === "column-reverse";
}

const cssPath = path.join(__dirname, "../src/public/styles.css");
const rules = parseCss(readFileSync(cssPath, "utf8"));

describe("header nav responsiveness (issue #20)", () => {
  it("lets the topbar or its nav wrap at a 375px phone viewport instead of forcing a single overflowing row", () => {
    const topbarStyle = computeStyle(rules, ".topbar", 375);
    const navStyle = computeStyle(rules, ".topbar__nav", 375);

    expect(topbarStyle.display ?? "").not.toBe("none");
    expect(allowsWrapping(topbarStyle) || allowsWrapping(navStyle)).toBe(true);
  });

  it("keeps the desktop topbar as a single flex row with space-between at a wide viewport", () => {
    const topbarStyle = computeStyle(rules, ".topbar", 1280);

    expect(topbarStyle.display).toBe("flex");
    expect(topbarStyle["justify-content"]).toBe("space-between");
    expect(topbarStyle["flex-direction"] ?? "row").not.toBe("column");
  });
});
