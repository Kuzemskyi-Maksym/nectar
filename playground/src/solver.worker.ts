import { compile, runtimeDiagnostic, solveSteps, type Diagnostic, type Snapshot, type Solution } from "../../src/index";

export type WorkerReply =
  | { readonly kind: "progress"; readonly snapshot: Snapshot }
  | { readonly kind: "done"; readonly solution: Solution }
  | { readonly kind: "failed"; readonly diagnostic: Diagnostic };

const reply = (message: WorkerReply): void => self.postMessage(message);

/** Receives program text, streams snapshots, ends with a solution. The page cancels by terminating it. */
self.onmessage = (event: MessageEvent<string>): void => {
  const { model } = compile(event.data);
  if (!model) return;
  try {
    const steps = solveSteps(model, 60);
    for (;;) {
      const step = steps.next();
      if (step.done) {
        reply({ kind: "done", solution: step.value });
        return;
      }
      reply({ kind: "progress", snapshot: step.value });
    }
  } catch (error) {
    reply({ kind: "failed", diagnostic: runtimeDiagnostic(error) });
  }
};
