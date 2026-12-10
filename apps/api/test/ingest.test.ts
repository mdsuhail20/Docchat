import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkBlocks } from "../src/ingest/chunk.js";
import type { Block } from "../src/ingest/layout.js";
import { detectKind, IngestError, parseFile } from "../src/ingest/parse.js";
import { blankPdf, longTablePdf, reportPdf } from "./fixtures.js";

test("a PDF table comes out as rows with their cells in order", async () => {
  const { blocks, pageCount } = await parseFile("pdf", await reportPdf());
  assert.equal(pageCount, 1);

  const table = blocks.find((block) => block.kind === "table");
  assert.ok(table?.rows, "expected a table block");
  assert.deepEqual(table.rows, [
    "Region | Q1 2026 | Q2 2026 | Change",
    "North | 1,200 | 1,350 | 12.5%",
    "South | 980 | 1,010 | 3.1%",
    "East Asia | 2,410 | 2,290 | -5.0%",
  ]);

  assert.equal(blocks[0]?.kind, "heading");
  assert.equal(blocks[0]?.text, "Quarterly Report");
  const paragraph = blocks.find((block) => block.kind === "paragraph");
  assert.match(paragraph?.text ?? "", /^Revenue grew in every region .* explains the changes\.$/);
});

test("a table that runs over several pages is one table, and every piece keeps the header", async () => {
  const rowCount = 150;
  const { blocks, pageCount } = await parseFile("pdf", await longTablePdf(rowCount));
  assert.ok((pageCount ?? 0) >= 3);

  const tables = blocks.filter((block) => block.kind === "table");
  assert.equal(tables.length, 1, "rows on later pages should join the same table");
  assert.equal(tables[0]?.rows?.length, rowCount + 1);

  const chunks = chunkBlocks(blocks);
  assert.ok(chunks.length > 3);
  const header = "Item code | Description | Unit price | Stock";
  for (const chunk of chunks) {
    assert.ok(chunk.content.includes(header), "every passage of the table starts with its header");
    assert.equal(chunk.heading, "Price List");
  }

  // No row is lost, duplicated, or altered on the way from the file to the passages.
  const allText = chunks.map((chunk) => chunk.content).join("\n");
  for (let i = 1; i <= rowCount; i += 1) {
    const row = `SKU-${1000 + i} | Widget model ${i} | ${(i * 3.25).toFixed(2)} | ${i * 7}`;
    assert.equal(allText.split(row + "\n").length - 1 + (allText.endsWith(row) ? 1 : 0), 1, row);
  }

  // Passages carry the pages they came from, for citations.
  assert.equal(chunks[0]?.pageStart, 1);
  assert.equal(chunks.at(-1)?.pageEnd, pageCount);

  // Each passage names the pages its own rows are on, not the pages of the
  // whole table. The fixture puts rows 1-43 on page 1 and rows 90-135 on page 3.
  const passageWith = (sku: string) => chunks.find((chunk) => chunk.content.includes(`${sku} |`));
  assert.deepEqual([passageWith("SKU-1010")?.pageStart, passageWith("SKU-1010")?.pageEnd], [1, 1]);
  assert.deepEqual([passageWith("SKU-1110")?.pageStart, passageWith("SKU-1110")?.pageEnd], [3, 3]);
  for (const chunk of chunks) {
    assert.ok((chunk.pageEnd ?? 0) - (chunk.pageStart ?? 0) <= 1, "a passage of about 30 rows spans at most two pages");
  }
});

test("a PDF with no text is refused with a message for the user", async () => {
  await assert.rejects(parseFile("pdf", await blankPdf()), (error: unknown) => {
    assert.ok(error instanceof IngestError);
    assert.match(error.message, /no selectable text/);
    return true;
  });
});

test("file type is decided by content, not by name", () => {
  assert.equal(detectKind("report.pdf", Buffer.from("%PDF-1.7 ...")), "pdf");
  assert.equal(detectKind("renamed.txt", Buffer.from("%PDF-1.7 ...")), "pdf");
  assert.equal(detectKind("notes.md", Buffer.from("# Notes\n\nHello")), "text");
  assert.equal(detectKind("fake.pdf", Buffer.from("MZ\u0000\u0000 not a pdf")), null);
  assert.equal(detectKind("binary.txt", Buffer.from([0x48, 0x00, 0xff, 0xfe])), null);
  assert.equal(detectKind("photo.png", Buffer.from("plain text")), null);
});

test("markdown headings and tables are understood", async () => {
  const source = [
    "# Leave policy",
    "",
    "Employees accrue leave monthly.",
    "",
    "| Grade | Days |",
    "| --- | --- |",
    "| A | 24 |",
    "| B | 18 |",
  ].join("\n");
  const { blocks, pageCount } = await parseFile("text", Buffer.from(source));
  assert.equal(pageCount, null);
  assert.deepEqual(
    blocks.map((block) => block.kind),
    ["heading", "paragraph", "table"],
  );
  assert.deepEqual(blocks[2]?.rows, ["Grade | Days", "A | 24", "B | 18"]);
});

test("prose is split at sentence ends and a heading stays with the text under it", () => {
  const sentence = "The supplier must deliver within thirty days of the order date. ";
  const blocks: Block[] = [
    { kind: "heading", text: "1. Delivery", pageStart: 1, pageEnd: 1 },
    { kind: "paragraph", text: sentence.repeat(60).trim(), pageStart: 1, pageEnd: 2 },
    { kind: "heading", text: "2. Payment", pageStart: 2, pageEnd: 2 },
    { kind: "paragraph", text: "Payment is due in 45 days.", pageStart: 2, pageEnd: 2 },
  ];
  const chunks = chunkBlocks(blocks);
  assert.ok(chunks.length >= 3);
  for (const chunk of chunks) {
    assert.ok(chunk.content.length <= 2300);
    assert.match(chunk.content, /[.]$/, "no passage ends mid-sentence");
  }
  const payment = chunks.at(-1);
  assert.equal(payment?.heading, "2. Payment");
  assert.equal(payment?.content, "2. Payment\n\nPayment is due in 45 days.");
  assert.ok(!chunks.at(-2)?.content.includes("2. Payment"), "the heading is not stranded at the end of the previous passage");
});
