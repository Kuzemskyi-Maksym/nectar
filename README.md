# Nectar

**Describe an optimisation problem in a few readable lines. An artificial bee colony solves it.**

![The playground: a typo is explained and fixed, then the program is solved](docs/screenshots/playground.gif)

[Open the playground](https://nectar-coral.vercel.app) · [Video (3:33)](docs/video/nectar-demo.mp4) · [Tutorial](docs/tutorial.md) · [Language specification](docs/language-spec.md) · [Design rationale](docs/design-rationale.md)

## Why a language for this?

Timetables, room assignments, delivery routes and packing lists are all the same kind of problem: choose values so that the rules hold and the result is as good as possible. Most people who have such a problem know exactly what a good answer looks like. They do not know how to search for one, and a solver library expects them to.

Nectar lets you write down only the first part: what there is, what to decide, what **must** hold (`hard`), and what you **would like** (`soft`). The compiler checks it, turns it into a cost function, and hands it to the bees.

## 30 seconds of Nectar

```nectar
set Exams = ["Math", "Physics", "Programming", "English", "History"]
set Slots = 1..6
data conflicts: pairs<Exams> = [
  ("Math", "Physics"), ("Math", "Programming"), ("Physics", "English"),
]

decide slot: Exams -> Slots

hard all (a, b) in conflicts: slot[a] != slot[b]
soft gaps weight 2: sum (a, b) in conflicts: penalty(abs(slot[a] - slot[b]) < 2)

minimize max(slot) + gaps

solve with bees(colony = 40, limit = 50, cycles = 2000, seed = 42)
```

Misspell something and the compiler answers like a colleague:

```text
error[N204]: "Phisics" is not a member of `Exams`
 --> exams.nec:4:27
  |
4 | hard slot["Math"] != slot["Phisics"]
  |                           ^^^^^^^^^
1 | set Exams = ["Math", "Physics", "English"]
  |     ----- the set is defined here
  |
  = help: did you mean "Physics"?
```

## Features

- **Hard rules and weighted wishes** as separate words. The penalty for breaking a rule is computed by the compiler, so you never tune it.
- **Types that follow your problem.** Exams, rooms and students are different types, and mixing them up is a compile error.
- **Assignments, one-to-one assignments and orderings**: `X -> Y`, `X -> distinct Y`, `permutation of X`.
- **Two solvers**: a bee colony for real problems, and brute force that proves the optimum of small ones.
- **Python output**: `nectar build --target py` writes one file without dependencies. From the same seed it finds the same solution.
- **Playground** in the browser: errors while typing, quick fixes, hover help, a convergence chart, and results drawn as groups, a route or a coloured graph. Share a program as a link.
- **Command line**: `run`, `check`, `fmt`, `build`. Plus [syntax highlighting for VS Code](editors/vscode).

## How it works

```mermaid
flowchart LR
  text[".nec source"] --> lexer["Lexer"]
  lexer --> parser["Parser<br/>recursive descent + Pratt"]
  parser --> ast["AST"]
  ast --> fmt["nectar fmt"]
  ast --> checker["Checker<br/>names, types, hints"]
  checker --> ir["IR<br/>decisions + cost"]
  ir --> bees["Bee colony"]
  ir --> brute["Brute force"]
  ir --> py["Python file"]
```

| Stage | Where |
|---|---|
| Lexer, recursive-descent parser, formatter | [src/lang/lexer.ts](src/lang/lexer.ts), [parser.ts](src/lang/parser.ts), [printer.ts](src/lang/printer.ts) |
| Names, types, diagnostics | [src/lang/checker.ts](src/lang/checker.ts), [diagnostics.ts](src/lang/diagnostics.ts) |
| Intermediate form, interval analysis | [src/ir](src/ir) |
| Bee colony, brute force | [src/solve/abc.ts](src/solve/abc.ts), [brute.ts](src/solve/brute.ts) |
| Python backend | [src/python](src/python) |
| Playground (React, Monaco, Web Worker) | [playground](playground) |

The compiler has no runtime dependencies and is the same code in the browser and in Node.

## Results

| Example | Possible solutions | Tried by the bees | True optimum (method) | Best seed | Worst seed | Optimum found | Median time |
|---|--:|--:|--:|--:|--:|--:|--:|
| `exams.nec` | 279,936 | 20,235 | 5 (brute force) | 5 | 5 | 20 / 20 | 43 ms |
| `knapsack.nec` | 65,536 | 60,916 | 242 (brute force) | 242 | 242 | 20 / 20 | 103 ms |
| `coloring.nec` | 1,048,576 | 9,055 | 4 (brute force) | 4 | 4 | 20 / 20 | 14 ms |
| `dorm.nec` | 1,048,576 | 32,096 | 5 (brute force) | 5 | 5 | 20 / 20 | 233 ms |
| `tsp.nec` | 2.4 × 10^18 | 80,069 | 3141.1 (Held-Karp) | 3141.1 | 3143.13 | 19 / 20 | 293 ms |

Measured with `npm run bench`: seeds 1 to 20, single thread, Node v24.12.0, AMD Ryzen 5 7535HS with Radeon Graphics.

Three things to keep in mind when reading this table:

- The true optimum comes from a separate exact method, not from the bees.
- These are small teaching examples. Brute force solves the first four as well; only the tour is out of its reach.
- The solver settings in the example files were chosen by hand. With fewer cycles the bees miss the optimum more often.

## Run it yourself

Node 22 or newer. Python is needed only for the Python output and its tests.

```sh
git clone https://github.com/Kuzemskyi-Maksym/nectar.git
cd nectar
npm install
npm run build:cli

node dist/cli.js run examples/dorm.nec
node dist/cli.js check examples/*.nec
node dist/cli.js build examples/tsp.nec --target py -o tour.py && python tour.py

npm run dev        # the playground, locally
```

`npm link` makes the command available as `nectar`.

## Tests

```sh
npm test           # unit, golden and cross-checking tests
npm run lint && npm run build
npm run test:e2e   # the playground in a real browser (after the build)
npm run bench      # the table above
```

What they check, apart from the usual:

- golden files for the syntax tree of every example and for the full text of the error messages;
- the bees against brute force on 50 random small problems;
- the generated Python against the TypeScript solver: same seed, identical solution;
- 3,000 random expressions that must survive printing and parsing unchanged;
- every program in the documentation compiles and can be solved.

## Limitations

- The bee colony is a metaheuristic. It gives good answers, **not guaranteed optimal ones**, and it cannot prove that a problem has no solution.
- Tightly constrained problems are better served by a constraint solver such as MiniZinc or OR-Tools. The [design rationale](docs/design-rationale.md) compares them.
- Every candidate is evaluated from scratch, so expect problems with dozens of decisions to work well and thousands to be slow.
- Data must be written in the program. There is no file import yet.
- The city coordinates in the tour example are approximate, and distances are straight lines, not roads.

## Third-party software

The compiler, solvers and command line use none at run time. The random generator is mulberry32 by Tommy Ettinger (public domain). The playground uses React and Monaco Editor (MIT), and the fonts Bricolage Grotesque and JetBrains Mono (SIL Open Font License). Development tools are listed in [package.json](package.json).

## AI disclosure

Built with Claude Code. The product itself contains no AI. Details: [docs/ai-disclosure.md](docs/ai-disclosure.md).

## Reference

D. Karaboga, *An idea based on honey bee swarm for numerical optimization*, Technical Report TR06, Erciyes University, 2005.

## License

[MIT](LICENSE). Made by Maksym Kuzemskyi, a Software Engineering student at Igor Sikorsky Kyiv Polytechnic Institute, for Syntax Summit 2027.
