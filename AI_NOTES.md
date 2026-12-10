# AI notes

This project was built with Claude Code. The standing instructions it worked under are in [CLAUDE.md](CLAUDE.md). This file records places where the AI's output was wrong and how each was caught.

## 1. The header and footer remover deleted table rows

**What the AI wrote.** PDF pages often repeat a running header, a footer, and a page number. To keep those out of the stored passages, the first version of `dropRepeatedEdges` in `apps/api/src/ingest/layout.ts` looked at the first two and last two lines of every page and dropped any line that appeared on most pages. So that "Page 3" and "Page 4" would count as the same line, it replaced every run of digits with `#` before comparing.

**Why it was wrong.** In a table of numbers, that comparison makes every row look identical: `SKU-1001 | Widget model 1 | 3.25 | 7` and `SKU-1002 | Widget model 2 | 6.50 | 14` both become `sku-# | widget model # | #.# | #`. On a table that ran over several pages, the rows at the top and bottom of each page were treated as a repeated footer and silently removed. Nothing failed or warned. The document would have been marked ready with rows missing, and a question about one of those rows would have been answered "not found", or worse, from a neighbouring row.

**How it was caught.** The test `a table that runs over several pages is one table, and every piece keeps the header` builds a 150-row table and checks that every row appears in the stored passages exactly once. It reported 137 rows instead of 151 (150 plus the header). The test was written before the code was trusted for exactly this reason: product rule 4 says numbers in stored text must match the source file.

**What changed.** Lines are now compared exactly, with no digit masking. Only two kinds of line can be dropped: a line that is nothing but a page number, and a single piece of text that is word-for-word the same on most pages. A line with several cells is never dropped, even if it repeats, because it may be a table row or a table header. The cost is that a multi-column running header stays in the text as noise. That is the cheaper mistake: noise lowers retrieval quality slightly, while a missing row changes an answer.

## 2. Large uploads were cut off by the Next.js proxy

**What the AI assumed.** The browser talks only to the Next.js app, which forwards `/api/*` to Express through a `rewrites` rule. The AI set the upload limit to 25 MB in Express and assumed the rewrite would pass request bodies through untouched.

**Why it was wrong.** This version of Next.js buffers a forwarded request body in memory and stops at 10 MB by default. A 12 MB upload hung for 30 seconds and then returned a bare `500 Internal Server Error`, with no message the user could act on. The same file sent straight to Express was accepted in 0.15 seconds, which showed the limit was in the proxy and not in the API.

**How it was caught.** By uploading real files through the running web app instead of trusting the API tests, which call Express directly and so never touch the proxy. The setting is documented in the installed Next.js docs (`proxyClientMaxBodySize`), not in anything the AI recalled.

**What changed.** `apps/web/next.config.ts` raises the proxy limit to 26 MB. Retested through the web app: a 24 MB file is accepted, and a 27 MB file is refused with "This file is too large. The limit is 25 MB." The hosting platform may impose its own request size limit, so this is checked again after deployment. Entry 3 records that this retest was not strict enough.

## 3. The retest of that fix used a file too small to reach the edge

**What the AI did.** After raising the proxy limit to 26 MB (entry 2), the AI checked the "too large" path with a file it called "27 MB" and reported that the fix worked.

**Why it was wrong.** The file was 27,000,000 bytes, which is 25.7 MiB. That is over the API's 25 MiB limit but under the proxy's 26 MiB limit, so the whole file reached the API and the API refused it properly. Nothing larger than the proxy limit was ever tried. For such a file the proxy forwards only the first 26 MiB, the API waits for bytes that never arrive, and the upload hangs for 30 seconds and ends in a bare `500`. The bug from entry 2 was still there for any file over 26 MiB.

**How it was caught.** By repeating the upload checks against the production Docker build with files of exactly 27 MiB and 60 MiB, instead of assuming the development result carried over.

**What changed.** Two guards, because neither is enough alone. The browser checks the file size before uploading and shows the message at once. `apps/web/src/proxy.ts` refuses any upload whose declared size is over the limit before it is forwarded, which covers clients that are not the web page. Retested on the Docker build: 24 MiB is accepted; 27 MiB and 60 MiB are refused in under half a second with "This file is too large. The limit is 25 MB."

## 4. Every row of a long table was cited as "pages 1 to 9"

**What the AI wrote.** A table that continues over several pages is joined into one table, then cut into passages that each repeat the header row. The AI's code gave every passage the page range of the whole table.

**Why it was wrong.** Users asked to see where each answer came from. A citation for one row of a 400-row price list said "pages 1 to 9", which is true and useless: the reader still has to search nine pages for the row.

**How it was caught.** By reading the citation on a real answer instead of only checking that the answer was right. The question "What is the unit price of SKU-1237?" was answered correctly, with a citation spanning the entire document. The existing test only checked the first page of the first passage and the last page of the last one, so it passed.

**What changed.** The parser now records the page of every table row, and each passage carries the pages of its own rows. The same citation now says pages 5 to 6; the row is on page 6. The test checks the page range of passages from the middle of the table.

## 5. Keyword search let common words outrank the one rare word that mattered

**What the AI wrote.** Search combines two rankings: by meaning (embeddings) and by keywords (Postgres full-text search). The AI ranked the keyword side with Postgres's built-in `ts_rank_cd` and described it as the part that "finds exact figures, names, and codes".

**Why it was wrong.** `ts_rank_cd` has no notion of how rare a word is. For "What is the unit price of SKU-1237?" against a 400-row price list, every passage of the table contains "unit", "price" and "SKU", so all of them scored about the same, and the one passage that actually contains `-1237` was not ranked first. With only the price list uploaded, it still landed in the top 8 passages sent to the model, so every earlier check passed, including the live evaluation. With two more documents uploaded it dropped to 9th, and the app answered "I couldn't find an answer" to a question whose answer was in the documents.

**How it was caught.** While checking the redesigned interface in a browser, with three sample files uploaded instead of one. The same question had been answered correctly an hour earlier, so the result was investigated instead of blamed on the model: a script printed the rank of the right passage (8th by meaning, 9th after merging) and showed the model was never given it.

**What changed.** The keyword ranking now weights each word of the question by how few of the user's passages contain it, and scores a passage by the sum of the weights of the words it has. The rare code now decides the ranking. A new test uploads a 1,200-row table plus two other documents, gives the search an unhelpful embedding on purpose, and requires the passage with the code to be in the top three. It failed before the change. Re-checked in the running app: six questions in one conversation, across four documents, all answered correctly.

**A second hole, found an hour later.** The new test turned out to pass or fail depending on the order the database returned ties in, which showed the merge step had its own flaw. Reciprocal rank fusion scores a passage by its rank in each list. The single best keyword match, if it was not also among the 30 nearest by meaning, scored below any passage that was merely mediocre in both lists. In a long table that is exactly the row asked for. The top two passages of each search are now always passed to the model. The test was rewritten to be deterministic: it points the meaning search directly away from the wanted passage, fails without the guarantee and passes with it.

## 6. A slow model could outlast the web proxy and turn into a bare error

**What the AI wrote.** Each call to the answering model was allowed 60 seconds, with two tries on the main model and two on the fallback: up to four minutes for one question.

**Why it was wrong.** The web app forwards requests to the API and gives up after 30 seconds. Locally the model either answered in a few seconds or refused at once, so the mismatch never showed. On the deployed server the main model, over its free usage limit, sometimes did not reply at all. The first live question hung for 30 seconds and ended as "Internal Server Error", with nothing in the API log, because the API was still waiting.

**How it was caught.** By testing the deployed site end to end instead of stopping at "all services started". Upload and processing worked; only asking a question failed. A step timer added to the chat route (names and durations only, never content) showed the time was going to the model call.

**What changed.** All tries for one question now share a 20-second budget and a single call gets 12 seconds, so a model that does not answer ends in "the answering service is busy, try again" instead of a proxy error. A model that reports being over its limit, or does not reply in time, is skipped for five minutes when another model can do the work. On the live site the same question went from a 30-second error to a correct answer, and follow-up questions answered in about a second through the fallback model.

