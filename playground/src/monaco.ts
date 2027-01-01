import { editor, languages, MarkerSeverity, type IDisposable, type IRange } from "monaco-editor/editor.js";
import "monaco-editor/features/bracketMatching/register.js";
import "monaco-editor/features/clipboard/register.js";
import "monaco-editor/features/codeAction/register.js";
import "monaco-editor/features/comment/register.js";
import "monaco-editor/features/find/register.js";
import "monaco-editor/features/format/register.js";
import "monaco-editor/features/gotoError/register.js";
import "monaco-editor/features/hover/register.js";
import "monaco-editor/features/suggest/register.js";
import "monaco-editor/features/wordHighlighter/register.js";
import "monaco-editor/features/wordOperations/register.js";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import { BUILTINS, compile, EXPRESSION_KEYWORDS, formatText, showType, STATEMENT_KEYWORDS, type Compilation, type Diagnostic, type Span, type Sym } from "../../src/index";

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

const LANGUAGE = "nectar";
const SOFT_WORDS = ["weight", "with", "as", "of", "permutation", "distinct", "pairs", "tuples", "number", "bool"];

languages.register({ id: LANGUAGE, extensions: [".nec"] });
languages.setLanguageConfiguration(LANGUAGE, {
  comments: { lineComment: "#" },
  brackets: [["(", ")"], ["[", "]"], ["{", "}"]],
  autoClosingPairs: [
    { open: "(", close: ")" },
    { open: "[", close: "]" },
    { open: "{", close: "}" },
    { open: '"', close: '"', notIn: ["string", "comment"] },
  ],
  wordPattern: /[\p{L}_][\p{L}\p{N}_]*/u,
});
languages.setMonarchTokensProvider(LANGUAGE, {
  unicode: true,
  statements: [...STATEMENT_KEYWORDS],
  words: [...EXPRESSION_KEYWORDS, ...SOFT_WORDS],
  builtins: Object.keys(BUILTINS),
  tokenizer: {
    root: [
      [/#.*$/, "comment"],
      [/"(?:[^"\\]|\\.)*"?/, "string"],
      [/\d[\d_]*(?:\.\d+)?/, "number"],
      [/[\p{L}_][\p{L}\p{N}_]*(?=\()/u, { cases: { "@statements": "keyword", "@words": "operator.word", "@builtins": "function", "@default": "identifier" } }],
      [/[\p{L}_][\p{L}\p{N}_]*/u, { cases: { "@statements": "keyword", "@words": "operator.word", "@default": "identifier" } }],
      [/->|\.\.|[=!<>]=|[-+*/<>=]/, "operator"],
    ],
  },
});

editor.defineTheme("nectar", {
  base: "vs",
  inherit: true,
  rules: [
    { token: "", foreground: "1d2a22" },
    { token: "comment", foreground: "66756a", fontStyle: "italic" },
    { token: "keyword", foreground: "5b34b0", fontStyle: "bold" },
    { token: "operator.word", foreground: "5b34b0" },
    { token: "operator", foreground: "51605a" },
    { token: "function", foreground: "00695a" },
    { token: "string", foreground: "8a5a00" },
    { token: "number", foreground: "b02a30" },
  ],
  colors: {
    "editor.background": "#fbfcf7",
    "editorLineNumber.foreground": "#a3aea4",
    "editorLineNumber.activeForeground": "#1d2a22",
    "editor.lineHighlightBackground": "#f1f4ea",
    "editor.lineHighlightBorder": "#00000000",
    "editor.selectionBackground": "#f8dd8a",
    "editorError.foreground": "#b3261e",
    "editorWarning.foreground": "#9a6700",
    "editorCursor.foreground": "#5b34b0",
  },
});

function rangeOf(compiled: Compilation, span: Span): IRange {
  const a = compiled.source.position(span.start);
  const b = compiled.source.position(Math.max(span.end, span.start + 1));
  return { startLineNumber: a.line, startColumn: a.col, endLineNumber: b.line, endColumn: b.col };
}

/** One line about a symbol, as shown on hover and in completions. */
function describe(s: Sym): string {
  switch (s.kind) {
    case "set":
      return s.labels ? `set ${s.name}: ${s.size} members` : `set ${s.name} = ${s.lo}..${s.lo + s.size - 1}`;
    case "data":
      return `data ${s.name}: ${showType(s.type)}`;
    case "decision":
      return `decide ${s.name}: ${s.shape === "distinct" ? showType(s.type).replace("-> ", "-> distinct ") : showType(s.type)}`;
    case "let":
      return `let ${s.name}: ${showType(s.type)}`;
    case "soft":
      return `soft ${s.name}: weighted penalty (number)`;
    case "local":
      return `${s.name}: ${showType(s.type)}`;
  }
}

const KEYWORD_HELP: Readonly<Record<string, string>> = {
  hard: "A rule that must hold.",
  soft: "A wish. Breaking it adds its weight to the cost.",
  decide: "Something the solver chooses.",
  minimize: "The goal: smaller is better.",
  maximize: "The goal: larger is better.",
  show: "How the playground draws a decision.",
  solve: "Which solver to use, and its settings.",
};

languages.registerHoverProvider(LANGUAGE, {
  provideHover(model, position) {
    const word = model.getWordAtPosition(position);
    if (!word) return null;
    const compiled = compile(model.getValue());
    const offset = model.getOffsetAt({ lineNumber: position.lineNumber, column: word.startColumn });
    const ref = [...compiled.checked.refs].find(([name]) => name.span.start === offset);
    const symbol = ref?.[1] ?? [...compiled.checked.symbols.values()].find((s) => s.span.start === offset);
    const builtin = Object.hasOwn(BUILTINS, word.word) ? BUILTINS[word.word] : undefined;
    const text = symbol
      ? `\`\`\`nectar\n${describe(symbol)}\n\`\`\``
      : builtin
        ? `\`\`\`nectar\n${builtin.signature}\n\`\`\`\n${builtin.doc}`
        : Object.hasOwn(KEYWORD_HELP, word.word)
          ? KEYWORD_HELP[word.word]
          : undefined;
    return text ? { contents: [{ value: text }] } : null;
  },
});

languages.registerCompletionItemProvider(LANGUAGE, {
  triggerCharacters: ['"'],
  provideCompletionItems(model, position) {
    const word = model.getWordUntilPosition(position);
    const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
    const symbols = [...compile(model.getValue()).checked.symbols.values()];
    const before = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
    if ((before.split('"').length - 1) % 2 === 1) {
      const members = new Set(symbols.flatMap((s) => (s.kind === "set" ? (s.labels ?? []) : [])));
      return { suggestions: [...members].map((label) => ({ label, kind: languages.CompletionItemKind.EnumMember, insertText: label, range })) };
    }
    const { CompletionItemKind: Kind } = languages;
    return {
      suggestions: [
        ...symbols.map((s) => ({ label: s.name, detail: describe(s), kind: s.kind === "set" ? Kind.Enum : Kind.Variable, insertText: s.name, range })),
        ...Object.entries(BUILTINS).map(([name, b]) => ({ label: name, detail: b.signature, documentation: b.doc, kind: Kind.Function, insertText: name, range })),
        ...[...STATEMENT_KEYWORDS, ...EXPRESSION_KEYWORDS].map((k) => ({ label: k, kind: Kind.Keyword, insertText: k, range })),
      ],
    };
  },
});

languages.registerDocumentFormattingEditProvider(LANGUAGE, {
  provideDocumentFormattingEdits(model) {
    const text = formatText(model.getValue());
    return text === undefined ? [] : [{ range: model.getFullModelRange(), text }];
  },
});

/** "Did you mean" suggestions double as one-click fixes. */
languages.registerCodeActionProvider(LANGUAGE, {
  provideCodeActions(model, range) {
    const compiled = compile(model.getValue());
    const actions = compiled.diagnostics.flatMap((d) => {
      if (d.fix === undefined) return [];
      const at = rangeOf(compiled, d.span);
      if (range.startLineNumber > at.endLineNumber || range.endLineNumber < at.startLineNumber) return [];
      return [{ title: `Replace with ${d.fix}`, kind: "quickfix", isPreferred: true, edit: { edits: [{ resource: model.uri, versionId: model.getVersionId(), textEdit: { range: at, text: d.fix } }] } }];
    });
    return { actions, dispose: () => undefined };
  },
});

export interface EditorHandle {
  readonly setText: (text: string) => void;
  readonly format: () => void;
  readonly reveal: (line: number, col: number) => void;
  readonly mark: (compiled: Compilation, extra: readonly Diagnostic[]) => void;
  readonly dispose: () => void;
}

export function mountEditor(host: HTMLElement, text: string, onChange: (text: string) => void, onRun: () => void): EditorHandle {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const instance = editor.create(host, {
    value: text,
    language: LANGUAGE,
    theme: "nectar",
    ariaLabel: "Nectar program",
    fontFamily: '"JetBrains Mono Variable", monospace',
    fontSize: rem * 0.875,
    lineHeight: rem * 1.45,
    minimap: { enabled: false },
    automaticLayout: true,
    scrollBeyondLastLine: false,
    wordWrap: "on",
    wrappingIndent: "indent",
    padding: { top: 14, bottom: 14 },
    renderLineHighlight: "line",
    overviewRulerLanes: 0,
    scrollbar: { verticalScrollbarSize: 9, horizontalScrollbarSize: 9, useShadows: false },
    lineNumbersMinChars: 3,
    fixedOverflowWidgets: true,
    quickSuggestions: { other: true, strings: true, comments: false },
    // Tab leaves the editor when there is nothing to indent with it: programs are flat lists of lines.
    tabFocusMode: true,
  });
  const listeners: IDisposable[] = [
    instance.onDidChangeModelContent(() => onChange(instance.getValue())),
    instance.onKeyDown((e) => {
      if ((e.ctrlKey || e.metaKey) && e.browserEvent.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        onRun();
      }
    }),
  ];
  // Monaco measures glyphs once; measure again when the web font has arrived.
  void document.fonts.ready.then(() => editor.remeasureFonts());
  return {
    setText: (value) => {
      if (value === instance.getValue()) return;
      const model = instance.getModel();
      if (!model) return;
      instance.executeEdits("load", [{ range: model.getFullModelRange(), text: value }]);
      instance.setScrollTop(0);
      instance.setPosition({ lineNumber: 1, column: 1 });
    },
    format: () => void instance.getAction("editor.action.formatDocument")?.run(),
    reveal: (lineNumber, column) => {
      instance.setPosition({ lineNumber, column });
      instance.revealLineInCenterIfOutsideViewport(lineNumber);
      instance.focus();
    },
    mark: (compiled, extra) => {
      const model = instance.getModel();
      if (!model) return;
      const markers = [...compiled.diagnostics, ...extra].map((d) => ({
        ...rangeOf(compiled, d.span),
        severity: d.severity === "error" ? MarkerSeverity.Error : MarkerSeverity.Warning,
        message: d.help ? `${d.message}\n${d.help}` : d.message,
        code: d.code,
        source: "nectar",
      }));
      editor.setModelMarkers(model, LANGUAGE, markers);
    },
    dispose: () => {
      for (const l of listeners) l.dispose();
      instance.getModel()?.dispose();
      instance.dispose();
    },
  };
}
