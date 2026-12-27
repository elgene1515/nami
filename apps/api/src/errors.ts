import type { ErrorBody, ErrorCode } from '@nami/shared';

/** An error with a fixed HTTP status and error code (03-sync.md, section 13). */
export class ApiError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 426 | 429 | 500 | 503,
    readonly code: ErrorCode,
    message: string,
    readonly details?: string[],
  ) {
    super(message);
  }

  body(): ErrorBody {
    return this.details
      ? { error: this.code, message: this.message, details: this.details }
      : { error: this.code, message: this.message };
  }
}

export const badRequest = (message: string, details?: string[]) =>
  new ApiError(400, 'bad_request', message, details);

/**
 * The request body as JSON, or a 400. Only with `Content-Type:
 * application/json` (garp-stage4 RN2): with it, a browser must ask before a
 * cross-site POST, and the CORS list refuses other sites, so no web page can
 * send a "simple" POST that the API would read. Both apps always send it.
 */
export async function readJson(req: { header(name: string): string | undefined; json(): Promise<unknown> }): Promise<unknown> {
  const type = req.header('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') throw badRequest('Send the body as JSON (Content-Type: application/json)');
  try {
    return await req.json();
  } catch {
    throw badRequest('The body must be JSON');
  }
}
