import type { Chunk } from "../ingest/chunk.js";
import { toVectorLiteral } from "../llm/embeddings.js";
import type { Db } from "./pool.js";

export interface DocumentSummary {
  id: string;
  title: string;
  createdAt: string;
  /** The version answers come from, or null while the first upload is still being processed. */
  current: {
    versionNo: number;
    pageCount: number | null;
    chunkCount: number | null;
    sizeBytes: number;
    notice: string | null;
    uploadedAt: string;
  } | null;
  /** A newer upload that is not searchable yet (or that failed). */
  pending: {
    versionNo: number;
    status: "queued" | "processing" | "failed";
    progress: number;
    error: string | null;
  } | null;
}

export interface NewFile {
  filename: string;
  mimeType: string;
  sha256: string;
  data: Buffer;
}

interface SummaryRow {
  id: string;
  title: string;
  created_at: Date;
  cur_no: number | null;
  cur_pages: number | null;
  cur_chunks: number | null;
  cur_size: number | null;
  cur_notice: string | null;
  cur_at: Date | null;
  pend_no: number | null;
  pend_status: "queued" | "processing" | "failed" | null;
  pend_progress: number | null;
  pend_error: string | null;
}

const SUMMARY_SQL = `
  select d.id, d.title, d.created_at,
         cv.version_no as cur_no, cv.page_count as cur_pages, cv.chunk_count as cur_chunks,
         cv.size_bytes as cur_size, cv.notice as cur_notice, cv.created_at as cur_at,
         pv.version_no as pend_no, pv.status as pend_status,
         pv.progress as pend_progress, pv.error as pend_error
    from documents d
    left join document_versions cv on cv.id = d.current_version_id
    left join lateral (
      select v.version_no, v.status, v.progress, v.error
        from document_versions v
       where v.document_id = d.id
         and v.status <> 'ready'
         and (cv.version_no is null or v.version_no > cv.version_no)
       order by v.version_no desc
       limit 1
    ) pv on true`;

function toSummary(row: SummaryRow): DocumentSummary {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at.toISOString(),
    current:
      row.cur_no === null || row.cur_at === null
        ? null
        : {
            versionNo: row.cur_no,
            pageCount: row.cur_pages,
            chunkCount: row.cur_chunks,
            sizeBytes: row.cur_size ?? 0,
            notice: row.cur_notice,
            uploadedAt: row.cur_at.toISOString(),
          },
    pending:
      row.pend_no === null || row.pend_status === null
        ? null
        : {
            versionNo: row.pend_no,
            status: row.pend_status,
            progress: row.pend_progress ?? 0,
            error: row.pend_error,
          },
  };
}

export async function listDocuments(db: Db, userId: string): Promise<DocumentSummary[]> {
  const result = await db.query<SummaryRow>(
    `${SUMMARY_SQL} where d.user_id = $1 order by d.created_at desc, d.id`,
    [userId],
  );
  return result.rows.map(toSummary);
}

export async function getDocument(
  db: Db,
  userId: string,
  documentId: string,
): Promise<DocumentSummary | null> {
  const result = await db.query<SummaryRow>(`${SUMMARY_SQL} where d.user_id = $1 and d.id = $2`, [
    userId,
    documentId,
  ]);
  const row = result.rows[0];
  return row ? toSummary(row) : null;
}

export async function countDocuments(db: Db, userId: string): Promise<number> {
  const result = await db.query<{ count: string }>(
    "select count(*) from documents where user_id = $1",
    [userId],
  );
  return Number(result.rows[0]?.count ?? 0);
}

/** The user's document with this title, and the content hash of its newest upload. */
export async function findDocumentByTitle(
  db: Db,
  userId: string,
  title: string,
): Promise<{ id: string; latestSha256: string | null } | null> {
  const result = await db.query<{ id: string; latest_sha256: string | null }>(
    `select d.id,
            (select v.sha256 from document_versions v
              where v.document_id = d.id and v.status <> 'failed'
              order by v.version_no desc limit 1) as latest_sha256
       from documents d
      where d.user_id = $1 and lower(d.title) = lower($2)
      order by d.created_at
      limit 1`,
    [userId, title],
  );
  const row = result.rows[0];
  return row ? { id: row.id, latestSha256: row.latest_sha256 } : null;
}

export async function titleExists(db: Db, userId: string, title: string): Promise<boolean> {
  const result = await db.query(
    "select 1 from documents where user_id = $1 and lower(title) = lower($2)",
    [userId, title],
  );
  return (result.rowCount ?? 0) > 0;
}

/** Creates a document with its first version queued for ingestion. Returns the document id. */
export async function createDocument(
  db: Db,
  userId: string,
  title: string,
  file: NewFile,
): Promise<string> {
  const client = await db.connect();
  try {
    await client.query("begin");
    const doc = await client.query<{ id: string }>(
      "insert into documents (user_id, title) values ($1, $2) returning id",
      [userId, title],
    );
    const documentId = doc.rows[0]?.id as string;
    await client.query(
      `insert into document_versions
         (document_id, user_id, version_no, filename, mime_type, size_bytes, sha256, file)
       values ($1, $2, 1, $3, $4, $5, $6, $7)`,
      [documentId, userId, file.filename, file.mimeType, file.data.length, file.sha256, file.data],
    );
    await client.query("commit");
    return documentId;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Queues a new version of a document the user owns. Returns false when the
 * user has no such document. Earlier uploads that never became current are
 * dropped, so at most one newer version is ever waiting.
 */
export async function addVersion(
  db: Db,
  userId: string,
  documentId: string,
  file: NewFile,
): Promise<boolean> {
  const client = await db.connect();
  try {
    await client.query("begin");
    const doc = await client.query<{ current_version_id: string | null }>(
      "select current_version_id from documents where id = $1 and user_id = $2 for update",
      [documentId, userId],
    );
    const row = doc.rows[0];
    if (!row) {
      await client.query("rollback");
      return false;
    }
    const next = await client.query<{ next: number }>(
      "select coalesce(max(version_no), 0) + 1 as next from document_versions where document_id = $1",
      [documentId],
    );
    await client.query(
      "delete from document_versions where document_id = $1 and id is distinct from $2",
      [documentId, row.current_version_id],
    );
    await client.query(
      `insert into document_versions
         (document_id, user_id, version_no, filename, mime_type, size_bytes, sha256, file)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        documentId,
        userId,
        next.rows[0]?.next ?? 1,
        file.filename,
        file.mimeType,
        file.data.length,
        file.sha256,
        file.data,
      ],
    );
    await client.query("commit");
    return true;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Deletes a document the user owns, and everything taken from it, in one
 * transaction:
 *  - the stored files, every version, and every passage and embedding
 *    (the foreign keys cascade);
 *  - every past answer that quoted the document. The answer's text and all of
 *    its quotes are erased and it is marked 'removed', because an answer built
 *    on a deleted document is itself content from that document.
 * Returns false when the user has no such document.
 */
export async function deleteDocument(db: Db, userId: string, documentId: string): Promise<boolean> {
  const client = await db.connect();
  try {
    await client.query("begin");
    const owned = await client.query(
      "select 1 from documents where id = $1 and user_id = $2 for update",
      [documentId, userId],
    );
    if (owned.rowCount === 0) {
      await client.query("rollback");
      return false;
    }
    const affected = await client.query<{ message_id: string }>(
      "select distinct message_id from message_citations where document_id = $1 and user_id = $2",
      [documentId, userId],
    );
    const messageIds = affected.rows.map((row) => row.message_id);
    if (messageIds.length > 0) {
      await client.query("delete from message_citations where message_id = any($1::uuid[])", [messageIds]);
      await client.query(
        `update messages set kind = 'removed', content = '', segments = null, removed_count = 0
          where id = any($1::uuid[]) and user_id = $2`,
        [messageIds, userId],
      );
    }
    await client.query("delete from documents where id = $1 and user_id = $2", [documentId, userId]);
    await client.query("commit");
    return true;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// Ingestion worker. These functions act on one version row that the worker has
// claimed, and take the owner's id from that row instead of from a request.
// ---------------------------------------------------------------------------

export interface ClaimedVersion {
  id: string;
  documentId: string;
  userId: string;
  versionNo: number;
  filename: string;
  title: string;
  data: Buffer;
}

/** Puts back any version a previous process was working on when it stopped. */
export async function requeueInterrupted(db: Db): Promise<void> {
  await db.query(
    "update document_versions set status = 'queued', progress = 0 where status = 'processing'",
  );
}

/** Claims the oldest queued version, or returns null when the queue is empty. */
export async function claimNextVersion(db: Db): Promise<ClaimedVersion | null> {
  const result = await db.query<{
    id: string;
    document_id: string;
    user_id: string;
    version_no: number;
    filename: string;
    title: string;
    file: Buffer;
  }>(
    `update document_versions v
        set status = 'processing', progress = 0
       from documents d
      where d.id = v.document_id
        and v.id = (
          select id from document_versions
           where status = 'queued'
           order by created_at
           limit 1
           for update skip locked
        )
      returning v.id, v.document_id, v.user_id, v.version_no, v.filename, d.title, v.file`,
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    documentId: row.document_id,
    userId: row.user_id,
    versionNo: row.version_no,
    filename: row.filename,
    title: row.title,
    data: row.file,
  };
}

export async function setVersionProgress(db: Db, versionId: string, progress: number): Promise<void> {
  await db.query("update document_versions set progress = $2 where id = $1 and status = 'processing'", [
    versionId,
    Math.max(0, Math.min(100, Math.round(progress))),
  ]);
}

export async function failVersion(db: Db, versionId: string, message: string): Promise<void> {
  await db.query(
    "update document_versions set status = 'failed', error = $2, file = ''::bytea where id = $1",
    [versionId, message],
  );
}

/**
 * Stores a version's passages and makes it the searchable one, in a single
 * transaction. Before commit the old version is the only one searched; after
 * commit the new one is, and the old version's file and passages are gone.
 *
 * Returns false when the result was discarded because the document was deleted
 * or a newer upload replaced this one while it was being processed.
 */
export async function completeVersion(
  db: Db,
  version: ClaimedVersion,
  chunks: Chunk[],
  embeddings: number[][],
  details: { pageCount: number | null; notice: string | null },
): Promise<boolean> {
  const client = await db.connect();
  try {
    await client.query("begin");
    const doc = await client.query(
      "select 1 from documents where id = $1 and user_id = $2 for update",
      [version.documentId, version.userId],
    );
    const stillWanted = await client.query(
      "select 1 from document_versions where id = $1 and status = 'processing' for update",
      [version.id],
    );
    if (doc.rowCount === 0 || stillWanted.rowCount === 0) {
      await client.query("rollback");
      return false;
    }

    await client.query(
      `insert into chunks
         (user_id, document_id, version_id, ordinal, page_start, page_end, heading, content, embedding)
       select $1, $2, $3, t.ordinal, t.page_start, t.page_end, t.heading, t.content, t.embedding::vector
         from unnest($4::int[], $5::int[], $6::int[], $7::text[], $8::text[], $9::text[])
              as t (ordinal, page_start, page_end, heading, content, embedding)`,
      [
        version.userId,
        version.documentId,
        version.id,
        chunks.map((c) => c.ordinal),
        chunks.map((c) => c.pageStart),
        chunks.map((c) => c.pageEnd),
        chunks.map((c) => c.heading),
        chunks.map((c) => c.content),
        embeddings.map(toVectorLiteral),
      ],
    );
    await client.query(
      `update document_versions
          set status = 'ready', progress = 100, page_count = $2, chunk_count = $3, notice = $4
        where id = $1`,
      [version.id, details.pageCount, chunks.length, details.notice],
    );
    await client.query("update documents set current_version_id = $2 where id = $1", [
      version.documentId,
      version.id,
    ]);
    // Removing the older versions also removes their passages and files.
    await client.query(
      "delete from document_versions where document_id = $1 and version_no < $2",
      [version.documentId, version.versionNo],
    );
    await client.query("commit");
    return true;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
