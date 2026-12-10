/**
 * Checks a drafted answer against the passages it was written from.
 *
 * The model is asked to back every part of its answer with a quote copied from
 * a passage. Nothing here trusts that it did. A citation survives only if its
 * quote really appears in the passage it names, and a part of the answer
 * survives only if at least one of its citations does.
 */

export interface Passage {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionNo: number;
  pageStart: number | null;
  pageEnd: number | null;
  heading: string | null;
  content: string;
}

/** What the model returns. Passage numbers are 1-based positions in the list it was given. */
export interface DraftAnswer {
  found: boolean;
  segments: { text: string; citations: { passage: number; quote: string }[] }[];
}

export interface Citation {
  documentId: string;
  documentTitle: string;
  versionNo: number;
  pageStart: number | null;
  pageEnd: number | null;
  heading: string | null;
  quote: string;
}

export interface AnswerSegment {
  text: string;
  /**
   * "unmatched_number": the text contains a figure that appears in none of the
   * passages it cites. It may be a correct calculation, so it is shown, with a
   * warning to check it.
   */
  flag: "unmatched_number" | null;
  citations: Citation[];
}

export interface VerifiedAnswer {
  kind: "answered" | "not_found";
  segments: AnswerSegment[];
  /** Parts of the draft that were dropped because no quote could be confirmed. */
  removedCount: number;
}

const MIN_QUOTE_LENGTH = 8;

/** Makes two renderings of the same words compare equal: case, spacing, and typographic variants. */
export function normalise(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[​-‍﻿­]/g, "")
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * True when the quote is found in the passage. A quote with "..." in it is
 * accepted only if every piece appears, in the same order.
 */
export function quoteAppears(quote: string, passage: string): boolean {
  const haystack = normalise(passage);
  const pieces = normalise(quote)
    .split(/\s*(?:\.{3,}|…)\s*/)
    .filter((piece) => piece !== "");
  if (pieces.length === 0) return false;
  if (pieces.join(" ").length < Math.min(MIN_QUOTE_LENGTH, haystack.length)) return false;

  let from = 0;
  for (const piece of pieces) {
    const at = haystack.indexOf(piece, from);
    if (at === -1) return false;
    from = at + piece.length;
  }
  return true;
}

/** Every number in the text, written one way: "1,350.00" and "1350" are the same number. */
export function numbersIn(text: string): Set<string> {
  const found = new Set<string>();
  for (const match of text.normalize("NFKC").matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const plain = match[0].replace(/,/g, "");
    const value = Number(plain);
    found.add(Number.isFinite(value) ? String(value) : plain);
  }
  return found;
}

export function verifyAnswer(draft: DraftAnswer, passages: Passage[], question: string): VerifiedAnswer {
  if (!draft.found) return { kind: "not_found", segments: [], removedCount: 0 };

  const segments: AnswerSegment[] = [];
  let removedCount = 0;

  for (const part of draft.segments) {
    const text = part.text.trim();
    if (text === "") continue;

    const citations: Citation[] = [];
    const cited: Passage[] = [];
    for (const claim of part.citations) {
      const passage = Number.isInteger(claim.passage) ? passages[claim.passage - 1] : undefined;
      if (!passage || !quoteAppears(claim.quote, passage.content)) continue;
      if (!cited.includes(passage)) cited.push(passage);
      citations.push({
        documentId: passage.documentId,
        documentTitle: passage.documentTitle,
        versionNo: passage.versionNo,
        pageStart: passage.pageStart,
        pageEnd: passage.pageEnd,
        heading: passage.heading,
        quote: claim.quote.trim(),
      });
    }

    if (citations.length === 0) {
      removedCount += 1;
      continue;
    }

    // A figure is "matched" if it is in a cited passage, its title or section
    // name, or the question itself (the user may have supplied it).
    const known = numbersIn(question);
    for (const passage of cited) {
      const source = [passage.content, passage.heading ?? "", passage.documentTitle].join(" ");
      for (const number of numbersIn(source)) known.add(number);
    }
    const unmatched = [...numbersIn(text)].some((number) => !known.has(number));

    segments.push({ text, flag: unmatched ? "unmatched_number" : null, citations });
  }

  if (segments.length === 0) return { kind: "not_found", segments: [], removedCount };
  return { kind: "answered", segments, removedCount };
}
