# From nothing to a solution in ten minutes

You need a browser. Open the [playground](https://nectar-coral.vercel.app), delete the program in the editor and follow along. The same language runs in a terminal with `nectar run file.nec`.

We will plan a small workshop day: five talks, three time slots, two rooms.

## 1. What is there, and what must be decided? (2 minutes)

```nectar
set Talks = ["Bees", "Graphs", "Types", "Parsers", "Games"]
set Slots = 1..3

decide slot: Talks -> Slots
```

Press **Run**. Each talk gets a slot. There are no rules yet, so any answer is right.

The editor shows a warning: nothing uses `slot`, so any value will do. We are about to change that.

## 2. Rules (2 minutes)

We have two rooms, so at most two talks can happen at the same time. And Olha wants to hear both "Bees" and "Graphs".

```nectar
set Talks = ["Bees", "Graphs", "Types", "Parsers", "Games"]
set Slots = 1..3

decide slot: Talks -> Slots

hard rooms: all s in Slots: (count t in Talks where slot[t] == s) <= 2
hard slot["Bees"] != slot["Graphs"]
```

`hard` means it must hold. Read the first rule aloud: *for all slots s, the count of talks t where the slot of t is s, is at most 2.*

Now misspell a talk: change `"Graphs"` in the last line to `"Grahps"`. The editor underlines it and asks whether you meant `"Graphs"`. Click the light bulb, or press <kbd>Ctrl</kbd> <kbd>.</kbd>, to accept.

## 3. Data (2 minutes)

Olha is not the only guest. Let us list which talks are wanted by the same people, as data.

```nectar
set Talks = ["Bees", "Graphs", "Types", "Parsers", "Games"]
set Slots = 1..3

data both: pairs<Talks> = [
  ("Bees", "Graphs"), ("Types", "Parsers"), ("Games", "Bees"),
  ("Graphs", "Types"),
]

decide slot: Talks -> Slots

hard rooms: all s in Slots: (count t in Talks where slot[t] == s) <= 2
hard no_clash: all (a, b) in both: slot[a] != slot[b]
```

`hard no_clash:` gives the rule a name. If it cannot be satisfied, the output tells you which rule is broken.

## 4. Wishes and a goal (3 minutes)

The "Games" talk would like to be last, and we want the popular talks early. These are not rules, just things we would like.

```nectar
set Talks = ["Bees", "Graphs", "Types", "Parsers", "Games"]
set Slots = 1..3

data both: pairs<Talks> = [
  ("Bees", "Graphs"), ("Types", "Parsers"), ("Games", "Bees"),
  ("Graphs", "Types"),
]
data guests: Talks -> number = {
  "Bees": 30, "Graphs": 12, "Types": 25, "Parsers": 18, "Games": 20,
}

decide slot: Talks -> Slots

hard rooms: all s in Slots: (count t in Talks where slot[t] == s) <= 2
hard no_clash: all (a, b) in both: slot[a] != slot[b]

soft games_last weight 50: slot["Games"] == 3

minimize sum t in Talks: guests[t] * slot[t]

show slot as groups
```

- `soft` is a wish. Breaking it costs its weight. Set the weight to 5 and run again: now the early slot matters more, and "Games" moves.
- `minimize` gives the goal. The penalty of `games_last` is added to it automatically.
- `show slot as groups` draws one box per slot.

Under the picture you see the best value found so far, cycle by cycle.

## 5. Is that really the best? (1 minute)

The bees say "best found", never "optimal", because they do not try everything. This problem is small, only 3⁵ = 243 possibilities. Add this line and run again:

```text
solve with brute
```

Now the answer is *proven optimal*. Compare the number with the previous one.

## Where to go next

- The other examples: a [round trip](../examples/tsp.nec) uses `permutation`, [dormitory rooms](../examples/dorm.nec) has several wishes that compete.
- The [language specification](language-spec.md) lists everything.
- The **Python** tab turns your program into a single Python file that you can keep and change.
