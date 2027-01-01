# Demo video script

Length: 3:32. 1920×1080, English subtitles burned in, and as a file in [nectar-demo.srt](nectar-demo.srt).

## The problem (from 0:00)

- **0:00** You have seven exams to schedule. Some of them share students, rooms are limited, and nobody wants two exams in a row.
- **0:08** You can tell a good timetable from a bad one right away. But to find one, you would have to learn about encodings, penalty functions and metaheuristics. You never asked for that.
- **0:19** Nectar is a small language for exactly this moment. You describe the problem, and a colony of artificial bees solves it.

## The language (from 0:27)

- **0:27** A program first says what there is. Here we have a set of exams, and a range of time slots.
- **0:33** Data holds the facts. These pairs of exams share students.
- **0:38** Decide is the question: every exam gets a slot.
- **0:41** Hard is a rule that must hold: two exams in conflict never get the same slot. Soft is a wish with a weight: leave a gap between them, if you can.
- **0:52** And minimize says what better means: finish early, and break few wishes. There is not a word here about how to search.

## The playground (from 0:59)

- **0:59** This is the playground. Everything runs in your browser. Let me add one more rule: history comes before physics.
- **1:07** I misspelled physics, and the compiler noticed. It shows the line, the exact place, and where the set was defined. Then it asks: did you mean Physics?
- **1:17** It can do that because every set is a type of its own. An exam can never be confused with a room.
- **1:23** The suggestion is also a quick fix. I accept it, and the program is valid again.
- **1:29** Now, run. All hard rules hold, and here is the schedule, with one box for each slot.
- **1:35** The chart below shows the best result so far, cycle by cycle. The bees improve quickly at first. After that, they keep looking, and find nothing better.
- **1:45** Notice the wording: best found. Bees are good at searching, but they cannot prove that nothing better exists. This problem is small, so I can ask for a proof.
- **1:56** Brute force tries every candidate. The objective is the same, and now the result says: proven optimal.

## More problems (from 2:03)

- **2:03** The same language fits other kinds of problems. Here the decision is a permutation: a round trip through twenty Ukrainian cities.
- **2:12** There are more than two quintillion possible orders. The bees try about eighty thousand of them, and the playground draws the route.
- **2:20** And here, ten students move into four dormitory rooms. Beds are limited, some people must not share a room, and friends want to stay together. The result tells you what every wish costs.

## Under the hood (from 2:33)

- **2:33** Under the hood there is a complete compiler in TypeScript, without a parser generator: a lexer, a parser, a type checker, and a small intermediate form that all solvers share.
- **2:44** The solver follows the Artificial Bee Colony, published by Karaboga in 2005, adapted to discrete problems. Brute force is the referee: in the tests, the bees have to match it on fifty random problems.
- **3:00** On the five examples, with twenty different seeds each, they found the true optimum in ninety-nine runs out of one hundred.
- **3:07** And when you outgrow the playground, Nectar writes Python: one file, without dependencies. From the same seed, it finds the same solution.

## Limits and links (from 3:17)

- **3:17** Nectar does not replace an industrial solver. Very large or very tight problems still need one. It is a friendly first step. Try the playground, read the documentation, and bring your own problem. Thank you for watching.

## How it was made

- The picture is a recording of the live playground, driven by [record.ts](../../scripts/video/record.ts). Between scenes there are a few slides.
- The voice is synthetic: Kokoro-82M (Apache-2.0), run locally by [speak.py](../../scripts/video/speak.py).
- The text is in [segments.json](../../scripts/video/segments.json). [edit.ts](../../scripts/video/edit.ts) puts everything together.
