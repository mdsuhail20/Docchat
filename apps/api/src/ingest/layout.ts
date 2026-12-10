/**
 * Turns positioned text fragments from a PDF page into reading-order blocks:
 * headings, paragraphs, and tables.
 *
 * Tables are rebuilt from the positions of the text itself. No model rewrites
 * the content, so a number in a block is always a number that was in the file.
 */

export interface TextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
}

export interface Line {
  cells: string[];
  /** Left edge of each cell. */
  cellX: number[];
  y: number;
  fontSize: number;
}

export interface Block {
  kind: "heading" | "paragraph" | "table";
  text: string;
  /** Table rows, one string per row with cells joined by " | ". */
  rows?: string[];
  /** The page each table row is on, in step with `rows`. Only set for PDF tables. */
  rowPages?: number[];
  pageStart: number | null;
  pageEnd: number | null;
}

/** A horizontal gap wider than this many font sizes separates two table cells. */
const CELL_GAP = 1.2;
/** A gap narrower than this is kerning inside a word, not a space. */
const WORD_GAP = 0.15;
/** A vertical gap larger than this many font sizes starts a new paragraph. */
const PARAGRAPH_GAP = 1.65;
const HEADING_SCALE = 1.15;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function buildLines(items: TextItem[]): Line[] {
  const real = items
    .filter((item) => item.str.trim() !== "")
    .map((item) => ({ ...item, fontSize: item.fontSize > 0 ? item.fontSize : 10 }))
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const rows: TextItem[][] = [];
  for (const item of real) {
    const row = rows.at(-1);
    const anchor = row?.[0];
    if (row && anchor && Math.abs(anchor.y - item.y) <= 0.45 * Math.min(anchor.fontSize, item.fontSize)) {
      row.push(item);
    } else {
      rows.push([item]);
    }
  }

  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const first = row[0] as TextItem;
    const cells = [first.str];
    const cellX = [first.x];
    let previousEnd = first.x + first.width;
    let previousSize = first.fontSize;
    for (const item of row.slice(1)) {
      const size = Math.max(previousSize, item.fontSize);
      const gap = item.x - previousEnd;
      const last = cells.length - 1;
      if (gap > CELL_GAP * size) {
        cells.push(item.str);
        cellX.push(item.x);
      } else {
        const current = cells[last] ?? "";
        const needsSpace = gap > WORD_GAP * size && !current.endsWith(" ") && !item.str.startsWith(" ");
        cells[last] = current + (needsSpace ? " " : "") + item.str;
      }
      previousEnd = Math.max(previousEnd, item.x + item.width);
      previousSize = item.fontSize;
    }
    return {
      cells: cells.map((cell) => cell.replace(/\s+/g, " ").trim()).filter((cell) => cell !== ""),
      cellX,
      y: first.y,
      fontSize: Math.max(...row.map((item) => item.fontSize)),
    };
  });
}

/**
 * Lines of one page in reading order. A page laid out as two columns of prose
 * is read down the left column and then down the right one, instead of being
 * mistaken for a two-column table.
 */
export function pageToLines(items: TextItem[]): Line[] {
  const lines = buildLines(items);
  const twoCell = lines.filter((line) => line.cells.length === 2);
  if (lines.length >= 8 && twoCell.length >= 0.6 * lines.length) {
    const splitX = median(twoCell.map((line) => line.cellX[1] ?? 0));
    const aligned = twoCell.filter((line) => Math.abs((line.cellX[1] ?? 0) - splitX) <= 12);
    const typicalLength = median(twoCell.flatMap((line) => line.cells.map((cell) => cell.length)));
    if (aligned.length >= 0.8 * twoCell.length && typicalLength >= 25) {
      const left = items.filter((item) => item.x < splitX - 2);
      const right = items.filter((item) => item.x >= splitX - 2);
      return [...buildLines(left), ...buildLines(right)];
    }
  }
  return lines;
}

function lineText(line: Line): string {
  return line.cells.join("  ");
}

const PAGE_NUMBER = /^(page\s*)?\d+(\s*(of|\/)\s*\d+)?$/i;
const PAGE_NUMBER_ONLY = "\u0000page-number";

/**
 * What a line at the top or bottom of a page is compared by when looking for
 * running headers and footers. Returns null for lines that must never be
 * dropped.
 *
 * Only two things qualify: a line that is nothing but a page number, and a
 * single piece of text that is word-for-word the same on most pages. A line
 * with several cells is left alone even if it repeats, because it may be a
 * table row or a table's header, and losing those changes answers. Lines are
 * compared exactly: treating "all digits as the same" would make every row of
 * a numeric table look like a repeated footer.
 */
function edgeKey(line: Line, atVeryEdge: boolean): string | null {
  const rest = line.cells.filter((cell) => !PAGE_NUMBER.test(cell));
  if (rest.length === 0) return atVeryEdge ? PAGE_NUMBER_ONLY : null;
  if (rest.length === 1) return (rest[0] as string).toLowerCase();
  return null;
}

/** Removes running headers, footers, and page numbers, which would otherwise end up in every passage. */
export function dropRepeatedEdges(pages: Line[][]): Line[][] {
  if (pages.length < 3) return pages;

  const edgeKeys = (lines: Line[]): Map<Line, string> => {
    const keys = new Map<Line, string>();
    lines.forEach((line, index) => {
      if (index >= 2 && index < lines.length - 2) return;
      const key = edgeKey(line, index === 0 || index === lines.length - 1);
      if (key !== null) keys.set(line, key);
    });
    return keys;
  };

  const perPage = pages.map(edgeKeys);
  const counts = new Map<string, number>();
  for (const keys of perPage) {
    for (const key of new Set(keys.values())) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const threshold = Math.max(3, Math.ceil(pages.length * 0.6));

  return pages.map((lines, pageIndex) =>
    lines.filter((line) => {
      const key = perPage[pageIndex]?.get(line);
      return key === undefined || (counts.get(key) ?? 0) < threshold;
    }),
  );
}

function joinParagraph(lines: string[]): string {
  let text = "";
  for (const line of lines) {
    if (text === "") text = line;
    // "exam-" + "ple" at a line break is one word.
    else if (/[a-z]-$/.test(text) && /^[a-z]/.test(line)) text = text.slice(0, -1) + line;
    else text += " " + line;
  }
  return text;
}

function pageBlocks(lines: Line[], page: number, bodySize: number): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] as Line;

    if (line.cells.length >= 2) {
      // Collect the table. A single-cell line inside it is usually a cell whose
      // text wrapped, so it stays in as long as the table carries on after it.
      const rows: Line[] = [line];
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j] as Line;
        if (next.cells.length >= 2) rows.push(next);
        else if ((lines[j + 1]?.cells.length ?? 0) >= 2 && next.fontSize <= line.fontSize * 1.05) rows.push(next);
        else break;
        j += 1;
      }
      if (rows.filter((row) => row.cells.length >= 2).length >= 2) {
        const rowTexts = rows.map((row) => row.cells.join(" | "));
        blocks.push({
          kind: "table",
          text: rowTexts.join("\n"),
          rows: rowTexts,
          rowPages: rowTexts.map(() => page),
          pageStart: page,
          pageEnd: page,
        });
        i = j;
        continue;
      }
    }

    const text = lineText(line);
    if (line.fontSize >= bodySize * HEADING_SCALE && text.length <= 150) {
      const parts = [text];
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j] as Line;
        if (next.cells.length !== 1 || Math.abs(next.fontSize - line.fontSize) > 0.5) break;
        parts.push(lineText(next));
        j += 1;
      }
      blocks.push({ kind: "heading", text: parts.join(" "), pageStart: page, pageEnd: page });
      i = j;
      continue;
    }

    const parts = [text];
    let previous = line;
    let j = i + 1;
    while (j < lines.length) {
      const next = lines[j] as Line;
      const isTableStart = next.cells.length >= 2 && (lines[j + 1]?.cells.length ?? 0) >= 2;
      const isHeading = next.fontSize >= bodySize * HEADING_SCALE && lineText(next).length <= 150;
      const gap = previous.y - next.y;
      if (isTableStart || isHeading || gap > PARAGRAPH_GAP * Math.max(previous.fontSize, next.fontSize) || gap < 0) break;
      parts.push(lineText(next));
      previous = next;
      j += 1;
    }
    blocks.push({ kind: "paragraph", text: joinParagraph(parts), pageStart: page, pageEnd: page });
    i = j;
  }
  return blocks;
}

function columnCount(row: string | undefined): number {
  return row ? row.split(" | ").length : 0;
}

/** Converts every page's lines into blocks, joining tables and sentences that run across a page break. */
export function pagesToBlocks(pages: Line[][]): Block[] {
  const sizes: number[] = [];
  for (const lines of pages) {
    for (const line of lines) {
      // Weight by length so body text, not a few big titles, sets the baseline.
      const weight = Math.max(1, Math.round(lineText(line).length / 20));
      for (let k = 0; k < weight; k += 1) sizes.push(line.fontSize);
    }
  }
  const bodySize = median(sizes) || 10;

  const blocks: Block[] = [];
  pages.forEach((lines, index) => {
    const fresh = pageBlocks(lines, index + 1, bodySize);
    const previous = blocks.at(-1);
    const first = fresh[0];
    if (previous && first && previous.pageEnd === index) {
      if (
        previous.kind === "table" &&
        first.kind === "table" &&
        previous.rows &&
        first.rows &&
        columnCount(previous.rows[0]) === columnCount(first.rows[0])
      ) {
        // A table continuing on the next page: one table, header not repeated.
        const continued = first.rows[0] === previous.rows[0] ? first.rows.slice(1) : first.rows;
        previous.rows = [...previous.rows, ...continued];
        if (previous.rowPages) previous.rowPages = [...previous.rowPages, ...continued.map(() => index + 1)];
        previous.text = previous.rows.join("\n");
        previous.pageEnd = index + 1;
        fresh.shift();
      } else if (
        previous.kind === "paragraph" &&
        first.kind === "paragraph" &&
        !/[.!?:]["')\]]?$/.test(previous.text) &&
        /^[a-z]/.test(first.text)
      ) {
        previous.text = joinParagraph([previous.text, first.text]);
        previous.pageEnd = index + 1;
        fresh.shift();
      }
    }
    blocks.push(...fresh);
  });
  return blocks;
}
