create extension if not exists vector;

-- A document is the thing the user sees in their list. Its content lives in
-- versions; only the version named by current_version_id is ever searched.
create table documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  title text not null,
  current_version_id uuid,
  created_at timestamptz not null default now()
);

create index documents_user_id_idx on documents (user_id);

-- One row per uploaded file. This table is also the ingestion queue:
-- the worker claims rows whose status is 'queued'.
create table document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references documents (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  version_no int not null,
  filename text not null,
  mime_type text not null,
  size_bytes int not null,
  sha256 text not null,
  -- The original file. Kept in Postgres so that deleting a document removes
  -- the file in the same transaction as everything derived from it.
  file bytea not null,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'ready', 'failed')),
  progress int not null default 0,
  error text,
  -- Shown to the user when the file was readable but something was skipped,
  -- such as pages with no selectable text.
  notice text,
  page_count int,
  chunk_count int,
  created_at timestamptz not null default now(),
  unique (document_id, version_no)
);

create index document_versions_queue_idx on document_versions (created_at)
  where status = 'queued';

alter table documents
  add constraint documents_current_version_fk
  foreign key (current_version_id) references document_versions (id) on delete set null;

-- A passage of a version, with its keyword index and its embedding.
create table chunks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  document_id uuid not null references documents (id) on delete cascade,
  version_id uuid not null references document_versions (id) on delete cascade,
  ordinal int not null,
  page_start int,
  page_end int,
  heading text,
  content text not null,
  tsv tsvector generated always as (to_tsvector('english', content)) stored,
  embedding vector(384) not null
);

create index chunks_user_id_idx on chunks (user_id);
create index chunks_version_id_idx on chunks (version_id);
create index chunks_tsv_idx on chunks using gin (tsv);

-- There is deliberately no approximate (HNSW/IVFFlat) vector index. Search is
-- always filtered to one user, whose passages number in the thousands at most,
-- so an exact scan is fast and never misses a match. An approximate index
-- filtered by user can silently return too few rows.
