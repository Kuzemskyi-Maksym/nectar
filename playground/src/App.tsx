import { useEffect, useRef, useState } from "react";
import { compile, emitPython, renderDiagnostic, type Compilation, type Diagnostic, type Snapshot, type Solution } from "../../src/index";
import { ConvergenceChart } from "./Chart";
import { EXAMPLES } from "./examples";
import { mountEditor, type EditorHandle } from "./monaco";
import { Decisions } from "./Result";
import { decodeProgram, encodeProgram } from "./share";
import type { WorkerReply } from "./solver.worker";
import SolverWorker from "./solver.worker?worker";
import { STEPS } from "./tutorial";

const REPO = "https://github.com/Kuzemskyi-Maksym/nectar";
const START = EXAMPLES[0]?.code ?? "";

type Run =
  | { readonly kind: "idle" }
  | { readonly kind: "running"; readonly compiled: Compilation; readonly snapshot: Snapshot | undefined }
  | { readonly kind: "done"; readonly compiled: Compilation; readonly solution: Solution }
  | { readonly kind: "stopped"; readonly compiled: Compilation; readonly snapshot: Snapshot | undefined };

const show = (v: number): string => (Math.round(v * 1e3) / 1e3).toLocaleString("en-US");
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Text with `code` spans. */
function Prose({ text }: { readonly text: string }) {
  return <p>{text.split("`").map((part, i) => (i % 2 === 1 ? <code key={i}>{part}</code> : part))}</p>;
}

function Verdict({ compiled, solution }: { readonly compiled: Compilation; readonly solution: Solution }) {
  const rules = compiled.checked.hard.length;
  const good = solution.feasible;
  return (
    <header className={good ? "verdict" : "verdict bad"}>
      <div>
        <p className="objective">{compiled.checked.objective || solution.soft.length > 0 ? show(solution.objective) : good ? "Solved" : "Unsolved"}</p>
        {(compiled.checked.objective ?? solution.soft.length > 0) && <p className="quiet">{compiled.checked.objective?.sense === "maximize" ? "objective, larger is better" : "objective, smaller is better"}</p>}
      </div>
      <div>
        <p>
          <strong>{good ? (rules === 0 ? "✓ No hard rules to break" : `✓ ${rules === 1 ? "The hard rule holds" : rules === 2 ? "Both hard rules hold" : `All ${rules} hard rules hold`}`) : `✗ ${plural(solution.broken.length, "hard rule")} broken`}</strong>
        </p>
        <p className="quiet">
          {solution.proven ? "Proven optimal: every candidate was tried." : good ? "Best found. The bees cannot prove that nothing better exists." : "The rules may contradict each other, or the bees need more cycles."}
        </p>
      </div>
    </header>
  );
}

function Terms({ solution }: { readonly solution: Solution }) {
  if (solution.broken.length + solution.soft.length === 0) return null;
  return (
    <ul className="terms">
      {solution.broken.map((t) => (
        <li key={`h${t.label}`} className="bad">
          <code>{t.label}</code> is broken
        </li>
      ))}
      {solution.soft.map((t, i) => (
        <li key={`s${i}`}>
          <code>{t.label}</code> {t.value === 0 ? "fully granted" : `costs ${show(t.value)}`}
        </li>
      ))}
    </ul>
  );
}

function Results({ run }: { readonly run: Run }) {
  if (run.kind === "idle") {
    return (
      <div className="blank">
        <h2>Nothing solved yet</h2>
        <p>
          Press <strong>Run</strong> or <kbd>Ctrl</kbd> <kbd>Enter</kbd>. The program is compiled and solved here, in your browser.
        </p>
      </div>
    );
  }
  const { compiled } = run;
  const view = run.kind === "done" ? run.solution : run.snapshot;
  const unit = compiled.model?.solver.backend === "brute" ? "candidate" : "cycle";
  return (
    <>
      {run.kind === "done" ? (
        <Verdict compiled={compiled} solution={run.solution} />
      ) : (
        <header className="verdict">
          <div>
            <p className="objective">{view?.history.at(-1) ? show(view.history.at(-1)?.objective ?? 0) : "…"}</p>
            <p className="quiet">best so far</p>
          </div>
          <div>
            <p>
              <strong>{run.kind === "running" ? `Searching: ${Math.round((run.snapshot?.progress ?? 0) * 100)}%` : "Stopped early"}</strong>
            </p>
            <progress value={run.snapshot?.progress ?? 0} />
          </div>
        </header>
      )}
      {run.kind === "done" && <Terms solution={run.solution} />}
      {view && <Decisions compiled={compiled} state={view.state} />}
      {view && <ConvergenceChart history={view.history} unit={unit} />}
      {run.kind === "done" && (
        <p className="quiet">
          {run.solution.evaluations.toLocaleString("en-US")} candidates in {Math.round(run.solution.millis)} ms
        </p>
      )}
    </>
  );
}

function PythonView({ compiled }: { readonly compiled: Compilation }) {
  if (!compiled.model) return <p className="blank">Fix the errors first; then the Python version appears here.</p>;
  const code = emitPython(compiled.model, compiled.checked);
  const download = (): void => {
    const url = URL.createObjectURL(new Blob([code], { type: "text/x-python" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${compiled.checked.name.toLowerCase()}.py`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="python">
      <div>
        <p>A single file for Python 3.9 or newer, without dependencies. From the same seed it finds the same solution.</p>
        <button onClick={download}>Download .py</button>
      </div>
      {/* Focusable so that it can be scrolled from the keyboard. */}
      <pre tabIndex={0}>{code}</pre>
    </div>
  );
}

export function App() {
  const [text, setText] = useState(START);
  const [side, setSide] = useState<"examples" | "tutorial">("examples");
  const [output, setOutput] = useState<"solution" | "python">("solution");
  const [run, setRun] = useState<Run>({ kind: "idle" });
  const [crash, setCrash] = useState<readonly Diagnostic[]>([]);
  const [note, setNote] = useState("");
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorHandle>(undefined);
  const worker = useRef<Worker>(undefined);
  const start = useRef<() => void>(() => undefined);
  const compiled = compile(text);
  const problems = [...compiled.diagnostics, ...crash];

  const stop = (): void => {
    worker.current?.terminate();
    worker.current = undefined;
    setRun((r) => (r.kind === "running" ? { kind: "stopped", compiled: r.compiled, snapshot: r.snapshot } : r));
  };

  const solveNow = (): void => {
    if (!compiled.model) return;
    worker.current?.terminate();
    const w = new SolverWorker();
    worker.current = w;
    setCrash([]);
    setOutput("solution");
    setRun({ kind: "running", compiled, snapshot: undefined });
    w.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      if (data.kind === "progress") {
        setRun({ kind: "running", compiled, snapshot: data.snapshot });
        return;
      }
      w.terminate();
      if (data.kind === "done") setRun({ kind: "done", compiled, solution: data.solution });
      else {
        setRun({ kind: "idle" });
        setCrash([data.diagnostic]);
      }
    };
    w.postMessage(text);
  };

  useEffect(() => {
    start.current = solveNow;
  });

  useEffect(() => {
    if (!host.current) return;
    const handle = mountEditor(
      host.current,
      START,
      (value) => {
        setText(value);
        setCrash([]);
      },
      () => start.current(),
    );
    editor.current = handle;
    const open = async (): Promise<void> => {
      const hash = new URLSearchParams(location.hash.slice(1));
      const code = hash.get("code");
      const example = EXAMPLES.find((e) => e.id === hash.get("example"));
      if (example) handle.setText(example.code);
      if (code === null) return;
      const shared = await decodeProgram(code);
      if (shared === undefined) setNote("This link is damaged, so an example was opened instead.");
      else handle.setText(shared);
    };
    const onHash = (): void => void open();
    onHash();
    window.addEventListener("hashchange", onHash);
    return () => {
      window.removeEventListener("hashchange", onHash);
      worker.current?.terminate();
      handle.dispose();
    };
  }, []);

  useEffect(() => {
    editor.current?.mark(compile(text), crash);
  }, [text, crash]);

  const load = (code: string): void => {
    stop();
    setRun({ kind: "idle" });
    setOutput("solution");
    editor.current?.setText(code);
  };

  const share = async (): Promise<void> => {
    const url = `${location.origin}${location.pathname}#code=${await encodeProgram(text)}`;
    history.replaceState(null, "", url);
    try {
      await navigator.clipboard.writeText(url);
      setNote("Link copied. It contains the whole program.");
    } catch {
      setNote("The link is in the address bar. It contains the whole program.");
    }
  };

  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(""), 5000);
    return () => clearTimeout(timer);
  }, [note]);

  const errors = problems.filter((d) => d.severity === "error").length;
  const stale = run.kind !== "idle" && run.compiled.source.text !== text;
  return (
    <div className="app">
      <header className="top">
        <h1>Nectar</h1>
        <p>Say what a good answer is. The bees find one.</p>
        <p className="note" role="status">{note}</p>
        <nav>
          <a href={REPO}>GitHub</a>
          <button onClick={() => editor.current?.format()} disabled={errors > 0}>Format</button>
          <button onClick={() => void share()}>Share</button>
          {run.kind === "running" ? (
            <button className="run" onClick={stop}>Stop</button>
          ) : (
            <button className="run" onClick={solveNow} disabled={!compiled.model}>Run</button>
          )}
        </nav>
      </header>

      <aside className="side" aria-label="Learn">
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={side === "examples"} onClick={() => setSide("examples")}>Examples</button>
          <button role="tab" aria-selected={side === "tutorial"} onClick={() => setSide("tutorial")}>Tutorial</button>
        </div>
        {side === "examples" ? (
          <ul className="examples">
            {EXAMPLES.map((e) => (
              <li key={e.id}>
                <button aria-current={e.code === text} onClick={() => load(e.code)}>
                  <strong>{e.title}</strong>
                  <span>{e.about}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <ol className="steps">
            {STEPS.map((s) => (
              <li key={s.title}>
                <h3>{s.title}</h3>
                <Prose text={s.text} />
                <button onClick={() => load(s.code)}>Open this step</button>
              </li>
            ))}
          </ol>
        )}
      </aside>

      <main className="work">
        <div className="editor" ref={host} />
        <section className="problems" aria-label="Problems" aria-live="polite">
          <h2 className={errors > 0 ? "bad" : ""}>{problems.length === 0 ? "No problems" : errors > 0 ? plural(errors, "error") : plural(problems.length, "warning")}</h2>
          {problems.map((d, i) => {
            const at = compiled.source.position(d.span.start);
            return (
              <button key={i} onClick={() => editor.current?.reveal(at.line, at.col)} title="Go to this place">
                <pre>{renderDiagnostic(compiled.source, d)}</pre>
              </button>
            );
          })}
        </section>
      </main>

      <section className="output" aria-label="Output">
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={output === "solution"} onClick={() => setOutput("solution")}>Solution</button>
          <button role="tab" aria-selected={output === "python"} onClick={() => setOutput("python")}>Python</button>
          {stale && output === "solution" && <span className="quiet">The program has changed since this run.</span>}
        </div>
        <div className="pane">{output === "solution" ? <Results run={run} /> : <PythonView compiled={compiled} />}</div>
      </section>
    </div>
  );
}
