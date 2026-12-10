import type { AnswerSegment, Citation, VerifiedAnswer } from "../chat/verify.js";
import type { Db } from "./pool.js";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  kind: "question" | "answered" | "not_found" | "removed";
  /** The question, or the plain-text form of the answer. Empty for a removed answer. */
  content: string;
  segments: AnswerSegment[] | null;
  removedCount: number;
  createdAt: string;
}

export interface Conversation {
  id: string;
  messages: ChatMessage[];
}

interface MessageRow {
  id: string;
  role: "user" | "assistant";
  kind: ChatMessage["kind"];
  content: string;
  segments: { text: string; flag: AnswerSegment["flag"] }[] | null;
  removed_count: number;
  created_at: Date;
}

interface CitationRow {
  message_id: string;
  segment_index: number;
  document_id: string;
  document_title: string;
  version_no: number;
  page_start: number | null;
  page_end: number | null;
  heading: string | null;
  quote: string;
}

async function loadMessages(db: Db, userId: string, conversationId: string): Promise<ChatMessage[]> {
  const [messages, citations] = await Promise.all([
    db.query<MessageRow>(
      `select id, role, kind, content, segments, removed_count, created_at
         from messages
        where conversation_id = $1 and user_id = $2
        order by seq`,
      [conversationId, userId],
    ),
    db.query<CitationRow>(
      `select mc.message_id, mc.segment_index, mc.document_id, mc.document_title, mc.version_no,
              mc.page_start, mc.page_end, mc.heading, mc.quote
         from message_citations mc
         join messages m on m.id = mc.message_id
        where m.conversation_id = $1 and mc.user_id = $2
        order by mc.segment_index, mc.position`,
      [conversationId, userId],
    ),
  ]);

  const byMessage = new Map<string, Map<number, Citation[]>>();
  for (const row of citations.rows) {
    const segments = byMessage.get(row.message_id) ?? new Map<number, Citation[]>();
    const list = segments.get(row.segment_index) ?? [];
    list.push({
      documentId: row.document_id,
      documentTitle: row.document_title,
      versionNo: row.version_no,
      pageStart: row.page_start,
      pageEnd: row.page_end,
      heading: row.heading,
      quote: row.quote,
    });
    segments.set(row.segment_index, list);
    byMessage.set(row.message_id, segments);
  }

  return messages.rows.map((row) => ({
    id: row.id,
    role: row.role,
    kind: row.kind,
    content: row.content,
    segments:
      row.segments?.map((segment, index) => ({
        text: segment.text,
        flag: segment.flag,
        citations: byMessage.get(row.id)?.get(index) ?? [],
      })) ?? null,
    removedCount: row.removed_count,
    createdAt: row.created_at.toISOString(),
  }));
}

/** The user's conversation with this id, or null when they have none with it. */
export async function getConversation(
  db: Db,
  userId: string,
  conversationId: string,
): Promise<Conversation | null> {
  const found = await db.query("select 1 from conversations where id = $1 and user_id = $2", [
    conversationId,
    userId,
  ]);
  if (found.rowCount === 0) return null;
  return { id: conversationId, messages: await loadMessages(db, userId, conversationId) };
}

export async function getLatestConversation(db: Db, userId: string): Promise<Conversation | null> {
  const latest = await db.query<{ id: string }>(
    "select id from conversations where user_id = $1 order by created_at desc, id limit 1",
    [userId],
  );
  const id = latest.rows[0]?.id;
  return id ? { id, messages: await loadMessages(db, userId, id) } : null;
}

export async function deleteConversation(db: Db, userId: string, conversationId: string): Promise<boolean> {
  const result = await db.query("delete from conversations where id = $1 and user_id = $2", [
    conversationId,
    userId,
  ]);
  return (result.rowCount ?? 0) > 0;
}

/** How many questions the user has asked in the last 24 hours. */
export async function countRecentQuestions(db: Db, userId: string): Promise<number> {
  const result = await db.query<{ count: string }>(
    `select count(*) from messages
      where user_id = $1 and role = 'user' and created_at > now() - interval '24 hours'`,
    [userId],
  );
  return Number(result.rows[0]?.count ?? 0);
}

/**
 * Stores a question and its answer together, creating the conversation when
 * `conversationId` is null. Returns null when the user has no such conversation.
 */
export async function saveExchange(
  db: Db,
  userId: string,
  conversationId: string | null,
  question: string,
  answer: VerifiedAnswer,
  answerText: string,
): Promise<string | null> {
  const client = await db.connect();
  try {
    await client.query("begin");
    let id = conversationId;
    if (id) {
      const owned = await client.query(
        "select 1 from conversations where id = $1 and user_id = $2 for update",
        [id, userId],
      );
      if (owned.rowCount === 0) {
        await client.query("rollback");
        return null;
      }
    } else {
      const created = await client.query<{ id: string }>(
        "insert into conversations (user_id) values ($1) returning id",
        [userId],
      );
      id = created.rows[0]?.id as string;
    }

    await client.query(
      "insert into messages (conversation_id, user_id, role, kind, content) values ($1, $2, 'user', 'question', $3)",
      [id, userId, question],
    );
    const stored = await client.query<{ id: string }>(
      `insert into messages (conversation_id, user_id, role, kind, content, segments, removed_count)
       values ($1, $2, 'assistant', $3, $4, $5, $6)
       returning id`,
      [
        id,
        userId,
        answer.kind,
        answerText,
        answer.kind === "answered"
          ? JSON.stringify(answer.segments.map((segment) => ({ text: segment.text, flag: segment.flag })))
          : null,
        answer.removedCount,
      ],
    );
    const messageId = stored.rows[0]?.id as string;

    for (const [segmentIndex, segment] of answer.segments.entries()) {
      for (const [position, citation] of segment.citations.entries()) {
        // The document is locked and re-checked here: if it was deleted while
        // the answer was being written, the insert fails and nothing is kept.
        await client.query(
          `insert into message_citations
             (message_id, user_id, document_id, segment_index, position, version_no,
              document_title, page_start, page_end, heading, quote)
           select $1, $2, d.id, $4, $5, $6, $7, $8, $9, $10, $11
             from documents d
            where d.id = $3 and d.user_id = $2`,
          [
            messageId,
            userId,
            citation.documentId,
            segmentIndex,
            position,
            citation.versionNo,
            citation.documentTitle,
            citation.pageStart,
            citation.pageEnd,
            citation.heading,
            citation.quote,
          ],
        );
      }
    }

    // An answer whose source vanished mid-flight must not be kept without it.
    if (answer.kind === "answered") {
      const kept = await client.query<{ count: string }>(
        "select count(*) from message_citations where message_id = $1",
        [messageId],
      );
      const expected = answer.segments.reduce((sum, segment) => sum + segment.citations.length, 0);
      if (Number(kept.rows[0]?.count ?? 0) !== expected) {
        await client.query("delete from message_citations where message_id = $1", [messageId]);
        await client.query(
          "update messages set kind = 'removed', content = '', segments = null where id = $1",
          [messageId],
        );
      }
    }

    await client.query("commit");
    return id;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
