import { Transcript } from "../models/types";

/** Extracts the "Px" participant label from a transcript's enforced P<number>.docx/.pdf file name
 *  (see TranscriptList.tsx's NAME_PATTERN) — falls back to the bare file name for any transcript
 *  that predates or bypasses that convention. */
export function participantLabel(fileName: string): string {
  const match = fileName.match(/^P(\d+)\./i);
  return match ? `P${match[1]}` : fileName;
}

function participantSortKey(label: string): number {
  const match = label.match(/^P(\d+)$/);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

/** Builds a "P1: 2, P2: 1" summary of how many excerpts each participant contributed, sorted
 *  numerically by participant number (non-Px labels sort last, alphabetically). */
export function formatQuoteStats(labels: string[]): string {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return [...counts.entries()]
    .sort(([a], [b]) => participantSortKey(a) - participantSortKey(b) || a.localeCompare(b))
    .map(([label, count]) => `${label}: ${count}`)
    .join(", ");
}

const EXCEL_SHEET_NAME_MAX = 31;
const INVALID_SHEET_CHARS = /[:\\/?*[\]]/g;

/** Excel sheet names can't exceed 31 chars or contain : \ / ? * [ ] — sanitizes an IQ label down
 *  to a legal name that's unique (case-insensitively) among `used`, appending a numeric suffix on
 *  collision. Mutates `used` with the returned name. */
export function sanitizeSheetName(label: string, used: Set<string>): string {
  const base = (label.trim() || "IQ").replace(INVALID_SHEET_CHARS, " ").slice(0, EXCEL_SHEET_NAME_MAX).trim() || "IQ";
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffixText = ` (${suffix})`;
    candidate = base.slice(0, EXCEL_SHEET_NAME_MAX - suffixText.length) + suffixText;
    suffix++;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

export interface ResolvedQuote {
  text: string;
  participantLabel: string;
}

/** Resolves CodedExcerpts to their display text (sliced from the source transcript) and
 *  participant label, for the codebook Excel export. Excerpts whose transcript is missing from
 *  `transcriptsById` are silently skipped. */
export function resolveQuotes(
  excerpts: Array<{ transcript_id: string; start_offset: number; end_offset: number }>,
  transcriptsById: Map<string, Transcript>
): ResolvedQuote[] {
  const resolved: ResolvedQuote[] = [];
  for (const excerpt of excerpts) {
    const transcript = transcriptsById.get(excerpt.transcript_id);
    if (!transcript) continue;
    resolved.push({
      text: transcript.raw_text.slice(excerpt.start_offset, excerpt.end_offset),
      participantLabel: participantLabel(transcript.file_name),
    });
  }
  return resolved;
}
