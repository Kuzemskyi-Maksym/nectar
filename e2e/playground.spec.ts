import { expect, test, type Page } from "@playwright/test";

const TITLES = ["Exam schedule", "Dormitory rooms", "Round trip", "Map colouring", "Knapsack"];

async function replaceProgram(page: Page, text: string): Promise<void> {
  await page.locator(".editor .view-lines").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.evaluate((t) => navigator.clipboard.writeText(t), text);
  await page.keyboard.press("ControlOrMeta+v");
}

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "No problems" })).toBeVisible();
});

for (const title of TITLES) {
  test(`${title}: opens, runs and shows a feasible solution`, async ({ page }) => {
    await page.getByRole("button", { name: title }).click();
    await page.getByRole("button", { name: "Run" }).click();
    await expect(page.locator(".verdict")).toContainText("✓", { timeout: 20_000 });
    await expect(page.locator(".decision")).toHaveCount(1);
    await expect(page.locator(".chart svg")).toBeVisible();
    await expect(page.locator(".chart .line")).toBeAttached(); // a flat line has no height, so it never counts as visible
    await page.screenshot({ path: `.work/shots/${title}.png` });
  });
}

test("a typo is explained, and fixing it makes the program run", async ({ page }) => {
  const code = 'set T = ["Math", "Physics"]\nset S = 1..3\ndecide slot: T -> S\nhard slot["Math"] != slot["Phisics"]\n';
  await replaceProgram(page, code);
  await expect(page.locator(".problems")).toContainText('did you mean "Physics"?');
  await expect(page.locator(".squiggly-error").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Run" })).toBeDisabled();
  await page.screenshot({ path: ".work/shots/typo.png" });
  await replaceProgram(page, code.replace("Phisics", "Physics"));
  await page.keyboard.press("Control+Enter");
  await expect(page.locator(".verdict")).toContainText("✓ The hard rule holds");
});

test("a shared link opens the same program", async ({ page, context }) => {
  await replaceProgram(page, "set A = 1..3\ndecide f: A -> A\nminimize sum(f) # спільне\n");
  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.getByRole("status")).toContainText("Link copied");
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const other = await context.newPage();
  await other.goto(link);
  await expect(other.locator(".view-lines")).toContainText("спільне");
});

test("errors that appear only while solving are shown in place", async ({ page }) => {
  await replaceProgram(page, "set D = 1..5\ndecide f: D -> D\nhard all d in D: f[d] != f[d + 1]\n");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.locator(".problems")).toContainText("index 6 is outside");
});

test("a long run can be stopped", async ({ page }) => {
  await replaceProgram(page, "set D = 1..50\ndecide f: D -> D\nminimize sum(f)\nsolve with bees(cycles = 5000000)\n");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.locator(".verdict")).toContainText("Searching: 0%");
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.locator(".verdict")).toContainText("Stopped early");
});

test("the tutorial steps load and the Python tab shows code", async ({ page }) => {
  await page.getByRole("tab", { name: "Tutorial" }).click();
  await page.getByRole("button", { name: "Open this step" }).last().click();
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.locator(".verdict")).toContainText("Proven optimal");
  await page.screenshot({ path: ".work/shots/tutorial.png" });
  await page.getByRole("tab", { name: "Python" }).click();
  await expect(page.locator(".python pre")).toContainText("def brute_force()");
  await page.screenshot({ path: ".work/shots/python.png" });
});

test("fits a phone without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Round trip" }).click();
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.locator(".verdict")).toContainText("✓", { timeout: 20_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: ".work/shots/phone.png", fullPage: true });
});
