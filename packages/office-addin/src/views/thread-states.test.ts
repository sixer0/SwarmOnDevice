// 1.3.5 row 45: thread states and the agent action wiring of the pane shell, through the real
// App over the in-memory bridge (harness.tsx) with the memory twins as action sources.
// AC-F1325-1..2 (F-132-5 empty turn, Retry), AC-RT-3 / AC-SEC-20 (T-SEC-20 with the memory twin),
// AC-UI-3 (no agent preview), AC-UI-7 / AC-SEC-45 (text only), AC-UI-8 (read-only), AC-LEG-1
// (pane note), AC-SEC-40 (disclosure), plus the runner wiring (P9 echoes, Revert, click-to-select).
import { afterEach, describe, expect, test } from "bun:test"
import "./solid-test"
import type { Recorded, Route } from "../api/fake-bridge"
import { actionCancelled, actionRequested } from "../api/fake-bridge"
import { memoryExcelWorkbook, memoryWordEditActions } from "../host/memory"
import { OFFICE_SESSION_RULESET, OFFICE_SESSION_RULESET_LEGACY, OFFICE_SESSION_STORAGE_PREFIX } from "../constants"
import { dict as en } from "../i18n/en"
import { dict as id } from "../i18n/id"
import { docKey } from "../state/session"
import { memoryStore } from "../state/test-store"
import type { OfficeActionSources } from "../actions/runner"
import type { ActivityTarget } from "./activity"

const { mount, settle, frames } = await import("./harness")

type Mounted = Awaited<ReturnType<typeof mount>>
const open: Mounted[] = []
const track = async (...args: Parameters<typeof mount>) => {
  const pane = await mount(...args)
  open.push(pane)
  return pane
}
afterEach(() => open.splice(0).forEach((pane) => pane.unmount()))

const SES = "ses_new"
const URL_ = "/Users/test/Doc.docx"
const connected = { token: true, acknowledged: true }
const rid = (n: number) => "ofa_" + String(n).padStart(26, "0")
const prompts = (pane: Mounted) => pane.bridge.requests.filter((r) => r.path.endsWith("/prompt_async"))
const lastPart = (entry: Recorded) => {
  const parts = (entry.body as { parts: { text: string }[] }).parts
  return parts.at(-1)?.text
}

async function until(condition: () => boolean, label: string) {
  for (let i = 0; i < 400; i++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`timed out waiting for ${label}`)
}

async function send(pane: Mounted, draft: string, first = true) {
  pane.controller.setDraft(draft)
  const sent = pane.controller.send()
  if (first) {
    await pane.bridge.streamOpened
    pane.bridge.push(frames.connected)
  }
  await sent
  await settle()
}

function request(n: number, action: string, args: Record<string, unknown>) {
  return actionRequested({ sessionID: SES, requestID: rid(n), callID: `call_${n}`, action, args, deadline: Date.now() + 30_000 })
}

const wordDoc = () =>
  memoryWordEditActions({
    paragraphs: [
      { text: "Growth was 5 percent.", style: "Normal", level: null, tableLevel: 0 },
      { text: "Closing words.", style: "Normal", level: null, tableLevel: 0 },
    ],
  })

const wordSources = (twin: ReturnType<typeof wordDoc>) => (): OfficeActionSources => ({ host: "Word", read: twin, write: twin })

// The F-132-5 turn of 02c §2: step-start, reasoning (100 chars), step-finish stop, no text part.
function reasoningOnly(pane: Mounted, id = "msg_r") {
  pane.bridge.push(frames.message(SES, `${id}_u`, "user"))
  pane.bridge.push(frames.part(SES, `${id}_u`, `${id}_pu`, "text"))
  pane.bridge.push(frames.delta(SES, `${id}_u`, `${id}_pu`, "echo"))
  pane.bridge.push(frames.message(SES, id, "assistant", { providerID: "gsp-ai-tail", modelID: "thinker" }))
  pane.bridge.push(frames.part(SES, id, `${id}_s`, "step-start"))
  pane.bridge.push(frames.part(SES, id, `${id}_r`, "reasoning"))
  pane.bridge.push(frames.delta(SES, id, `${id}_r`, "r".repeat(100)))
  pane.bridge.push(frames.part(SES, id, `${id}_f`, "step-finish"))
  pane.bridge.push(frames.message(SES, id, "assistant", { time: { created: 1, completed: 2 } }))
  pane.bridge.push(frames.idle(SES))
}

function textReply(pane: Mounted, text: string, id = "msg_t") {
  pane.bridge.push(frames.message(SES, id, "assistant", { providerID: "gsp-ai-tail", modelID: "thinker" }))
  pane.bridge.push(frames.part(SES, id, `${id}_pt`, "text"))
  pane.bridge.push(frames.delta(SES, id, `${id}_pt`, text))
  pane.bridge.push(frames.idle(SES))
}

describe("row 45 F-132-5: a turn without assistant text (AC-F1325-1, AC-F1325-2)", () => {
  test("K18 and Retry instead of an empty bubble; the activity log still lists the actions; Retry resends the instruction", async () => {
    const twin = wordDoc()
    const pane = await track({ ...connected, actions: wordSources(twin) })
    await send(pane, "Fix the growth figure")
    pane.bridge.push(request(1, "office_word_read", { from: 0, to: 1 }))
    await until(() => pane.bridge.actionPosts().length === 1, "read posted")
    reasoningOnly(pane)
    await settle()

    expect(pane.qa("[data-part=reply]")).toHaveLength(0)
    expect(pane.q("[data-part=empty-reply]")?.textContent).toContain("The model returned no answer.")
    expect(pane.qa("[data-part=activity-line]").map((el) => el.getAttribute("data-kind"))).toEqual(["read"])
    expect(pane.q("[data-part=activity-label]")?.textContent).toBe("Actions in this turn")

    const retry = pane.q<HTMLButtonElement>("[data-control=retry-turn]")
    expect(retry?.textContent).toBe("Retry")
    retry!.click()
    await settle()
    const sent = prompts(pane)
    expect(sent).toHaveLength(2)
    expect(lastPart(sent[1]!)).toBe(lastPart(sent[0]!))
    expect(lastPart(sent[1]!)).toBe("Fix the growth figure")
    // The draft is not touched by Retry; the old notice stays without its button.
    expect(pane.controller.draft()).toBe("")
    textReply(pane, "Done. Changed: paragraph 1 — 7 percent.")
    await settle()
    expect(pane.qa("[data-part=empty-reply]")).toHaveLength(1)
    expect(pane.qa("[data-control=retry-turn]")).toHaveLength(0)
    expect(pane.qa("[data-part=reply]")).toHaveLength(1)
  })

  test("a turn whose closing text arrives shows no K18; tool-step messages without text are not bubbles", async () => {
    const pane = await track({ ...connected, actions: wordSources(wordDoc()) })
    await send(pane, "Q")
    pane.bridge.push(frames.message(SES, "msg_step", "assistant", {}))
    pane.bridge.push(frames.part(SES, "msg_step", "msg_step_tool", "tool"))
    textReply(pane, "Answer")
    await settle()
    expect(pane.qa("[data-part=reply]")).toHaveLength(1)
    expect(pane.q("[data-part=empty-reply]")).toBeNull()
  })

  test("a restored turn answered only by messages without text shows K18 without Retry", async () => {
    const storage = memoryStore()
    storage.setItem(OFFICE_SESSION_STORAGE_PREFIX + (await docKey(URL_)), "ses_h")
    const turns = [
      { info: { id: "u1", role: "user", sessionID: "ses_h" }, parts: [{ type: "text", text: "Earlier question" }] },
      { info: { id: "a1", role: "assistant", sessionID: "ses_h" }, parts: [{ type: "reasoning", text: "x" }] },
      { info: { id: "u2", role: "user", sessionID: "ses_h" }, parts: [{ type: "text", text: "Second" }] },
      { info: { id: "a2", role: "assistant", sessionID: "ses_h" }, parts: [{ type: "text", text: "Fine" }] },
    ]
    const handler = (r: Recorded): Route | undefined => {
      if (r.method === "GET" && r.path === "/swarm/session/ses_h/message") return { status: 200, body: turns }
      return undefined
    }
    const pane = await track({ ...connected, storage, bridge: { handler } })
    expect(pane.qa("[data-part=user-turn]")).toHaveLength(2)
    expect(pane.qa("[data-part=empty-reply]")).toHaveLength(1)
    expect(pane.qa("[data-control=retry-turn]")).toHaveLength(0)
    expect(pane.qa("[data-part=reply]").map((el) => el.querySelector("[data-part=reply-text]")?.textContent)).toEqual(["Fine"])
  })
})

// 1.3.5 BK-E (05c §5 row E; spec 04 §3.1 U18 O-7). C25a: a completed reply whose text parts are
// all blank is "no answer" (K18 + Retry), not an empty bubble. C25b: a restored session lists the
// activity of its Office tool parts, read-only (no snapshotID, so no Revert).
describe("BK-E C25a: a completed reply with only a blank text part", () => {
  test("live: K18 and Retry, no empty bubble", async () => {
    const pane = await track({ ...connected, actions: wordSources(wordDoc()) })
    await send(pane, "Fix the figure")
    pane.bridge.push(frames.message(SES, "msg_e", "assistant", { providerID: "gsp-ai-tail", modelID: "thinker" }))
    pane.bridge.push(frames.part(SES, "msg_e", "msg_e_pt", "text"))
    pane.bridge.push(frames.message(SES, "msg_e", "assistant", { time: { created: 1, completed: 2 } }))
    pane.bridge.push(frames.idle(SES))
    await settle()
    expect(pane.qa("[data-part=reply]")).toHaveLength(0)
    expect(pane.q("[data-part=empty-reply]")?.textContent).toContain("The model returned no answer.")
    expect(pane.q("[data-control=retry-turn]")?.textContent).toBe("Retry")
  })

  test("restored: K18 without Retry, no empty bubble", async () => {
    const storage = memoryStore()
    storage.setItem(OFFICE_SESSION_STORAGE_PREFIX + (await docKey(URL_)), "ses_b")
    const turns = [
      { info: { id: "u1", role: "user", sessionID: "ses_b" }, parts: [{ type: "text", text: "Question" }] },
      { info: { id: "a1", role: "assistant", sessionID: "ses_b" }, parts: [{ type: "text", text: "" }] },
    ]
    const handler = (r: Recorded): Route | undefined =>
      r.method === "GET" && r.path === "/swarm/session/ses_b/message" ? { status: 200, body: turns } : undefined
    const pane = await track({ ...connected, storage, bridge: { handler } })
    expect(pane.qa("[data-part=user-turn]")).toHaveLength(1)
    expect(pane.qa("[data-part=reply]")).toHaveLength(0)
    expect(pane.qa("[data-part=empty-reply]")).toHaveLength(1)
    expect(pane.qa("[data-control=retry-turn]")).toHaveLength(0)
  })
})

describe("BK-E C25b: activity restored read-only after a reload (U18 O-7)", () => {
  const toolPart = (callID: string, tool: string, status: string, input: Record<string, unknown>, metadata?: Record<string, unknown>) => ({
    id: `prt_${callID}`,
    type: "tool",
    callID,
    tool,
    state: { status, input, ...(metadata ? { metadata, output: "x", title: tool } : {}) },
  })

  async function restoredExcel(parts: unknown[], select?: (target: ActivityTarget) => unknown) {
    const storage = memoryStore()
    storage.setItem(OFFICE_SESSION_STORAGE_PREFIX + (await docKey(URL_)), "ses_x")
    const turns = [
      { info: { id: "u1", role: "user", sessionID: "ses_x" }, parts: [{ type: "text", text: "Put 42 in B2" }] },
      { info: { id: "a1", role: "assistant", sessionID: "ses_x" }, parts },
      { info: { id: "a2", role: "assistant", sessionID: "ses_x" }, parts: [{ type: "text", text: "Wrote Sheet1!B2" }] },
    ]
    const handler = (r: Recorded): Route | undefined =>
      r.method === "GET" && r.path === "/swarm/session/ses_x/message" ? { status: 200, body: turns } : undefined
    const book = memoryExcelWorkbook({ sheets: [{ name: "Sheet1", cells: { B2: { value: 42 } } }] })
    return track({ ...connected, host: "Excel", storage, bridge: { handler }, actions: () => ({ host: "Excel", excel: book }), select })
  }

  test("one office_excel_write_values part gives one line, no Revert; a click selects the location", async () => {
    const selected: ActivityTarget[] = []
    const pane = await restoredExcel(
      [toolPart("call_1", "office_excel_write_values", "completed", { sheet: "Sheet1", address: "B2", values: [[42]] }, { truncated: false, ok: true })],
      (target) => void selected.push(target),
    )
    const lines = pane.qa("[data-part=activity-line]")
    expect(lines.map((el) => el.getAttribute("data-kind"))).toEqual(["excelWritten"])
    expect(lines[0]!.textContent).toContain("Wrote Sheet1!B2")
    expect(pane.qa("[data-control=activity-revert]")).toHaveLength(0)
    expect(pane.qa("[data-part=reply]")).toHaveLength(1)
    // The log sits under the user turn, before the reply (as in a live turn).
    const order = pane.qa("[data-part=user-turn], [data-part=activity-line], [data-part=reply]").map((el) => el.getAttribute("data-part"))
    expect(order).toEqual(["user-turn", "activity-line", "reply"])
    pane.q<HTMLButtonElement>("[data-part=activity-select]")!.click()
    await settle()
    expect(selected).toEqual([{ host: "Excel", sheet: "Sheet1", address: "B2" }])
  })

  test("a refused part shows K12 with its code; non-Office and unfinished parts are not listed", async () => {
    const pane = await restoredExcel([
      toolPart("call_0", "read", "completed", { filePath: "/x" }, { truncated: false }),
      toolPart("call_1", "office_excel_read", "running", { sheet: "Sheet1", address: "A1" }),
      toolPart(
        "call_2",
        "office_excel_write_values",
        "completed",
        { sheet: "Sheet1", address: "C3", values: [[1]] },
        { truncated: false, ok: false, code: "OFFICE_WOULD_OVERWRITE_FORMULA" },
      ),
      toolPart("call_3", "office_read_outline", "completed", {}, { truncated: false, ok: true }),
    ])
    const lines = pane.qa("[data-part=activity-line]")
    expect(lines.map((el) => el.getAttribute("data-kind"))).toEqual(["refused", "read"])
    expect(lines[0]!.textContent).toContain(en["office.reason.wouldOverwriteFormula"])
    expect(pane.qa("[data-control=activity-revert]")).toHaveLength(0)
  })
})

describe("row 45 runner wiring in the pane shell", () => {
  test("an agent Word write runs on the twin, P9 echoes requestID/callID/action, no preview is opened (AC-UI-3)", async () => {
    const twin = wordDoc()
    const pane = await track({ ...connected, actions: wordSources(twin) })
    await send(pane, "Change 5 to 7")
    pane.bridge.push(request(1, "office_word_replace", { paragraph: 0, find: "5 percent", replace: "7 percent" }))
    await until(() => pane.bridge.actionPosts().length === 1, "write posted")
    await settle()
    // The document changed before session.idle.
    expect(twin.doc.paragraphs[0]!.text).toBe("Growth was 7 percent.")
    const post = pane.bridge.actionPosts()[0]!
    expect(post.path).toBe(`/swarm/session/${SES}/office/action/${rid(1)}`)
    expect(post.body).toMatchObject({ result: { ok: true, verified: true, requestID: rid(1), callID: "call_1", action: "office_word_replace" } })
    expect(Object.keys(post.body as object)).toEqual(["result"])
    expect(pane.controller.preview()).toBeUndefined()
    expect(pane.q("[data-slot=preview]")).toBeNull()
    const shown = pane.container.textContent ?? ""
    expect(shown).not.toContain("Write to document")
    expect(shown).not.toContain("Preview:")
    expect(pane.q("[data-part=activity-line]")?.getAttribute("data-kind")).toBe("wordEdited")
    textReply(pane, "Changed: paragraph 1")
    await settle()
    expect(pane.q("[data-slot=preview]")).toBeNull()
  })

  test("an action frame of another session is ignored (SEC-19 bind on the shown session)", async () => {
    const twin = wordDoc()
    const pane = await track({ ...connected, actions: wordSources(twin) })
    await send(pane, "Q")
    pane.bridge.push(
      actionRequested({ sessionID: "ses_other", requestID: rid(9), callID: "c", action: "office_word_read", args: { from: 0, to: 0 }, deadline: Date.now() + 30_000 }),
    )
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(pane.bridge.actionPosts()).toHaveLength(0)
  })

  test("a click on an activity line selects its location", async () => {
    const selected: ActivityTarget[] = []
    const pane = await track({ ...connected, actions: wordSources(wordDoc()), select: (target) => void selected.push(target) })
    await send(pane, "Q")
    pane.bridge.push(request(1, "office_word_replace", { paragraph: 1, find: "Closing", replace: "Final" }))
    await until(() => pane.qa("[data-part=activity-select]").length === 1, "activity line")
    pane.q<HTMLButtonElement>("[data-part=activity-select]")!.click()
    await settle()
    expect(selected).toEqual([{ host: "Word", paragraph: 1 }])
  })

  test("Excel: an agent write shows Revert; Revert restores the twin cell through the runner snapshot", async () => {
    const book = memoryExcelWorkbook({ sheets: [{ name: "Sheet1", cells: { B2: { value: 5 } } }] })
    const pane = await track({ ...connected, host: "Excel", actions: () => ({ host: "Excel", excel: book }) })
    await send(pane, "Put 42 in B2")
    pane.bridge.push(request(1, "office_excel_write_values", { sheet: "Sheet1", address: "B2", values: [[42]] }))
    await until(() => pane.qa("[data-control=activity-revert]").length === 1, "revert button")
    expect(book.book.sheets[0]!.cells.B2).toMatchObject({ value: 42 })
    textReply(pane, "Wrote Sheet1!B2")
    await settle()
    pane.q<HTMLButtonElement>("[data-control=activity-revert]")!.click()
    await until(() => pane.q("[data-part=activity-revert-outcome]") !== null, "revert outcome")
    expect(pane.q("[data-part=activity-revert-outcome]")?.textContent).toBe("Reverted Sheet1!B2")
    expect(book.book.sheets[0]!.cells.B2).toMatchObject({ value: 5 })
  })
})

describe("row 45 T-SEC-20 / AC-RT-3 with the memory twin", () => {
  test("Stop during a running write: posted, 410, K13; a queued write cancelled never runs (K14)", async () => {
    const twin = wordDoc()
    const gate = Promise.withResolvers<void>()
    const ran: string[] = []
    const gated: OfficeActionSources = {
      host: "Word",
      read: twin,
      write: {
        replace: async (args) => {
          ran.push("replace")
          await gate.promise
          return twin.replace(args)
        },
        insertParagraph: async (args) => {
          ran.push("insert")
          return twin.insertParagraph(args)
        },
        delete: (args) => twin.delete(args),
      },
    }
    const handler = (r: Recorded): Route | undefined =>
      r.path.endsWith(rid(1)) ? { status: 410, body: { error: "OFFICE_REQUEST_CLOSED" } } : undefined
    const pane = await track({ ...connected, actions: () => gated, bridge: { handler } })
    await send(pane, "Edit it")
    pane.bridge.push(request(1, "office_word_replace", { paragraph: 0, find: "5 percent", replace: "7 percent" }))
    pane.bridge.push(request(2, "office_word_insert_paragraph", { after: 1, text: "Never." }))
    await until(() => ran.length === 1, "write running")
    // Stop: the sidecar cancels both (reason aborted).
    pane.bridge.push(actionCancelled({ sessionID: SES, requestID: rid(1), reason: "aborted" }))
    pane.bridge.push(actionCancelled({ sessionID: SES, requestID: rid(2), reason: "aborted" }))
    await new Promise((resolve) => setTimeout(resolve, 30))
    gate.resolve()
    await until(() => pane.qa("[data-part=activity-line]").length === 2, "two activity lines")
    await settle()
    expect(ran).toEqual(["replace"])
    expect(twin.doc.paragraphs.map((p) => p.text)).toEqual(["Growth was 7 percent.", "Closing words."])
    expect(pane.bridge.actionPosts().map((r) => r.path.split("/").at(-1))).toEqual([rid(1)])
    // Lines follow arrival: the queued request's K14 comes before the running write's late result.
    const lines = Object.fromEntries(
      pane.qa("[data-part=activity-line]").map((el) => [el.getAttribute("data-kind"), el.textContent ?? ""]),
    )
    expect(Object.keys(lines).sort()).toEqual(["appliedAfterStop", "cancelled"])
    expect(lines.appliedAfterStop).toContain("Applied after Stop: paragraph 1")
    expect(lines.cancelled).toContain("Cancelled before it ran: paragraph 3")
  })
})

describe("row 45 AC-UI-8 read-only document", () => {
  test("the banner shows, an agent write is refused with K25 and no write is attempted", async () => {
    const twin = wordDoc()
    const calls: string[] = []
    const spy: OfficeActionSources = {
      host: "Word",
      read: twin,
      write: {
        replace: (args) => (calls.push("replace"), twin.replace(args)),
        insertParagraph: (args) => (calls.push("insert"), twin.insertParagraph(args)),
        delete: (args) => (calls.push("delete"), twin.delete(args)),
      },
    }
    const pane = await track({ ...connected, readOnly: true, actions: () => spy })
    expect(pane.q("[data-part=read-only]")?.textContent).toBe(en["office.doc.readOnly"])
    await send(pane, "Edit it")
    pane.bridge.push(request(1, "office_word_replace", { paragraph: 0, find: "5 percent", replace: "7 percent" }))
    await until(() => pane.bridge.actionPosts().length === 1, "refusal posted")
    await settle()
    expect(calls).toEqual([])
    expect(twin.doc.paragraphs[0]!.text).toBe("Growth was 5 percent.")
    expect(pane.bridge.actionPosts()[0]!.body).toMatchObject({
      result: { ok: false, code: "OFFICE_DOCUMENT_READ_ONLY", verified: false, requestID: rid(1) },
    })
    expect(pane.q("[data-part=activity-line]")?.textContent).toContain("Not done: the document is read-only")
  })
})

describe("row 45 AC-LEG-1 pane note (T-SEC-41 pane part)", () => {
  async function restore(permission: unknown) {
    const storage = memoryStore()
    storage.setItem(OFFICE_SESSION_STORAGE_PREFIX + (await docKey(URL_)), "ses_l")
    const handler = (r: Recorded): Route | undefined => {
      if (r.method === "GET" && r.path === "/swarm/session/ses_l")
        return {
          status: 200,
          body: { id: "ses_l", title: "Old", time: { created: 1, updated: 1 }, metadata: { "swarm.origin": "office-addin" }, permission },
        }
      return undefined
    }
    return track({ ...connected, storage, bridge: { handler } })
  }

  test("a session with the 1.3.4 ruleset shows K19; a 1.3.5 session does not; New chat clears it", async () => {
    const legacy = await restore(OFFICE_SESSION_RULESET_LEGACY)
    expect(legacy.q("[data-part=legacy]")?.textContent).toBe(en["office.session.legacy"])
    legacy.controller.newChat()
    await settle()
    expect(legacy.q("[data-part=legacy]")).toBeNull()
    const current = await restore(OFFICE_SESSION_RULESET)
    expect(current.q("[data-part=legacy]")).toBeNull()
  })
})

describe("row 45 AC-UI-7 / T-SEC-45 reply text cannot load anything", () => {
  test("markdown image and an img tag render as text; no element is created from reply text", async () => {
    const pane = await track(connected)
    await send(pane, "Q")
    const hostile = "See ![x](http://x) and <img src=http://x> <a href=http://x>y</a>"
    textReply(pane, hostile)
    await settle()
    expect(pane.q("[data-part=reply-text]")?.textContent).toBe(hostile)
    expect(pane.container.querySelectorAll("img, a, iframe, object, embed")).toHaveLength(0)
  })
})

describe("row 45 T-SEC-40 disclosure", () => {
  test("Send is blocked until the disclosure is acknowledged; en and id bodies carry the pinned phrases", async () => {
    const pane = await track({ token: true })
    pane.controller.setDraft("Hello")
    await settle()
    expect(pane.q("[data-part=disclosure]")).not.toBeNull()
    expect(pane.controller.canSend()).toBe(false)
    pane.q<HTMLButtonElement>("[data-control=send]")?.click()
    await settle()
    expect(prompts(pane)).toHaveLength(0)
    pane.q<HTMLButtonElement>("[data-control=disclosure-ack]")!.click()
    await settle()
    expect(pane.controller.canSend()).toBe(true)
    expect(en["office.disclosure.body"]).toContain("reads the open document")
    expect(id["office.disclosure.body"]).toContain("membaca dokumen yang terbuka")
  })
})
