/**
 * Swarm 1.3.7 G-V5 (ISSUE G4-2): the one place the schema-check contract is spelled.
 *
 * G-FIX3's schema check (schema-check.ts) accepts a project database only when `sqlite_master` holds exactly the
 * objects Swarm made, triggers text for text, and only when each active `meta_migration` row still has its recorded
 * sha256. Every writer of those objects and the check itself therefore build them here:
 * - `noDeleteTriggerSql`: the no-DELETE trigger (R-G8) of a fixed table (d0001-data-init.ts), an `ent_` / `rel_` table
 *   (migrate-steps.ts) and a `src_` table (import-core.ts), in the text `sqlite_master` stores (writers add `;`).
 * - `NO_DELETE_TEXT`: the refusal text of those triggers, as data-host.ts recognises it in a SQLite error.
 * - `migrationSha256`: the record hash of a project migration (migrate.ts writes it, schema-check.ts re-checks it).
 *
 * A wording or quoting change here changes every generated object at once, and files already written keep their old
 * text: such a change needs a migration of the stored triggers, never an edit of one writer. The byte-for-byte pins
 * are in test/rel137-g-v5a/schema-contract.test.ts.
 */

import { createHash } from "node:crypto"

/** The trigger that refuses DELETE on a table (R-G8; spec line 228, delta abbreviation section 4). */
export function noDeleteTriggerName(table: string): string {
  return `${table}_no_delete`
}

/**
 * How a row of the table is retired instead of deleted: `status` for fixed, `ent_` and `rel_` tables; `reimport` for
 * the `src_` tables of an import (a re-import marks older rows obsolete).
 */
type NoDeleteKind = "status" | "reimport"

/** The words after the table name in the trigger's refusal (register-fixed text; see the module comment). */
const NO_DELETE_TAIL: Record<NoDeleteKind, string> = {
  status: "rows are kept; retire a row through its status instead",
  reimport: "rows are kept; a re-import marks older rows obsolete",
}

const plainQuote = (identifier: string) => `"${identifier}"`

/**
 * The no-DELETE trigger of `table` as `sqlite_master` stores it (no trailing `;`). `quote` double-quotes an identifier;
 * writers pass `quoteIdentifier` (names.ts) so a name that is not a valid identifier is refused as before, the check
 * passes nothing (its names already matched the identifier pattern). Both give the same text for a valid name.
 */
export function noDeleteTriggerSql(table: string, kind: NoDeleteKind, quote: (identifier: string) => string = plainQuote): string {
  const message = `no delete on ${table}: ${NO_DELETE_TAIL[kind]}`
  return `CREATE TRIGGER ${quote(noDeleteTriggerName(table))} BEFORE DELETE ON ${quote(table)} BEGIN SELECT RAISE(ABORT, '${message.replaceAll("'", "''")}'); END`
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** The refusal text of Swarm's own no-DELETE triggers in a SQLite error: group 1 is the table. */
export const NO_DELETE_TEXT = new RegExp(`no delete on ([a-z][a-z0-9_]{0,127}): (?:${Object.values(NO_DELETE_TAIL).map(escapeRegex).join("|")})`)

/** sha256 of a project migration's stored SQL (`meta_migration.sha256`): canonical JSON of up, down and loss. */
export function migrationSha256(up: string, down: string, downLoss: string | null): string {
  return createHash("sha256").update(JSON.stringify({ up, down, downLoss })).digest("hex")
}
