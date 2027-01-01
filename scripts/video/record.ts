/**
 * Records the demo video from the live playground.
 *
 *   npx tsx scripts/video/record.ts AUDIO_DIR WORK_DIR
 *
 * AUDIO_DIR is the output of speak.py. Each narration segment has one action below; the next segment
 * starts when both the speech and the action are over. Afterwards, edit.ts makes the video.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Page } from "@playwright/test";

const [audio = "", work = ""] = process.argv.slice(2);
const SITE = process.env["BASE_URL"] ?? "https://nectar-coral.vercel.app";
const WIDTH = 1920;
const HEIGHT = 1080;
/** The band below the page, where the subtitles go. */
const BAND = 116;
const PAUSE = 0.7;

interface Segment {
  readonly scene: string;
  readonly id: string;
  readonly text: string;
}
const segments = JSON.parse(readFileSync("scripts/video/segments.json", "utf8")) as Segment[];
const seconds = JSON.parse(readFileSync(join(audio, "seconds.json"), "utf8")) as Record<string, number>;

const PROGRAM = `problem ExamSchedule

set Exams = [
  "Math", "Physics", "Programming", "English", "History",
]
set Slots = 1..6

data conflicts: pairs<Exams> = [
  ("Math", "Physics"), ("Math", "Programming"),
  ("Physics", "English"),
]

decide slot: Exams -> Slots

hard no_clash: all (a, b) in conflicts: slot[a] != slot[b]
soft gaps weight 2: all (a, b) in conflicts:
  abs(slot[a] - slot[b]) >= 2

minimize max(slot) + gaps

show slot as groups
`;

const frames = join(work, "frames");
rmSync(frames, { recursive: true, force: true });
mkdirSync(frames, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT - BAND }, permissions: ["clipboard-read", "clipboard-write"] });
// Headless browsers draw no pointer, so the page gets one.
await context.addInitScript(() => {
  addEventListener("DOMContentLoaded", () => {
    const dot = document.createElement("div");
    dot.style.cssText = "position:fixed;z-index:99999;width:26px;height:26px;margin:-13px;border-radius:50%;background:#5b34b055;border:2px solid #5b34b0;pointer-events:none;left:-50px;transition:transform .12s";
    document.body.append(dot);
    addEventListener("mousemove", (e) => Object.assign(dot.style, { left: `${e.clientX}px`, top: `${e.clientY}px` }), true);
    addEventListener("mousedown", () => (dot.style.transform = "scale(.6)"), true);
    addEventListener("mouseup", () => (dot.style.transform = ""), true);
  });
});
const page = await context.newPage();
const wait = (s: number): Promise<void> => page.waitForTimeout(s * 1000);

async function click(target: ReturnType<Page["locator"]>): Promise<void> {
  const box = await target.boundingBox();
  if (!box) throw new Error("target is not visible");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 25 });
  await wait(0.25);
  await page.mouse.down();
  await wait(0.1);
  await page.mouse.up();
}

/** Outline the lines that contain the given pieces of text. */
async function spotlight(...pieces: string[]): Promise<void> {
  await page.evaluate((wanted) => {
    document.getElementById("spot")?.remove();
    if (wanted.length === 0) return;
    const rows = [...document.querySelectorAll(".view-line")].filter((l) => wanted.some((w) => (l.textContent ?? "").replaceAll("\u00a0", " ").includes(w))).map((l) => l.getBoundingClientRect());
    const top = Math.min(...rows.map((r) => r.top)) - 4;
    const bottom = Math.max(...rows.map((r) => r.bottom)) + 4;
    const host = document.querySelector(".editor")?.getBoundingClientRect();
    const spot = document.createElement("div");
    spot.id = "spot";
    spot.style.cssText = `position:fixed;z-index:999;left:${(host?.left ?? 0) + 8}px;width:${(host?.width ?? 0) - 24}px;top:${top}px;height:${bottom - top}px;border:3px solid #f2b705;background:#f2b70522;border-radius:8px;pointer-events:none`;
    document.body.append(spot);
  }, pieces);
}

const slide = (id: string) => async (): Promise<void> => void (await page.goto(`${pathToFileURL(resolve("scripts/video/slides.html")).href}#${id}`));
const site = async (): Promise<void> => {
  await page.goto(`${SITE}/?present`);
  await page.getByRole("heading", { name: "No problems" }).waitFor();
};
const runIt = async (): Promise<void> => {
  await click(page.getByRole("button", { name: "Run", exact: true }));
  await page.locator(".verdict strong").filter({ hasText: /✓/ }).waitFor({ timeout: 30_000 });
};
const shot = (name: string): Promise<Buffer> => page.screenshot({ path: `docs/screenshots/${name}.png` });

const actions: Record<string, () => Promise<void>> = {
  title: slide("title"),
  pain: async () => undefined,
  pitch: slide("pitch"),
  sets: async () => {
    await site();
    await page.locator(".view-lines").click();
    await page.keyboard.press("Control+a");
    await page.evaluate((t) => navigator.clipboard.writeText(t), PROGRAM);
    await page.keyboard.press("Control+v");
    await wait(0.6);
    await spotlight("set Exams", '"Math", "Physics", "Programming"', "set Slots");
  },
  data: () => spotlight("data conflicts", '("Math", "Physics")', '("Physics", "English")'),
  decide: () => spotlight("decide slot"),
  rules: async () => {
    await spotlight("hard no_clash");
    await wait(4.6);
    await spotlight("soft gaps", "abs(slot[a]");
  },
  goal: () => spotlight("minimize"),
  type: async () => {
    await spotlight();
    await wait(3.6);
    await click(page.locator(".view-line", { hasText: "hard" }).first());
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    // The editor closes quotes and brackets by itself and lets you type over them.
    await page.keyboard.type('hard slot["History"] < slot["Phisics"]', { delay: 62 });
    await page.keyboard.press("Escape");
  },
  typo: async () => {
    await page.locator(".problems pre").first().waitFor();
    const box = await page.locator(".problems pre").first().boundingBox();
    await page.mouse.move((box?.x ?? 0) + 330, (box?.y ?? 0) + 130, { steps: 30 });
    await shot("error");
  },
  types: async () => undefined,
  fix: async () => {
    await wait(0.8);
    await page.keyboard.press("Control+.");
    await wait(1.3);
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "No problems" }).waitFor({ timeout: 5000 });
  },
  run: async () => {
    await runIt();
    await wait(0.5);
    await shot("schedule");
  },
  chart: async () => {
    const box = await page.locator(".chart svg").boundingBox();
    if (!box) return;
    await page.mouse.move(box.x + 70, box.y + box.height * 0.5, { steps: 20 });
    await page.mouse.move(box.x + box.width - 50, box.y + box.height * 0.6, { steps: 150 });
  },
  honest: async () => {
    const box = await page.locator(".verdict .quiet").last().boundingBox();
    await page.mouse.move((box?.x ?? 0) + 120, (box?.y ?? 0) + 12, { steps: 30 });
    await wait(6.3);
    await click(page.locator(".view-line", { hasText: "show slot as groups" }));
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("solve with brute", { delay: 62 });
    await page.keyboard.press("Escape");
  },
  brute: runIt,
  tsp: async () => {
    await click(page.getByRole("button", { name: "Round trip" }));
    await wait(1.5);
    await page.mouse.move(900, 600, { steps: 20 });
    await page.mouse.wheel(0, 900);
    await wait(0.8);
    await spotlight("decide tour");
  },
  route: async () => {
    await spotlight();
    await runIt();
    await wait(0.5);
    await shot("route");
  },
  dorm: async () => {
    await click(page.getByRole("button", { name: "Dormitory rooms" }));
    await wait(0.8);
    await page.mouse.move(900, 600, { steps: 20 });
    await page.mouse.wheel(0, 900);
    await wait(5);
    await runIt();
    await wait(0.5);
    await shot("dormitory");
  },
  pipeline: slide("pipeline"),
  referee: slide("referee"),
  numbers: async () => {
    await slide("numbers")();
    const rows = readFileSync("docs/benchmarks.md", "utf8").split("\n").filter((l) => l.startsWith("| `"));
    await page.evaluate((cells) => {
      const table = document.getElementById("bench");
      for (const c of [["Example", "Possible solutions", "Optimum found"], ...cells]) {
        const tr = table?.appendChild(document.createElement("tr"));
        for (const text of c) tr?.appendChild(document.createElement(c[0] === "Example" ? "th" : "td")).append(text);
      }
    }, rows.map((r) => r.split("|").map((c) => c.trim().replaceAll("`", ""))).map((c) => [c[1] ?? "", c[2] ?? "", c[7] ?? ""]));
  },
  python: async () => {
    await site();
    await click(page.getByRole("tab", { name: "Python" }));
    await wait(1.2);
    await shot("python");
    const box = await page.locator(".python pre").boundingBox();
    await page.mouse.move((box?.x ?? 0) + 300, (box?.y ?? 0) + 300, { steps: 15 });
    for (let i = 0; i < 24; i++) {
      await page.mouse.wheel(0, 45);
      await wait(0.16);
    }
  },
  end: slide("end"),
};

// ------------------------------------------------------------------ recording
const cdp = await context.newCDPSession(page);
const stamps: { file: string; at: number }[] = [];
cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
  const file = `${String(stamps.length).padStart(6, "0")}.jpg`;
  writeFileSync(join(frames, file), Buffer.from(data, "base64"));
  stamps.push({ file, at: metadata.timestamp ?? Date.now() / 1000 });
  void cdp.send("Page.screencastFrameAck", { sessionId });
});
await slide("title")();
await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: WIDTH, maxHeight: HEIGHT - BAND });
await wait(0.5);

const times: { segment: Segment; from: number; to: number }[] = [];
const zero = Date.now() / 1000;
for (const segment of segments) {
  const from = Date.now() / 1000 - zero;
  const length = seconds[segment.id] ?? 0;
  const action = actions[segment.id];
  if (!action) throw new Error(`no action for ${segment.id}`);
  await Promise.all([action(), wait(length + PAUSE)]);
  times.push({ segment, from, to: from + length });
}
await wait(1.2);
const total = Date.now() / 1000 - zero;
await cdp.send("Page.stopScreencast");
await browser.close();

const list = stamps.map((s, i) => {
  const begin = i === 0 ? 0 : Math.max(0, s.at - zero);
  const next = stamps[i + 1];
  return `file 'frames/${s.file}'\nduration ${Math.max(0, (next ? Math.max(0, next.at - zero) : total) - begin).toFixed(4)}`;
});
writeFileSync(join(work, "frames.txt"), `${list.join("\n")}\nfile 'frames/${stamps.at(-1)?.file}'\n`);
writeFileSync(join(work, "times.json"), JSON.stringify(times.map(({ segment, from, to }) => ({ ...segment, from, to })), null, 1));
console.log(`${total.toFixed(1)} s, ${stamps.length} frames; now run edit.ts`);
