import { readdirSync, readFileSync } from "node:fs";
import { compile, type Compilation, type Model } from "../src/index";

export const EXAMPLES = readdirSync("examples").filter((f) => f.endsWith(".nec"));
export const example = (file: string): string => readFileSync(`examples/${file}`, "utf8").replaceAll("\r\n", "\n");

/** Compile a program that must be free of errors. */
export function model(text: string): { compiled: Compilation; model: Model } {
  const compiled = compile(text);
  if (!compiled.model) throw new Error(compiled.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"));
  return { compiled, model: compiled.model };
}
