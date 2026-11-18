import { describe, expect, test } from "bun:test"
import * as c from "./constants"

describe("office-addin constants (register rev 5)", () => {
  test("port and origin", () => {
    expect(c.OFFICE_BRIDGE_PORT).toBe(46317)
    expect(c.OFFICE_ORIGIN).toBe("https://localhost:46317")
    expect(c.OFFICE_PANE_URL).toBe(`${c.OFFICE_ORIGIN}/pane/index.html`)
    expect(c.OFFICE_PROXY_BASE_URL).toBe(`${c.OFFICE_ORIGIN}/swarm`)
  })

  test("paths and headers", () => {
    expect(c.OFFICE_PATH_PANE).toBe("/pane")
    expect(c.OFFICE_PATH_PROXY).toBe("/swarm")
    expect(c.OFFICE_PATH_PAIR_REQUEST).toBe("/pair/request")
    expect(c.OFFICE_PATH_PAIR_STATUS).toBe("/pair/status")
    expect(c.OFFICE_PATH_PAIR_VERIFY).toBe("/pair/verify")
    expect(c.OFFICE_PATH_BRIDGE_HEALTH).toBe("/bridge/health")
    expect(c.OFFICE_CSRF_HEADER).toBe("X-Swarm-Office")
    expect(c.OFFICE_TOKEN_HEADER).toBe("X-Swarm-Office-Token")
    expect(c.OFFICE_JS_URL).toBe("https://officeapis.public.onecdn.static.microsoft/1/office.js")
    expect(c.OFFICE_MANIFEST_FILE).toBe("swarm-office-addin.xml")
  })

  test("limits", () => {
    expect(c.OFFICE_STREAM_LIMIT).toBe(4)
    expect(c.OFFICE_ERROR_STREAM_LIMIT).toBe("STREAM_LIMIT")
    expect(c.OFFICE_RECENT_CHATS_LIMIT).toBe(20)
    expect(c.OFFICE_HISTORY_LIMIT).toBe(50)
    expect(c.OFFICE_BODY_LIMIT_BYTES).toBe(2097152)
    expect(c.OFFICE_PAIR_IDLE_DAYS).toBe(90)
  })

  test("pane CSP", () => {
    expect(c.OFFICE_PANE_CSP).toBe(
      "default-src 'self'; script-src 'self' https://officeapis.public.onecdn.static.microsoft; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    )
    expect(c.OFFICE_PANE_CSP).toContain("frame-ancestors 'none'")
  })

  test("storage keys, session key and perf marks", () => {
    expect(c.OFFICE_TOKEN_STORAGE_KEY).toBe("swarm.office.token")
    expect(c.OFFICE_SESSION_KEY_FORMAT).toBe("swarm.office.session.<docKey>")
    expect(c.OFFICE_DISCLOSURE_ACK_KEY).toBe("swarm.office.disclosureAck")
    // 1.3.5 register §9.2 / AC-CTX-5: the context-scope key is removed.
    expect(Object.values(c)).not.toContain("swarm.office.contextScope")
    expect(c.OFFICE_PERF_MARK_FIRST_TEXT).toBe("swarm.office.firstText")
    expect(c.OFFICE_PERF_MARK_SEND).toBe("swarm.office.send")
    expect(c.OFFICE_PERF_MARK_REQUEST).toBe("swarm.office.request")
    expect(c.OFFICE_PERF_MARK_BUSY).toBe("swarm.office.busy")
  })

  test("metadata, hosts, providers", () => {
    expect(c.OFFICE_ORIGIN_METADATA_KEY).toBe("swarm.origin")
    expect(c.OFFICE_ORIGIN_VALUE).toBe("office-addin")
    expect(c.OFFICE_HOST_METADATA_KEY).toBe("swarm.office.host")
    expect([...c.OFFICE_HOSTS]).toEqual(["Word", "Excel"])
    expect([...c.INTERNAL_PROVIDER_IDS]).toEqual(["gsp-ai-tail"])
  })

  // The base (85648d380c) `OFFICE_SESSION_RULESET`, constants.ts:91-99, frozen as the legacy ruleset.
  const BASE_RULESET = [
    { permission: "*", pattern: "*", action: "deny" },
    { permission: "bash", pattern: "*", action: "deny" },
    { permission: "edit", pattern: "*", action: "deny" },
    { permission: "webfetch", pattern: "*", action: "deny" },
    { permission: "websearch", pattern: "*", action: "deny" },
    { permission: "task", pattern: "*", action: "deny" },
    { permission: "external_directory", pattern: "*", action: "deny" },
  ]
  const ACTION_IDS = [
    "office_read_outline",
    "office_word_read",
    "office_word_replace",
    "office_word_insert_paragraph",
    "office_word_delete",
    "office_excel_read",
    "office_excel_write_values",
    "office_excel_set_formula",
  ]

  test("legacy session ruleset deep-equals the base REG 7.2 ruleset (AC-PERM-1)", () => {
    expect(JSON.stringify(c.OFFICE_SESSION_RULESET_LEGACY)).toBe(JSON.stringify(BASE_RULESET))
    expect(JSON.parse(JSON.stringify(c.OFFICE_SESSION_RULESET_LEGACY))).toEqual(BASE_RULESET)
  })

  test("1.3.5 session ruleset: legacy seven, then eight exact allows in action-id order (AC-PERM-1)", () => {
    const rules = JSON.parse(JSON.stringify(c.OFFICE_SESSION_RULESET))
    expect(rules).toHaveLength(15)
    expect(rules.slice(0, 7)).toEqual(BASE_RULESET)
    expect(rules.slice(7)).toEqual(ACTION_IDS.map((id) => ({ permission: id, pattern: "*", action: "allow" })))
    expect(rules.slice(7).map((rule: { permission: string }) => rule.permission)).toEqual([...c.OFFICE_ACTION_IDS])
    for (const rule of rules) {
      expect(Object.keys(rule).sort()).toEqual(["action", "pattern", "permission"])
      // No wildcard such as `office_*`: only the legacy `*` deny may contain a star in `permission`.
      if (rule.permission !== "*") expect(rule.permission).not.toContain("*")
    }
    expect(rules.filter((rule: { action: string }) => rule.action === "allow")).toHaveLength(8)
  })

  test("action ids, read/write split (register 2.1)", () => {
    expect<string[]>([...c.OFFICE_ACTION_IDS]).toEqual(ACTION_IDS)
    expect([...c.OFFICE_READ_ACTION_IDS]).toEqual(["office_read_outline", "office_word_read", "office_excel_read"])
    expect([...c.OFFICE_WRITE_ACTION_IDS]).toEqual([
      "office_word_replace",
      "office_word_insert_paragraph",
      "office_word_delete",
      "office_excel_write_values",
      "office_excel_set_formula",
    ])
    expect<string[]>([...c.OFFICE_READ_ACTION_IDS, ...c.OFFICE_WRITE_ACTION_IDS].sort()).toEqual([...ACTION_IDS].sort())
  })

  test("action error codes are OFFICE_-prefixed, unique and never a bridge wire code (register 5.1)", () => {
    expect(c.OFFICE_ACTION_ERROR_CODES).toHaveLength(22)
    expect(new Set(c.OFFICE_ACTION_ERROR_CODES).size).toBe(22)
    const bridge = [
      c.OFFICE_ERROR_ORIGIN_REJECTED,
      c.OFFICE_ERROR_CSRF_HEADER_MISSING,
      c.OFFICE_ERROR_HOST_REJECTED,
      c.OFFICE_ERROR_TOKEN_INVALID,
      c.OFFICE_ERROR_ROUTE_NOT_ALLOWED,
      c.OFFICE_ERROR_FIELD_NOT_ALLOWED,
      c.OFFICE_ERROR_BODY_TOO_LARGE,
      c.OFFICE_ERROR_PAIR_RATE_LIMITED,
      c.OFFICE_ERROR_STREAM_LIMIT,
      c.OFFICE_ERROR_SWARM_UNAVAILABLE,
    ] as string[]
    for (const code of c.OFFICE_ACTION_ERROR_CODES) {
      expect(code.startsWith("OFFICE_")).toBe(true)
      expect(bridge).not.toContain(code)
    }
  })

  test("envelope tag and register 7 caps", () => {
    expect(c.OFFICE_DATA_TAG).toBe("swarm-office-data")
    expect(c.OFFICE_ACTION_POST_MAX_BYTES).toBe(c.OFFICE_ACTION_RESULT_MAX_BYTES + 4096)
    expect(c.OFFICE_ACTION_POST_MAX_BYTES).toBeLessThan(c.OFFICE_BODY_LIMIT_BYTES)
    expect(c.OFFICE_WRITES_PER_TURN_MAX).toBe(40)
    expect(c.OFFICE_READS_PER_TURN_MAX).toBe(80)
    expect(c.OFFICE_ACTION_QUEUE_MAX).toBe(8)
    expect(c.OFFICE_ACTION_READ_TIMEOUT_MS).toBe(30_000)
    expect(c.OFFICE_ACTION_WRITE_TIMEOUT_MS).toBe(45_000)
    expect(c.OFFICE_DATA_ID_HEX_CHARS).toBe(16)
    expect(c.EXCEL_FORMULA_MAX_CHARS).toBe(8192)
    expect(c.EXCEL_NAME_RESOLVE_MAX_DEPTH).toBe(8)
  })

  test("formula guard constants (register 6)", () => {
    for (const name of ["WEBSERVICE", "HYPERLINK", "RTD", "CUBEVALUE", "EVALUATE", "GET.CELL", "SEND.KEYS", "PY"])
      expect(c.EXCEL_REFUSED_FUNCTIONS as readonly string[]).toContain(name)
    for (const allowed of ["INDIRECT", "ENCODEURL", "INFO", "CELL", "OFFSET", "LET", "LAMBDA", "GETPIVOTDATA"])
      expect(c.EXCEL_REFUSED_FUNCTIONS as readonly string[]).not.toContain(allowed)
    expect(c.EXCEL_UDF_PREFIX).toBe("_xludf.")
    for (const url of ["http:", "HTTPS:", "ftp:", "file:", "MailTo:", "\\\\server"]) expect(c.EXCEL_URL_PATTERN.test(url)).toBe(true)
    for (const ref of ["[1]Sheet1!A1", "[Book.xlsx]Sheet1!A1", "Book.xlsx!Name"])
      expect(c.EXCEL_EXTERNAL_REF_PATTERN.test(ref)).toBe(true)
    for (const local of ["Sheet1!A1", "Table1[Amount]", "'My Sheet'!B4"]) expect(c.EXCEL_EXTERNAL_REF_PATTERN.test(local)).toBe(false)
  })

  test("Excel number pattern", () => {
    for (const ok of ["0", "7", "-7", "3.14", "-0.5", "1234567"]) expect(c.EXCEL_NUMBER_PATTERN.test(ok)).toBe(true)
    for (const bad of ["+7", ".5", "3e2", "1E-3", "1.", "", " 1", "1 ", "1,5", "--1", "１"])
      expect(c.EXCEL_NUMBER_PATTERN.test(bad)).toBe(false)
  })

  test("Excel formula-leading set", () => {
    expect([...c.EXCEL_FORMULA_LEADING]).toEqual(["=", "+", "-", "@", "\t", " ", "\r", "＝", "＋", "－", "＠"])
  })

  test("error codes", () => {
    expect(c.OFFICE_ERROR_PORT_IN_USE).toBe("PORT_IN_USE")
    expect(c.OFFICE_ERROR_TOKEN_INVALID).toBe("TOKEN_INVALID")
    expect(c.OFFICE_ERROR_FIELD_NOT_ALLOWED).toBe("FIELD_NOT_ALLOWED")
    expect(c.OFFICE_ERROR_BRIDGE_EXITED).toBe("BRIDGE_EXITED")
    expect(c.OFFICE_ERROR_DATA_DIR_UNSAFE).toBe("DATA_DIR_UNSAFE")
    expect(c.OFFICE_ERROR_START_TIMEOUT).toBe("START_TIMEOUT")
  })

  // F-11 (review 47 N1): one definition, read by the pane runner, the stream and the desktop bridge;
  // pinned to the sidecar generator (`opencode/src/id/id.ts`: prefix `officeAction: "ofa"`, LENGTH 26).
  test("request id pattern matches the sidecar id generator (register 2.2 / 3.1)", async () => {
    const pattern = c.OFFICE_REQUEST_ID_PATTERN as RegExp
    expect(pattern.source).toBe("^ofa_[0-9A-Za-z]{26}$")
    expect(pattern.flags).toBe("")
    const id = await Bun.file(new URL("../../opencode/src/id/id.ts", import.meta.url)).text()
    expect(id).toContain('officeAction: "ofa",')
    expect(id).toMatch(/^const LENGTH = 26$/m)
    expect(pattern.test(`ofa_${"0aZ".repeat(8)}9z`)).toBe(true)
    for (const bad of ["ofa_short", `ses_${"a".repeat(26)}`, `ofa_${"a".repeat(27)}`, `ofa_${"a".repeat(25)}-`]) expect(pattern.test(bad)).toBe(false)
  })

  // F-11 (review 47 N11): the host partition of the action ids (register 2.1 Host column), defined once.
  test("host partition of the action ids (register 2.1)", () => {
    const word = [...(c.OFFICE_WORD_ONLY_ACTION_IDS as readonly string[])]
    const excel = [...(c.OFFICE_EXCEL_ONLY_ACTION_IDS as readonly string[])]
    expect(word).toEqual(["office_word_read", "office_word_replace", "office_word_insert_paragraph", "office_word_delete"])
    expect(excel).toEqual(["office_excel_read", "office_excel_write_values", "office_excel_set_formula"])
    // Both hosts run the outline; the three sets partition the eight ids.
    expect(["office_read_outline", ...word, ...excel].sort()).toEqual([...ACTION_IDS].sort())
    expect([...(c.OFFICE_EXCEL_WRITE_ACTION_IDS as readonly string[])]).toEqual(
      excel.filter((id) => (c.OFFICE_WRITE_ACTION_IDS as readonly string[]).includes(id)),
    )
  })
})
