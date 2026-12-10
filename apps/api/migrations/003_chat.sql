create table conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index conversations_user_idx on conversations (user_id, created_at desc);

create table messages (
  id uuid primary key default gen_random_uuid(),
  -- Insertion order. A question and its answer are stored in one transaction
  -- and so share a timestamp; this keeps them in order.
  seq bigint generated always as identity,
  conversation_id uuid not null references conversations (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  -- question:  what the user asked
  -- answered:  an answer whose every part is backed by a checked quote
  -- not_found: the documents did not contain the answer
  -- removed:   a document this answer quoted was deleted, so its text was erased
  kind text not null check (kind in ('question', 'answered', 'not_found', 'removed')),
  content text not null,
  -- For answers: [{ "text": "...", "flag": null | "unmatched_number" }]
  segments jsonb,
  -- How many drafted parts were dropped because their quotes failed the check.
  removed_count int not null default 0,
  created_at timestamptz not null default now()
);

create index messages_conversation_idx on messages (conversation_id, seq);
create index messages_user_recent_idx on messages (user_id, created_at) where role = 'user';

-- One row per checked quote. The quote text is copied here so the user can see
-- exactly what an answer rested on. Because that is text taken from a document,
-- deleting the document erases these rows and the answers that used them.
create table message_citations (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references messages (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  document_id uuid not null references documents (id) on delete cascade,
  segment_index int not null,
  position int not null,
  version_no int not null,
  document_title text not null,
  page_start int,
  page_end int,
  heading text,
  quote text not null
);

create index message_citations_message_idx on message_citations (message_id);
create index message_citations_document_idx on message_citations (document_id);
