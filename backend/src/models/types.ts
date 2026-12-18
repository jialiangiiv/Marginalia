/**
 * Domain primitive types. Field names mirror PROJECT.md <DATA_MODEL> and the
 * SQLite schema in schema.sql. These are p_code types describing q_code data
 * — never the q_code content itself.
 */

export type Phase = "Phase0" | "Phase1" | "Phase2" | "Phase3" | "Phase4" | "Phase5";

export interface User {
  id: string;
  display_name: string;
}

export interface Project {
  id: string;
  name: string;
  description: string | null;
  current_phase: Phase;
  created_at: string;
  updated_at: string;
  /** True for a Project imported for ComparisonView — read-only, hidden from the main dashboard. */
  is_comparison_source: 0 | 1;
  /** Single highlight color used for every q_code's CodedExcerpts in this Project — see PROJECT.md UI note. */
  highlight_color: string;
  /** User-controlled dashboard ordering — lower sorts first. */
  sort_order: number;
  /** The Codebook version currently live for coding — see codebooksService/codebookVersionsService. */
  active_codebook_id: string | null;
}

export interface ResearchQuestion {
  id: string;
  project_id: string;
  label: string;
  text: string;
  notes: string | null;
}

export interface InterviewQuestion {
  id: string;
  project_id: string;
  research_question_id: string;
  label: string;
  text: string;
  description: string | null;
  smallest_component: string | null;
  selection_criterion_definition: string | null;
  level_of_abstraction: string | null;
  created_at: string;
  sort_order: number;
}

export interface Transcript {
  id: string;
  project_id: string;
  title: string;
  file_name: string;
  raw_text: string;
  created_at: string;
  notes: string | null;
}

/** Transcript minus raw_text — for list views that only ever show title/file_name, never the body. */
export type TranscriptSummary = Omit<Transcript, "raw_text">;

export interface Bookmark {
  id: string;
  transcript_id: string;
  user_id: string;
  position: number;
  label: string;
  created_at: string;
}

export type CodebookKind = "own" | "comparison";

export interface Codebook {
  id: string;
  project_id: string;
  name: string;
  version_label: string;
  created_by: string | null;
  created_at: string;
  notes: string | null;
  /** 'own' = the Project's single auto-created codebook, always active for coding.
   *  'comparison' = a named, read-only import of someone else's codes. */
  kind: CodebookKind;
}

export interface QualitativeCode {
  id: string;
  codebook_id: string;
  /** Interview Question this code was created under, if any — see schema.sql for scoping rules. */
  interview_question_id: string | null;
  label: string;
  description: string;
  theme: string | null;
  example_quote: string | null;
  color: string | null;
  created_at: string;
  /** Soft-delete marker: null means live. Set when the whole code is deleted from Compare's
   *  "Delete code" action; restorable from the trash until purged. */
  deleted_at: string | null;
}

export interface CodedExcerpt {
  id: string;
  transcript_id: string;
  qualitative_code_id: string;
  interview_question_id: string;
  start_offset: number;
  end_offset: number;
  memo: string | null;
  created_at: string;
}

