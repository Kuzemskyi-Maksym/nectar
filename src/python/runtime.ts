/**
 * The solver part of every generated Python file. BEES mirrors src/solve/abc.ts step by step,
 * including the order of random draws, so both find the same solution from the same seed.
 *
 * Note for maintainers: avoid Python's built-in sum() on floats. Since 3.12 it uses compensated
 * summation, which rounds differently from the plain loop in JavaScript.
 */
export const HELPERS = String.raw`
EPS = 1e-9


def _sum(values):
    total = 0
    for v in values:
        total += v
    return total


def _eq(a, b):
    return abs(a - b) <= EPS


def _le(a, b):
    return a <= b + EPS


def _lt(a, b):
    return a < b - EPS


def _gap_eq(a, b):
    gap = abs(a - b)
    return 0 if gap <= EPS else 1 + gap


def _gap_le(a, b):
    return 0 if a - b <= EPS else 1 + (a - b)


def _gap_lt(a, b):
    return 0 if a - b < -EPS else 1 + (a - b)


def _div(a, b):
    if b == 0:
        sys.exit("error: division by zero")
    return a / b


def _mod(a, b):
    if b == 0:
        sys.exit("error: division by zero")
    return a - b * math.floor(a / b)


def _check(v, lo, hi, what):
    if lo <= v <= hi and v == math.floor(v):
        return int(v)
    sys.exit(f"error: index {v} is outside '{what}', which is defined for {lo}..{hi}")


def _span(lo, hi):
    while lo <= hi:
        yield lo
        lo += 1


def _legs(order, closed, offset):
    n = len(order)
    for i in range(n if closed else n - 1):
        yield order[i] + offset, order[(i + 1) % n] + offset


def _position(order, v):
    return order.index(v) + 1 if v in order else 0
`;

export const BEES = String.raw`
class Rng:
    """mulberry32"""

    def __init__(self, seed):
        self.state = seed & 0xFFFFFFFF

    def next(self):
        self.state = (self.state + 0x6D2B79F5) & 0xFFFFFFFF
        t = self.state
        t = ((t ^ (t >> 15)) * (t | 1)) & 0xFFFFFFFF
        t ^= (t + (((t ^ (t >> 7)) * (t | 61)) & 0xFFFFFFFF)) & 0xFFFFFFFF
        return (t ^ (t >> 14)) / 4294967296

    def int(self, n):
        return math.floor(self.next() * n)


class Source:
    def __init__(self, state, cost):
        self.state = state
        self.cost = cost
        self.trials = 0


class BeeColony:
    """Artificial Bee Colony (Karaboga, 2005), adapted to discrete problems."""

    def __init__(self, colony, limit, cycles, seed):
        self.rng = Rng(seed)
        self.cycles = cycles
        self.cells = _sum(d["length"] for d in DECISIONS)
        count = max(2, colony // 2)
        self.limit = limit if limit is not None else count * self.cells
        self.sources = [self.scout() for _ in range(count)]
        self.best = self.sources[0].state
        self.best_cost = self.sources[0].cost
        for s in self.sources:
            self.remember(s)

    def solve(self):
        for _ in range(self.cycles):
            self.cycle()
        return self.best

    def cycle(self):
        sources, rng = self.sources, self.rng
        for i in range(len(sources)):
            self.forage(i)
        fitness = self.fitness()
        total = _sum(fitness)
        for _ in range(len(sources)):
            pick = rng.next() * total
            i = 0
            while i < len(sources) - 1 and pick >= fitness[i]:
                pick -= fitness[i]
                i += 1
            self.forage(i)
        worn = 0
        for i in range(1, len(sources)):
            if sources[i].trials > sources[worn].trials:
                worn = i
        if sources[worn].trials > self.limit:
            sources[worn] = self.scout()
            self.remember(sources[worn])

    def remember(self, source):
        if source.cost < self.best_cost:
            self.best_cost = source.cost
            self.best = source.state

    def scout(self):
        rng = self.rng
        state = []
        for d in DECISIONS:
            if d["encoding"] == "assign":
                state.append([rng.int(d["size"]) for _ in range(d["length"])])
                continue
            order = list(range(d["size"]))
            for i in range(d["size"] - 1, 0, -1):
                k = rng.int(i + 1)
                order[i], order[k] = order[k], order[i]
            state.append(order)
        return Source(state, cost(state))

    def fitness(self):
        low = min(s.cost for s in self.sources)
        scale = _sum(s.cost for s in self.sources) / len(self.sources) - low
        return [1 / (1 + (s.cost - low) / scale) if scale > 0 else 1 for s in self.sources]

    def forage(self, i):
        source = self.sources[i]
        other = self.rng.int(len(self.sources) - 1)
        if other >= i:
            other += 1
        candidate = self.neighbour(source.state, self.sources[other].state)
        new_cost = cost(candidate)
        source.trials = 0 if new_cost < source.cost else source.trials + 1
        if new_cost <= source.cost:
            source.state = candidate
            source.cost = new_cost
            self.remember(source)

    def neighbour(self, state, partner):
        rng = self.rng
        result = [list(cells) for cells in state]
        moves = 1
        while moves < 3 and rng.next() < 0.3:
            moves += 1
        for _ in range(moves):
            j = rng.int(self.cells)
            d = 0
            while j >= DECISIONS[d]["length"]:
                j -= DECISIONS[d]["length"]
                d += 1
            move = self.move_assign if DECISIONS[d]["encoding"] == "assign" else self.move_order
            move(DECISIONS[d], result[d], partner[d], j)
        return result

    def move_assign(self, d, x, partner, j):
        rng = self.rng
        old, theirs, size = x[j], partner[j], d["size"]
        r = rng.next()
        if size < 2:
            return
        if r < 0.25:
            if d["numeric"]:
                phi = 2 * rng.next() - 1
                x[j] = min(size - 1, max(0, math.floor(old + phi * (old - theirs) + 0.5)))
            else:
                x[j] = theirs
        elif r < 0.5:
            k = rng.int(d["length"])
            x[j] = x[k]
            x[k] = old
        if x[j] == old:
            x[j] = (old + 1 + rng.int(size - 1)) % size

    def move_order(self, d, x, partner, j):
        rng = self.rng
        r = rng.next()
        if d["size"] < 2:
            return
        k = rng.int(d["size"] - 1)
        if k >= j:
            k += 1
        if r < 0.2:
            p = x.index(partner[j])
            if p == j:
                p = k
            x[j], x[p] = x[p], x[j]
        elif r < 0.5 or d["length"] < d["size"]:
            x[j], x[k] = x[k], x[j]
        elif r < 0.8:
            a, b = min(j, k), max(j, k)
            x[a : b + 1] = x[a : b + 1][::-1]
        else:
            x.insert(k, x.pop(j))
`;

export const BRUTE = String.raw`
def candidates(d=0):
    """Every possible state, the last cell changing fastest."""
    if d == len(DECISIONS):
        yield []
        return
    size, length = DECISIONS[d]["size"], DECISIONS[d]["length"]
    if DECISIONS[d]["encoding"] == "assign":
        choices = itertools.product(range(size), repeat=length)
    else:
        choices = itertools.permutations(range(size), length)
    for cells in choices:
        for rest in candidates(d + 1):
            yield [list(cells)] + rest


def brute_force():
    best, best_cost = None, math.inf
    for state in candidates():
        c = cost(state)
        if c < best_cost:
            best, best_cost = state, c
    return best
`;

export const MAIN = String.raw`
def decode(state):
    solution = {}
    for d, cells in zip(DECISIONS, state):
        values = [d["values"][v] for v in cells[: d["length"]]]
        solution[d["name"]] = values if d["keys"] is None else dict(zip(d["keys"], values))
    return solution


def main():
    state = search()
    broken = [name for name, value in hard(state) if value != 0]
    result = {
        "problem": PROBLEM,
        "objective": objective(state),
        "feasible": not broken,
        "broken": broken,
        "solution": decode(state),
    }
    if "--json" in sys.argv[1:]:
        print(json.dumps(result))
        return
    print(f"{PROBLEM}: objective {result['objective']:g}, " + ("all hard constraints hold" if not broken else "BROKEN: " + "; ".join(broken)))
    for name, values in result["solution"].items():
        print(f"\n{name}")
        for key, value in values.items() if isinstance(values, dict) else enumerate(values, 1):
            print(f"  {key}: {value}")


if __name__ == "__main__":
    main()
`;
