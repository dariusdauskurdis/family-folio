import { describe, expect, it } from "vitest";
import { googleFinanceUrl } from "@/lib/links";

describe("googleFinanceUrl", () => {
  it("maps known exchanges to Google Finance quote pages", () => {
    expect(googleFinanceUrl("TSLA", "XNAS")).toBe("https://www.google.com/finance/quote/TSLA:NASDAQ");
    expect(googleFinanceUrl("EQNR", "XOSL")).toBe("https://www.google.com/finance/quote/EQNR:OSL");
    expect(googleFinanceUrl("HM-B", "xsto")).toBe("https://www.google.com/finance/quote/HM-B:STO");
  });
  it("falls back to a Google search for an unmapped exchange", () => {
    expect(googleFinanceUrl("ASML", "XAMS")).toBe("https://www.google.com/search?q=ASML%20stock%20price");
  });
});
