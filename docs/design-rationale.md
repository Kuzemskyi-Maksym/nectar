# Why Nectar looks the way it does

## Who it is for

Somebody who knows *what* a good timetable is, but not *how* to search for one: a class representative, a teacher, a small-shop dispatcher, a student meeting optimisation for the first time. That person can say "these two exams share students" and "nobody likes exams on consecutive days". They should not have to choose an encoding, a neighbourhood or a penalty constant.

This leads to one rule: **a Nectar program contains only statements about the problem.** The single line about the method, `solve with ...`, can be left out.

## Declarative

An imperative library makes you describe a search. A declarative program describes a solution, and that has practical effects here:

- The compiler knows the whole problem. It can bound the objective and choose a safe penalty, decide that a permutation needs 2-opt moves, and prove most index checks away.
- One program has several backends. The bees, brute force and the Python output all read the same intermediate form, which lets us test them against each other.
- Errors can talk about the problem ("`Phisics` is not a member of `Exams`") instead of an array index.

## `hard` and `soft` are different words

In many tools a wish is a constraint with an extra variable plus a term in the objective. It works, but the reader has to reconstruct the intent. In conversation people already separate "must" and "should", so the language does too.

It also fixes a common bug. In hand-written penalty code someone picks a number like 1000 for rule violations, and one day the objective grows beyond it and the solver starts to break rules for profit. In Nectar you can only put weights on wishes. The penalty for hard rules is computed from the bounds of the objective, and [the specification](language-spec.md#5-meaning) explains why it always suffices when those bounds are finite.

## Small decisions, and the alternatives

| Decision | Why | Price |
|---|---|---|
| `decide slot: Exams -> Slots` reads as a function | It is what a timetable is, and `slot["Math"]` needs no explanation | No decisions over sets of sets |
| `distinct` and `permutation` are part of the decision, not constraints | They hold by construction, and the search space shrinks. For 20 cities, 20! orders instead of 20²⁰ assignments | Two more words to learn |
| Each labelled set is its own type | Mixing up rooms and students is a compile-time error | Strings need a context to have a type |
| `sum` binds like Σ | `sum i in S: w[i] <= cap` reads as in a textbook | Longer bodies need parentheses; the compiler explains it when the loop variable escapes |
| `sum i in S where take[i]: w[i]` rather than `w[i] * take[i]` | The product trick belongs to linear programming | |
| Comparisons do not chain | `a == b <= c` has no obvious meaning | `0 < x < 5` must be written with `and` |
| No user functions, no recursion | Every program terminates, and every loop is over something finite | Repetition in large models |
| Line breaks mean nothing | No hidden rule about when an expression may continue | |
| `show` is part of the language | The author knows that a tour is a tour. A picture is how most people check an answer | A little presentation mixed into the model |

## Why an artificial bee colony

The Artificial Bee Colony (Karaboga, 2005) keeps a set of candidate solutions, called food sources. Employed bees try a small change to each one. Onlookers do the same but prefer the better ones. A source that has not improved for a while is abandoned, and a scout starts somewhere new.

It suits this language for three reasons:

1. It only needs to *evaluate* a candidate. Any expression the language can write is allowed, including `max`, `if`, `mod` or distances. A linear solver would need these rewritten.
2. It has few settings (colony size, limit, cycles), and all have usable defaults.
3. The idea can be explained in a paragraph, which matters in a teaching tool.

**It is a metaheuristic. It does not guarantee the optimum,** and it cannot tell you how far away you are. So the output always says "best found; not proven optimal" and never just "optimal". For small problems, `solve with brute` gives the proof.

The original algorithm works on real-valued vectors. We keep its phases and adapt the moves:

- Assignments to a range use Karaboga's formula, rounded. Assignments to labels copy a partner's value. Both also swap two cells or draw a random value.
- Permutations use swaps, reversals (2-opt), insertions, and "take the partner's choice for this place".
- Costs are shifted and scaled before computing the fitness that guides onlookers. Otherwise a large penalty would flatten the differences.

## Compared with other tools

| | Nectar | MiniZinc | OR-Tools (CP-SAT) | PuLP |
|---|---|---|---|---|
| What it is | small language | modelling language | library with a solver | modelling library |
| You write | sets, decisions, wishes | variables, constraints, search hints if needed | Python, C++, Java or C# building a model | Python building linear expressions |
| Proves optimality | only with `brute`, for tiny problems | yes, given a complete solver and time | yes, given time | yes, given time |
| Soft constraints | `soft ... weight` | modelled by hand | modelled by hand | modelled by hand |
| Nonlinear expressions | anything that can be evaluated | many; depends on the solver | integer only, through special constraints | no |
| Runs without installing anything | yes, in the browser | it also has a web playground | no | no |
| Output as a picture | `show` | through its IDE's visualisation support | write it yourself | write it yourself |

**Where Nectar is simpler:** nothing to install, wishes are built in, no linearisation, and messages in the words of the problem.

**Where it is weaker, honestly:**

- No proof of optimality beyond tiny problems, and no proof of infeasibility.
- Tightly constrained puzzles (a hard Sudoku, a full university timetable) are bad for a penalty-based search. A constraint solver that propagates will win clearly.
- Every candidate is evaluated from scratch, so large models are slow.
- No integer variables with huge domains, no continuous variables, no data files, no modules.

If the answer is worth money, use MiniZinc or OR-Tools. Nectar is for the moment before that: to find out that your problem *is* an optimisation problem, and to get a good answer in ten minutes.

## Reference

D. Karaboga, *An idea based on honey bee swarm for numerical optimization*, Technical Report TR06, Erciyes University, Engineering Faculty, Computer Engineering Department, 2005.
