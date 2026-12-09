import { inflateRawSync } from "node:zlib";
import { expect, test } from "@playwright/test";

/** Text of every XML part in an .xlsx (ZIP), keyed by path. */
function unzip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = buf.readUInt32LE(end + 16);
  for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    out.set(buf.subarray(p + 46, p + 46 + nameLen).toString(), inflateRawSync(buf.subarray(start, start + size)).toString());
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return out;
}

test.describe("PDF reports", () => {
  test("personal report contains everything for that person only, and nothing the dashboard dropped", async ({ request }) => {
    const html = (await (await request.get("/report/darius")).text()).replaceAll("<!-- -->", "");
    expect(html).toContain("Darius — portfolio report");
    expect(html).toContain("EXMS");
    expect(html).toContain("NRDC"); // sold company, in the transaction history
    for (const other of ["PLDR", "GLCR", "Polder", "Glacier"]) expect(html).not.toContain(other);
    expect(html).toContain("Transaction history");
    expect(html).toContain("<th class=\"num\">Allocation</th>");
    expect(html).toContain("Value in stocks");
    expect(html).toContain("Earned in total");
    expect(html).toContain("Investing for");
    for (const dropped of ["Securities value</h2>", "<h2>Allocation</h2>", "<h2>Accounts</h2>", "Cash movements", "•••", "Unrealized P/L</th>", "AI view</th>", "Open cost basis", "Pending settlements", "Investment briefing", "Related news", "Upcoming events", "Realized P/L", "Coverage and limitations", "<h2>Sources</h2>", "href=\"https://"]) expect(html).not.toContain(dropped);
    expect(html).not.toMatch(/Update shared data|Add transaction|SELECT PORTFOLIO/);
  });

  test("invalid scope is rejected server-side", async ({ request }) => {
    expect((await request.get("/report/someone")).status()).toBe(404);
    expect((await request.get("/api/reports/someone/pdf")).status()).toBe(400);
    expect((await request.get("/api/reports/someone/xlsx")).status()).toBe(400);
  });

  test("generates an A4 PDF with a safe filename", async ({ request }) => {
    const res = await request.get("/api/reports/rona/pdf", { timeout: 60_000 });
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("application/pdf");
    expect(res.headers()["content-disposition"]).toMatch(/^attachment; filename="familyfolio-rona-\d{4}-\d{2}-\d{2}\.pdf"$/);
    const buf = await res.body();
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(20_000);
    const raw = buf.toString("latin1");
    expect(raw).toMatch(/\/MediaBox \[0 0 594\.9\d* 841\.9\d*\]/);
  });

  test("Excel export has a Portfolio sheet and a Transactions sheet for the scope only", async ({ request }) => {
    const res = await request.get("/api/reports/darius/xlsx");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(res.headers()["content-disposition"]).toMatch(/^attachment; filename="familyfolio-darius-\d{4}-\d{2}-\d{2}\.xlsx"$/);
    const files = unzip(await res.body());
    expect(files.get("xl/workbook.xml")).toMatch(/<sheet name="Portfolio" .*<sheet name="Transactions" /);
    const portfolio = files.get("xl/worksheets/sheet1.xml")!;
    const txs = files.get("xl/worksheets/sheet2.xml")!;
    for (const h of ["Ticker", "Allocation", "Realized P/L (NOK)"]) expect(portfolio).toContain(`<t>${h}</t>`);
    for (const h of ["Unrealized P/L (NOK)", "AI view"]) expect(portfolio).not.toContain(`<t>${h}</t>`);
    expect(portfolio).toContain(">EXMS<");
    expect(portfolio).toContain(">NRDC<"); // sold positions are included
    expect(portfolio).toContain(">Total<");
    expect(txs).toContain("<t>Account</t>");
    expect(txs).not.toContain("<t>Owner</t>"); // only one owner
    expect(txs).toContain(">BUY<");
    for (const other of ["PLDR", "GLCR"]) expect(portfolio + txs).not.toContain(other);
    const family = unzip(await (await request.get("/api/reports/family/xlsx")).body());
    expect(family.get("xl/worksheets/sheet2.xml")).toContain("<t>Owner</t>");
  });

  test("export buttons download the PDF and Excel file for the current scope without asking", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("tab-darius").click();
    const xlsx = page.waitForEvent("download");
    await page.getByTestId("export-xlsx").click();
    expect((await xlsx).suggestedFilename()).toMatch(/^familyfolio-darius-\d{4}-\d{2}-\d{2}\.xlsx$/);
    const pdf = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByTestId("export-pdf").click();
    expect((await pdf).suggestedFilename()).toMatch(/^familyfolio-darius-\d{4}-\d{2}-\d{2}\.pdf$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});
