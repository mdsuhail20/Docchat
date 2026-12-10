import { createHash } from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { currentUser, requireAuth } from "../auth/session.js";
import {
  addVersion,
  countDocuments,
  createDocument,
  deleteDocument,
  findDocumentByTitle,
  getDocument,
  listDocuments,
  titleExists,
  type NewFile,
} from "../db/documents.js";
import type { Db } from "../db/pool.js";
import { HttpError } from "../http/errors.js";
import { detectKind } from "../ingest/parse.js";

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_DOCUMENTS_PER_USER = 25;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 5 },
});

const idParam = z.uuid("Not found");

/** Makes an uploaded file name safe to store and show: no path, no control characters. */
function cleanFilename(raw: string): string {
  // Browsers send the name as UTF-8, but the multipart parser reads it as Latin-1.
  const decoded = Buffer.from(raw, "latin1").toString("utf8");
  const base = decoded.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200);
  return cleaned === "" ? "Untitled" : cleaned;
}

function readUpload(file: Express.Multer.File | undefined): NewFile {
  if (!file) throw new HttpError(400, "Choose a file to upload");
  if (file.size === 0) throw new HttpError(400, "This file is empty");
  const filename = cleanFilename(file.originalname);
  const kind = detectKind(filename, file.buffer);
  if (!kind) {
    throw new HttpError(415, "Only PDF, TXT, and Markdown files are supported");
  }
  return {
    filename,
    mimeType: kind === "pdf" ? "application/pdf" : "text/plain",
    sha256: createHash("sha256").update(file.buffer).digest("hex"),
    data: file.buffer,
  };
}

/** "report.pdf" → "report (2).pdf", skipping names the user already has. */
async function freeTitle(db: Db, userId: string, title: string): Promise<string> {
  const dot = title.lastIndexOf(".");
  const stem = dot > 0 ? title.slice(0, dot) : title;
  const extension = dot > 0 ? title.slice(dot) : "";
  for (let n = 2; n < 100; n += 1) {
    const candidate = `${stem} (${n})${extension}`;
    if (!(await titleExists(db, userId, candidate))) return candidate;
  }
  throw new HttpError(409, "Too many documents share this name. Rename the file and try again.");
}

export function documentsRouter(db: Db): Router {
  const router = Router();
  router.use(requireAuth(db));

  router.get("/", async (_req, res) => {
    res.json({ documents: await listDocuments(db, currentUser(res).id) });
  });

  // Upload a new document. When the user already has one with the same name
  // the reply is 409 with code "duplicate_name", and the client asks whether
  // this is a new version or a separate document, then retries accordingly.
  router.post("/", upload.single("file"), async (req, res) => {
    const user = currentUser(res);
    const file = readUpload(req.file);
    const keepBoth = req.body?.onDuplicate === "keep_both";

    let title = file.filename;
    const existing = await findDocumentByTitle(db, user.id, title);
    if (existing) {
      if (existing.latestSha256 === file.sha256) {
        res.json({ status: "unchanged", document: await getDocument(db, user.id, existing.id) });
        return;
      }
      if (!keepBoth) {
        res.status(409).json({
          error: `You already have a document named "${title}".`,
          code: "duplicate_name",
          documentId: existing.id,
        });
        return;
      }
      title = await freeTitle(db, user.id, title);
    }

    if ((await countDocuments(db, user.id)) >= MAX_DOCUMENTS_PER_USER) {
      throw new HttpError(
        409,
        `You have reached the limit of ${MAX_DOCUMENTS_PER_USER} documents. Delete one to upload another.`,
      );
    }

    const id = await createDocument(db, user.id, title, file);
    res.status(201).json({ status: "created", document: await getDocument(db, user.id, id) });
  });

  // Upload a newer version of an existing document.
  router.post("/:id/versions", upload.single("file"), async (req, res) => {
    const user = currentUser(res);
    const id = idParam.safeParse(req.params.id);
    if (!id.success) throw new HttpError(404, "Document not found");
    const file = readUpload(req.file);
    if (!(await addVersion(db, user.id, id.data, file))) {
      throw new HttpError(404, "Document not found");
    }
    res.status(201).json({ status: "created", document: await getDocument(db, user.id, id.data) });
  });

  router.delete("/:id", async (req, res) => {
    const id = idParam.safeParse(req.params.id);
    if (!id.success || !(await deleteDocument(db, currentUser(res).id, id.data))) {
      throw new HttpError(404, "Document not found");
    }
    res.json({ ok: true });
  });

  return router;
}
