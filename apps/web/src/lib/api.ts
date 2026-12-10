export interface User {
  id: string;
  email: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Calls the backend through the same-origin /api proxy and returns the JSON reply. */
export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: options.method ?? "GET",
      headers: options.body === undefined ? undefined : { "content-type": "application/json" },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "Could not reach the server. Check your connection and try again.");
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      data && typeof data === "object" && "error" in data && typeof data.error === "string"
        ? data.error
        : "Something went wrong. Please try again.";
    throw new ApiError(res.status, message);
  }
  return data as T;
}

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
  /** A newer upload that is not searchable yet, or that failed. */
  pending: {
    versionNo: number;
    status: "queued" | "processing" | "failed";
    progress: number;
    error: string | null;
  } | null;
}

export type UploadResult =
  | { kind: "ok"; document: DocumentSummary; unchanged: boolean }
  | { kind: "duplicate"; documentId: string; message: string };

/** The largest file the API accepts. Checked in the browser first, so the reply is instant. */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/**
 * Uploads a file as a new document, or as a new version when `documentId` is given.
 * A name clash is returned as a result, not thrown, because the user has to choose what it means.
 */
export async function uploadDocument(
  file: File,
  options: { documentId?: string; keepBoth?: boolean } = {},
): Promise<UploadResult> {
  const form = new FormData();
  if (options.keepBoth) form.set("onDuplicate", "keep_both");
  form.set("file", file);
  const path = options.documentId ? `/api/documents/${options.documentId}/versions` : "/api/documents";

  let res: Response;
  try {
    res = await fetch(path, { method: "POST", body: form, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "Could not reach the server. Check your connection and try again.");
  }
  const data = (await res.json().catch(() => null)) as {
    error?: string;
    code?: string;
    documentId?: string;
    status?: string;
    document?: DocumentSummary;
  } | null;

  if (res.status === 409 && data?.code === "duplicate_name" && data.documentId) {
    return { kind: "duplicate", documentId: data.documentId, message: data.error ?? "" };
  }
  if (!res.ok || !data?.document) {
    throw new ApiError(res.status, data?.error ?? "The upload failed. Please try again.");
  }
  return { kind: "ok", document: data.document, unchanged: data.status === "unchanged" };
}

/** A checked quote from one of the user's documents. */
export interface Citation {
  documentId: string;
  documentTitle: string;
  versionNo: number;
  pageStart: number | null;
  pageEnd: number | null;
  heading: string | null;
  quote: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  kind: "question" | "answered" | "not_found" | "removed";
  content: string;
  segments: { text: string; flag: "unmatched_number" | null; citations: Citation[] }[] | null;
  removedCount: number;
  createdAt: string;
}

export interface Conversation {
  id: string;
  messages: ChatMessage[];
}
