// Browser verification for DataChat 2.0 v2 rendered answers, accessible charts,
// tables, desktop + mobile viewports, zero horizontal overflow, and NO raw JSON in visible prose.
import chrome from "@sparticuz/chromium";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";

const outDir = process.env.SCREENSHOT_DIR || "/tmp/dc20-screenshots";
mkdirSync(outDir, { recursive: true });
const base = process.env.TEST_ORIGIN || "http://localhost:3000";
const browser = await chromium.launch({
  args: ["--no-sandbox"],
  executablePath: process.env.CHROME_PATH || (await chrome.executablePath()),
  headless: true,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 840 },
  });
  page.setDefaultTimeout(90000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base);
  await page.getByLabel("Question", { exact: true }).waitFor();

  const cases = [
    [
      "regression-a-cv",
      "Calculate the coefficient of variation of monthly revenue for each product and rank them by stability.",
      /Headphones/i,
    ],
    [
      "regression-b-forecast",
      "Forecast revenue for the next six months and compare the accuracy of different forecasting models.",
      /model accuracy comparison|MAE/i,
    ],
    [
      "regression-c-significance",
      "Is there a statistically significant relationship between units sold and profit?",
      /Pearson r/i,
    ],
  ];
  for (const [slug, question, check] of cases) {
    await page.getByText("New chat", { exact: true }).click();
    await page.getByLabel("Question", { exact: true }).fill(question);
    await page.keyboard.press("Enter");
    await page
      .locator(".dc-status-completed, .dc-status-partial")
      .first()
      .waitFor();
    await page.waitForTimeout(300);
    const bodyText = await page.locator("article").first().innerText();
    assert.match(bodyText, check, `Missing expected content for ${slug}`);
    assert.ok(
      !bodyText.includes('"plan":'),
      `Raw JSON leaked in default view for ${slug}`,
    );
    assert.ok(
      (await page.locator("svg.dc-chart").count()) >= 1,
      `Missing chart SVG for ${slug}`,
    );
    await page.screenshot({
      path: `${outDir}/${slug}-desktop.png`,
      fullPage: false,
    });
    // Toggle Table view accessibility check
    await page.locator(".dc-panel-head button").first().click();
    await page.locator("article table th[scope='col']").first().waitFor();
    await page.locator(".dc-panel-head button").first().click();
  }

  // Mobile overflow check on Regression B
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > innerWidth + 1,
  );
  assert.equal(overflow, false, "Mobile viewport has horizontal overflow");
  await page.screenshot({
    path: `${outDir}/regression-c-mobile.png`,
    fullPage: false,
  });
  assert.equal(errors.length, 0, `Page errors: ${errors.join("; ")}`);
  console.log("Browser v2 verification passed. Screenshots saved to", outDir);
} finally {
  await browser.close();
}
