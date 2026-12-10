import type { Block } from "./layout.js";

export interface Chunk {
  ordinal: number;
  pageStart: number | null;
  pageEnd: number | null;
  /** The section the passage belongs to, when the document has headings. */
  heading: string | null;
  content: string;
}

/** Preferred passage size, in characters (roughly 350 tokens). */
const TARGET = 1400;
/** A table or paragraph up to this size stays whole. */
const MAX = 2200;
/** A heading only starts a new passage once the current one has this much text. */
const MIN_BEFORE_HEADING_BREAK = 400;

function splitSentences(text: string): string[] {
  return text.match(/[^.!?]+(?:[.!?]+["')\]]*\s*|$)/g)?.filter((s) => s.trim() !== "") ?? [text];
}

/** Splits an oversized block into pieces that each fit in one passage. */
function splitBlock(block: Block): Block[] {
  if (block.kind === "table" && block.rows && block.rows.length > 1) {
    // Every piece of a long table starts with the header row, so a row of
    // numbers is never separated from the column names that give it meaning.
    const [header, ...rows] = block.rows as [string, ...string[]];
    const pieces: Block[] = [];
    let current: string[] = [];
    // Pages of the rows in the current piece, so a citation points at the
    // page the row is on and not at every page the whole table covers.
    let pages: number[] = [];
    let size = header.length;
    const push = () => {
      if (current.length === 0) return;
      const all = [header, ...current];
      pieces.push({
        ...block,
        rows: all,
        rowPages: undefined,
        text: all.join("\n"),
        pageStart: pages.length > 0 ? Math.min(...pages) : block.pageStart,
        pageEnd: pages.length > 0 ? Math.max(...pages) : block.pageEnd,
      });
      current = [];
      pages = [];
      size = header.length;
    };
    rows.forEach((row, index) => {
      if (size + row.length + 1 > TARGET && current.length > 0) push();
      current.push(row);
      const page = block.rowPages?.[index + 1];
      if (page !== undefined) pages.push(page);
      size += row.length + 1;
    });
    push();
    return pieces;
  }

  const pieces: Block[] = [];
  let current = "";
  const push = () => {
    if (current.trim() !== "") pieces.push({ ...block, rows: undefined, text: current.trim() });
    current = "";
  };
  for (const sentence of splitSentences(block.text)) {
    if (current.length + sentence.length > TARGET && current !== "") push();
    // A single "sentence" longer than a passage (no punctuation at all) is cut by length.
    for (let start = 0; start < sentence.length; start += MAX) {
      const part = sentence.slice(start, start + MAX);
      if (current.length + part.length > MAX) push();
      current += part;
    }
  }
  push();
  return pieces;
}

function minPage(blocks: Block[]): number | null {
  const pages = blocks.map((b) => b.pageStart).filter((p): p is number => p !== null);
  return pages.length > 0 ? Math.min(...pages) : null;
}

function maxPage(blocks: Block[]): number | null {
  const pages = blocks.map((b) => b.pageEnd).filter((p): p is number => p !== null);
  return pages.length > 0 ? Math.max(...pages) : null;
}

/** Groups blocks into passages that respect section, paragraph, and table boundaries. */
export function chunkBlocks(blocks: Block[]): Chunk[] {
  const chunks: Chunk[] = [];
  let parts: Block[] = [];
  let size = 0;
  let heading: string | null = null;
  let chunkHeading: string | null = null;

  const add = (block: Block) => {
    if (parts.length === 0) chunkHeading = heading;
    parts.push(block);
    size += block.text.length + 2;
  };

  const flush = () => {
    // A heading at the very end belongs with the text that follows it.
    const trailing: Block[] = [];
    while (parts.at(-1)?.kind === "heading") trailing.unshift(parts.pop() as Block);
    if (parts.length > 0) {
      chunks.push({
        ordinal: chunks.length,
        pageStart: minPage(parts),
        pageEnd: maxPage(parts),
        heading: chunkHeading,
        content: parts.map((part) => part.text).join("\n\n"),
      });
    }
    parts = [];
    size = 0;
    for (const block of trailing) add(block);
  };

  const hasBody = () => parts.some((part) => part.kind !== "heading");

  for (const block of blocks) {
    if (block.text.trim() === "") continue;

    if (block.kind === "heading") {
      if (size >= MIN_BEFORE_HEADING_BREAK && hasBody()) flush();
      heading = block.text;
      if (parts.length === 0 || !hasBody()) chunkHeading = heading;
      add(block);
      continue;
    }

    const pieces = block.text.length > MAX ? splitBlock(block) : [block];
    for (const piece of pieces) {
      const limit = piece.kind === "table" ? MAX : TARGET;
      if (hasBody() && size + piece.text.length > limit) flush();
      add(piece);
    }
  }
  // Text left over at the end is kept even if it is only a heading.
  if (parts.length > 0) {
    chunks.push({
      ordinal: chunks.length,
      pageStart: minPage(parts),
      pageEnd: maxPage(parts),
      heading: chunkHeading,
      content: parts.map((part) => part.text).join("\n\n"),
    });
  }
  return chunks;
}
