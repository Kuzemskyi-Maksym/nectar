import type { Compilation, DecisionSymbol } from "../../src/index";
import { keyName, memberName, valueName } from "../../src/solve/solve";

/** Checked with a colour-vision simulator; every mark also carries its name as text. */
const COLORS = ["#dda200", "#6b46c1", "#009e86", "#e0453a", "#2f7fe0", "#b23a8e", "#6e8b00", "#8a4b20"];
const OTHER = "#8b968d";
const INK_ON = ["#1d2a22", "#fff", "#fff", "#fff", "#fff", "#fff", "#fff", "#fff"];

type Cells = readonly number[];

function GroupsView({ d, cells }: { readonly d: DecisionSymbol; readonly cells: Cells }) {
  // Show empty values too when there are only a few: an unused day is part of the answer.
  const size = d.to?.size ?? 2;
  const values = size <= 12 ? Array.from({ length: size }, (_, v) => v) : [...new Set(cells)].sort((a, b) => a - b);
  return (
    <div className="groups">
      {values.map((v) => {
        const keys = cells.flatMap((c, i) => (c === v ? [keyName(d, i)] : []));
        return (
          <section key={v} className={keys.length === 0 ? "group empty" : "group"}>
            <h4>
              {d.to?.labels ? valueName(d, v) : `${d.name} ${valueName(d, v)}`}
            </h4>
            {keys.length === 0 ? <p>free</p> : <ul>{keys.map((k) => <li key={k}>{k}</li>)}</ul>}
          </section>
        );
      })}
    </div>
  );
}

function TableView({ d, cells }: { readonly d: DecisionSymbol; readonly cells: Cells }) {
  const [rows, columns] = d.from;
  if (d.from.length === 2 && rows && columns) {
    return (
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>{rows.name}</th>
              {Array.from({ length: columns.size }, (_, c) => <th key={c} scope="col">{memberName(columns, c)}</th>)}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows.size }, (_, r) => (
              <tr key={r}>
                <th scope="row">{memberName(rows, r)}</th>
                {Array.from({ length: columns.size }, (_, c) => <td key={c}>{valueName(d, cells[r * columns.size + c] ?? 0)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (!d.to) {
    const list = (v: number): string[] => cells.flatMap((c, i) => (c === v ? [keyName(d, i)] : []));
    return (
      <div className="chips">
        <ul aria-label="Chosen">{list(1).map((k) => <li key={k}>{k}</li>)}</ul>
        {list(0).length > 0 && <p className="quiet">Not chosen: {list(0).join(", ")}</p>}
      </div>
    );
  }
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">{d.shape === "permutation" ? "place" : d.from.map((f) => f.name).join(", ")}</th>
            <th scope="col">{d.name}</th>
          </tr>
        </thead>
        <tbody>
          {cells.map((v, c) => (
            <tr key={c}>
              <th scope="row">{keyName(d, c)}</th>
              <td>{valueName(d, v)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Label = readonly [x: number, y: number, anchor: "start" | "middle" | "end"];

/** For each point, the label spot that covers the fewest points, roads and labels placed before it. */
function labels(points: readonly (readonly [number, number])[], names: readonly string[]): Label[] {
  type Box = readonly [x0: number, y0: number, x1: number, y1: number];
  const overlap = (a: Box, b: Box): number => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const taken: Box[] = points.map(([x, y]) => [x - 6, y - 6, x + 6, y + 6]);
  // Small boxes along every road stand in for the line itself.
  const roads = points.flatMap(([x, y], i): Box[] => {
    const [nx, ny] = points[(i + 1) % points.length] ?? [x, y];
    const steps = Math.ceil(Math.hypot(nx - x, ny - y) / 6);
    return Array.from({ length: steps }, (_, k) => {
      const cx = x + ((nx - x) * k) / steps;
      const cy = y + ((ny - y) * k) / steps;
      return [cx - 2, cy - 2, cx + 2, cy + 2];
    });
  });
  return points.map(([x, y], i) => {
    const w = (names[i]?.length ?? 0) * 7;
    const spots: Label[] = [[x + 10, y, "start"], [x - 10, y, "end"], [x, y - 14, "middle"], [x, y + 15, "middle"], [x + 8, y - 11, "start"], [x + 8, y + 11, "start"], [x - 8, y - 11, "end"], [x - 8, y + 11, "end"]];
    const boxed = spots.map((spot) => {
      const left = spot[0] - (spot[2] === "start" ? 0 : spot[2] === "end" ? w : w / 2);
      const box: Box = [left, spot[1] - 7, left + w, spot[1] + 7];
      const cost = taken.reduce((n, t) => n + 3 * overlap(box, t), 0) + roads.reduce((n, r) => n + overlap(box, r), 0);
      return { spot, box, cost };
    });
    const best = boxed.reduce((a, b) => (b.cost < a.cost ? b : a));
    taken.push(best.box);
    return best.spot;
  });
}

function RouteView({ d, cells, points }: { readonly d: DecisionSymbol; readonly cells: Cells; readonly points: readonly number[] }) {
  const xs = points.filter((_, i) => i % 2 === 0);
  const ys = points.filter((_, i) => i % 2 === 1);
  const W = 600;
  const pad = { x: 84, y: 26 };
  const spanX = Math.max(...xs) - Math.min(...xs) || 1;
  const spanY = Math.max(...ys) - Math.min(...ys) || 1;
  const scale = Math.min((W - 2 * pad.x) / spanX, 380 / spanY);
  const H = spanY * scale + 2 * pad.y;
  const at = (v: number): [number, number] => [
    pad.x + ((xs[v] ?? 0) - Math.min(...xs)) * scale + (W - 2 * pad.x - spanX * scale) / 2,
    H - pad.y - ((ys[v] ?? 0) - Math.min(...ys)) * scale,
  ];
  const path = `M${cells.map((v) => at(v).join(" ")).join("L")}Z`;
  const names = cells.map((v) => (d.to ? memberName(d.to, v) : String(v)));
  return (
    <svg className="route" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Round trip: ${names.join(", ")}`}>
      <path d={path} />
      {labels(cells.map(at), names).map(([lx, ly, anchor], i) => {
        const [x, y] = at(cells[i] ?? 0);
        return (
          <g key={i}>
            <circle cx={x} cy={y} r={5} />
            <text x={lx} y={ly} dy="0.34em" textAnchor={anchor}>{names[i]}</text>
          </g>
        );
      })}
    </svg>
  );
}

/** Node positions from a small deterministic spring layout. */
function layout(n: number, edges: readonly (readonly [number, number])[]): [number, number][] {
  const p = Array.from({ length: n }, (_, i): [number, number] => [Math.cos((2 * Math.PI * i) / n), Math.sin((2 * Math.PI * i) / n)]);
  for (let round = 0; round < 400; round++) {
    const heat = 0.08 * (1 - round / 400);
    const force = p.map(() => [0, 0] as [number, number]);
    const pull = (a: number, b: number, strength: (distance: number) => number): void => {
      const pa = p[a] as [number, number];
      const pb = p[b] as [number, number];
      const dx = pb[0] - pa[0];
      const dy = pb[1] - pa[1];
      const length = Math.hypot(dx, dy) || 0.01;
      const s = strength(length) / length;
      const fa = force[a] as [number, number];
      const fb = force[b] as [number, number];
      fa[0] += dx * s;
      fa[1] += dy * s;
      fb[0] -= dx * s;
      fb[1] -= dy * s;
    };
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) pull(a, b, (l) => -0.35 / l);
    for (const [a, b] of edges) pull(a, b, (l) => l * l);
    p.forEach((q, i) => {
      const [fx, fy] = force[i] as [number, number];
      const length = Math.hypot(fx, fy) || 1;
      q[0] += (fx / length) * Math.min(length, heat);
      q[1] += (fy / length) * Math.min(length, heat);
    });
  }
  return p;
}

function GraphView({ d, cells, rows }: { readonly d: DecisionSymbol; readonly cells: Cells; readonly rows: readonly number[] }) {
  const set = d.from[0];
  const edges = Array.from({ length: rows.length / 2 }, (_, i) => [(rows[2 * i] ?? 0) - (set?.lo ?? 0), (rows[2 * i + 1] ?? 0) - (set?.lo ?? 0)] as const);
  const p = layout(cells.length, edges);
  const W = 600;
  const H = 400;
  const range = (axis: 0 | 1): [number, number] => [Math.min(...p.map((q) => q[axis])), Math.max(...p.map((q) => q[axis]))];
  const [x0, x1] = range(0);
  const [y0, y1] = range(1);
  const at = (i: number): [number, number] => [
    70 + (((p[i]?.[0] ?? 0) - x0) / (x1 - x0 || 1)) * (W - 140),
    34 + (((p[i]?.[1] ?? 0) - y0) / (y1 - y0 || 1)) * (H - 68),
  ];
  const used = [...new Set(cells)].sort((a, b) => a - b);
  return (
    <figure className="graph">
      <ul className="legend">
        {used.map((v) => (
          <li key={v}>
            <span style={{ background: COLORS[v] ?? OTHER }} />
            {valueName(d, v)}
          </li>
        ))}
      </ul>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={cells.map((v, i) => `${keyName(d, i)}: ${valueName(d, v)}`).join(", ")}>
        {edges.map(([a, b], i) => {
          const [ax, ay] = at(a);
          const [bx, by] = at(b);
          return <line key={i} className={cells[a] === cells[b] ? "clash" : ""} x1={ax} y1={ay} x2={bx} y2={by} />;
        })}
        {cells.map((v, i) => {
          const [x, y] = at(i);
          const name = keyName(d, i);
          const w = name.length * 7.6 + 24;
          return (
            <g key={i}>
              <title>{`${name}: ${valueName(d, v)}`}</title>
              <rect x={x - w / 2} y={y - 15} width={w} height={30} rx={15} fill={COLORS[v] ?? OTHER} />
              <text x={x} y={y} dy="0.34em" textAnchor="middle" style={{ fill: INK_ON[v] ?? "#fff" }}>{name}</text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

function DecisionView({ compiled, d, cells }: { readonly compiled: Compilation; readonly d: DecisionSymbol; readonly cells: Cells }) {
  const show = compiled.checked.shows.find((s) => s.target.text === d.name);
  const data = show?.using ? compiled.checked.symbols.get(show.using.text) : undefined;
  const view = show?.view.text;
  if (view === "route" && data?.kind === "data") return <RouteView d={d} cells={cells} points={data.cells} />;
  if (view === "graph" && data?.kind === "data") return <GraphView d={d} cells={cells} rows={data.cells} />;
  if (view === "groups") return <GroupsView d={d} cells={cells} />;
  return <TableView d={d} cells={cells} />;
}

export function Decisions({ compiled, state }: { readonly compiled: Compilation; readonly state: readonly Cells[] }) {
  return compiled.checked.decisions.map((d, i) => (
    <section key={d.name} className="decision">
      <h3>{d.name}</h3>
      <DecisionView compiled={compiled} d={d} cells={state[i] ?? []} />
    </section>
  ));
}
