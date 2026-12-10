"use client";

import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { api, ApiError, MAX_UPLOAD_BYTES, uploadDocument, type DocumentSummary } from "@/lib/api";
import { AlertIcon, LockIcon, Spinner, TrashIcon, UploadIcon } from "./Icons";
import { button, notice } from "./ui";

const ACCEPT = ".pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isWorking(doc: DocumentSummary): boolean {
  return doc.pending?.status === "queued" || doc.pending?.status === "processing";
}

/** A small coloured tile showing the file type, so documents are easy to tell apart at a glance. */
function FileBadge({ title }: { title: string }) {
  const extension = title.includes(".") ? (title.split(".").pop() ?? "").toLowerCase() : "";
  const label = extension === "pdf" ? "PDF" : extension === "txt" ? "TXT" : extension === "md" || extension === "markdown" ? "MD" : "DOC";
  return (
    <span
      aria-hidden="true"
      className={
        "grid h-10 w-9 shrink-0 place-items-center rounded-lg text-[10px] font-bold tracking-wide " +
        (label === "PDF" ? "bg-danger-soft text-danger" : "bg-accent-soft text-accent-ink")
      }
    >
      {label}
    </span>
  );
}

function StatusPill({ doc }: { doc: DocumentSummary }) {
  const pill = "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ";
  if (doc.pending?.status === "failed") {
    return <span className={pill + "bg-danger-soft text-danger"}>Failed</span>;
  }
  if (isWorking(doc)) {
    return (
      <span className={pill + "bg-accent-soft text-accent-ink"}>
        <Spinner size={10} />
        {doc.current ? "Updating" : doc.pending?.status === "queued" ? "Queued" : "Processing"}
      </span>
    );
  }
  if (doc.current) {
    return (
      <span className={pill + "bg-surface-2 text-ink-2"}>
        <span className="size-1.5 rounded-full bg-ok" />
        Ready
      </span>
    );
  }
  return null;
}

interface NameClash {
  file: File;
  documentId: string;
}

async function fetchDocuments(): Promise<DocumentSummary[]> {
  return (await api<{ documents: DocumentSummary[] }>("/documents")).documents;
}

function loadError(err: unknown): string {
  return err instanceof ApiError ? err.message : "Could not load your documents.";
}

export function Documents({ onChange }: { onChange: (documents: DocumentSummary[]) => void }) {
  const [documents, setDocuments] = useState<DocumentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [clash, setClash] = useState<NameClash | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const newFileInput = useRef<HTMLInputElement>(null);
  const versionInput = useRef<HTMLInputElement>(null);
  const versionTarget = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const loaded = await fetchDocuments();
      setDocuments(loaded);
      onChange(loaded);
    } catch (err) {
      setError(loadError(err));
    }
  }, [onChange]);

  useEffect(() => {
    let cancelled = false;
    fetchDocuments().then(
      (loaded) => {
        if (cancelled) return;
        setDocuments(loaded);
        onChange(loaded);
      },
      (err: unknown) => {
        if (!cancelled) setError(loadError(err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [onChange]);

  // While anything is being processed, keep the progress up to date.
  const anyWorking = documents?.some(isWorking) ?? false;
  useEffect(() => {
    if (!anyWorking) return;
    const timer = setInterval(() => void refresh(), 1500);
    return () => clearInterval(timer);
  }, [anyWorking, refresh]);

  async function send(file: File, options: { documentId?: string; keepBoth?: boolean } = {}) {
    setError(null);
    setMessage(null);
    if (file.size > MAX_UPLOAD_BYTES) {
      setError("This file is too large. The limit is 25 MB.");
      return;
    }
    setUploading(true);
    try {
      const result = await uploadDocument(file, options);
      if (result.kind === "duplicate") {
        setClash({ file, documentId: result.documentId });
      } else {
        if (result.unchanged) setMessage(`"${file.name}" is identical to the version you already have.`);
        await refresh();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The upload failed. Please try again.");
    } finally {
      setUploading(false);
    }
  }

  async function remove(id: string) {
    setError(null);
    setConfirmDelete(null);
    try {
      await api(`/documents/${id}`, { method: "DELETE" });
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete the document.");
    }
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void send(file);
  }

  const count = documents?.length ?? 0;

  return (
    <section
      aria-label="Your documents"
      className="flex h-full w-full flex-col"
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <div className="flex items-baseline justify-between px-4 pt-4 sm:px-5">
        <h2 className="text-sm font-semibold">Your documents</h2>
        {count > 0 && <span className="text-xs text-ink-3">{count} of 25</span>}
      </div>

      <div className="px-4 pt-3 sm:px-5">
        <button
          type="button"
          disabled={uploading}
          onClick={() => newFileInput.current?.click()}
          className={
            "group flex w-full items-center gap-3 rounded-xl border border-dashed px-3.5 py-3 text-left outline-none transition-colors " +
            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-wait " +
            (dragging ? "border-accent bg-accent-soft" : "border-line-strong bg-bg hover:border-accent hover:bg-accent-soft")
          }
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-on-accent shadow-sm">
            {uploading ? <Spinner size={16} /> : <UploadIcon size={17} />}
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold">
              {uploading ? "Uploading…" : dragging ? "Drop the file to upload" : "Upload a document"}
            </span>
            <span className="block text-xs text-ink-3">Click or drop a file · PDF, TXT, Markdown · up to 25 MB</span>
          </span>
        </button>
        <input
          ref={newFileInput}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void send(file);
          }}
        />
        <input
          ref={versionInput}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file && versionTarget.current) void send(file, { documentId: versionTarget.current });
          }}
        />

        {error && (
          <p role="alert" className={notice.error + " mt-3 text-xs"}>
            {error}
          </p>
        )}
        {message && <p className={notice.info + " mt-3 text-xs"}>{message}</p>}

        {clash && (
          <div role="alertdialog" aria-label="Same name" className={notice.warning + " mt-3 p-3.5 text-xs"}>
            <p className="font-semibold">You already have a document named “{clash.file.name}”.</p>
            <p className="mt-1 leading-relaxed opacity-90">
              If this is a newer version, replace it. Answers will then come only from the new file.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className={button.smallSecondary}
                onClick={() => {
                  const { file, documentId } = clash;
                  setClash(null);
                  void send(file, { documentId });
                }}
              >
                Replace with this version
              </button>
              <button
                type="button"
                className={button.smallSecondary}
                onClick={() => {
                  const { file } = clash;
                  setClash(null);
                  void send(file, { keepBoth: true });
                }}
              >
                Keep both
              </button>
              <button type="button" className={button.quiet} onClick={() => setClash(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="mt-3 min-h-0 flex-1 overflow-y-auto px-4 pb-3 sm:px-5">
        {documents === null && !error && (
          <p role="status" className="flex items-center justify-center gap-2 py-8 text-xs text-ink-3">
            <Spinner /> Loading your documents…
          </p>
        )}
        {documents?.length === 0 && (
          <div className="rounded-xl border border-line bg-bg px-4 py-7 text-center">
            <p className="text-sm font-medium">No documents yet</p>
            <p className="mx-auto mt-1 max-w-56 text-xs leading-relaxed text-ink-3">
              Upload a report, contract or price list to start asking questions.
            </p>
          </div>
        )}
        <ul className="space-y-2.5">
          {documents?.map((doc) => (
            <li key={doc.id} className="animate-rise rounded-xl border border-line bg-surface p-3 shadow-xs">
              <div className="flex items-start gap-3">
                <FileBadge title={doc.title} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 flex-1 text-sm font-medium leading-snug wrap-anywhere">{doc.title}</p>
                    <StatusPill doc={doc} />
                  </div>
                  {doc.current && (
                    <p className="mt-0.5 text-xs text-ink-3">
                      Version {doc.current.versionNo}
                      {doc.current.pageCount !== null &&
                        ` · ${doc.current.pageCount} ${doc.current.pageCount === 1 ? "page" : "pages"}`}
                      {` · ${formatSize(doc.current.sizeBytes)}`}
                    </p>
                  )}
                </div>
              </div>

              {doc.current?.notice && (
                <p className="mt-2 flex gap-1.5 text-xs leading-relaxed text-warn-ink">
                  <AlertIcon size={13} className="mt-0.5 shrink-0" />
                  {doc.current.notice}
                </p>
              )}

              {isWorking(doc) && doc.pending && (
                <div className="mt-2.5">
                  <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={doc.pending.progress}
                    className="h-1.5 overflow-hidden rounded-full bg-surface-2"
                  >
                    <div
                      className="h-full rounded-full bg-accent transition-all duration-500"
                      style={{ width: `${Math.max(6, doc.pending.progress)}%` }}
                    />
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
                    {doc.current
                      ? `Processing version ${doc.pending.versionNo}. Answers use version ${doc.current.versionNo} until it is ready.`
                      : doc.pending.status === "queued"
                        ? "Waiting to be processed…"
                        : "Reading the document…"}
                  </p>
                </div>
              )}
              {doc.pending?.status === "failed" && (
                <p role="alert" className="mt-2 text-xs leading-relaxed text-danger">
                  {doc.current ? `Version ${doc.pending.versionNo} could not be processed. ` : "Could not be processed. "}
                  {doc.pending.error}
                </p>
              )}

              <div className="mt-2.5 flex flex-wrap items-center gap-1 border-t border-line pt-2">
                {confirmDelete === doc.id ? (
                  <>
                    <span className="mr-auto text-xs font-medium text-ink-2">Delete permanently?</span>
                    <button type="button" className={button.smallDanger} onClick={() => void remove(doc.id)}>
                      Yes, delete
                    </button>
                    <button type="button" className={button.smallSecondary} onClick={() => setConfirmDelete(null)}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={uploading}
                      className={button.quiet + " -ml-1"}
                      onClick={() => {
                        versionTarget.current = doc.id;
                        versionInput.current?.click();
                      }}
                    >
                      <UploadIcon size={13} />
                      Upload new version
                    </button>
                    <button type="button" className={button.quietDanger + " ml-auto"} onClick={() => setConfirmDelete(doc.id)}>
                      <TrashIcon size={13} />
                      Delete
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>

      <p className="flex items-center gap-1.5 border-t border-line px-4 py-2.5 text-xs text-ink-3 sm:px-5">
        <LockIcon size={12} />
        Only you can see your documents.
      </p>
    </section>
  );
}
