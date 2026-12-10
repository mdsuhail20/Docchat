import {
  claimNextVersion,
  completeVersion,
  failVersion,
  requeueInterrupted,
  setVersionProgress,
  type ClaimedVersion,
} from "../db/documents.js";
import type { Db } from "../db/pool.js";
import type { Embedder } from "../llm/embeddings.js";
import { chunkBlocks } from "./chunk.js";
import { detectKind, IngestError, parseFile } from "./parse.js";

export const MAX_CHUNKS = 5000;
const IDLE_WAIT_MS = 1000;
const EMBED_BATCH = 32;

async function ingest(db: Db, embedder: Embedder, version: ClaimedVersion): Promise<void> {
  const kind = detectKind(version.filename, version.data);
  if (!kind) throw new IngestError("This file type is not supported.");

  // Reading the file is the first 30% of the progress bar, embedding the rest.
  let lastReported = 0;
  const parsed = await parseFile(kind, version.data, (fraction) => {
    const progress = Math.round(fraction * 30);
    if (progress >= lastReported + 5) {
      lastReported = progress;
      void setVersionProgress(db, version.id, progress).catch(() => undefined);
    }
  });

  const chunks = chunkBlocks(parsed.blocks);
  if (chunks.length === 0) throw new IngestError("No readable text was found in this file.");
  if (chunks.length > MAX_CHUNKS) {
    throw new IngestError("This document is too large to process. Try splitting it into parts.");
  }

  const embeddings: number[][] = [];
  for (let start = 0; start < chunks.length; start += EMBED_BATCH) {
    const batch = chunks.slice(start, start + EMBED_BATCH);
    // The title and section name travel with the passage, so a table that
    // never names its own subject can still be found by a question that does.
    const inputs = batch.map((chunk) =>
      [version.title, chunk.heading, chunk.content].filter(Boolean).join("\n"),
    );
    embeddings.push(...(await embedder.embedPassages(inputs)));
    await setVersionProgress(db, version.id, 30 + (65 * (start + batch.length)) / chunks.length);
  }

  await completeVersion(db, version, chunks, embeddings, {
    pageCount: parsed.pageCount,
    notice: parsed.notice,
  });
}

export interface Worker {
  /** Stops after the version in progress, if any, has finished. */
  stop(): Promise<void>;
}

/**
 * Processes queued uploads one at a time inside the API process. The queue is
 * the document_versions table, so there is no separate queue service to run
 * and an upload is never lost if the process restarts.
 */
export function startWorker(db: Db, embedder: Embedder): Worker {
  let stopping = false;
  let wake: (() => void) | null = null;

  const loop = (async () => {
    await requeueInterrupted(db).catch(() => undefined);
    while (!stopping) {
      let version: ClaimedVersion | null = null;
      try {
        version = await claimNextVersion(db);
      } catch (error) {
        console.error("worker: could not read the queue:", error instanceof Error ? error.message : "unknown");
      }
      if (!version) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, IDLE_WAIT_MS);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        wake = null;
        continue;
      }
      try {
        await ingest(db, embedder, version);
      } catch (error) {
        const message =
          error instanceof IngestError
            ? error.message
            : "Something went wrong while processing this file. Please try uploading it again.";
        // Only the error type and message are logged, never document text.
        if (!(error instanceof IngestError)) {
          console.error("worker: ingestion failed:", error instanceof Error ? `${error.name}: ${error.message}` : "unknown");
        }
        await failVersion(db, version.id, message).catch(() => undefined);
      }
    }
  })();

  return {
    stop: async () => {
      stopping = true;
      wake?.();
      await loop;
    },
  };
}
