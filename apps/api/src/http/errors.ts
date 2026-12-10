import type { ErrorRequestHandler } from "express";
import { MulterError } from "multer";
import { ZodError } from "zod";

/** An error whose message is safe to show to the user. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  if (error instanceof ZodError) {
    const first = error.issues[0];
    res.status(400).json({ error: first ? first.message : "Invalid request" });
    return;
  }
  if (error instanceof MulterError) {
    const tooBig = error.code === "LIMIT_FILE_SIZE";
    res
      .status(tooBig ? 413 : 400)
      .json({ error: tooBig ? "This file is too large. The limit is 25 MB." : "The upload could not be read." });
    return;
  }
  if (error instanceof SyntaxError && "body" in error) {
    res.status(400).json({ error: "Request body is not valid JSON" });
    return;
  }
  // Log the error type and message only. Request bodies and document text never go to logs.
  console.error("unhandled error:", error instanceof Error ? `${error.name}: ${error.message}` : "unknown");
  res.status(500).json({ error: "Something went wrong. Please try again." });
};
