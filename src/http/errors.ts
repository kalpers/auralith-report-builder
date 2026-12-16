/** Refusals with their own HTTP status. The message is shown to the person. */
export class HttpError extends Error {
  constructor(readonly status: 401 | 403 | 404 | 409 | 429, message: string) {
    super(message);
  }
}
/** The same for a hidden report and a missing one, so the answer gives nothing away. */
export const noReport = () => new HttpError(404, "There is no such report, or it isn't shared with you.");
