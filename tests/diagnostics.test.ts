import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile, didYouMean, renderDiagnostic, runtimeDiagnostic, solve } from "../src/index";

/** Each tests/golden/diagnostics/*.nec has its full expected output in a .txt file next to it. */
const DIR = "tests/golden/diagnostics";

function report(text: string, name: string): string {
  const compiled = compile(text, name);
  const all = [...compiled.diagnostics];
  if (compiled.model) {
    try {
      solve(compiled.model);
    } catch (error) {
      all.push(runtimeDiagnostic(error));
    }
  }
  return `${all.map((d) => renderDiagnostic(compiled.source, d)).join("\n\n")}\n`;
}

describe("diagnostics", () => {
  it.each(readdirSync(DIR).filter((f) => f.endsWith(".nec")))("golden output of %s", async (file) => {
    const text = readFileSync(`${DIR}/${file}`, "utf8").replaceAll("\r\n", "\n");
    await expect(report(text, file)).toMatchFileSnapshot(`golden/diagnostics/${file.replace(".nec", ".txt")}`);
  });

  it("suggests near misses only", () => {
    expect(didYouMean("Phisics", ["Math", "Physics"])).toBe("Physics");
    expect(didYouMean("slto", ["slot", "sort"])).toBe("slot");
    expect(didYouMean("x", ["weight", "value"])).toBeUndefined();
  });

  it("never crashes on damaged programs", () => {
    const text = readFileSync("examples/dorm.nec", "utf8");
    let seed = 7;
    const rnd = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 1500; i++) {
      const at = rnd(text.length);
      const cut = rnd(3) === 0 ? text.slice(0, at) : text.slice(0, at) + text.slice(at + 1 + rnd(12));
      const { diagnostics, source } = compile(cut);
      for (const d of diagnostics) expect(renderDiagnostic(source, d)).toContain(d.message);
    }
  });
});
