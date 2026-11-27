/**
 * Migration 0012 (`20261123000000_datum_mission_integrity`), Swarm 1.3.7 row 33.
 * Sources: spec B1 section 8.1 (SB1), spec B2 section 7 (SB2), reconciliation register 1.2 with its five additions
 * (REC; additions 1 and 2 are security rulings R-01 and R-06/RC-12, addition 4 is RC-5), all under
 * docs/2026-11-23_swarm_1_3_7_patch/masterplan/.
 *
 * Objects:
 * - SB1 A4 fan-out rows: table `mission_row_child` (+ closed-mission insert trigger). `child_id` follows RC-5:
 *   `COLLATE NOCASE` (so `A` and `a` are one child), letters, digits and `-`, 1-40 characters, no leading `-`.
 * - SB1 B2 done gate: `mission_row.start_revision` (JSON text, host-only; not part of the Row schema).
 * - SB1 B4 open-item register: table `mission_open_item` (+ status index, closed-item update trigger, closed-mission
 *   insert trigger), with SB2's `carried_from` (REC addition 3).
 * - SB2 B8 decision sync: `mission_decision_request.superseded_by`, `.chat_message_id`, and `.chat_quote_sha256`
 *   (REC addition 2: written in the same UPDATE that closes the request).
 * - SB2 B3 revision and extension: `mission.parent_id` (no REFERENCES, existence by the `mission_parent_exists`
 *   trigger, so the reverse step stays a plain DROP COLUMN), table `mission_extension` (+ closed-extension update
 *   trigger, one-open unique index).
 * - SB2 B10 revision letter: `mission.target_rev`.
 * - SEC R-01: `mission_decision.provenance` ('chat' or NULL; NULL for every decision written before 0012).
 *
 * Additive only: ADD COLUMN, CREATE TABLE/INDEX/TRIGGER. No CHECK rebuild, no table rebuild (so no `foreignKeysOff`),
 * no new mission or row status, no new event verb, no new request topic, no existing trigger changed or dropped. Every
 * new column is nullable without a default, so rows written before 0012 read NULL and no CHECK is evaluated against old
 * data. Each new column carries its CHECK as a column constraint, and no index or trigger outside this file names an
 * added column, which keeps every column droppable in place by the reverse step (0012_datum_mission_integrity.down.ts).
 * A 1.3.6 app opening a store with 0012 applied refuses it (STORE_SCHEMA_NEWER) until the reverse step runs.
 * Do not edit: a change is a new migration.
 */
export const MIGRATION_0012_ID = "20261123000000_datum_mission_integrity"

export const MIGRATION_0012_SQL = `-- datum-studio store, migration 20261123000000_datum_mission_integrity (1.3.7 row 33). Additive only.
-- SB1 8.1: B2 start revision (host-only), A4 children, B4 open items (+ REC addition 3 carried_from, REC addition 4 child_id).
ALTER TABLE mission_row ADD COLUMN start_revision TEXT CHECK (start_revision IS NULL OR json_valid(start_revision));
CREATE TABLE mission_row_child (
  mission_id TEXT NOT NULL,
  row_id TEXT NOT NULL,
  child_id TEXT NOT NULL COLLATE NOCASE CHECK (length(child_id) BETWEEN 1 AND 40 AND child_id NOT GLOB '*[^A-Za-z0-9-]*' AND substr(child_id, 1, 1) <> '-'),
  label TEXT CHECK (label IS NULL OR length(label) BETWEEN 1 AND 300),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','dropped')),
  output TEXT CHECK (output IS NULL OR length(output) BETWEEN 1 AND 4000),
  note TEXT CHECK (note IS NULL OR length(note) BETWEEN 1 AND 4000),
  time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
  time_started INTEGER, time_finished INTEGER,
  PRIMARY KEY (mission_id, row_id, child_id),
  FOREIGN KEY (mission_id, row_id) REFERENCES mission_row(mission_id, row_id) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE TRIGGER mission_closed_row_child BEFORE INSERT ON mission_row_child
WHEN (SELECT status FROM mission WHERE id = NEW.mission_id) IN ('done','cancelled')
BEGIN SELECT RAISE(ABORT, 'MISSION_CLOSED'); END;
CREATE TABLE mission_open_item (
  mission_id TEXT NOT NULL REFERENCES mission(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL CHECK (item_id GLOB 'I-[1-9]*' AND item_id NOT GLOB 'I-*[^0-9]*' AND length(item_id) BETWEEN 3 AND 7),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 1000),
  owner_party TEXT NOT NULL CHECK (owner_party IN ('row','owner')),
  source_row TEXT,
  source_finding TEXT,
  carried_from TEXT CHECK (carried_from IS NULL OR length(carried_from) BETWEEN 3 AND 140),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  close_note TEXT CHECK (close_note IS NULL OR length(close_note) BETWEEN 1 AND 4000),
  decision_id TEXT,
  time_created INTEGER NOT NULL, time_closed INTEGER,
  CHECK ((status = 'open') = (time_closed IS NULL)),
  CHECK (owner_party = 'owner' OR source_row IS NOT NULL),
  PRIMARY KEY (mission_id, item_id)
) WITHOUT ROWID;
CREATE INDEX mission_open_item_status ON mission_open_item(mission_id, status);
CREATE TRIGGER mission_open_item_closed BEFORE UPDATE ON mission_open_item
WHEN OLD.status <> 'open' BEGIN SELECT RAISE(ABORT, 'OPEN_ITEM_CLOSED'); END;
CREATE TRIGGER mission_closed_open_item BEFORE INSERT ON mission_open_item
WHEN (SELECT status FROM mission WHERE id = NEW.mission_id) IN ('done','cancelled')
BEGIN SELECT RAISE(ABORT, 'MISSION_CLOSED'); END;
-- SB2 7, B8: request supersession and chat link (+ REC addition 2 chat_quote_sha256, SEC R-06 / RC-12).
ALTER TABLE mission_decision_request ADD COLUMN superseded_by TEXT CHECK (superseded_by IS NULL OR (status = 'withdrawn' AND superseded_by GLOB 'D-[0-9]*' AND superseded_by NOT GLOB 'D-*[^0-9]*'));
ALTER TABLE mission_decision_request ADD COLUMN chat_message_id TEXT CHECK (chat_message_id IS NULL OR (answered_via = 'chat' AND answered_attested = 0 AND length(chat_message_id) BETWEEN 1 AND 128));
ALTER TABLE mission_decision_request ADD COLUMN chat_quote_sha256 TEXT CHECK (chat_quote_sha256 IS NULL OR (chat_message_id IS NOT NULL AND length(chat_quote_sha256) = 64));
-- SB2 7, B3: parent link (no REFERENCES: existence by trigger) and the extension register.
ALTER TABLE mission ADD COLUMN parent_id TEXT CHECK (parent_id IS NULL OR parent_id <> id);
CREATE TRIGGER mission_parent_exists BEFORE INSERT ON mission WHEN NEW.parent_id IS NOT NULL
AND NOT EXISTS (SELECT 1 FROM mission WHERE id = NEW.parent_id) BEGIN SELECT RAISE(ABORT, 'MISSION_NOT_FOUND'); END;
CREATE TABLE mission_extension (
  mission_id TEXT NOT NULL REFERENCES mission(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK (seq >= 1),
  kind TEXT NOT NULL CHECK (kind IN ('revise','extend','heal')),
  decision_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 1000),
  target_rev TEXT CHECK (target_rev IS NULL OR target_rev GLOB '[A-Z]'),
  chat_message_id TEXT,
  prev_approval_decision_id TEXT NOT NULL, prev_time_approved INTEGER NOT NULL, prev_time_closed INTEGER NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'open' CHECK (outcome IN ('open','closed','abandoned')),
  time_opened INTEGER NOT NULL, time_closed INTEGER,
  CHECK ((outcome = 'open') = (time_closed IS NULL)),
  PRIMARY KEY (mission_id, seq),
  FOREIGN KEY (mission_id, decision_id) REFERENCES mission_decision(mission_id, decision_id) ON DELETE RESTRICT
) WITHOUT ROWID;
CREATE TRIGGER mission_extension_closed BEFORE UPDATE ON mission_extension WHEN OLD.outcome <> 'open'
BEGIN SELECT RAISE(ABORT, 'EXTENSION_CLOSED'); END;
CREATE UNIQUE INDEX mission_extension_one_open ON mission_extension(mission_id) WHERE outcome = 'open';
-- SB2 7, B10: revision-letter target.
ALTER TABLE mission ADD COLUMN target_rev TEXT CHECK (target_rev IS NULL OR target_rev GLOB '[A-Z]');
-- REC addition 1 (SEC R-01): decision provenance; 'chat' = stored from a chat quote, NULL = attested, controller or legacy.
ALTER TABLE mission_decision ADD COLUMN provenance TEXT CHECK (provenance IS NULL OR provenance = 'chat');
`
