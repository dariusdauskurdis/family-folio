import { expect, test } from "@playwright/test";

test.describe("mobile layout (390px)", () => {
  test("no page-level horizontal overflow in any scope; stacked sections; two metric columns", async ({ page }) => {
    await page.goto("/");
    for (const s of ["family", "darius", "rona"]) {
      await page.getByTestId(`tab-${s}`).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    }
    const chart = (await page.getByTestId("value-chart").boundingBox())!;
    const alloc = (await page.getByTestId("allocation").boundingBox())!;
    expect(alloc.y).toBeGreaterThan(chart.y + chart.height - 1);
    const cards = page.locator(".metrics > .card");
    const a = (await cards.nth(0).boundingBox())!;
    const b = (await cards.nth(1).boundingBox())!;
    const c = (await cards.nth(2).boundingBox())!;
    expect(Math.abs(a.y - b.y)).toBeLessThan(2);
    expect(c.y).toBeGreaterThan(a.y + a.height - 1);
    const news = (await page.getByTestId("news").boundingBox())!;
    const events = (await page.getByTestId("events").boundingBox())!;
    expect(events.y).toBeGreaterThan(news.y + news.height - 1);
    for (const t of ["darius", "rona", "family"]) {
      const box = (await page.getByTestId(`tab-${t}`).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(40);
    }
  });

  test("dialogs fit the viewport and scroll internally", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("tab-darius").click();
    await page.locator("[data-testid^=row-]").first().click();
    const dialog = page.getByTestId("detail-modal");
    const box = (await dialog.boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(390);
    expect(box.height).toBeLessThanOrEqual(844);
    const scrolls = await dialog.locator(".modal-body").evaluate((el) => el.scrollHeight > el.clientHeight);
    expect(scrolls).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});
