import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildXlsx, colName, excelDate } from "@/lib/xlsx";

/** Reads the stored entries back out of the ZIP via the central directory. */
function unzip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const dataStart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    out.set(name, inflateRawSync(buf.subarray(dataStart, dataStart + size)).toString("utf8"));
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return out;
}

describe("xlsx writer", () => {
  it("column names and Excel dates", () => {
    expect([0, 25, 26, 27, 701, 702].map(colName)).toEqual(["A", "Z", "AA", "AB", "ZZ", "AAA"]);
    expect(excelDate("1970-01-01")).toBe(25569);
    expect(excelDate("2026-12-09")).toBe(46365);
    expect(excelDate("not a date")).toBeNull();
  });

  it("writes a valid package with typed, escaped cells", () => {
    const file = buildXlsx([
      { name: "Portfolio", columns: [{ header: "Company", width: 20 }, { header: "Value", width: 10, format: "int" }], rows: [["A & B <Ltd>", 1234.5], ["Empty", null]], totals: ["Total", 1234.5] },
      { name: "Trans/actions?", columns: [{ header: "Date", width: 12, format: "date" }], rows: [[46365]] },
    ]);
    expect(file.subarray(0, 2).toString()).toBe("PK");
    const files = unzip(file);
    expect([...files.keys()]).toEqual(["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"]);
    const sheet1 = files.get("xl/worksheets/sheet1.xml")!;
    expect(sheet1).toContain("A &amp; B &lt;Ltd&gt;");
    expect(sheet1).toMatch(/<c r="B2" s="\d+"><v>1234.5<\/v><\/c>/);
    expect(sheet1).not.toContain('r="B3"'); // empty cells are left out
    expect(sheet1).toContain('<autoFilter ref="A1:B3"/>');
    expect(sheet1).toContain('<row r="4">'); // totals row after the data
    expect(files.get("xl/workbook.xml")).toContain('<sheet name="Trans actions " sheetId="2"');
  });
});
