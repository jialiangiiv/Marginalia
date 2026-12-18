import { describe, expect, it } from "vitest";
import { attachmentDisposition } from "./contentDisposition";

describe("attachmentDisposition", () => {
  it("passes an ASCII-only name through as a plain quoted filename, with no filename* needed", () => {
    const header = attachmentDisposition("codebook.xlsx");
    expect(header).toBe(`attachment; filename="codebook.xlsx"`);
  });

  it("replaces non-Latin1 characters (e.g. an em dash) in the ASCII fallback but preserves them, percent-encoded, in filename*", () => {
    const header = attachmentDisposition("Final codebook — Coder A.xlsx");
    expect(header).toContain('filename="Final codebook ? Coder A.xlsx"');
    expect(header).toContain("filename*=UTF-8''Final%20codebook%20%E2%80%94%20Coder%20A.xlsx");
  });

  it("escapes quotes and backslashes that would break the quoted fallback, without touching apostrophes", () => {
    const header = attachmentDisposition('weird"name\\.xlsx');
    expect(header).toBe(`attachment; filename="weird\\"name\\\\.xlsx"`);
  });

  it("keeps a plain apostrophe as-is (not a special character in a quoted-string)", () => {
    const header = attachmentDisposition("Coder's Notes.xlsx");
    expect(header).toBe(`attachment; filename="Coder's Notes.xlsx"`);
  });
});
