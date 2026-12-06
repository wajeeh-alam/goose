/** Typed errors for the bottle lane. Route handlers map `code` to an HTTP status. */
export type BottleErrorCode = "unauthorized" | "forbidden" | "not_found" | "invalid" | "expired" | "conflict" | "unavailable" | "rate_limited";

export class BottleError extends Error {
  constructor(public code: BottleErrorCode, message: string) {
    super(message);
    this.name = "BottleError";
  }
}

export const HTTP_STATUS: Record<BottleErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  invalid: 400,
  expired: 410,
  conflict: 409,
  unavailable: 503,
  rate_limited: 429,
};
