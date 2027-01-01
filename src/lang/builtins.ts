/** Built-in functions, with the signature and summary shown by editors and the spec. */
export const BUILTINS: Readonly<Record<string, { readonly signature: string; readonly doc: string }>> = {
  abs: { signature: "abs(x)", doc: "Absolute value." },
  floor: { signature: "floor(x)", doc: "Round down." },
  ceil: { signature: "ceil(x)", doc: "Round up." },
  sqrt: { signature: "sqrt(x)", doc: "Square root. Negative arguments give 0." },
  min: { signature: "min(a, b, ...) or min(f)", doc: "Smallest argument, or smallest value of a table or decision." },
  max: { signature: "max(a, b, ...) or max(f)", doc: "Largest argument, or largest value of a table or decision." },
  sum: { signature: "sum(f)", doc: "Total of all values of a numeric table or decision." },
  penalty: { signature: "penalty(condition)", doc: "1 when the condition is true, otherwise 0." },
  distance: { signature: "distance(p, q)", doc: "Straight-line distance between two (number, number) points." },
  size: { signature: "size(S)", doc: "Number of members of a set." },
  used: { signature: "used(d)", doc: "How many different values a decision uses." },
  all_different: { signature: "all_different(d)", doc: "True when a decision never uses a value twice." },
  position: { signature: "position(p, x)", doc: "Where x stands in a permutation, counting from 1." },
  pairs: { signature: "pairs(S)", doc: "Every unordered pair of members of S, to loop over." },
  path: { signature: "path(p)", doc: "Consecutive pairs of a permutation, to loop over." },
  cycle: { signature: "cycle(p)", doc: "Like path(p), plus the pair from the last member back to the first." },
};

export const VIEWS: Readonly<Record<string, string>> = {
  table: "One row per key.",
  groups: "One column per value, listing the keys that chose it.",
  route: "A permutation drawn as a round trip; needs a table of points.",
  graph: "Keys as coloured nodes; needs a table of pairs for the edges.",
};
