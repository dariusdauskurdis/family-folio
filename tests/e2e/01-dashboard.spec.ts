import { expect, test } from "@playwright/test";

test.describe("dashboard layout and scope switching (read-only)", () => {
  test("matches the approved structure: brand header only, portfolio selector, no demo labels or footer", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "FamilyFolio", level: 1 })).toBeVisible();
    await expect(page.getByText("PRIVATE INVESTMENT WORKSPACE")).toBeVisible();
    await expect(page.getByText("SELECT PORTFOLIO")).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Select portfolio" })).toBeVisible();
    await expect(page.locator("footer")).toHaveCount(0);
    const body = (await page.locator("body").innerText()).toLowerCase();
    for (const banned of ["local prototype", "demo workspace", "demo price", "demo ai", "reset demo", "export json", "illustrative history"]) expect(body).not.toContain(banned);
    await expect(page.getByRole("button", { name: /all transactions/i })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Related News", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Upcoming events" })).toBeVisible();
    // Current price column replaces "Demo price"
    await expect(page.getByRole("columnheader", { name: /Current price/ })).toBeVisible();
  });

  test("defaults to Family; the dashboard is view-only with no data-entry controls", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("tab-family")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("scope-title")).toHaveText("Family overview");
    await expect(page.getByTestId("add-transaction")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /add transaction|update shared data|edit|delete/i })).toHaveCount(0);
    await expect(page.getByTestId("last-updated")).toContainText("Market data last updated");
    await expect(page.getByTestId("export-pdf")).toHaveText("↓ Export PDF");
    await expect(page.getByTestId("export-xlsx")).toHaveText("↓ Export Excel");
    await expect(page.getByTestId("refresh-prices")).toHaveText("↻ Refresh prices");
  });

  test("no value chart or allocation card; allocation lives in the table; briefing below the portfolio table", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("value-chart")).toHaveCount(0);
    await expect(page.getByTestId("allocation")).toHaveCount(0);
    const metrics = (await page.locator(".metrics").boundingBox())!;
    const table = (await page.getByTestId("portfolio-table").boundingBox())!;
    const brief = (await page.getByTestId("briefing").boundingBox())!;
    const news = (await page.getByTestId("news").boundingBox())!;
    const events = (await page.getByTestId("events").boundingBox())!;
    expect(table.y).toBeGreaterThan(metrics.y + metrics.height);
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
    await expect(page.getByTestId("add-transaction")).toHaveCount(0);
    await expect(page.getByTestId("export-pdf")).toHaveText("↓ Export PDF");
    await expect(page.getByTestId("export-xlsx")).toHaveText("↓ Export Excel");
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
    await expect(page.getByTestId("row-EXMS").locator("td").nth(6)).toHaveText(/%$/);
  });

  test("Active is the default filter; Inactive/All show closed positions; metrics do not change", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("tab-darius").click();
    await expect(page.getByTestId("filter-Active")).toHaveAttribute("aria-pressed", "true");
    const metrics = await page.locator(".metrics").innerText();
    await expect(page.getByTestId("row-NRDC")).toHaveCount(0);
    await page.getByTestId("filter-Inactive").click();
    await expect(page.getByTestId("row-NRDC")).toHaveCount(1);
    await expect(page.getByTestId("portfolio-count")).toHaveText("· 1");
    await page.getByTestId("filter-Bankrupt").click();
    await expect(page.getByTestId("portfolio-count")).toHaveText("· 0");
    await expect(page.getByTestId("portfolio-table")).toContainText("None of your companies has gone bankrupt.");
    await page.getByTestId("filter-All").click();
    await expect(page.getByTestId("portfolio-count")).toHaveText("· 3");
    await expect(page.getByRole("group", { name: "Filter companies" }).getByRole("button")).toHaveText(["Holding now", "Sold", "Bankrupt", "All"]);
    expect(await page.locator(".metrics").innerText()).toEqual(metrics);
  });

  test("portfolio columns sort on click: first click, reverse, then original order", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("filter-All").click();
    const table = page.getByTestId("portfolio-table");
    const tickers = () => table.locator("tbody .symbol").allInnerTexts();
    const original = await tickers();
    const header = table.getByRole("columnheader", { name: /Company/ });
    await header.getByRole("button").click();
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    expect(await tickers()).toEqual([...original].sort((a, b) => a.localeCompare(b)));
    await header.getByRole("button").click();
    await expect(header).toHaveAttribute("aria-sort", "descending");
    expect(await tickers()).toEqual([...original].sort((a, b) => b.localeCompare(a)));
    await header.getByRole("button").click();
    await expect(header).toHaveAttribute("aria-sort", "none");
    expect(await tickers()).toEqual(original);
    // Numbers sort largest first; the price line no longer shows the quote time.
    const shares = table.getByRole("columnheader", { name: /Shares/ });
    await shares.getByRole("button").click();
    await expect(shares).toHaveAttribute("aria-sort", "descending");
    await expect(table.locator("tbody")).not.toContainText("Close ·");
    await expect(page.getByTestId("yearly-table")).toHaveCount(0);
  });

  test("missing quotes are disclosed, not treated as zero", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("tab-rona").click();
    await expect(page.getByTestId("row-GLCR")).toContainText("No quote");
    await expect(page.getByTestId("metric-value")).toContainText("Partial: GLCR not priced");
    await expect(page.getByTestId("allocation-partial")).toContainText("Partial allocation");
    await expect(page.getByTestId("row-GLCR").locator("td").nth(6)).toHaveText("—");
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

  test("company details are view-only and write endpoints no longer exist", async ({ page, request, baseURL }) => {
    await page.goto("/");
    await page.getByTestId("tab-darius").click();
    await page.locator("[data-testid^=row-]").first().click();
    const d = page.getByTestId("detail-modal");
    await expect(d.getByTestId("detail-transactions")).toBeVisible();
    await expect(d.getByRole("button", { name: /add transaction|edit|delete/i })).toHaveCount(0);
    for (const url of ["/api/transactions", "/api/research/import"]) {
      const r = await request.post(url, { headers: { Origin: baseURL!, "Content-Type": "application/json" }, data: {} });
      expect([404, 405]).toContain(r.status());
    }
  });
});

test.describe("summary and accounts", () => {
  test("only value in stocks, total earned and time investing are shown; the table has no P/L or AI columns", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("tab-darius").click();
    await expect(page.locator(".metrics > .card")).toHaveCount(3);
    await expect(page.getByTestId("metric-since")).toContainText("Investing for");
    await expect(page.getByTestId("metric-since")).toContainText("Since the first trade on 13 Jan 2026");
    await expect(page.getByTestId("metric-value")).toContainText("Value in stocks");
    await expect(page.getByTestId("metric-earned")).toContainText("Earned in total");
    await expect(page.getByTestId("metric-earned")).toContainText("Sold");
    for (const gone of ["metric-total", "metric-cash", "metric-pending", "metric-cost", "metric-unrealized", "metric-realized"]) await expect(page.getByTestId(gone)).toHaveCount(0);
    const table = page.getByTestId("portfolio-table");
    await expect(table.getByRole("columnheader", { name: /Unrealized P\/L/ })).toHaveCount(0);
    await expect(table.getByRole("columnheader", { name: /AI view/ })).toHaveCount(0);
  });

  test("the account selector limits every section to one account", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("tab-darius").click();
    await expect(page.getByTestId("accounts-card")).toHaveCount(0);
    const select = page.getByTestId("account-select");
    await expect(select.locator("option")).toHaveCount(3);
    const allValue = await page.getByTestId("metric-value").innerText();
    await select.selectOption({ label: "Demo ordinary" });
    await expect(page.getByTestId("metric-value")).not.toHaveText(allValue);
    await expect(page.getByTestId("row-EXMS")).toHaveCount(0); // held only in the ASK
    await page.getByTestId("filter-All").click();
    await expect(page.getByTestId("row-NRDC")).toHaveCount(1); // sold, in the ordinary account
    await page.getByTestId("filter-Active").click();
  });

  test("Rona has one account, so there is no account selector", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("tab-rona").click();
    await expect(page.getByTestId("account-select")).toHaveCount(0);
  });
});
