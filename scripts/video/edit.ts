/**
 * Turns a recording into docs/video/nectar-demo.mp4 with narration and burned-in subtitles, and
 * writes the .srt file and the script. Needs ffmpeg.
 *
 *   npx tsx scripts/video/edit.ts AUDIO_DIR WORK_DIR
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [audio = "", work = ""] = process.argv.slice(2);
const WIDTH = 1920;
const HEIGHT = 1080;
/** Height of the subtitle band; the same as in record.ts. */
const BAND = 116;
const LONGEST = 84;

interface Line {
  readonly scene: string;
  readonly id: string;
  readonly text: string;
  readonly from: number;
  readonly to: number;
}
const lines = JSON.parse(readFileSync(join(work, "times.json"), "utf8")) as Line[];
const total = (lines.at(-1)?.to ?? 0) + 1.9;

/** Cut text into subtitles: whole sentences where they fit, otherwise even parts, best after a comma. */
function split(text: string): string[] {
  const parts: string[] = [];
  for (const sentence of text.split(/(?<=[.?]) /)) {
    const last = parts.at(-1);
    if (last !== undefined && last.length + sentence.length < LONGEST) {
      parts[parts.length - 1] = `${last} ${sentence}`;
      continue;
    }
    let rest = sentence;
    for (let n = Math.ceil(sentence.length / LONGEST); n > 1; n--) {
      const ideal = rest.length / n;
      const gaps = [...rest.matchAll(/ /g)].map((m) => m.index).filter((at) => at <= LONGEST);
      const cost = (at: number): number => Math.abs(at - ideal) - (/[,:]/.test(rest.charAt(at - 1)) ? 14 : 0);
      const cut = gaps.reduce((a, b) => (cost(b) < cost(a) ? b : a));
      parts.push(rest.slice(0, cut));
      rest = rest.slice(cut + 1);
    }
    parts.push(rest);
  }
  return parts;
}
const captions = lines.flatMap(({ text, from, to }) => {
  const parts = split(text);
  const length = parts.reduce((n, p) => n + p.length, 0);
  let at = from;
  return parts.map((part) => {
    const start = at;
    at += ((to - from) * part.length) / length;
    return { start, end: at, text: part };
  });
});

const two = (n: number): string => String(Math.floor(n)).padStart(2, "0");
function clock(t: number, separator: string): string {
  const ms = Math.round(t * 1000);
  return `${two(ms / 3600000)}:${two((ms / 60000) % 60)}:${two((ms / 1000) % 60)}${separator}${String(ms % 1000).padStart(3, "0")}`;
}
writeFileSync("docs/video/nectar-demo.srt", captions.map((c, i) => `${i + 1}\n${clock(c.start, ",")} --> ${clock(c.end, ",")}\n${c.text}\n`).join("\n"));
const ass = (t: number): string => clock(t, ".").slice(1, -1);
writeFileSync(
  join(work, "captions.ass"),
  `[Script Info]
PlayResX: ${WIDTH}
PlayResY: ${HEIGHT}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV
Style: D,Segoe UI,40,&H00F7FCFB,&H00222A1D,&H00222A1D,0,1,0,0,2,40,40,34

[Events]
Format: Layer, Start, End, Style, Text
${captions.map((c) => `Dialogue: 0,${ass(c.start)},${ass(c.end)},D,${c.text}`).join("\n")}
`,
);

const inputs = lines.flatMap(({ id }) => ["-i", resolve(audio, `${id}.wav`)]);
const delays = lines.map(({ from }, i) => `[${i + 1}:a]adelay=${Math.round(from * 1000)}:all=1[a${i}]`).join(";");
const mix = `${lines.map((_, i) => `[a${i}]`).join("")}amix=inputs=${lines.length}:normalize=0,loudnorm=I=-16:TP=-1.5,apad[a]`;
const picture = `[0:v]fps=30,scale=${WIDTH}:${HEIGHT - BAND},pad=${WIDTH}:${HEIGHT}:0:0:color=0x1d2a22,ass=captions.ass,format=yuv420p[v]`;
execFileSync(
  "ffmpeg",
  [
    ...["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", "frames.txt", ...inputs],
    ...["-filter_complex", `${picture};${delays};${mix}`, "-map", "[v]", "-map", "[a]", "-t", total.toFixed(2)],
    ...["-c:v", "libx264", "-preset", "medium", "-crf", "20", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-movflags", "+faststart"],
    resolve("docs/video/nectar-demo.mp4"),
  ],
  { cwd: work, stdio: "inherit" },
);

const short = (t: number): string => `${Math.floor(t / 60)}:${two(t % 60)}`;
const script = ["# Demo video script", "", `Length: ${short(total)}. 1920×1080, English subtitles burned in, and as a file in [nectar-demo.srt](nectar-demo.srt).`];
let scene = "";
for (const l of lines) {
  if (l.scene !== scene) script.push("", `## ${l.scene} (from ${short(l.from)})`, "");
  scene = l.scene;
  script.push(`- **${short(l.from)}** ${l.text}`);
}
script.push(
  "",
  "## How it was made",
  "",
  "- The picture is a recording of the live playground, driven by [record.ts](../../scripts/video/record.ts). Between scenes there are a few slides.",
  "- The voice is synthetic: Kokoro-82M (Apache-2.0), run locally by [speak.py](../../scripts/video/speak.py).",
  "- The text is in [segments.json](../../scripts/video/segments.json). [edit.ts](../../scripts/video/edit.ts) puts everything together.",
  "",
);
writeFileSync("docs/video/script.md", script.join("\n"));
console.log(`${total.toFixed(1)} s, ${captions.length} subtitles`);
