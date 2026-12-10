import { NextResponse, type NextRequest } from "next/server";

// One megabyte above the API's 25 MB file limit, to cover the multipart framing
// around the file. Matches proxyClientMaxBodySize in next.config.ts.
const MAX_UPLOAD_BODY_BYTES = 26 * 1024 * 1024;

/**
 * Refuses an oversized upload before it is forwarded to the API.
 *
 * Next.js forwards only the first proxyClientMaxBodySize bytes of a request
 * body. The API would then wait for the rest of a file that never arrives, and
 * the person uploading would get a bare 500 after 30 seconds instead of a
 * message they can act on.
 */
export function proxy(request: NextRequest) {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (request.method === "POST" && length > MAX_UPLOAD_BODY_BYTES) {
    return NextResponse.json({ error: "This file is too large. The limit is 25 MB." }, { status: 413 });
  }
  return NextResponse.next();
}

export const config = { matcher: "/api/documents/:path*" };
