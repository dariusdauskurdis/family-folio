import { expect, test } from "@playwright/test";

test.describe("dashboard layout and scope switching (read-only)", () => {
  test("matches the approved structure: brand header only, portfolio selector, no demo labels or footer", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "FamilyFolio", level: 1 })).toBeVisible();
    await expect(page.getByText("PRIVATE INVESTMENT WORKSPACE")).toBeVisible();
    await expect(page.getByText("SELECT PORTFOLIO")).toBeVisible();
    await expect(page.locator("footer")).toHaveCount(0);
    const body = (await page.locator("body").innerText()).toLowerCase();
    for (const banned of ["local prototype", "demo workspace", "demo price", "demo ai", "reset demo", "export json", "illustrative history"]) expect(body).not.toContain(banned);
    await expect(page.getByRole("button", { name: /all transactions/i })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Related News", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Upcoming events" })).toBeVisible();
    // Current price column replaces "Demo price"
    await expect(page.getByRole("columnheader", { name: /Current price/ })).toBeVisible();
  });

  test("defaults to Family, which has no Add transaction in the DOM", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("tab-family")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("scope-title")).toHaveText("Family overview");
    await expect(page.getByTestId("add-transaction")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /add transaction/i })).toHaveCount(0);
    await expect(page.getByTestId("export-button")).toHaveText("↓ Export Family PDF");
  });

  test("allocation sits beside the chart and briefing below the portfolio table", async ({ page }) => {
    await page.goto("/");
    const chart = (await page.getByTestId("value-chart").boundingBox())!;
    const alloc = (await page.getByTestId("allocation").boundingBox())!;
    const table = (await page.getByTestId("portfolio-table").boundingBox())!;
    const brief = (await page.getByTestId("briefing").boundingBox())!;
    const news = (await page.getByTestId("news").boundingBox())!;
    const events = (await page.getByTestId("events").boundingBox())!;
    expect(Math.abs(chart.y - alloc.y)).toBeLessThan(2);
    expect(alloc.x).toBeGreaterThan(chart.x + chart.width - 1);
    expect(chart.width / alloc.width).toBeGreaterThan(1.4);
    expect(table.y).toBeGreaterThan(chart.y + chart.height);
    expect(brief.y).toBeGreaterThan(table.y + table.height);
    expect(news.y).toBeGreaterThan(brief.y + brief.height);
    expect(Math.abs(news.y - events.y)).toBeLessThan(2);
    expect(Math.abs(news.width - events.width)).toBeLessThan(2);
  });

  test("switching tabs updates title, metrics, table, briefing and news together; selection is remembered", async ({ page }) => {
    await page.goto("/");
    const familyValue = await page.getByTestId("metric-value").innerText();
    await page.getByTestId("tab-darius").click();
    await expect(page.getByTestId("scope-title")).toHaveText("Darius’s portfolio");
    await expect(page.getByTestId("add-transaction")).toHaveText("＋ Add transaction · Darius");
    await expect(page.getByTestId("export-button")).toHaveText("↓ Export Darius PDF");
    expect(await page.getByTestId("metric-value").innerText()).not.toEqual(familyValue);
    await expect(page.getByTestId("portfolio-count")).toHaveText("· 2");
    await expect(page.getByTestId("row-PLDR")).toHaveCount(0);
    await expect(page.getByTestId("briefing")).toContainText("Darius’s portfolio is split");
    await expect(page.getByTestId("news")).not.toContainText("Polder Photonics");

    await page.getByTestId("tab-rona").click();
    await expect(page.getByTestId("scope-title")).toHaveText("Rona’s portfolio");
    await expect(page.getByTestId("row-FJRD")).toHaveCount(0);
    await expect(page.getByTestId("news")).toContainText("Polder Photonics");
    await expect(page.getByTestId("briefing")).toContainText("Rona’s holdings");

    await page.reload();
    await expect(page.getByTestId("scope-title")).toHaveText("Rona’s portfolio");
  });

  test("shared instrument appears once in Family with combined quantity", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("tab-family").click();
    await expect(page.getByTestId("row-EXMS")).toHaveCount(1);
    await expect(page.getByTestId("row-EXMS").locator("td").nth(1)).toHaveText("34.5");
    await expect(page.getByTestId("allocation").locator(".legend-row", { hasText: "EXMS" })).toHaveCount(1);
  });

  test("Active is the default filter; Inactive/All show closed positions; metrics do not change", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("tab-darius").click();
    await expect(page.getByTestId("filter-Active")).toHaveAttribute("aria-pressed", "true");
    const metrics = await page.locator(".metrics").innerText();
    const alloc = await page.getByTestId("allocation").innerText();
    await expect(page.getByTestId("row-NRDC")).toHaveCount(0);
    await page.getByTestId("filter-Inactive").click();
    await expect(page.getByTestId("row-NRDC")).toContainText("CLOSED");
    await expect(page.getByTestId("row-NRDC")).toContainText("Realized");
    await expect(page.getByTestId("portfolio-count")).toHaveText("· 1");
    await page.getByTestId("filter-All").click();
    await expect(page.getByTestId("portfolio-count")).toHaveText("· 3");
    expect(await page.locator(".metrics").innerText()).toEqual(metrics);
    expect(await page.getByTestId("allocation").innerText()).toEqual(alloc);
  });

  test("missing quotes are disclosed, not treated as zero", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("tab-rona").click();
    await expect(page.getByTestId("row-GLCR")).toContainText("No quote");
    await expect(page.getByTestId("metric-value")).toContainText("Partial: GLCR not priced");
    await expect(page.getByTestId("allocation")).toContainText("Partial allocation");
    await expect(page.getByTestId("value-chart")).toContainText("excludes GLCR");
  });

  test("company detail opens with the keyboard, shows owners in Family, closes with Escape and restores focus", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("tab-family").click();
    const opener = page.getByRole("button", { name: /Open details for Example Microsystems/ });
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("detail-modal");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("detail-transactions")).toBeVisible();
    await expect(dialog.getByTestId("detail-transactions")).toContainText("Darius");
    await expect(dialog.getByTestId("detail-transactions")).toContainText("Rona");
    await expect(dialog.getByRole("button", { name: /^Edit/ })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: /^Delete/ })).toHaveCount(0);
    await expect(dialog).toContainText("Family view is read-only");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("briefing expands into evidence, risks and alternatives with source links", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("tab-family").click();
    await page.getByRole("button", { name: "Evidence, risks & alternatives" }).click();
    const d = page.getByTestId("briefing-details");
    await expect(d).toContainText("Risks");
    await expect(d).toContainText("Alternatives");
    await expect(d.getByRole("link").first()).toHaveAttribute("href", /^https:\/\/example\.com\//);
  });

  test("past events are hidden by default and can be shown", async ({ page }) => {
    await page.goto("/");
    const events = page.getByTestId("events");
    await expect(events).not.toContainText("Annual general meeting");
    await events.getByRole("button", { name: /Show past/ }).click();
    await expect(events).toContainText("Annual general meeting");
  });

  test("update dialog shows status, copyable prompt and instruction paths without claiming to run agents", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "↻ Update shared data" }).click();
    const d = page.getByTestId("update-modal");
    await expect(d).toContainText("Last successful update");
    await expect(d.getByTestId("agent-prompt")).toContainText("Read AGENTS.md and instructions/full-update.md");
    await expect(d).toContainText("does not fetch market data or run agents by itself");
    await expect(d).toContainText("npm run research:import");
  });

  test("local mutation endpoints reject cross-origin requests", async ({ request }) => {
    const r = await request.post("/api/transactions", { headers: { Origin: "http://evil.example", "Content-Type": "application/json" }, data: {} });
    expect(r.status()).toBe(403);
    const noOrigin = await request.post("/api/research/import", { headers: { "Content-Type": "application/json" }, data: {} });
    expect(noOrigin.status()).toBe(403);
  });
});
