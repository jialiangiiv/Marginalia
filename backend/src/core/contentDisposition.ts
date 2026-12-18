import contentDisposition from "content-disposition";

/**
 * A raw HTTP header value can't contain non-Latin1 characters — a project/codebook name with an
 * em dash, curly quote, or any other non-ASCII character crashes `res.setHeader` with "Invalid
 * character in header content" if interpolated directly into `Content-Disposition`. Delegates to
 * the `content-disposition` package (already installed transitively via express, and what
 * `res.attachment()` uses internally) for correct RFC 5987 encoding — it emits an ASCII-safe
 * `filename` fallback for old clients, and, only when needed, the percent-encoded `filename*` that
 * modern browsers use to recover the real name, non-ASCII characters included.
 */
export function attachmentDisposition(fileName: string): string {
  return contentDisposition(fileName);
}
