import { describe, expect, it } from "vitest";
import { participantLabel, formatQuoteStats, sanitizeSheetName, resolveQuotes } from "./quotePresentation";

describe("participantLabel", () => {
  it("extracts the participant number from a P<number>.docx file name", () => {
    expect(participantLabel("P1.docx")).toBe("P1");
    expect(participantLabel("P12.pdf")).toBe("P12");
  });

  it("is case-insensitive on the extension", () => {
    expect(participantLabel("P3.PDF")).toBe("P3");
  });

  it("falls back to the bare file name when it doesn't match the convention", () => {
    expect(participantLabel("interview-notes.docx")).toBe("interview-notes.docx");
  });
});

describe("formatQuoteStats", () => {
  it("counts occurrences per participant, sorted numerically", () => {
    expect(formatQuoteStats(["P2", "P1", "P2", "P10"])).toBe("P1: 1, P2: 2, P10: 1");
  });

  it("returns an empty string for no quotes", () => {
    expect(formatQuoteStats([])).toBe("");
  });

  it("sorts non-Px labels alphabetically after every numbered participant", () => {
    expect(formatQuoteStats(["zzz", "P1"])).toBe("P1: 1, zzz: 1");
  });
});

describe("sanitizeSheetName", () => {
  it("passes through a short, legal label unchanged", () => {
    const used = new Set<string>();
    expect(sanitizeSheetName("Motivations", used)).toBe("Motivations");
  });

  it("strips characters Excel forbids in sheet names", () => {
    const used = new Set<string>();
    expect(sanitizeSheetName("Why/How: it works?", used)).toBe("Why How  it works");
  });

  it("truncates to 31 characters", () => {
    const used = new Set<string>();
    const long = "A".repeat(50);
    expect(sanitizeSheetName(long, used).length).toBeLessThanOrEqual(31);
  });

  it("de-duplicates colliding names with a numeric suffix", () => {
    const used = new Set<string>();
    const first = sanitizeSheetName("Same Label", used);
    const second = sanitizeSheetName("Same Label", used);
    expect(first).toBe("Same Label");
    expect(second).toBe("Same Label (2)");
  });
});

describe("resolveQuotes", () => {
  it("slices excerpt text from the transcript and attaches the participant label", () => {
    const transcriptsById = new Map([
      ["t1", { id: "t1", file_name: "P1.docx", raw_text: "hello world" } as any],
    ]);
    const result = resolveQuotes([{ transcript_id: "t1", start_offset: 0, end_offset: 5 }], transcriptsById);
    expect(result).toEqual([{ text: "hello", participantLabel: "P1" }]);
  });

  it("skips excerpts whose transcript is missing", () => {
    const result = resolveQuotes([{ transcript_id: "missing", start_offset: 0, end_offset: 5 }], new Map());
    expect(result).toEqual([]);
  });
});
