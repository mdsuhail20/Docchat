import { extractTextItems, getDocumentProxy } from "unpdf";
import { dropRepeatedEdges, pagesToBlocks, pageToLines, type Block, type Line } from "./layout.js";

export const MAX_PAGES = 600;

export type FileKind = "pdf" | "text";

export interface ParsedFile {
  blocks: Block[];
  /** Null for files that have no pages, such as plain text. */
  pageCount: number | null;
  /** Something the user should know about what was skipped, or null. */
  notice: string | null;
}

/** An ingestion failure whose message is written for the person who uploaded the file. */
export class IngestError extends Error {}

/**
 * Decides what a file is from its content, not from the name or type the
 * browser sent. Returns null for anything unsupported.
 */
export function detectKind(filename: string, data: Buffer): FileKind | null {
  if (data.subarray(0, 1024).includes("%PDF-")) return "pdf";
  if (/\.(txt|md|markdown)$/i.test(filename)) {
    if (data.includes(0)) return null;
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(data);
      return "text";
    } catch {
      return null;
    }
  }
  return null;
}

async function parsePdf(data: Buffer, onProgress: (fraction: number) => void): Promise<ParsedFile> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    pdf = await getDocumentProxy(new Uint8Array(data));
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "PasswordException") {
      throw new IngestError("This PDF is password-protected. Remove the password and upload it again.");
    }
    throw new IngestError("This file could not be read as a PDF. It may be damaged.");
  }

  const pageCount = pdf.numPages;
  if (pageCount > MAX_PAGES) {
    throw new IngestError(`This PDF has ${pageCount} pages. The limit is ${MAX_PAGES}.`);
  }

  const pages: Line[][] = [];
  let emptyPages = 0;
  for (let page = 1; page <= pageCount; page += 1) {
    const { items } = await extractTextItems(pdf, { pages: [page] });
    const pageItems = items[0] ?? [];
    const characters = pageItems.reduce((sum, item) => sum + item.str.trim().length, 0);
    if (characters < 20) emptyPages += 1;
    pages.push(pageToLines(pageItems));
    onProgress(page / pageCount);
  }
  await pdf.loadingTask.destroy();

  if (emptyPages === pageCount) {
    throw new IngestError(
      "This PDF has no selectable text. It looks like a scan, and scanned documents are not supported yet.",
    );
  }

  return {
    blocks: pagesToBlocks(dropRepeatedEdges(pages)),
    pageCount,
    notice:
      emptyPages > 0
        ? `${emptyPages} of ${pageCount} pages had no readable text (probably scanned images) and were skipped.`
        : null,
  };
}

function parseText(data: Buffer): ParsedFile {
  const text = new TextDecoder("utf-8").decode(data).replace(/\r\n?/g, "\n");
  const blocks: Block[] = [];
  for (const raw of text.split(/\n\s*\n/)) {
    const part = raw.trim();
    if (part === "") continue;
    const lines = part.split("\n");
    const tableLines = lines.filter((line) => /^\s*\|.*\|\s*$/.test(line));
    if (lines.length >= 2 && tableLines.length === lines.length) {
      const rows = lines
        .filter((line) => !/^\s*\|[\s:|-]+\|\s*$/.test(line))
        .map((line) => line.trim().replace(/^\|\s*|\s*\|$/g, "").split(/\s*\|\s*/).join(" | "));
      blocks.push({ kind: "table", text: rows.join("\n"), rows, pageStart: null, pageEnd: null });
    } else if (lines.length === 1 && /^#{1,6}\s+\S/.test(part)) {
      blocks.push({ kind: "heading", text: part.replace(/^#+\s+/, ""), pageStart: null, pageEnd: null });
    } else {
      blocks.push({ kind: "paragraph", text: part, pageStart: null, pageEnd: null });
    }
  }
  if (blocks.length === 0) throw new IngestError("This file is empty.");
  return { blocks, pageCount: null, notice: null };
}

export async function parseFile(
  kind: FileKind,
  data: Buffer,
  onProgress: (fraction: number) => void = () => undefined,
): Promise<ParsedFile> {
  return kind === "pdf" ? parsePdf(data, onProgress) : parseText(data);
}
