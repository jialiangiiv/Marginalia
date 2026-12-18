import fs from "node:fs";
import path from "node:path";
import { db } from "../core/db";
import { logger } from "../core/logger";

/**
 * CREATE TABLE IF NOT EXISTS in schema.sql only covers brand-new databases.
 * Columns added to an already-created table need an explicit, idempotent
 * ALTER TABLE here so existing local .sqlite files pick them up too.
 */
function addColumnIfMissing(table: string, column: string, definition: string) {
  const existing = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!existing.some((col) => col.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    logger.info("migrate.column_added", { table, column });
  }
}

function migrate() {
  const schemaPath = path.join(__dirname, "schema.sql");
  const schema = fs.readFileSync(schemaPath, "utf-8");
  db.exec(schema);
  addColumnIfMissing("projects", "is_comparison_source", "INTEGER NOT NULL DEFAULT 0");
  addColumnIfMissing("codebooks", "kind", "TEXT NOT NULL DEFAULT 'own'");
  addColumnIfMissing("projects", "highlight_color", "TEXT NOT NULL DEFAULT '#b0461d'");
  const addedSortOrder = !((db.prepare("PRAGMA table_info(projects)").all() as { name: string }[]).some(
    (col) => col.name === "sort_order"
  ));
  addColumnIfMissing("projects", "sort_order", "INTEGER NOT NULL DEFAULT 0");
  if (addedSortOrder) {
    // Backfill so pre-existing rows keep their prior (created_at) order instead of collapsing to 0.
    db.exec(`
      UPDATE projects SET sort_order = (
        SELECT COUNT(*) FROM projects p2 WHERE p2.created_at < projects.created_at
      )
    `);
  }
  const addedActiveCodebook = !((db.prepare("PRAGMA table_info(projects)").all() as { name: string }[]).some(
    (col) => col.name === "active_codebook_id"
  ));
  addColumnIfMissing("projects", "active_codebook_id", "TEXT REFERENCES codebooks(id)");
  addColumnIfMissing(
    "qualitative_codes",
    "interview_question_id",
    "TEXT REFERENCES interview_questions(id) ON DELETE CASCADE"
  );
  db.exec("CREATE INDEX IF NOT EXISTS idx_qualitative_codes_iq ON qualitative_codes(interview_question_id)");
  addColumnIfMissing("qualitative_codes", "deleted_at", "TEXT");
  db.exec("CREATE INDEX IF NOT EXISTS idx_qualitative_codes_deleted_at ON qualitative_codes(deleted_at)");
  if (addedActiveCodebook) {
    // Backfill: point every pre-existing Project at its (first) 'own' Codebook so versioning
    // has a starting point instead of every project appearing to have no active Codebook.
    db.exec(`
      UPDATE projects SET active_codebook_id = (
        SELECT id FROM codebooks WHERE codebooks.project_id = projects.id AND codebooks.kind = 'own'
        ORDER BY created_at ASC LIMIT 1
      ) WHERE active_codebook_id IS NULL
    `);
  }
  const addedIqSortOrder = !((db.prepare("PRAGMA table_info(interview_questions)").all() as { name: string }[]).some(
    (col) => col.name === "sort_order"
  ));
  addColumnIfMissing("interview_questions", "sort_order", "INTEGER NOT NULL DEFAULT 0");
  if (addedIqSortOrder) {
    // Backfill so pre-existing rows keep their prior (created_at) order instead of collapsing to
    // 0 — scoped per-project, since each Project's Interview Questions are reordered independently.
    db.exec(`
      UPDATE interview_questions SET sort_order = (
        SELECT COUNT(*) FROM interview_questions iq2
        WHERE iq2.project_id = interview_questions.project_id AND iq2.created_at < interview_questions.created_at
      )
    `);
  }

  // The Affinity Map feature (and its Tag side-feature) was removed; drop its tables from any
  // pre-existing local database rather than leaving them as dead weight. Guarded on the tables
  // still existing, like every other one-time backfill above, so the actual DROPs run exactly
  // once per database rather than unconditionally on every future startup.
  //
  // Order matters and must be listed child-before-parent, NOT left to whatever order a
  // sqlite_master query happens to return: with `PRAGMA foreign_keys = ON`, dropping a table
  // still referenced by another table's foreign key (e.g. affinity_nodes/tags, both referenced by
  // affinity_node_tags) leaves the connection's schema cache in a state where the NEXT statement
  // throws a spurious "no such table: main.<the table just dropped>" — reproduced directly against
  // a real on-disk database. Dropping the referencing table (affinity_node_tags) first avoids it.
  const LEGACY_AFFINITY_TABLES_CHILD_FIRST = ["affinity_node_tags", "affinity_nodes", "tags"];
  const existingLegacyTables = new Set(
    (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('affinity_node_tags', 'affinity_nodes', 'tags')"
        )
        .all() as { name: string }[]
    ).map((row) => row.name)
  );
  const tablesToDrop = LEGACY_AFFINITY_TABLES_CHILD_FIRST.filter((table) => existingLegacyTables.has(table));
  if (tablesToDrop.length > 0) {
    db.exec(tablesToDrop.map((table) => `DROP TABLE IF EXISTS ${table};`).join("\n"));
    logger.info("migrate.affinity_tables_dropped", { tables: tablesToDrop });
  }

  logger.info("migrate.applied", { schemaPath });
}

migrate();
