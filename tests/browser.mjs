import chrome from "@sparticuz/chromium";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  args: ["--no-sandbox"],
  executablePath: process.env.CHROME_PATH || (await chrome.executablePath()),
  headless: true,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 840 },
  });
  page.setDefaultTimeout(10000);
  const base = process.env.TEST_ORIGIN || "http://localhost:3000";
  page.on("pageerror", (e) => console.error(e.message));
  await page.goto(base);
  await page.getByText("Revenue by region", { exact: true }).waitFor();
  await page.screenshot({ path: "/tmp/workspace.png" });
  await page.getByText("Show monthly revenue trends").click();
  await page.getByText("Completed", { exact: true }).waitFor();
  await page
    .getByLabel("Question", { exact: true })
    .fill("Forecast the same metric");
  await page.keyboard.press("Enter");
  await page.getByText(/lowest rolling MAE/).waitFor();
  await page.getByText("New chat", { exact: true }).click();
  await page.getByText("Data guide", { exact: true }).click();
  await page.getByText("Order date", { exact: false }).first().waitFor();
  await page.keyboard.press("Escape");
  await page.getByText("Settings", { exact: true }).click();
  await page.getByText("Members", { exact: true }).click();
  await page
    .getByPlaceholder("Member email")
    .fill(`member${Date.now()}@example.com`);
  await page.getByText("Create invitation link").click();
  await page.getByText(/Share privately/).waitFor();
  const bad = await page.request.post(base + "/api/v1/state", {
    data: {},
    headers: { origin: "https://invalid.example" },
  });
  assert.equal(bad.status(), 403);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByLabel("Question", { exact: true }).waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.getByLabel("Show sidebar").click();
  await page.getByText("New chat", { exact: true }).click();
  await page.getByLabel("Question", { exact: true }).fill("Unknown metric");
  await page.keyboard.press("Enter");
  await page.getByText("Clarification", { exact: true }).waitFor();
  console.log("Browser workflow passed");
} finally {
  await browser.close();
}
