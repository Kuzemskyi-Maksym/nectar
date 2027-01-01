import coloring from "../../examples/coloring.nec?raw";
import dorm from "../../examples/dorm.nec?raw";
import exams from "../../examples/exams.nec?raw";
import knapsack from "../../examples/knapsack.nec?raw";
import tsp from "../../examples/tsp.nec?raw";

export interface Example {
  readonly id: string;
  readonly title: string;
  readonly about: string;
  readonly code: string;
}

export const EXAMPLES: readonly Example[] = [
  { id: "exams", title: "Exam schedule", about: "Seven exams, few days, no clashes, some rest in between.", code: exams },
  { id: "dorm", title: "Dormitory rooms", about: "Ten students, four rooms, and many wishes.", code: dorm },
  { id: "tsp", title: "Round trip", about: "The shortest tour through 20 Ukrainian cities.", code: tsp },
  { id: "coloring", title: "Map colouring", about: "Neighbouring regions must differ. How few colours are enough?", code: coloring },
  { id: "knapsack", title: "Knapsack", about: "The most useful 20 kg for a hike.", code: knapsack },
];
