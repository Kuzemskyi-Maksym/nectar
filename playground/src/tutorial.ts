export interface Step {
  readonly title: string;
  readonly text: string;
  readonly code: string;
}

const START = `set Tasks = ["cook", "clean", "shop"]
set People = ["Ada", "Ben"]

decide who: Tasks -> People
`;

const HOURS = `set Tasks = ["cook", "clean", "shop"]
set People = ["Ada", "Ben"]

data hours: Tasks -> number = {"cook": 2, "clean": 3, "shop": 1}

decide who: Tasks -> People
`;

/** Every step is a complete program; tests/playground.test.ts compiles them all. */
export const STEPS: readonly Step[] = [
  {
    title: "Say what there is to decide",
    text: "A `set` lists the things your problem is about. `decide` asks a question: for each task, which person? Press Run. Any answer is fine so far, because there are no rules.",
    code: START,
  },
  {
    title: "Add a rule",
    text: "`hard` is a rule that must hold. Look a decision up with square brackets. Try a typo such as \"cok\" and see what the editor suggests.",
    code: `${START}
hard who["cook"] != who["clean"]
hard who["shop"] == "Ada"
`,
  },
  {
    title: "Bring in numbers",
    text: "`data` holds facts, one value for each key. `sum` adds things up, and `where` picks which ones count. Here nobody works more than four hours.",
    code: `${HOURS}
hard all p in People: sum t in Tasks where who[t] == p: hours[t] <= 4
`,
  },
  {
    title: "Say what is better",
    text: "`minimize` or `maximize` gives the direction. The busiest person should work as little as possible, so the load becomes even.",
    code: `${HOURS}
minimize max p in People: sum t in Tasks where who[t] == p: hours[t]

show who as groups
`,
  },
  {
    title: "Add wishes",
    text: "`soft` is a wish: breaking it costs its weight, but is allowed. Ben would like to do both the cooking and the cleaning. With weight 1 the fair split wins; raise the weight to 5 and run again.",
    code: `${HOURS}
soft ben_cooks weight 1: who["cook"] == "Ben" and who["clean"] == "Ben"

minimize max p in People: sum t in Tasks where who[t] == p: hours[t]

show who as groups
`,
  },
  {
    title: "Choose the solver",
    text: "`bees` searches cleverly and handles big problems, but cannot prove that its answer is the best. `brute` tries everything, which is a proof, and only works for small problems. This one has 8 possible answers.",
    code: `${HOURS}
minimize max p in People: sum t in Tasks where who[t] == p: hours[t]

show who as groups

solve with brute
`,
  },
];
