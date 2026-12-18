import ExcelJS from "exceljs";
import { Readable } from "node:stream";
import { db } from "../core/db";
import { codebooksService } from "./codebooksService";
import { qualitativeCodesService } from "./qualitativeCodesService";
import { codedExcerptsService } from "./codedExcerptsService";
import { transcriptsService } from "./transcriptsService";
import { interviewQuestionsService } from "./interviewQuestionsService";
import { InterviewQuestion, Transcript } from "../models/types";
import { formatQuoteStats, sanitizeSheetName, resolveQuotes } from "./quotePresentation";

export interface CodebookExcelImportResult {
  codesCreated: number;
  codesReused: number;
  codesFailed: number;
  excerptsCreated: number;
  /** Rows whose (iq_label, iq_text) didn't match any Interview Question in this project — code
   *  and highlight are both skipped entirely for these, since a CodedExcerpt always needs an IQ. */
  unmappedIq: Array<{ document_name: string; iq_label: string; iq_text: string; code_name: string }>;
  /** Rows whose IQ matched but the highlight couldn't be created — the code is still imported. */
  notFound: Array<{ document_name: string; code_name: string; highlight_text: string; reason: string }>;
  failedCodes: Array<{ code_name: string; iq_label: string; reason: string }>;
}

const EXPECTED_HEADERS = ["document_name", "iq_label", "iq_text", "code_name", "code_definition", "highlight_text"];

function normalize(s: string): string {
  return s.trim().toLowerCase();
}

/** Collapses all whitespace runs (including line breaks) to a single space and trims — used to
 *  compare IQ label/text loosely, independent of how a spreadsheet cell happens to wrap them. */
export function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Builds a regex that matches `needle` inside a larger string while tolerating any difference in
 *  whitespace/line-break runs — each whitespace run in `needle` becomes `\s+` in the pattern, so a
 *  highlight copied out of a spreadsheet cell (which may have normalized its own newlines) still
 *  lines up with the original transcript text. Matches are found directly against the ORIGINAL,
 *  unnormalized haystack, so returned offsets are valid indices into it. */
export function findAllOccurrences(haystack: string, needle: string): Array<{ start: number; end: number }> {
  const trimmedNeedle = needle.trim();
  if (!trimmedNeedle) return [];
  const pattern = trimmedNeedle
    .split(/\s+/)
    .map((token) => escapeRegExp(token))
    .join("\\s+");
  const regex = new RegExp(pattern, "g");
  const matches: Array<{ start: number; end: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(haystack)) !== null) {
    matches.push({ start: match.index, end: match.index + match[0].length });
    if (match[0].length === 0) regex.lastIndex++;
  }
  return matches;
}

function cellText(row: ExcelJS.Row, col: number): string {
  const value = row.getCell(col).value;
  if (value === null || value === undefined) return "";
  if (typeof value === "object" && "text" in value) return String((value as { text: unknown }).text ?? "");
  if (typeof value === "object" && "richText" in value) {
    return ((value as { richText: Array<{ text: string }> }).richText ?? []).map((r) => r.text).join("");
  }
  return String(value);
}

export const codebookExcelService = {
  /**
   * Builds a read-only .xlsx snapshot of a Codebook: one worksheet per Interview Question that has
   * at least one coded excerpt, each with a row per code coded under that IQ (a code coded under
   * several IQs gets its own row, scoped to that IQ's quotes, on each of their sheets). Columns are
   * Code Name / Code Definition / Quote Stats (excerpt count per participant, e.g. "P1: 1, P2: 2")
   * / Quote 1 / Quote 2 / … — however many quotes the sheet's most-quoted code has. Each quote cell
   * reads `"<excerpt text>" (Px)` so the sheet is self-describing outside the app.
   * A code with zero coded excerpts under every IQ doesn't qualify for any of the sheets above —
   * rather than silently vanishing from the export, it's listed on a trailing "Not Yet Coded" sheet
   * (Code Name / Code Definition only). If the codebook has no codes and no coded excerpts at all,
   * an empty "Codes" sheet is emitted instead of a sheet-less workbook, since real spreadsheet apps
   * generally refuse to open a .xlsx with zero worksheets.
   * This shape is export-only — a separate, simpler 6-column layout is what importFromBuffer below
   * actually parses.
   */
  async exportToBuffer(codebookId: string): Promise<Buffer> {
    const codebook = codebooksService.get(codebookId);
    if (!codebook) throw new Error("Codebook not found");

    const codes = qualitativeCodesService.listByCodebook(codebookId);
    const iqs = interviewQuestionsService.listByProject(codebook.project_id);
    const transcriptsById = new Map(transcriptsService.listByProject(codebook.project_id).map((t) => [t.id, t]));

    // Fetched once per code (not once per code per IQ) and grouped by IQ in memory below.
    const excerptsByCode = new Map(codes.map((code) => [code.id, codedExcerptsService.listByQualitativeCode(code.id)]));

    const workbook = new ExcelJS.Workbook();
    const usedSheetNames = new Set<string>();
    const codedCodeIds = new Set<string>();

    for (const iq of iqs) {
      const codeRows = codes
        .map((code) => {
          const excerpts = (excerptsByCode.get(code.id) ?? []).filter((e) => e.interview_question_id === iq.id);
          if (excerpts.length === 0) return null;
          codedCodeIds.add(code.id);
          const quotes = resolveQuotes(excerpts, transcriptsById);
          return {
            label: code.label,
            description: code.description,
            quoteStats: formatQuoteStats(quotes.map((q) => q.participantLabel)),
            quotes: quotes.map((q) => `"${q.text}" (${q.participantLabel})`),
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);

      if (codeRows.length === 0) continue;

      const maxQuotes = codeRows.reduce((max, r) => Math.max(max, r.quotes.length), 0);
      const sheet = workbook.addWorksheet(sanitizeSheetName(iq.label, usedSheetNames));
      const quoteHeaders = Array.from({ length: maxQuotes }, (_, i) => `Quote ${i + 1}`);
      sheet.addRow(["Code Name", "Code Definition", "Quote Stats", ...quoteHeaders]);

      for (const row of codeRows) {
        const padded = [...row.quotes, ...Array(maxQuotes - row.quotes.length).fill("")];
        sheet.addRow([row.label, row.description, row.quoteStats, ...padded]);
      }
    }

    const uncodedCodes = codes.filter((code) => !codedCodeIds.has(code.id));
    if (uncodedCodes.length > 0) {
      const sheet = workbook.addWorksheet(sanitizeSheetName("Not Yet Coded", usedSheetNames));
      sheet.addRow(["Code Name", "Code Definition"]);
      for (const code of uncodedCodes) sheet.addRow([code.label, code.description]);
    }

    if (workbook.worksheets.length === 0) {
      workbook.addWorksheet("Codes").addRow(["Code Name", "Code Definition", "Quote Stats"]);
    }

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(arrayBuffer);
  },

  /**
   * Parses a 6-column .xlsx (headers "document_name", "iq_label", "iq_text", "code_name",
   * "code_definition", "highlight_text", any order, case-insensitive) into the Project's own
   * Codebook, creating real CodedExcerpts — unlike the old 3-column format, this one fully
   * round-trips a codebook onto this project's own transcripts. Per row:
   *  1. Match (iq_label, iq_text) against this Project's Interview Questions — no match means the
   *     whole row is skipped (into `unmappedIq`), since a CodedExcerpt always needs an IQ.
   *  2. Upsert a code scoped to that IQ (same code_name reused if it already exists under that
   *     exact IQ; a different IQ gets its own code entity even with the same name).
   *  3. Locate `document_name` among this project's transcripts (by file_name) and `highlight_text`
   *     within it (whitespace/line-break tolerant, first occurrence wins) to create the excerpt —
   *     failures here land in `notFound` but don't undo the code creation/reuse above.
   *
   * Accepts both .xlsx and .csv — `fileName`'s extension picks which ExcelJS reader parses `buffer`
   * (defaults to .xlsx if the name is missing/ambiguous, matching this endpoint's original format).
   */
  async importFromBuffer(projectId: string, buffer: Buffer, fileName?: string): Promise<CodebookExcelImportResult> {
    const workbook = new ExcelJS.Workbook();
    const isCsv = (fileName ?? "").toLowerCase().endsWith(".csv");
    const sheet = isCsv
      ? await workbook.csv.read(Readable.from(buffer))
      : await (async () => {
          await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
          return workbook.worksheets[0];
        })();
    if (!sheet) throw new Error("The workbook has no sheets.");

    const headerRow = sheet.getRow(1);
    const colByHeader = new Map<string, number>();
    headerRow.eachCell((cell, colNumber) => {
      colByHeader.set(normalize(String(cell.value ?? "")).replace(/\s+/g, "_"), colNumber);
    });
    const cols = {
      document_name: colByHeader.get("document_name"),
      iq_label: colByHeader.get("iq_label"),
      iq_text: colByHeader.get("iq_text"),
      code_name: colByHeader.get("code_name"),
      code_definition: colByHeader.get("code_definition"),
      highlight_text: colByHeader.get("highlight_text"),
    };
    const missing = EXPECTED_HEADERS.filter((h) => !cols[h as keyof typeof cols]);
    if (missing.length > 0) {
      throw new Error(`Missing column(s): ${missing.join(", ")}.`);
    }

    return db.transaction((): CodebookExcelImportResult => {
      const codebook = codebooksService.ensureOwnCodebook(projectId);
      const existingCodes = qualitativeCodesService.listByCodebook(codebook.id);
      // Keyed by label alone — a code is shared across however many IQs it's used under, not
      // scoped to a single one; the row's `iq` is still used below to attribute its excerpt.
      const codesByLabel = new Map(existingCodes.map((qc) => [normalize(qc.label), qc]));

      const localIqs = interviewQuestionsService.listByProject(projectId);
      const iqsByLabelAndText = new Map(
        localIqs.map((iq) => [`${normalize(normalizeWhitespace(iq.label))}|${normalize(normalizeWhitespace(iq.text))}`, iq])
      );

      const localTranscripts = transcriptsService.listByProject(projectId);
      const transcriptsByFileName = new Map(localTranscripts.map((t) => [t.file_name.trim(), t]));

      const existingExcerptKeysByTranscript = new Map<string, Set<string>>();
      function existingExcerptKeys(transcriptId: string): Set<string> {
        if (!existingExcerptKeysByTranscript.has(transcriptId)) {
          existingExcerptKeysByTranscript.set(
            transcriptId,
            new Set(
              codedExcerptsService
                .listByTranscript(transcriptId)
                .map((e) => `${e.qualitative_code_id}|${e.start_offset}|${e.end_offset}`)
            )
          );
        }
        return existingExcerptKeysByTranscript.get(transcriptId)!;
      }

      let codesCreated = 0;
      let codesReused = 0;
      let codesFailed = 0;
      let excerptsCreated = 0;
      const unmappedIq: CodebookExcelImportResult["unmappedIq"] = [];
      const notFound: CodebookExcelImportResult["notFound"] = [];
      const failedCodes: CodebookExcelImportResult["failedCodes"] = [];

      for (let r = 2; r <= sheet.rowCount; r++) {
        const row = sheet.getRow(r);
        const documentName = cellText(row, cols.document_name!).trim();
        const iqLabel = cellText(row, cols.iq_label!).trim();
        const iqText = cellText(row, cols.iq_text!).trim();
        const codeName = cellText(row, cols.code_name!).trim();
        const codeDefinition = cellText(row, cols.code_definition!).trim();
        const highlightText = cellText(row, cols.highlight_text!).trim();
        if (!documentName && !iqLabel && !iqText && !codeName && !highlightText) continue; // fully blank row

        const iq: InterviewQuestion | undefined = iqsByLabelAndText.get(
          `${normalize(normalizeWhitespace(iqLabel))}|${normalize(normalizeWhitespace(iqText))}`
        );
        if (!iq) {
          unmappedIq.push({ document_name: documentName, iq_label: iqLabel, iq_text: iqText, code_name: codeName });
          continue;
        }

        let codeId: string;
        const codeKey = normalize(codeName);
        const existingCode = codesByLabel.get(codeKey);
        try {
          if (existingCode) {
            const updated = qualitativeCodesService.update(existingCode.id, {
              description: codeDefinition || existingCode.description,
            });
            codeId = updated!.id;
            codesReused++;
          } else {
            const created = qualitativeCodesService.create({
              codebook_id: codebook.id,
              interview_question_id: null,
              label: codeName,
              description: codeDefinition || codeName,
              theme: null,
              example_quote: null,
              color: null,
            });
            codesByLabel.set(codeKey, created);
            codeId = created.id;
            codesCreated++;
          }
        } catch (err) {
          codesFailed++;
          failedCodes.push({ code_name: codeName, iq_label: iqLabel, reason: (err as Error).message });
          continue;
        }

        const transcript: Transcript | undefined = transcriptsByFileName.get(documentName);
        if (!transcript) {
          notFound.push({
            document_name: documentName,
            code_name: codeName,
            highlight_text: highlightText,
            reason: `No transcript found named "${documentName}".`,
          });
          continue;
        }

        const occurrences = findAllOccurrences(transcript.raw_text, highlightText);
        if (occurrences.length === 0) {
          notFound.push({
            document_name: documentName,
            code_name: codeName,
            highlight_text: highlightText,
            reason: "Highlight text not found in transcript.",
          });
          continue;
        }

        const { start, end } = occurrences[0];
        const keys = existingExcerptKeys(transcript.id);
        const dedupeKey = `${codeId}|${start}|${end}`;
        if (keys.has(dedupeKey)) continue; // already imported (e.g. re-running the same file)

        codedExcerptsService.create({
          transcript_id: transcript.id,
          qualitative_code_id: codeId,
          interview_question_id: iq.id,
          start_offset: start,
          end_offset: end,
          memo: null,
        });
        keys.add(dedupeKey);
        excerptsCreated++;
      }

      return { codesCreated, codesReused, codesFailed, excerptsCreated, unmappedIq, notFound, failedCodes };
    })();
  },
};
