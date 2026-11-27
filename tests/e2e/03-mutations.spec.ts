import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ mode: "serial" });

async function openAdd(page: Page) {
  await page.goto("/");
  await page.getByTestId("tab-darius").click();
  await page.getByTestId("add-transaction").click();
  const dialog = page.getByTestId("transaction-modal");
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("transactions and research imports (mutating, serial)", () => {
  test("research import via the dialog rejects invalid bundles without changing data", async ({ page }) => {
    await page.goto("/");
    const before = await page.locator(".metrics").innerText();
    await page.getByRole("button", { name: "↻ Update shared data" }).click();
    const d = page.getByTestId("update-modal");
    await d.getByLabel("Research bundle JSON file").setInputFiles({
      name: "bad.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ schemaVersion: 1, runId: "evil-run-1", agent: "x", generatedAt: "2026-01-01T00:00:00Z", transactions: [{ type: "BUY" }] })),
    });
    await d.getByRole("button", { name: /^Import/ }).click();
    await expect(d.getByTestId("import-report")).toContainText("Rejected. The database was not changed.");
    await expect(d.getByTestId("import-report")).toContainText("ledger data");
    await page.keyboard.press("Escape");
    await page.reload();
    expect(await page.locator(".metrics").innerText()).toEqual(before);
  });

  test("add a BUY for an existing company; analysis becomes stale", async ({ page }) => {
    const dialog = await openAdd(page);
    await expect(dialog.getByLabel("Portfolio")).toHaveValue("Darius");
    await expect(dialog.getByLabel("Portfolio")).toHaveAttribute("readonly", "");
    await dialog.getByLabel("Search company").fill("fjord");
    await dialog.getByRole("button", { name: /FJRD/ }).click();
    await dialog.getByLabel("Shares").fill("10");
    await dialog.getByLabel(/Execution price/).fill("50.5");
    await dialog.getByLabel("Fees").fill("29");
    await expect(dialog).toContainText("NOK instrument — FX rate is 1");
    await dialog.getByTestId("save-transaction").click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("row-FJRD").locator("td").nth(1)).toHaveText("210");
    await expect(page.getByTestId("briefing")).toContainText("Stale analysis");
    await expect(page.getByTestId("row-FJRD")).toContainText("STALE");
  });

  test("overselling is rejected with a clear message", async ({ page }) => {
    const dialog = await openAdd(page);
    await dialog.getByLabel("Search company").fill("EXMS");
    await dialog.getByRole("button", { name: /EXMS/ }).click();
    await dialog.getByRole("button", { name: "SELL", exact: true }).click();
    await dialog.getByLabel("Shares").fill("1000");
    await dialog.getByLabel(/Execution price/).fill("100");
    await dialog.getByLabel(/NOK per 1 USD/).fill("10.5");
    await dialog.getByTestId("save-transaction").click();
    await expect(dialog.getByRole("alert")).toContainText("exceeds the");
    await expect(dialog).toBeVisible();
  });

  test("duplicate warning lets the user save a legitimate repeated trade", async ({ page }) => {
    for (let i = 0; i < 2; i++) {
      const dialog = await openAdd(page);
      await dialog.getByLabel("Search company").fill("FJRD");
      await dialog.getByRole("button", { name: /FJRD/ }).click();
      await dialog.getByLabel("Execution date").fill("2026-11-02");
      await dialog.getByLabel("Time").fill("10:00");
      await dialog.getByLabel("Shares").fill("1");
      await dialog.getByLabel(/Execution price/).fill("50");
      await dialog.getByTestId("save-transaction").click();
      if (i === 1) {
        await expect(dialog).toContainText("Possible duplicate");
        await dialog.getByRole("button", { name: "Save anyway" }).click();
      }
      await expect(dialog).toBeHidden();
    }
    await expect(page.getByTestId("row-FJRD").locator("td").nth(1)).toHaveText("212");
  });

  test("add a new company with a new account, then edit and delete with confirmation", async ({ page }) => {
    const dialog = await openAdd(page);
    await dialog.getByLabel("Account").selectOption("__new");
    await dialog.getByLabel("Account name").fill("E2E account");
    await dialog.getByRole("button", { name: "＋ Add new company" }).click();
    await dialog.getByRole("textbox", { name: "Ticker", exact: true }).fill("TSTX");
    await dialog.getByLabel("Exchange (MIC)").fill("XAMS");
    await dialog.getByLabel("Company name").fill("Test Example NV (fictional)");
    await expect(dialog.getByLabel("Trading currency")).toHaveValue("EUR");
    await dialog.getByLabel("Shares").fill("0.75");
    await dialog.getByLabel(/Execution price/).fill("200");
    await dialog.getByLabel(/NOK per 1 EUR/).fill("11.5");
    await expect(dialog).toContainText("1 725 kr");
    await dialog.getByTestId("save-transaction").click();
    await expect(dialog).toBeHidden();
    const row = page.getByTestId("row-TSTX");
    await expect(row).toContainText("0.75");
    await expect(row).toContainText("No quote");

    await row.click();
    const detail = page.getByTestId("detail-modal");
    await detail.getByRole("button", { name: /^Edit BUY/ }).click();
    const edit = page.getByTestId("transaction-modal");
    await expect(edit).toBeVisible();
    await edit.getByLabel("Shares").fill("1.25");
    await edit.getByTestId("save-transaction").click();
    await expect(edit).toBeHidden();
    await expect(detail.getByTestId("detail-transactions")).toContainText("1.25");

    await detail.getByRole("button", { name: /^Delete BUY/ }).click();
    await detail.getByRole("button", { name: "Confirm delete" }).click();
    await expect(detail).toContainText("No transactions in this portfolio.");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("row-TSTX")).toHaveCount(0);
  });

  test("Rona's dashboard is unaffected by Darius's changes", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("tab-rona").click();
    await expect(page.getByTestId("row-FJRD")).toHaveCount(0);
    await expect(page.getByTestId("briefing")).not.toContainText("Stale analysis");
  });
});
