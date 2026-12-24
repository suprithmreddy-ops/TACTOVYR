import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// The generated test data has team 9001 playing Meridian.
const TEAM = "9001";
const MAP = "meridian";
const PAGES = ["overview", "tactical", "replay", "positions", "openings", "economy", "operator", "counter", "validation", "prep", "brief"];
const SIZES = [
  { name: "desktop", width: 1366, height: 768 },
  { name: "phone", width: 390, height: 844 },
];

/** Collect script errors and console errors while a test runs. */
function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`script error: ${e.message}`));
  page.on("console", (m) => {
    // Software WebGL reports driver notices as console messages; they are not app errors.
    if (m.type() === "error" && !m.text().includes("GL Driver")) problems.push(`console: ${m.text()}`);
  });
  return problems;
}

async function open(page: Page, name: string) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("tactovyr.guide.seen", "1");
    } catch {
      /* storage can be unavailable; the guide then simply shows */
    }
  });
  await page.goto(`#/${name}?team=${TEAM}&map=${MAP}`);
  await expect(page.locator("main")).toBeVisible();
  await expect(page.locator(".state-loading")).toHaveCount(0, { timeout: 30_000 });
}

for (const size of SIZES) {
  test.describe(`${size.name} ${size.width}x${size.height}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    for (const name of PAGES) {
      test(`${name} loads without errors, fits the width and passes the accessibility check`, async ({ page }) => {
        const problems = watch(page);
        await open(page, name);
        await expect(page.locator(".state-error")).toHaveCount(0);
        expect((await page.locator("main").innerText()).trim().length).toBeGreaterThan(40);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, "page scrolls sideways").toBeLessThanOrEqual(1);
        const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
        const serious = axe.violations
          .filter((v) => v.impact === "serious" || v.impact === "critical")
          .map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")})`);
        expect(serious, "accessibility problems").toEqual([]);
        expect(problems).toEqual([]);
      });
    }
  });
}

test("the replay's 3D and time tower views draw and switch without errors", async ({ page }) => {
  const problems = watch(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page, "replay");
  const switcher = page.locator(".replay-viewbar .view-switch");
  test.skip((await switcher.count()) === 0, "this browser has no WebGL");
  for (const view of ["3D", "Time tower", "2D", "3D"]) {
    await switcher.locator("label", { hasText: view }).click();
    if (view !== "2D") await expect(page.locator(".board3d-canvas")).toHaveCount(1, { timeout: 30_000 });
  }
  // Map and play controls are on screen together once the view is chosen.
  await page.waitForTimeout(800);
  const fits = await page.evaluate(() => {
    const controls = document.querySelector(".replay-controls")?.getBoundingClientRect();
    return controls ? controls.bottom <= window.innerHeight : false;
  });
  expect(fits, "play controls below the window").toBe(true);
  await page.locator(".fullscreen-button").click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? "")).toContain("replay-main");
  await page.locator(".fullscreen-button").click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  expect(problems).toEqual([]);
});

test("the site icons load for browser tabs and home screens", async ({ page, request }) => {
  await page.goto("overview");
  const links = await page.locator("link[rel='icon'], link[rel='apple-touch-icon']").evaluateAll((els) =>
    els.map((el) => [el.getAttribute("href") ?? "", el.getAttribute("type") ?? ""]));
  expect(links.map(([href]) => href)).toEqual(["/favicon.svg", "/favicon-32.png", "/apple-touch-icon.png"]);
  for (const [href, type] of links) {
    const response = await request.get(href);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain(type || "image/png");
  }
});
