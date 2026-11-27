/**
 * Reverse step of migration 0012 (`20261123000000_datum_mission_integrity`), Swarm 1.3.7 row 33.
 * Sources: spec B1 section 8.1 and spec B2 section 7 (down text), reconciliation register 1.2 (`downLossSql`) and RC-22.
 * The forward file is not edited; this file only undoes it.
 *
 * What it does, one statement at a time (the runner splits it, 1.3.3 row 145):
 * 1. RC-22: removes from `mission_row.deliverables` every entry whose `path` starts with `docs/` (the 1.3.7 copy
 *    prefix `docs/<mission>/11_deliverables/<name>`), which the 1.3.6 Row schema pattern `^deliverables/...` refuses.
 *    Entries under the legacy `deliverables/` prefix and entries that are not objects are kept, in their order and
 *    with their JSON type (the list is rebuilt from `json_each`, which hands objects over as text: `json()` restores
 *    them, and true/false/null are written back as JSON literals rather than 1/0/NULL).
 * 2. Drops the three tables 0012 created; SQLite drops their indexes and triggers with them.
 * 3. Drops the `mission_parent_exists` trigger (it names `mission.parent_id`), then every added column with
 *    `DROP COLUMN`, in place: none is indexed or part of a key, no view or remaining trigger names one, and each CHECK
 *    is a column constraint of the dropped column. `chat_quote_sha256` goes before `chat_message_id`, whose name its
 *    CHECK uses. Afterwards the schema text of every table is the text it had before 0012 (the 1.3.6 shape).
 *
 * What happens to data:
 * - Kept: every other column of every row and every other table, every decision, request, row and event.
 * - Discarded: fan-out children, open items, extension records, start revisions, parent links, target letters, request
 *   supersession and chat links with their quote hashes, decision provenance, and the record of new-prefix deliverable
 *   copies (the files stay on disk; only the row's entry for them is lost). A mission left in an extension draft
 *   stays a valid 1.3.6 draft.
 * The runner counts the rows that carry such data (MIGRATION_0012_DOWN_LOSS_SQL) and refuses the reversal when the
 * count is above zero, unless the operator passes `acceptDataLoss: true` (precedent 0009). With a count of zero the
 * statements change no data.
 */
export const MIGRATION_0012_DOWN_SQL = `-- datum-studio store, reverse of 20261123000000_datum_mission_integrity (1.3.7 row 33).
UPDATE mission_row SET deliverables = (
  SELECT json_group_array(CASE WHEN k.type IN ('object', 'array', 'true', 'false', 'null') THEN json(CASE k.type WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' WHEN 'null' THEN 'null' ELSE k.value END) ELSE k.value END) FROM (
    SELECT e.type AS type, e.value AS value FROM json_each(mission_row.deliverables) AS e
    WHERE NOT coalesce(CASE WHEN e.type = 'object' THEN json_extract(e.value, '$.path') END GLOB 'docs/*', 0)
    ORDER BY e.key
  ) AS k
)
WHERE EXISTS (SELECT 1 FROM json_each(mission_row.deliverables) AS e WHERE CASE WHEN e.type = 'object' THEN json_extract(e.value, '$.path') END GLOB 'docs/*');
DROP TABLE mission_extension;
DROP TABLE mission_open_item;
DROP TABLE mission_row_child;
DROP TRIGGER mission_parent_exists;
ALTER TABLE mission_decision DROP COLUMN provenance;
ALTER TABLE mission DROP COLUMN target_rev;
ALTER TABLE mission DROP COLUMN parent_id;
ALTER TABLE mission_decision_request DROP COLUMN chat_quote_sha256;
ALTER TABLE mission_decision_request DROP COLUMN chat_message_id;
ALTER TABLE mission_decision_request DROP COLUMN superseded_by;
ALTER TABLE mission_row DROP COLUMN start_revision;
`

/** RC-22: a `mission_row` row whose `deliverables` list holds an object entry with a `docs/` path. */
const DOCS_DELIVERABLE_ROWS = `SELECT count(*) FROM mission_row AS r WHERE EXISTS (SELECT 1 FROM json_each(r.deliverables) AS e WHERE CASE WHEN e.type = 'object' THEN json_extract(e.value, '$.path') END GLOB 'docs/*')`

/**
 * One row `n`: the rows whose data the reverse step discards. The sum of SB1's count (children, open items, start
 * revisions), SB2's count (extensions, missions with a parent or a target letter, requests with a supersession or a
 * chat link), REC's provenance count, and the RC-22 count of rows holding a `docs/` deliverable entry.
 */
export const MIGRATION_0012_DOWN_LOSS_SQL = `SELECT (SELECT count(*) FROM mission_row_child) + (SELECT count(*) FROM mission_open_item) + (SELECT count(*) FROM mission_row WHERE start_revision IS NOT NULL) + (SELECT count(*) FROM mission_extension) + (SELECT count(*) FROM mission WHERE parent_id IS NOT NULL OR target_rev IS NOT NULL) + (SELECT count(*) FROM mission_decision_request WHERE superseded_by IS NOT NULL OR chat_message_id IS NOT NULL OR chat_quote_sha256 IS NOT NULL) + (SELECT count(*) FROM mission_decision WHERE provenance IS NOT NULL) + (${DOCS_DELIVERABLE_ROWS}) AS n`
