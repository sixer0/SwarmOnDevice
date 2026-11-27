// Swarm Office Add-in constants: the one definition point for the values in
// masterplan/00_register.md (revision 5) sections 4-8, imported by the pane and the
// desktop as `@swarm/office-addin/constants`. This module must stay import-free so
// it is safe in both Node and the browser.
//
// Every value is a literal transcription of the register. Change the register
// first (section 9.5), then this file.

// Section 4: network
export const OFFICE_BRIDGE_PORT = 46317
export const OFFICE_ORIGIN = "https://localhost:46317"
const OFFICE_BIND_ADDRESSES = ["127.0.0.1", "::1"] as const

export const OFFICE_PATH_PANE = "/pane"
export const OFFICE_PATH_PANE_PAGE = "/pane/index.html"
export const OFFICE_PATH_PROXY = "/swarm"
export const OFFICE_PATH_PAIR_REQUEST = "/pair/request"
export const OFFICE_PATH_PAIR_STATUS = "/pair/status"
export const OFFICE_PATH_PAIR_VERIFY = "/pair/verify"
export const OFFICE_PATH_BRIDGE_HEALTH = "/bridge/health"
/** desktop/scripts/check-office-addin-stage.ts reads it. */
export const OFFICE_PANE_URL = "https://localhost:46317/pane/index.html"
/** @internal test seam */
export const OFFICE_ICON_32_URL = "https://localhost:46317/pane/icons/icon-32.png"
/** @internal test seam */
export const OFFICE_ICON_64_URL = "https://localhost:46317/pane/icons/icon-64.png"
/** @internal test seam */
export const OFFICE_PROXY_BASE_URL = "https://localhost:46317/swarm"

// Section 5: headers and pairing
export const OFFICE_CSRF_HEADER = "X-Swarm-Office"
export const OFFICE_CSRF_HEADER_VALUE = "1"
export const OFFICE_TOKEN_HEADER = "X-Swarm-Office-Token"
export const OFFICE_TOKEN_PREFIX = "swo1_"
export const OFFICE_TOKEN_LENGTH = 48
export const OFFICE_PAIR_POLL_MS = 1000
export const OFFICE_PAIR_REQUEST_TTL_MS = 120_000
export const OFFICE_PAIR_RATE_LIMIT = 5
export const OFFICE_PAIR_RATE_WINDOW_MS = 60_000
export const OFFICE_PAIR_IDLE_DAYS = 90
export const OFFICE_PAIR_CODE_DIGITS = 4

// Section 4 limits (RC-2, RC-5)
export const OFFICE_BODY_LIMIT_BYTES = 2 * 1024 * 1024
export const OFFICE_STREAM_LIMIT = 4
export const OFFICE_RECENT_CHATS_LIMIT = 20
export const OFFICE_HISTORY_LIMIT = 50
export const OFFICE_TITLE_MAX_CHARS = 200
export const OFFICE_EXCEL_CELL_MAX_CHARS = 32_767

// Section 6: manifest filename (repo, packaged resources and wef folders; C31)
export const OFFICE_MANIFEST_FILE = "swarm-office-addin.xml"

// Section 4.1: pane CSP (rev 3 D4: frame-ancestors 'none')
export const OFFICE_PANE_CSP =
  "default-src 'self'; script-src 'self' https://officeapis.public.onecdn.static.microsoft; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

// Section 6.2: Office.js source (RC-1)
/** desktop/scripts/check-office-addin-stage.ts reads it. */
export const OFFICE_JS_URL = "https://officeapis.public.onecdn.static.microsoft/1/office.js"

// Section 5: pane storage keys
export const OFFICE_TOKEN_STORAGE_KEY = "swarm.office.token"
export const OFFICE_SESSION_STORAGE_PREFIX = "swarm.office.session."
export const OFFICE_DISCLOSURE_ACK_KEY = "swarm.office.disclosureAck"
// 1.3.5 register §9.2: the context-scope key is removed with the scope toggle (S-UI-1).

// Section 5 (rev 3 D7): session key = `${OFFICE_SESSION_STORAGE_PREFIX}<docKey>`, docKey is
// the lowercase hex SHA-256 of Office.context.document.url as returned (bare POSIX path).
/** @internal test seam */
export const OFFICE_SESSION_KEY_FORMAT = "swarm.office.session.<docKey>"

// Section 8.5: performance marks (rev 3 D9: firstText is the first rendered delta of an
// assistant `text` part)
export const OFFICE_PERF_MARK_SEND = "swarm.office.send"
export const OFFICE_PERF_MARK_REQUEST = "swarm.office.request"
export const OFFICE_PERF_MARK_FIRST_TEXT = "swarm.office.firstText"
export const OFFICE_PERF_MARK_BUSY = "swarm.office.busy"

// Section 7.1 and 7.8: session metadata
export const OFFICE_ORIGIN_METADATA_KEY = "swarm.origin"
export const OFFICE_ORIGIN_VALUE = "office-addin"
export const OFFICE_HOST_METADATA_KEY = "swarm.office.host"

// Section 7.1: host identifiers (Office.HostType string values)
export const OFFICE_HOST_WORD = "Word"
export const OFFICE_HOST_EXCEL = "Excel"
export const OFFICE_HOSTS = ["Word", "Excel"] as const

// 1.3.5 register (docs/2026-11-18_swarm_1_3_5_patch/masterplan/00_register.md) section 2.1:
// the eight Office action ids. Each id is also its tool id and its permission key; no
// wildcard such as `office_*` is ever written into a ruleset. Literal mirror for the
// sidecar: `packages/opencode/src/office/contract.ts` (register section 12.3 item 4: both
// files change in the same commit, and the pin test
// `packages/opencode/test/office/contract-mirror.test.ts` is rerun).
export const OFFICE_ACTION_IDS = [
  "office_read_outline",
  "office_word_read",
  "office_word_replace",
  "office_word_insert_paragraph",
  "office_word_delete",
  "office_excel_read",
  "office_excel_write_values",
  "office_excel_set_formula",
] as const
export type OfficeActionId = (typeof OFFICE_ACTION_IDS)[number]
export const OFFICE_READ_ACTION_IDS = ["office_read_outline", "office_word_read", "office_excel_read"] as const
export const OFFICE_WRITE_ACTION_IDS = [
  "office_word_replace",
  "office_word_insert_paragraph",
  "office_word_delete",
  "office_excel_write_values",
  "office_excel_set_formula",
] as const
// Register section 2.1 Host column, defined once (F-11, review 47 N11): `office_read_outline`
// runs on both hosts; every other id belongs to exactly one host.
export const OFFICE_WORD_ONLY_ACTION_IDS = [
  "office_word_read",
  "office_word_replace",
  "office_word_insert_paragraph",
  "office_word_delete",
] as const
export const OFFICE_EXCEL_ONLY_ACTION_IDS = ["office_excel_read", "office_excel_write_values", "office_excel_set_formula"] as const
export const OFFICE_EXCEL_WRITE_ACTION_IDS = ["office_excel_write_values", "office_excel_set_formula"] as const
// Register sections 2.2 / 3.1: the pending-action request id, `ofa_` + 26 base62 characters
// (`opencode/src/id/id.ts` `officeAction`). The one definition, read by the pane runner and
// stream and by the desktop bridge (`office-bridge/admit.ts`) (F-11, review 47 N1).
export const OFFICE_REQUEST_ID_PATTERN = /^ofa_[0-9A-Za-z]{26}$/

// Section 7.2 (1.3.1) / 1.3.5 register section 4: the 1.3.4 seven-rule ruleset, frozen.
// Sessions created before 1.3.5 carry it; they stay listed, readable and chat-capable
// but see no Office tool.
export const OFFICE_SESSION_RULESET_LEGACY = [
  { permission: "*", pattern: "*", action: "deny" },
  { permission: "bash", pattern: "*", action: "deny" },
  { permission: "edit", pattern: "*", action: "deny" },
  { permission: "webfetch", pattern: "*", action: "deny" },
  { permission: "websearch", pattern: "*", action: "deny" },
  { permission: "task", pattern: "*", action: "deny" },
  { permission: "external_directory", pattern: "*", action: "deny" },
] as const

// 1.3.5 register section 4: the ruleset P2 creates. The seven legacy rules unchanged and
// in order, then one exact allow per action id in OFFICE_ACTION_IDS order (15 rules).
// Last match wins (`opencode/src/permission/index.ts`), so only these eight ids open.
export const OFFICE_SESSION_RULESET = [
  { permission: "*", pattern: "*", action: "deny" },
  { permission: "bash", pattern: "*", action: "deny" },
  { permission: "edit", pattern: "*", action: "deny" },
  { permission: "webfetch", pattern: "*", action: "deny" },
  { permission: "websearch", pattern: "*", action: "deny" },
  { permission: "task", pattern: "*", action: "deny" },
  { permission: "external_directory", pattern: "*", action: "deny" },
  { permission: "office_read_outline", pattern: "*", action: "allow" },
  { permission: "office_word_read", pattern: "*", action: "allow" },
  { permission: "office_word_replace", pattern: "*", action: "allow" },
  { permission: "office_word_insert_paragraph", pattern: "*", action: "allow" },
  { permission: "office_word_delete", pattern: "*", action: "allow" },
  { permission: "office_excel_read", pattern: "*", action: "allow" },
  { permission: "office_excel_write_values", pattern: "*", action: "allow" },
  { permission: "office_excel_set_formula", pattern: "*", action: "allow" },
] as const

// 1.3.5 register section 5.1: Office action result codes (`OfficeActionResult.code`).
// Every value starts with `OFFICE_`; none equals a bridge wire code (section 7.6 below).
// Mirrored in `opencode/src/office/contract.ts`.
export const OFFICE_ACTION_ERROR_CODES = [
  "OFFICE_PANE_UNAVAILABLE",
  "OFFICE_ACTION_BUSY",
  "OFFICE_ACTION_LIMIT",
  "OFFICE_WRONG_HOST",
  "OFFICE_NOT_OFFICE_SESSION",
  "OFFICE_INVALID_ARGS",
  "OFFICE_DEADLINE_TOO_SHORT",
  "OFFICE_DOCUMENT_MISMATCH",
  "OFFICE_DOCUMENT_READ_ONLY",
  "OFFICE_PARAGRAPH_OUT_OF_RANGE",
  "OFFICE_ANCHOR_NOT_FOUND",
  "OFFICE_ANCHOR_AMBIGUOUS",
  "OFFICE_STYLE_NOT_FOUND",
  "OFFICE_TRACKING_UNAVAILABLE",
  "OFFICE_SHEET_NOT_FOUND",
  "OFFICE_ADDRESS_INVALID",
  "OFFICE_SHAPE_MISMATCH",
  "OFFICE_RANGE_TOO_LARGE",
  "OFFICE_WOULD_OVERWRITE_FORMULA",
  "OFFICE_FORMULA_REFUSED",
  "OFFICE_REVERT_STALE",
  "OFFICE_API_ERROR",
] as const
export type OfficeActionErrorCode = (typeof OFFICE_ACTION_ERROR_CODES)[number]

// 1.3.5 register section 2.2: the result of every action, returned by the pane, never
// thrown. Mirrored in `opencode/src/office/contract.ts`.
export type OfficeActionResult = {
  ok: boolean
  action: OfficeActionId
  /** present only when `ok` is false */
  code?: OfficeActionErrorCode
  /** at most 300 chars; no document content beyond the location */
  message?: string
  /** write actions only: read-back equals intent */
  verified?: boolean
  /** report-form location (register section 8.3) */
  location?: string
  data?: Record<string, unknown>
  /** Excel writes only */
  undoGroup?: boolean
  /** Excel writes only: `snap-<n>`, pane-local */
  snapshotID?: string
  /** required echo of the request id (OFFICE_REQUEST_ID_PATTERN) */
  requestID: string
  /** required echo of the tool call id */
  callID: string
  /** `office_excel_set_formula` only; null when the spill API is unavailable */
  spilled?: string[] | null
}

// 1.3.5 register section 8.2: untrusted-data envelope tag. Mirrored in contract.ts.
export const OFFICE_DATA_TAG = "swarm-office-data"

// 1.3.5 register section 7: context bounds, caps, timeouts. Starting values (hypothesis);
// rows 46 and 65-66 tune them through register section 12.3. The ones the sidecar
// enforces are mirrored in contract.ts.
export const OFFICE_OUTLINE_MAX_BYTES = 16_384
export const OFFICE_OUTLINE_HEADING_MAX_CHARS = 200
export const OFFICE_OUTLINE_REFERS_TO_MAX_CHARS = 1_024
export const OFFICE_OUTLINE_NAME_MAX_CHARS = 255
export const EXCEL_NAME_RESOLVE_MAX_DEPTH = 8
export const OFFICE_DATA_ID_HEX_CHARS = 16
export const OFFICE_WORD_FULLTEXT_MAX_CHARS = 24_000
export const OFFICE_EXCEL_FULLTEXT_MAX_CELLS = 2_000
export const OFFICE_WORD_READ_MAX_PARAGRAPHS = 200
export const OFFICE_WORD_READ_MAX_CHARS = 32_000
export const OFFICE_EXCEL_READ_MAX_CELLS = 10_000
export const OFFICE_EXCEL_READ_MAX_BYTES = 262_144
export const OFFICE_ACTION_RESULT_MAX_BYTES = 262_144
export const OFFICE_ACTION_POST_MAX_BYTES = 266_240
export const OFFICE_SELECTION_TEXT_MAX_CHARS = 4_000
export const OFFICE_SELECTION_MAX_CELLS = 200
export const OFFICE_WORD_FIND_MAX_CHARS = 255
export const OFFICE_WORD_EDIT_TEXT_MAX_CHARS = 32_000
export const OFFICE_EXCEL_WRITE_CELLS_MAX = 2_000
export const OFFICE_WRITES_PER_TURN_MAX = 40
export const OFFICE_READS_PER_TURN_MAX = 80
/**
 * Register 7 / I-6: at most one retry per location after `verified: false`. A model rule only: the
 * sidecar prompt (`opencode/src/session/office-profile.ts`) spells it "at most once", and
 * `office-profile.test.ts` reads this line to pin the two equal. No pane code enforces it.
 * @internal test seam
 */
export const OFFICE_VERIFY_RETRY_MAX = 1
export const OFFICE_ACTION_READ_TIMEOUT_MS = 30_000
export const OFFICE_ACTION_WRITE_TIMEOUT_MS = 45_000
export const OFFICE_ACTION_MIN_START_MS = 5_000
export const OFFICE_PANE_UNAVAILABLE_GRACE_MS = 2_000
export const OFFICE_ACTION_QUEUE_MAX = 8
export const OFFICE_REVERT_SNAPSHOTS_MAX = 50
export const OFFICE_VERIFY_EXCERPT_MAX_CHARS = 500
/** @internal test seam */
export const OFFICE_INSTRUCTIONS_MAX_BYTES = 3_072

// 1.3.5 register section 6: Excel formula guard constants (names fixed by row 31; the
// block is row 40's to refine, which also fills EXCEL_DOTTED_BUILTINS from Microsoft's
// function reference). Matching is case-insensitive on NFKC-folded identifiers.
export const EXCEL_REFUSED_FUNCTIONS = [
  "WEBSERVICE",
  "FILTERXML",
  "RTD",
  "CALL",
  "REGISTER",
  "REGISTER.ID",
  "EXEC",
  "HYPERLINK",
  "IMAGE",
  "STOCKHISTORY",
  "PY",
  "COPILOT",
  "TRANSLATE",
  "DETECTLANGUAGE",
  "CUBEVALUE",
  "CUBEMEMBER",
  "CUBESET",
  "CUBESETCOUNT",
  "CUBERANKEDMEMBER",
  "CUBEMEMBERPROPERTY",
  "CUBEKPIMEMBER",
  "SQL.REQUEST",
  "EVALUATE",
  "FILES",
  "DIRECTORY",
  "GET.CELL",
  "GET.WORKBOOK",
  "GET.DOCUMENT",
  "GET.WORKSPACE",
  "FOPEN",
  "FREAD",
  "FREADLN",
  "FWRITE",
  "FWRITELN",
  "FCLOSE",
  "FPOS",
  "FSIZE",
  "RUN",
  "SEND.KEYS",
  "INITIATE",
  "REQUEST",
  "POKE",
  "EXECUTE",
  "TERMINATE",
] as const
// Register 6.2 also refuses any name starting `GET.` (XLM family); row 40's guard applies it.
export const EXCEL_UDF_PREFIX = "_xludf."
// Register 6.2 (C6 PD-5): Excel's built-in function names that contain a dot. Any other
// dotted function name (an add-in custom function such as CONTOSO.GETDATA) is refused under
// F-2. Source (row 40, 2026-11-18): Microsoft Support, "Excel functions (alphabetical)",
// https://support.microsoft.com/en-us/office/excel-functions-alphabetical-b3944572-255d-4efb-bb96-c6d90033e188
// Every dotted name on that page except REGISTER.ID, which EXCEL_REFUSED_FUNCTIONS refuses,
// plus ECMA.CEILING (1.3.5 BK-D2, [MS-XLSX] Functions): the dotted part of EXCEL_BUILTIN_FUNCTIONS.
// The page renders BETA.INV as "BETA.INVn" (a marker glyph); the function is BETA.INV.
// Pinned by excel/formula-guard.test.ts.
export const EXCEL_DOTTED_BUILTINS: readonly string[] = [
  "BETA.DIST",
  "BETA.INV",
  "BINOM.DIST",
  "BINOM.DIST.RANGE",
  "BINOM.INV",
  "CEILING.MATH",
  "CEILING.PRECISE",
  "CHISQ.DIST",
  "CHISQ.DIST.RT",
  "CHISQ.INV",
  "CHISQ.INV.RT",
  "CHISQ.TEST",
  "CONFIDENCE.NORM",
  "CONFIDENCE.T",
  "COVARIANCE.P",
  "COVARIANCE.S",
  // 1.3.5 BK-D2: not on the alphabetical page; [MS-XLSX] Functions lists it as a built-in
  // stored without a prefix (research/05d section 3). Without it a real built-in refused under F-2.
  "ECMA.CEILING",
  "ERF.PRECISE",
  "ERFC.PRECISE",
  "ERROR.TYPE",
  "EXPON.DIST",
  "F.DIST",
  "F.DIST.RT",
  "F.INV",
  "F.INV.RT",
  "F.TEST",
  "FLOOR.MATH",
  "FLOOR.PRECISE",
  "FORECAST.ETS",
  "FORECAST.ETS.CONFINT",
  "FORECAST.ETS.SEASONALITY",
  "FORECAST.ETS.STAT",
  "FORECAST.LINEAR",
  "GAMMA.DIST",
  "GAMMA.INV",
  "GAMMALN.PRECISE",
  "HYPGEOM.DIST",
  "ISO.CEILING",
  "LOGNORM.DIST",
  "LOGNORM.INV",
  "MODE.MULT",
  "MODE.SNGL",
  "NEGBINOM.DIST",
  "NETWORKDAYS.INTL",
  "NORM.DIST",
  "NORM.INV",
  "NORM.S.DIST",
  "NORM.S.INV",
  "PERCENTILE.EXC",
  "PERCENTILE.INC",
  "PERCENTRANK.EXC",
  "PERCENTRANK.INC",
  "POISSON.DIST",
  "QUARTILE.EXC",
  "QUARTILE.INC",
  "RANK.AVG",
  "RANK.EQ",
  "SKEW.P",
  "STDEV.P",
  "STDEV.S",
  "T.DIST",
  "T.DIST.2T",
  "T.DIST.RT",
  "T.INV",
  "T.INV.2T",
  "T.TEST",
  "VAR.P",
  "VAR.S",
  "WEIBULL.DIST",
  "WORKDAY.INTL",
  "Z.TEST",
]
// 1.3.5 BK-D2 (CS-4, U13 reverses 01b's rejection of a full list): every Excel built-in function
// name a formula may call. A called identifier (`NAME(`, after `_xlfn.`/`_xlws.` are stripped) that
// is not on this list, not a listed defined name and not a LET/LAMBDA parameter is refused under
// F-6, so a defined name Office.js cannot enumerate is no longer presumed built-in.
// Source (research/05d_excel_functions.md, BK-D1, retrieved 2026-11-19): every name on Microsoft
// Support, "Excel functions (alphabetical)" (URL above; pairs such as FIND/FINDB expanded, 521),
// minus the 19 in EXCEL_REFUSED_FUNCTIONS, plus ECMA.CEILING from [MS-XLSX] Functions,
// https://learn.microsoft.com/en-us/openspecs/office_standards/ms-xlsx/5d1b6d44-6fc1-4ecd-8fef-0b27406cc2bf
// (505 names). The seven other [MS-XLSX]-only names (FIELDVALUE, LONGTEXT, PQSOURCE, PYTHON_STR,
// PYTHON_TYPE, PYTHON_TYPENAME, QUERYSTRING) have no Microsoft function page and stay refused
// (fail closed). A function Microsoft adds later is refused visibly (F-6) until this list is
// compared with the page again. Sorted; pinned by excel/formula-guard.test.ts.
export const EXCEL_BUILTIN_FUNCTIONS: readonly string[] = `
ABS ACCRINT ACCRINTM ACOS ACOSH ACOT ACOTH ADDRESS AGGREGATE AMORDEGRC AMORLINC AND ARABIC AREAS ARRAYTOTEXT ASC
ASIN ASINH ATAN ATAN2 ATANH AVEDEV AVERAGE AVERAGEA AVERAGEIF AVERAGEIFS BAHTTEXT BASE BESSELI BESSELJ BESSELK
BESSELY BETA.DIST BETA.INV BETADIST BETAINV BIN2DEC BIN2HEX BIN2OCT BINOM.DIST BINOM.DIST.RANGE BINOM.INV BINOMDIST
BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL BYROW CEILING CEILING.MATH CEILING.PRECISE CELL CHAR CHIDIST CHIINV
CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHITEST CHOOSE CHOOSECOLS CHOOSEROWS CLEAN CODE COLUMN
COLUMNS COMBIN COMBINA COMPLEX CONCAT CONCATENATE CONFIDENCE CONFIDENCE.NORM CONFIDENCE.T CONVERT CORREL COS COSH
COT COTH COUNT COUNTA COUNTBLANK COUNTIF COUNTIFS COUPDAYBS COUPDAYS COUPDAYSNC COUPNCD COUPNUM COUPPCD COVAR
COVARIANCE.P COVARIANCE.S CRITBINOM CSC CSCH CUMIPMT CUMPRINC DATE DATEDIF DATEVALUE DAVERAGE DAY DAYS DAYS360 DB
DBCS DCOUNT DCOUNTA DDB DEC2BIN DEC2HEX DEC2OCT DECIMAL DEGREES DELTA DEVSQ DGET DISC DMAX DMIN DOLLAR DOLLARDE
DOLLARFR DPRODUCT DROP DSTDEV DSTDEVP DSUM DURATION DVAR DVARP ECMA.CEILING EDATE EFFECT ENCODEURL EOMONTH ERF
ERF.PRECISE ERFC ERFC.PRECISE ERROR.TYPE EUROCONVERT EVEN EXACT EXP EXPAND EXPON.DIST EXPONDIST F.DIST F.DIST.RT
F.INV F.INV.RT F.TEST FACT FACTDOUBLE FALSE FDIST FILTER FIND FINDB FINV FISHER FISHERINV FIXED FLOOR FLOOR.MATH
FLOOR.PRECISE FORECAST FORECAST.ETS FORECAST.ETS.CONFINT FORECAST.ETS.SEASONALITY FORECAST.ETS.STAT FORECAST.LINEAR
FORMULATEXT FREQUENCY FTEST FV FVSCHEDULE GAMMA GAMMA.DIST GAMMA.INV GAMMADIST GAMMAINV GAMMALN GAMMALN.PRECISE
GAUSS GCD GEOMEAN GESTEP GETPIVOTDATA GROUPBY GROWTH HARMEAN HEX2BIN HEX2DEC HEX2OCT HLOOKUP HOUR HSTACK
HYPGEOM.DIST HYPGEOMDIST IF IFERROR IFNA IFS IMABS IMAGINARY IMARGUMENT IMCONJUGATE IMCOS IMCOSH IMCOT IMCSC IMCSCH
IMDIV IMEXP IMLN IMLOG10 IMLOG2 IMPOWER IMPRODUCT IMREAL IMSEC IMSECH IMSIN IMSINH IMSQRT IMSUB IMSUM IMTAN INDEX
INDIRECT INFO INT INTERCEPT INTRATE IPMT IRR ISBLANK ISERR ISERROR ISEVEN ISFORMULA ISLOGICAL ISNA ISNONTEXT
ISNUMBER ISO.CEILING ISODD ISOMITTED ISOWEEKNUM ISPMT ISREF ISTEXT JIS KURT LAMBDA LARGE LCM LEFT LEFTB LEN LENB LET
LINEST LN LOG LOG10 LOGEST LOGINV LOGNORM.DIST LOGNORM.INV LOGNORMDIST LOOKUP LOWER MAKEARRAY MAP MATCH MAX MAXA
MAXIFS MDETERM MDURATION MEDIAN MID MIDB MIN MINA MINIFS MINUTE MINVERSE MIRR MMULT MOD MODE MODE.MULT MODE.SNGL
MONTH MROUND MULTINOMIAL MUNIT N NA NEGBINOM.DIST NEGBINOMDIST NETWORKDAYS NETWORKDAYS.INTL NOMINAL NORM.DIST
NORM.INV NORM.S.DIST NORM.S.INV NORMDIST NORMINV NORMSDIST NORMSINV NOT NOW NPER NPV NUMBERVALUE OCT2BIN OCT2DEC
OCT2HEX ODD ODDFPRICE ODDFYIELD ODDLPRICE ODDLYIELD OFFSET OR PDURATION PEARSON PERCENTILE PERCENTILE.EXC
PERCENTILE.INC PERCENTOF PERCENTRANK PERCENTRANK.EXC PERCENTRANK.INC PERMUT PERMUTATIONA PHI PHONETIC PI PIVOTBY PMT
POISSON POISSON.DIST POWER PPMT PRICE PRICEDISC PRICEMAT PROB PRODUCT PROPER PV QUARTILE QUARTILE.EXC QUARTILE.INC
QUOTIENT RADIANS RAND RANDARRAY RANDBETWEEN RANK RANK.AVG RANK.EQ RATE RECEIVED REDUCE REGEXEXTRACT REGEXREPLACE
REGEXTEST REPLACE REPLACEB REPT RIGHT RIGHTB ROMAN ROUND ROUNDDOWN ROUNDUP ROW ROWS RRI RSQ SCAN SEARCH SEARCHB SEC
SECH SECOND SEQUENCE SERIESSUM SHEET SHEETS SIGN SIN SINH SKEW SKEW.P SLN SLOPE SMALL SORT SORTBY SQRT SQRTPI
STANDARDIZE STDEV STDEV.P STDEV.S STDEVA STDEVP STDEVPA STEYX SUBSTITUTE SUBTOTAL SUM SUMIF SUMIFS SUMPRODUCT SUMSQ
SUMX2MY2 SUMX2PY2 SUMXMY2 SWITCH SYD T T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TAKE TAN TANH TBILLEQ
TBILLPRICE TBILLYIELD TDIST TEXT TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TIME TIMEVALUE TINV TOCOL TODAY TOROW
TRANSPOSE TREND TRIM TRIMMEAN TRIMRANGE TRUE TRUNC TTEST TYPE UNICHAR UNICODE UNIQUE UPPER VALUE VALUETOTEXT VAR
VAR.P VAR.S VARA VARP VARPA VDB VLOOKUP VSTACK WEEKDAY WEEKNUM WEIBULL WEIBULL.DIST WORKDAY WORKDAY.INTL WRAPCOLS
WRAPROWS XIRR XLOOKUP XMATCH XNPV XOR YEAR YEARFRAC YIELD YIELDDISC YIELDMAT Z.TEST ZTEST
`
  .trim()
  .split(/\s+/)
export const EXCEL_FORMULA_MAX_CHARS = 8_192
// F-5 (and F-7 on literals): URL or path schemes, case-insensitive after NFKC.
export const EXCEL_URL_PATTERN = /(?:https?|ftp|file|mailto):|\\\\/i
// F-7 on literals: external reference forms `[1]Sheet1!A1`, `[Book.xlsx]Sheet1!A1`,
// `Book.xlsx!Name`.
export const EXCEL_EXTERNAL_REF_PATTERN = /\[[^\]]+\][^!]*!|\.xl[a-z]{1,2}'?!/i

// Section 7.6: bridge error codes
export const OFFICE_ERROR_ORIGIN_REJECTED = "ORIGIN_REJECTED"
export const OFFICE_ERROR_CSRF_HEADER_MISSING = "CSRF_HEADER_MISSING"
export const OFFICE_ERROR_HOST_REJECTED = "HOST_REJECTED"
export const OFFICE_ERROR_TOKEN_INVALID = "TOKEN_INVALID"
export const OFFICE_ERROR_ROUTE_NOT_ALLOWED = "ROUTE_NOT_ALLOWED"
export const OFFICE_ERROR_FIELD_NOT_ALLOWED = "FIELD_NOT_ALLOWED"
export const OFFICE_ERROR_BODY_TOO_LARGE = "BODY_TOO_LARGE"
export const OFFICE_ERROR_PAIR_RATE_LIMITED = "PAIR_RATE_LIMITED"
export const OFFICE_ERROR_STREAM_LIMIT = "STREAM_LIMIT"
export const OFFICE_ERROR_SWARM_UNAVAILABLE = "SWARM_UNAVAILABLE"
/** @internal test seam */
export const OFFICE_ERROR_PORT_IN_USE = "PORT_IN_USE"
const OFFICE_ERROR_CERT_UNTRUSTED = "CERT_UNTRUSTED"
const OFFICE_ERROR_CERT_MISSING = "CERT_MISSING"
/** @internal test seam */
export const OFFICE_ERROR_DATA_DIR_UNSAFE = "DATA_DIR_UNSAFE"
/** @internal test seam */
export const OFFICE_ERROR_BRIDGE_EXITED = "BRIDGE_EXITED"
/** @internal test seam */
export const OFFICE_ERROR_START_TIMEOUT = "START_TIMEOUT"

// Section 8.2: pane names
export const OFFICE_CONTEXT_SELECTION = "selection"
export const OFFICE_CONTEXT_WHOLE = "whole"
export const OFFICE_CONNECTION_STATES = [
  "loading",
  "unavailable",
  "unpaired",
  "pairing",
  "denied",
  "connected",
  "unsupported-host",
] as const
// Rev 4 (U12 Q3): any other providerID shows the external warning.
export const INTERNAL_PROVIDER_IDS = ["gsp-ai-tail"] as const

// Section 8.3: locales
export const OFFICE_LOCALES = ["en", "id"] as const

// Section 8.4: Excel write rules (C14 number rule, C12/C15 formula-leading guard)
export const EXCEL_NUMBER_PATTERN = /^-?\d+(\.\d+)?$/
// First characters that make a cell text: = + - @ tab space CR, and fullwidth = + - @.
// A leading - or + is text unless the whole cell matches EXCEL_NUMBER_PATTERN.
export const EXCEL_FORMULA_LEADING = ["=", "+", "-", "@", "\t", " ", "\r", "＝", "＋", "－", "＠"] as const
export const EXCEL_TEXT_NUMBER_FORMAT = "@"
