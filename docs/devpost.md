# Devpost text

Ready to paste. Fields marked TODO need Maksym.

**Project name:** Nectar

**Elevator pitch (under 200 characters):** A small language for timetables, routes and packing lists. You write what must hold and what would be nice. A colony of artificial bees finds the answer.

**Try it out:**

- https://nectar-coral.vercel.app
- https://github.com/Kuzemskyi-Maksym/nectar

**Video:** TODO (YouTube link to `docs/video/nectar-demo.mp4`)

**Built with:** typescript, react, vite, monaco-editor, web-workers, python, vitest, playwright, vercel

**Images:** `docs/screenshots/` (schedule, error, route, dormitory, python)

---

## Inspiration

Every semester somebody has to put exams into days, or students into rooms. That person knows exactly what a good plan looks like. What they don't know is how to *search* for one: encodings, penalty functions, metaheuristics. Solver libraries are written for people who already know that part.

I wanted a language where you write down only the problem.

## What it does

Nectar is a domain-specific language for discrete optimisation. A program says

- what there is: `set Exams = [...]`
- what to decide: `decide slot: Exams -> Slots`
- what must hold: `hard all (a, b) in conflicts: slot[a] != slot[b]`
- what would be nice: `soft gaps weight 2: ...`
- and what is better: `minimize max(slot) + gaps`.

The compiler checks the program and an Artificial Bee Colony solves it. You can use it in a browser playground or on the command line, or turn your program into a single Python file.

If you misspell something, the compiler underlines it and asks "did you mean `Physics`?". When a program is solved, you see the plan as groups, a route or a coloured graph, and a chart of how the search went.

## How I built it

The whole compiler is strict TypeScript, without a parser generator and without runtime dependencies:

1. a lexer and a recursive-descent parser, with Pratt parsing for expressions;
2. a checker with its own type for every set, so that rooms and students cannot be mixed up;
3. a small intermediate form that contains only decisions, tables and a cost function;
4. three back ends that read this form: the bee colony, a brute-force solver, and a Python generator.

The bee colony follows Karaboga's 2005 paper. I adapted its moves to assignments and orderings.

The playground uses React and Monaco. Solving happens in a Web Worker, so the page stays responsive.

## Challenges

- **Choosing a penalty that always works.** If the penalty for a broken rule is too small, the solver breaks rules to get a better score. Nectar computes the possible range of the objective and picks a penalty above it.
- **How far does `sum` reach?** In `sum i in S: w[i] <= cap`, should the sum swallow the comparison? I followed the sigma sign in mathematics. If you get it wrong, the error message explains the rule.
- **The same answer in two languages.** The Python file must find the same solution as the TypeScript solver. They share one random generator, and I had to avoid Python's built-in `sum`, because since version 3.12 it rounds differently.

## Accomplishments

- The bees match brute force on 50 random small problems in the tests.
- On the five examples with 20 seeds each, they found the true optimum in 99 of 100 runs. The table is in the README, and `npm run bench` reproduces it.
- The generated Python gives exactly the same solution as the original.
- Every program in the documentation is compiled and solved by the tests.

## What I learned

A good error message is part of the language design, not decoration. Several syntax decisions became clear only when I asked what the compiler would say if somebody got them wrong.

I also learned to be careful with words. A metaheuristic cannot know that its answer is the best, so Nectar says "best found" and uses "proven optimal" only for brute force.

## What's next

- reading data from CSV files;
- re-evaluating only the changed part of a candidate, for larger problems;
- a back end for a constraint solver, for when you need a proof.

## Team

Solo, everything: Maksym Kuzemskyi, with Claude Code as the development tool (see below). Software Engineering student at Igor Sikorsky Kyiv Polytechnic Institute, Kyiv, Ukraine.

## AI disclosure

I used Claude Code for development: it wrote code, tests, documentation and the video script from my brief. The product contains no AI. The bee colony is a classical algorithm, not a language model. The voice in the video is synthetic (Kokoro-82M, run locally). Details: `docs/ai-disclosure.md` in the repository.
