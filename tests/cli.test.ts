import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { main } from "../src/cli/main";

const dir = mkdtempSync(join(tmpdir(), "nectar-cli-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function nectar(...args: string[]): { code: number; out: string; err: string } {
  let out = "";
  let err = "";
  const code = main(args, { out: (t) => (out += t), err: (t) => (err += t), color: false });
  return { code, out, err };
}
function file(name: string, text: string): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}

describe("cli", () => {
  it("run prints a readable solution", () => {
    const { code, out } = nectar("run", "examples/exams.nec");
    expect(code).toBe(0);
    expect(out).toContain("ExamSchedule: feasible (best found; not proven optimal)");
    expect(out).toMatch(/\bMath\b/);
  });

  it("run --json prints one JSON object and --seed is honoured", () => {
    const { code, out } = nectar("run", "examples/coloring.nec", "--json", "--seed", "5");
    expect(code).toBe(0);
    expect(JSON.parse(out)).toMatchObject({ problem: "MapColoring", feasible: true, proven: false });
  });

  it("check reports problems and the exit code", () => {
    const bad = file("bad.nec", "set A = 1..2\ndecide f: A -> B\n");
    const { code, err, out } = nectar("check", bad);
    expect(code).toBe(1);
    expect(err).toContain("bad.nec:2:16");
    expect(out).toBe("1 error, 0 warnings\n");
  });

  it("fmt rewrites, and --check only tells", () => {
    const path = file("messy.nec", "set   A=1..2\n");
    expect(nectar("fmt", path, "--check").code).toBe(1);
    expect(nectar("fmt", path).code).toBe(0);
    expect(readFileSync(path, "utf8")).toBe("set A = 1..2\n");
    expect(nectar("fmt", path, "--check").code).toBe(0);
  });

  it("build writes Python", () => {
    const out = join(dir, "x.py");
    expect(nectar("build", "examples/exams.nec", "--target", "py", "-o", out).code).toBe(0);
    expect(readFileSync(out, "utf8")).toContain("class BeeColony");
  });

  it("signals an infeasible problem with exit code 3", () => {
    const path = file("no.nec", "set A = 1..2\ndecide f: A -> A\nhard f[1] + f[2] == 9\nsolve with brute\n");
    expect(nectar("run", path).code).toBe(3);
  });

  it.each([[["run"]], [["fly", "x"]], [["run", "missing.nec"]], [["run", "x", "--nope"]], [["build", "examples/exams.nec"]]])("rejects %j as wrong usage", (args) => {
    expect(nectar(...args).code).toBe(2);
  });
});
