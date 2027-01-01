# Nectar language specification

Version 0.1. This describes what the compiler in this repository does. Complete programs on this page are compiled and solved by the test suite.

## 1. A program

A program is a list of statements. Line breaks and indentation carry no meaning: every statement begins with its own keyword, and that is how the parser knows where the previous one ended. A comment runs from `#` to the end of the line.

```nectar
problem Chores

set Tasks = ["cook", "clean", "shop"]
set People = ["Ada", "Ben"]
data hours: Tasks -> number = {"cook": 2, "clean": 3, "shop": 1}

decide who: Tasks -> People

hard who["shop"] == "Ada"
soft ben_cooks weight 2: who["cook"] == "Ben"

minimize max p in People: sum t in Tasks where who[t] == p: hours[t]

show who as groups

solve with bees(colony = 20, cycles = 100, seed = 1)
```

Names must be defined above the line that uses them.

## 2. Grammar

EBNF. `{ x }` means zero or more, `[ x ]` optional. A trailing comma is allowed in every bracketed list.

```text
program    = { statement } ;
statement  = "problem" NAME
           | "set" NAME "=" ( "[" STRING { "," STRING } "]" | range )
           | "data" NAME ":" type "=" value
           | "let" NAME "=" expr
           | "decide" NAME ":" ( keys "->" [ "distinct" ] NAME | "permutation" "of" NAME )
           | "hard" [ NAME ":" ] expr
           | "soft" [ [ NAME ] [ "weight" expr ] ":" ] expr
           | ( "minimize" | "maximize" ) expr
           | "show" NAME "as" NAME [ "(" NAME ")" ]
           | "solve" "with" NAME [ "(" [ NAME "=" expr { "," NAME "=" expr } ] ")" ] ;
keys       = NAME | "(" NAME { "," NAME } ")" ;

type       = simple [ "->" simple ] ;
simple     = NAME | "(" simple { "," simple } ")" | ( "pairs" | "tuples" ) "<" simple { "," simple } ">" ;
value      = expr
           | "(" value "," value { "," value } ")"
           | "[" [ value { "," value } ] "]"
           | "{" [ entry { "," entry } ] "}" ;
entry      = value ":" value | "else" ":" value ;

expr       = prefix { infix expr } ;                       (* grouped by the table below *)
prefix     = NUMBER | STRING | "true" | "false"
           | NAME [ "[" expr { "," expr } "]" | "(" [ expr { "," expr } ] ")" ]
           | "(" expr ")" | "-" expr | "not" expr
           | "if" expr "then" expr "else" expr
           | aggregate ;
aggregate  = ( "sum" | "min" | "max" | "all" | "any" ) loops [ "where" expr ] ":" expr
           | "count" loops [ "where" expr ] ;
loops      = loop { "," loop } ;
loop       = ( NAME | "(" NAME { "," NAME } ")" ) "in" ( expr | range ) ;
range      = expr ".." expr ;

NAME       = letter { letter | digit | "_" } ;             (* any script; "_" counts as a letter *)
NUMBER     = digit { digit | "_" } [ "." digit { digit } ] ;
STRING     = '"' { character | '\"' | '\\' } '"' ;
```

Operators, from loosest to tightest:

| Operators | Grouping |
|---|---|
| `implies` | to the right |
| `or` | to the left |
| `and` | to the left |
| `not` | prefix |
| `==` `!=` `<` `<=` `>` `>=` | cannot be chained |
| `+` `-` | to the left |
| `*` `/` `mod` | to the left |
| `-` (negation) | prefix |

**How far an aggregate reaches.** `sum`, `min` and `max` take a product as their body, like the sigma sign in mathematics:

- `sum i in S: a[i] * b[i] + c` means `(sum i in S: a[i] * b[i]) + c`;
- `sum i in S: w[i] <= cap` means `(sum i in S: w[i]) <= cap`.

Put a longer body in parentheses: `sum i in S: (a[i] + b[i])`. If you forget, the loop variable is out of scope and the error message says so. `all` and `any` take everything to their right. So does the `where` of `count`, which is why a count that is compared needs parentheses: `(count s in S where room[s] == r) <= 3`.

## 3. Types

| Type | Values | Where it comes from |
|---|---|---|
| `number` | 64-bit floating point | literals, arithmetic, members of a range |
| `bool` | `true`, `false` | comparisons, `decide x: S -> bool` |
| a set name, e.g. `Exams` | the members of that set | `set Exams = ["Math", ...]` |
| `(A, B)` | tuples | data, e.g. points |
| `X -> Y` or `(X, Z) -> Y` | one value for each key | `data`, `decide` |
| `pairs<A>`, `tuples<A, B, number>` | lists of rows | `data` |
| `permutation of X` | an ordering of all members | `decide` |

- Members of two different labelled sets have different types. Comparing a room with an exam is an error, not `false`.
- Members of a range such as `1..6` are ordinary numbers, so `abs(slot[a] - slot[b])` works.
- A string has no type of its own. It takes the set expected at that place: an index position, or the other side of `==`. An unknown member is an error with a suggestion.
- `bool` never turns into a number silently. Use `penalty(condition)` or `where`.

## 4. Statements

**`problem Name`** names the program in the output. Optional.

**`set`** defines a finite, non-empty set: distinct strings, or whole numbers `lo..hi`. At most 10,000 members. Bounds must be constant.

**`data`** is a table of facts with a stated type. A table `X -> Y` needs a value for every key; `else: v` covers the rest.

**`let`** names an expression with a single value. It may depend on decisions; it is evaluated wherever it is used.

**`decide`** introduces what the solver chooses.

- `decide slot: Exams -> Slots`: every key gets some value.
- `decide seat: People -> distinct Seats`: no value is used twice.
- `decide take: Items -> bool`: yes or no for every key.
- `decide shift: (Nurses, Days) -> Shifts`: one decision for each combination.
- `decide tour: permutation of Cities`: an order. `tour[1]` is the first member.

`distinct` and `permutation` hold by construction: the solver never even considers a candidate that repeats a value.

**`hard`** is a condition that must hold.

**`soft`** is a wish with a weight (default 1).

- If the expression is a condition, each broken instance costs the weight. For `all`, every failing step is an instance. For `and`, each broken side counts.
- If the expression is a number, it is the amount of penalty, and it is multiplied by the weight.

**`minimize` / `maximize`** gives the goal, at most once. A named soft constraint may be used as a number in it and stands for its weighted penalty. Every soft constraint counts: one that the goal does not mention is added automatically (subtracted under `maximize`). Without a goal, only the soft constraints are minimised.

**`show d as view`** chooses how the playground draws a decision:

| View | Meaning |
|---|---|
| `table` | one row per key (the default) |
| `groups` | keys collected under the value they chose |
| `route(points)` | a permutation as a round trip on a map |
| `graph(edges)` | keys as coloured nodes, joined by the pairs in `edges` |

**`solve with`** picks the solver. Settings must be constant.

- `bees(colony = 40, limit = ..., cycles = 1000, seed = 1)`, the default. `colony` counts employed bees plus onlookers. `limit` is how many failed attempts a food source survives; if omitted it is (number of sources) × (number of cells to decide).
- `brute(max = 5000000)` tries every candidate and therefore proves the optimum. It refuses to start when there are more than `max`.

## 5. Meaning

For a candidate solution *x*, the solver minimises

> cost(x) = ± objective(x) + M · broken(x)

where the sign is − for `maximize`, and *broken(x)* adds up all hard constraints.

**How broken is broken?** A hard constraint contributes 0 when it holds and at least 1 when it does not:

| Condition | Contribution when broken |
|---|---|
| `a <= b`, `a < b`, `a == b` on numbers | 1 + the distance between the sides |
| `a and b`, `all` | the sum of the parts |
| `a or b`, `a implies b` | the smaller of the parts |
| `all_different(d)` | the number of repeats |
| anything else | 1 |

`not` is pushed inwards first. This grading shows the search which of two bad candidates is closer to being good.

**Why every feasible solution beats every infeasible one.** The compiler bounds the objective with interval analysis and picks a power of ten M larger than the distance between those bounds. Since a broken constraint costs at least M, no gain in the objective can pay for it. If no finite bound exists (for example, division by something that may be zero), M is 10⁹ and the guarantee only holds for objectives of a smaller spread.

**Details worth knowing**

- Numeric comparisons tolerate 10⁻⁹, so `0.1 + 0.2 == 0.3` is true.
- `a mod b` has the sign of `b`: `-7 mod 3` is 2.
- `sum`, `min`, `max` and `count` over nothing give 0; `all` gives true and `any` gives false.
- `and`, `or` and `implies` skip the right side when the left side decides, and `if` evaluates one branch. In a hard constraint both sides may be evaluated, because their degrees of breakage are needed.
- The same program with the same seed always gives the same answer.

**The result** is one of: *proven optimal* (`brute`), *feasible, best found* (`bees`), or *no feasible solution found*. The last one is not a proof that none exists, unless `brute` was used.

## 6. Scope

- Sets, data, lets, decisions and named soft constraints share one global scope. Names are unique in it, and built-in function names are taken.
- A loop variable exists from the next loop of the same aggregate to the end of its body, including `where`: `sum i in 1..4, j in i..4: ...`.
- A loop variable cannot reuse a visible name. `_` can be repeated and cannot be read.

## 7. Built-in functions

| Function | Result |
|---|---|
| `abs(x)` `floor(x)` `ceil(x)` `sqrt(x)` | as usual; `sqrt` of a negative number is 0 |
| `min(a, b, ...)` `max(a, b, ...)` | smallest or largest argument |
| `min(f)` `max(f)` `sum(f)` | over all values of a numeric table or decision |
| `penalty(c)` | 1 if `c` is true, otherwise 0 |
| `distance(p, q)` | straight-line distance of two `(number, number)` points |
| `size(S)` | number of members |
| `used(d)` | how many different values a decision uses |
| `all_different(d)` | whether no value repeats |
| `position(p, x)` | place of `x` in a permutation, from 1 |

Only to loop over: `pairs(S)` (every unordered pair), `path(p)` (neighbours in a permutation), `cycle(p)` (the same, and back to the start).

## 8. Diagnostics

Every message has a code, a position, the source line with the exact place underlined, and usually advice:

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

| Code | Meaning |
|---|---|
| `N001` | unclosed string |
| `N002` | a number runs into a name |
| `N003` | unknown character, or an operator from another language |
| `N100` | not a statement |
| `N101` | something else was expected here |
| `N102` | wrong kind of set or value set |
| `N103` | chained comparison |
| `N104` | malformed aggregate |
| `N105` | expression expected |
| `N200` | unknown name, used too early, or out of scope |
| `N201` | type error |
| `N202` | name defined twice |
| `N203` | wrong number of arguments, keys or loop variables |
| `N204` | not a member of the set |
| `N205` | bad set or table: empty, repeated, missing or too large |
| `N206` | a constant is required |
| `N207` | no decision, or a repeated statement that may appear once |
| `N208` | unknown or unsuitable view, solver or setting |
| `N300` | warning: never used |
| `N301` | warning: does not depend on any decision |
| `N400` | error while solving: bad index, division by zero, or too many candidates for `brute` |

After an error the parser continues at the next statement, so one run can report several mistakes. Types are checked only when the syntax is correct.
