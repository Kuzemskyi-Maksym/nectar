import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { compile, emitPython, formatText, renderDiagnostic, runtimeDiagnostic, solutionValues, solve, type Compilation } from "../index";
import { renderSolution } from "./report";

const USAGE = `Nectar: describe an optimisation problem, let the bees solve it.

Usage:
  nectar run <file.nec> [--json] [--seed n]    compile and solve
  nectar check <file.nec>...                   report errors and warnings
  nectar fmt <file.nec>... [--check]           rewrite files in the standard layout
  nectar build <file.nec> --target py [-o out.py]
                                               write a self-contained Python program

Exit codes: 0 success, 1 errors in the program, 2 wrong usage, 3 no feasible solution found.
`;

class UsageError extends Error {}

export interface Io {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  readonly color: boolean;
}

function load(path: string, io: Io): Compilation {
  if (!existsSync(path)) throw new UsageError(`no such file: ${path}`);
  const compiled = compile(readFileSync(path, "utf8"), basename(path));
  for (const d of compiled.diagnostics) io.err(`${renderDiagnostic(compiled.source, d, io.color)}\n\n`);
  return compiled;
}

function one(files: string[]): string {
  const [file, extra] = files;
  if (!file || extra) throw new UsageError("expected exactly one file");
  return file;
}

function run(files: string[], json: boolean, seed: string | undefined, io: Io): number {
  let compiled = load(one(files), io);
  if (!compiled.model) return 1;
  if (seed !== undefined) {
    const n = Number(seed);
    if (!Number.isInteger(n) || n < 0 || n > 4294967295) throw new UsageError("--seed needs a whole number from 0 to 4294967295");
    compiled = { ...compiled, model: { ...compiled.model, solver: { ...compiled.model.solver, seed: n } } };
  }
  const { model, checked, source } = compiled;
  if (!model) return 1;
  try {
    const solution = solve(model);
    if (json) {
      io.out(
        `${JSON.stringify({
          problem: checked.name,
          objective: solution.objective,
          feasible: solution.feasible,
          proven: solution.proven,
          broken: solution.broken.map((b) => b.label),
          solution: solutionValues(checked, solution.state),
        })}\n`,
      );
    } else io.out(`${renderSolution(compiled, solution)}\n`);
    return solution.feasible ? 0 : 3;
  } catch (error) {
    io.err(`${renderDiagnostic(source, runtimeDiagnostic(error), io.color)}\n`);
    return 1;
  }
}

function checkFiles(files: string[], io: Io): number {
  if (files.length === 0) throw new UsageError("expected at least one file");
  let errors = 0;
  let warnings = 0;
  for (const file of files) {
    for (const d of load(file, io).diagnostics) {
      if (d.severity === "error") errors++;
      else warnings++;
    }
  }
  const plural = (n: number, what: string): string => `${n} ${what}${n === 1 ? "" : "s"}`;
  io.out(errors + warnings === 0 ? "no problems found\n" : `${plural(errors, "error")}, ${plural(warnings, "warning")}\n`);
  return errors > 0 ? 1 : 0;
}

function fmt(files: string[], checkOnly: boolean, io: Io): number {
  if (files.length === 0) throw new UsageError("expected at least one file");
  let status = 0;
  for (const file of files) {
    if (!existsSync(file)) throw new UsageError(`no such file: ${file}`);
    const text = readFileSync(file, "utf8");
    const formatted = formatText(text);
    if (formatted === undefined) {
      load(file, io);
      status = 1;
    } else if (formatted !== text.replaceAll("\r\n", "\n")) {
      if (checkOnly) {
        io.out(`${file} is not formatted\n`);
        status = 1;
      } else {
        writeFileSync(file, formatted);
        io.out(`formatted ${file}\n`);
      }
    }
  }
  return status;
}

function build(files: string[], target: string | undefined, output: string | undefined, io: Io): number {
  const file = one(files);
  if (target !== "py") throw new UsageError("build needs --target py");
  const compiled = load(file, io);
  if (!compiled.model) return 1;
  const path = output ?? file.replace(/(\.nec)?$/, ".py");
  writeFileSync(path, emitPython(compiled.model, compiled.checked));
  io.out(`wrote ${path}\n`);
  return 0;
}

export function main(argv: string[], io: Io): number {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        json: { type: "boolean", default: false },
        seed: { type: "string" },
        check: { type: "boolean", default: false },
        target: { type: "string" },
        output: { type: "string", short: "o" },
        help: { type: "boolean", short: "h", default: false },
      },
    });
    const [command, ...files] = positionals;
    if (values.help || command === undefined) {
      io.out(USAGE);
      return values.help ? 0 : 2;
    }
    switch (command) {
      case "run":
        return run(files, values.json, values.seed, io);
      case "check":
        return checkFiles(files, io);
      case "fmt":
        return fmt(files, values.check, io);
      case "build":
        return build(files, values.target, values.output, io);
      default:
        throw new UsageError(`unknown command \`${command}\``);
    }
  } catch (error) {
    const usage = error instanceof UsageError || (error instanceof TypeError && "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS"));
    if (!usage) throw error;
    io.err(`nectar: ${error.message}\n\n${USAGE}`);
    return 2;
  }
}
