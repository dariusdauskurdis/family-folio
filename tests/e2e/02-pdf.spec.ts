import { expect, test } from "@playwright/test";

test.describe("PDF reports", () => {
  test("personal report contains only that person's data", async ({ request }) => {
    const html = (await (await request.get("/report/darius?transactions=1&realized=1&sources=1")).text()).replaceAll("<!-- -->", "");
    expect(html).toContain("Darius’s portfolio — portfolio report");
    expect(html).toContain("EXMS");
    expect(html).toContain("NRDC"); // closed position in realized P/L
    for (const other of ["PLDR", "GLCR", "Polder", "Glacier"]) expect(html).not.toContain(other);
    expect(html).toContain("Source appendix");
    expect(html).toContain('href="https://example.com/');
    expect(html).not.toMatch(/Update shared data|Add transaction|SELECT PORTFOLIO/);
  });

  test("hide amounts masks NOK values", async ({ request }) => {
    const html = (await (await request.get("/report/family?hideAmounts=1&transactions=1")).text()).replaceAll("<!-- -->", "");
    expect(html).toContain("•••");
    expect(html).not.toMatch(/\d{1,3}( |\s)\d{3}\s?kr/);
  });

  test("invalid scope is rejected server-side", async ({ request }) => {
    expect((await request.get("/report/someone")).status()).toBe(404);
    expect((await request.get("/api/reports/someone/pdf")).status()).toBe(400);
  });

  test("generates an A4 PDF with a safe filename and clickable source links", async ({ request }) => {
    const res = await request.get("/api/reports/rona/pdf?sources=1&transactions=1", { timeout: 60_000 });
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("application/pdf");
    expect(res.headers()["content-disposition"]).toMatch(/^attachment; filename="familyfolio-rona-\d{4}-\d{2}-\d{2}\.pdf"$/);
    const buf = await res.body();
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(20_000);
    const raw = buf.toString("latin1");
    expect(raw).toMatch(/\/URI \(https:\/\/example\.com\//);
    expect(raw).toMatch(/\/MediaBox \[0 0 594\.9\d* 841\.9\d*\]/);
  });

  test("export dialog downloads the PDF for the current scope", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("tab-darius").click();
    await page.getByTestId("export-button").click();
    const download = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByTestId("generate-pdf").click();
    expect((await download).suggestedFilename()).toMatch(/^familyfolio-darius-\d{4}-\d{2}-\d{2}\.pdf$/);
  });
});
