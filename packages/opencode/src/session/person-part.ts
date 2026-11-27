// 1.3.8 row 86a (H138-11 R-08 and D-SEC-3; spec SEC 5.1-5.3): which text parts are the person's own words, and the
// route sanitiser that keeps callers from writing the marks that decide it.
//
// The prompt routes (`prompt`, `prompt_async`, `command`) are open to any holder of the server password, which an
// agent's shell can read. So a part's metadata from a route body is cleaned before the message is stored: the
// server-only keys (`McpCatalog.SERVER_PART_META`) are deleted, an app-origin value outside `APP_ORIGINS` is deleted,
// and the typed mark is written only when the request carried this launch's desktop nonce. In-process writers (late
// answers, task briefs, nudges, compaction) never pass through here, so they are never typed. Nothing is refused and
// nothing is logged.

import type { SessionV1 } from "@opencode-ai/core/v1/session"
import { McpCatalog } from "@/mcp/catalog"
import { DesktopNonce } from "@/server/desktop-nonce"

type Metadata = Record<string, unknown> | undefined

/** Whether the part's metadata carries an app-origin value from the closed list (SEC 5.1). */
const appMade = (metadata: Metadata) => {
  const origin = metadata?.[McpCatalog.APP_ORIGIN_META]
  return typeof origin === "string" && McpCatalog.APP_ORIGINS.includes(origin)
}

/**
 * Whether a part is the person's own words (SEC 5.2): a text part that is not synthetic, not ignored, not a late answer,
 * not a command template and not app-made. With `requireTyped` (the quote proof) it must also carry the typed mark
 * that only the prompt routes write. Turn facts read it without `requireTyped` (descriptive only).
 */
export function personPart(part: SessionV1.Part, options: { requireTyped: boolean }): part is SessionV1.TextPart {
  if (part.type !== "text" || part.synthetic === true || part.ignored === true) return false
  const metadata = part.metadata
  if (metadata?.lateAnswer || metadata?.command !== undefined || appMade(metadata)) return false
  return !options.requireTyped || metadata?.[McpCatalog.PERSON_TYPED_META] === true
}

/**
 * The route-body parts with caller-set trust marks removed and, when `headers` carry this launch's desktop nonce, the
 * typed mark set on each text part that is not synthetic, not ignored and not app-made (SEC 5.2 steps 1-4).
 */
export function sanitizeRouteParts<P extends { readonly type: string }>(
  parts: readonly P[],
  headers: Readonly<Record<string, string | undefined>>,
): P[] {
  const typed = DesktopNonce.matches(headers[DesktopNonce.HEADER])
  return parts.map((part) => {
    if (part.type !== "text") return part
    const { metadata: given, ...rest } = part as P & { metadata?: Metadata; synthetic?: boolean; ignored?: boolean }
    const metadata: Record<string, unknown> = { ...given }
    for (const key of McpCatalog.SERVER_PART_META) delete metadata[key]
    if (!appMade(metadata)) delete metadata[McpCatalog.APP_ORIGIN_META]
    if (typed && rest.synthetic !== true && rest.ignored !== true && !appMade(metadata))
      metadata[McpCatalog.PERSON_TYPED_META] = true
    return (Object.keys(metadata).length > 0 ? { ...rest, metadata } : rest) as unknown as P
  })
}

export * as PersonPart from "./person-part"
