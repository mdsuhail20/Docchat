import type { Passage } from "../chat/verify.js";
import { toVectorLiteral } from "../llm/embeddings.js";
import type { Db } from "./pool.js";

interface Row {
  id: string;
  document_id: string;
  title: string;
  version_no: number;
  page_start: number | null;
  page_end: number | null;
  heading: string | null;
  content: string;
}

// The join and the two conditions are what keep search honest:
//  - c.user_id and d.user_id must both be the asking user, so a passage can
//    only ever be returned to its owner;
//  - d.current_version_id = c.version_id means passages of a version that is
//    still being processed, or has been replaced, are never returned.
const FROM = `
    from chunks c
    join documents d on d.id = c.document_id and d.current_version_id = c.version_id
    join document_versions v on v.id = c.version_id`;
const OWNED = "c.user_id = $1 and d.user_id = $1";

const COLUMNS = "c.id, c.document_id, d.title, v.version_no, c.page_start, c.page_end, c.heading, c.content";

const CANDIDATES = 30;
/** Standard constant for reciprocal rank fusion. */
const RRF_K = 60;
/** The best few passages of each search are always passed on, whatever the other search thinks of them. */
const GUARANTEED_PER_SEARCH = 2;

/**
 * Finds the passages most relevant to a question among the user's current
 * documents, by combining two searches:
 *  - meaning: nearest embeddings, which finds paraphrases;
 *  - keywords: full-text match, which finds exact figures, names, and codes
 *    that embeddings blur. A word that appears in few of the user's passages
 *    counts for more than one that appears in most of them, so "SKU-1237"
 *    outweighs "unit" and "price" in a price list where every passage has
 *    those two words.
 * Each passage scores 1 / (60 + rank) in each list it appears in, so one that
 * both searches like ranks above one that only a single search likes.
 *
 * That rule alone has a hole: the single best keyword match, if it is not
 * also among the nearest by meaning, scores below any passage that is merely
 * mediocre in both lists. In a long table that is exactly the row asked for.
 * So the top two of each search always get a place.
 */
export async function searchPassages(
  db: Db,
  userId: string,
  question: string,
  queryEmbedding: number[],
  limit = 8,
): Promise<Passage[]> {
  const [byMeaning, byKeyword] = await Promise.all([
    db.query<Row>(
      `select ${COLUMNS} ${FROM}
        where ${OWNED}
        order by c.embedding <=> $2::vector
        limit ${CANDIDATES}`,
      [userId, toVectorLiteral(queryEmbedding)],
    ),
    // The question's words are stemmed the same way the passages were. A
    // passage does not need every word. Its score is the sum of the weights
    // of the words it has, and a word's weight is higher the fewer passages
    // contain it. Postgres's own ranking has no such weighting, which let
    // passages full of common words outrank the one passage with the rare one.
    db.query<Row>(
      `with terms as (
         select lexeme,
                to_tsquery('simple', '''' || replace(replace(lexeme, '\\', '\\\\'), '''', '''''') || '''') as query
           from unnest(tsvector_to_array(to_tsvector('english', $2))) as lexeme
       ),
       matches as (
         select c.id, t.lexeme ${FROM}
           join terms t on c.tsv @@ t.query
          where ${OWNED}
       ),
       weights as (
         select lexeme,
                ln(1 + (select count(*) ${FROM} where ${OWNED})::float8 / count(*)) as weight
           from matches
          group by lexeme
       ),
       scored as (
         select m.id, sum(w.weight) as score
           from matches m
           join weights w using (lexeme)
          group by m.id
          order by score desc, m.id
          limit ${CANDIDATES}
       )
       select ${COLUMNS} ${FROM}
         join scored s on s.id = c.id
        where ${OWNED}
        order by s.score desc, c.ordinal, c.id`,
      [userId, question],
    ),
  ]);

  const scores = new Map<string, { row: Row; score: number }>();
  for (const rows of [byMeaning.rows, byKeyword.rows]) {
    rows.forEach((row, rank) => {
      const entry = scores.get(row.id) ?? { row, score: 0 };
      entry.score += 1 / (RRF_K + rank + 1);
      scores.set(row.id, entry);
    });
  }

  const guaranteed = new Set(
    [byMeaning.rows, byKeyword.rows].flatMap((rows) => rows.slice(0, GUARANTEED_PER_SEARCH).map((row) => row.id)),
  );
  const ranked = [...scores.values()].sort((a, b) => b.score - a.score);
  const open = Math.max(0, limit - guaranteed.size);
  const others = new Set(
    ranked
      .filter((entry) => !guaranteed.has(entry.row.id))
      .slice(0, open)
      .map((entry) => entry.row.id),
  );

  return ranked
    .filter((entry) => guaranteed.has(entry.row.id) || others.has(entry.row.id))
    .slice(0, limit)
    .map(({ row }) => ({
      chunkId: row.id,
      documentId: row.document_id,
      documentTitle: row.title,
      versionNo: row.version_no,
      pageStart: row.page_start,
      pageEnd: row.page_end,
      heading: row.heading,
      content: row.content,
    }));
}

export async function hasSearchableDocuments(db: Db, userId: string): Promise<boolean> {
  const result = await db.query(
    "select 1 from documents where user_id = $1 and current_version_id is not null limit 1",
    [userId],
  );
  return (result.rowCount ?? 0) > 0;
}
