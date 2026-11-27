// Swarm 1.3.7 W3F-1 (C51, wave-3 checkpoint NEW-3): the FIDELITY check on a stored document with a keyed diagram.
// Since rows 84/85 (F3) a diagram block with compose's `keyEntries` prints its key as label + one entry per sample
// (HTML: "Keterangan" in CSS caps, no " · " between entries; DOCX: a mark glyph run before a glyph entry). The check
// now expects the stored `keyRow` entry by entry (src/mcp-host/verify/fidelity.ts `keyRowEntrySegments`), so the
// faithful sampled key passes, and a key entry that is really missing still fails TEXT_CHANGED.
// Material: the row 143a case 01 kit (Gambar 4.1, address 4.1.2), rendered in process; no browser, no store.
import { describe, expect, test } from "bun:test"
import { checkDocxFidelity, checkHtmlFidelity, fidelityExpectationFromSnapshot } from "../../src/mcp-host/verify/fidelity"
import { useStudioEnv } from "../ported/_env"
// 1.3.7 row 123 (C73): own the studio env so the file passes in any run order (STORAGE_ROOT_FORBIDDEN otherwise).
useStudioEnv()

const K = await import("../engine-rev-a/row143a/_kit")

const findingsOf = (c: { findings: Array<{ code: string; address: string | null; detail: string }> }) => c.findings.map((f) => `${f.code} ${f.address} ${f.detail}`)

/** Every object in the snapshot that carries a `keyEntries` list (the composed keyed diagram blocks). */
function keyedBlocks(node: unknown, out: Array<{ keyEntries: Array<{ label: string }>; keyRow?: unknown }> = []) {
  if (Array.isArray(node)) node.forEach((v) => keyedBlocks(v, out))
  if (!node || typeof node !== "object" || Array.isArray(node)) return out
  const o = node as Record<string, unknown>
  if (Array.isArray(o.keyEntries) && o.keyEntries.length > 0) out.push(o as { keyEntries: Array<{ label: string }> })
  Object.values(o).forEach((v) => keyedBlocks(v, out))
  return out
}

describe("W3F-1 FIDELITY on a keyed diagram (sampled key row)", () => {
  test("case 01 Gambar 4.1: the sampled key (label, samples, entries) is faithful in HTML and DOCX", async () => {
    const snap = K.compose(K.loadCase("case01.json"))
    const keyed = keyedBlocks(snap)
    expect(keyed.length).toBeGreaterThan(0)
    expect(keyed[0].keyEntries.map((e) => e.label)).toContain("control = catu daya")
    const html = await K.renderHtml(snap)
    expect(html.includes('data-key-entry="control"')).toBe(true)
    const exp = fidelityExpectationFromSnapshot(snap)
    expect(findingsOf(checkHtmlFidelity(html, exp))).toEqual([])
    expect(findingsOf(checkDocxFidelity(await K.renderDocx(snap), exp))).toEqual([])
  })

  test("a key entry really missing from the output still fails TEXT_CHANGED (HTML cut, and an entry the page does not draw)", async () => {
    const snap = K.compose(K.loadCase("case01.json"))
    const exp = fidelityExpectationFromSnapshot(snap)
    // (1) the printed HTML loses the "control" entry span (sample and label).
    const html = await K.renderHtml(snap)
    const cut = html.replace(/<span class="st-key-entry" data-key-entry="control"[\s\S]*?<\/span>/, "")
    expect(cut.length).toBeLessThan(html.length)
    const cutFindings = findingsOf(checkHtmlFidelity(cut, exp))
    expect(cutFindings.length).toBe(1)
    expect(cutFindings[0]).toStartWith("TEXT_CHANGED 4.1.2 ")
    expect(cutFindings[0]).toContain("control = catu daya")
    // (2) the page draws keyEntries without that entry while the stored keyRow still has it: both outputs fail.
    const lossy = structuredClone(snap)
    for (const b of keyedBlocks(lossy)) b.keyEntries = b.keyEntries.filter((e) => e.label !== "control = catu daya")
    const lossyHtml = await K.renderHtml(lossy)
    expect(lossyHtml.includes('data-key-entry="control"')).toBe(false)
    const htmlCheck = checkHtmlFidelity(lossyHtml, exp)
    const docxCheck = checkDocxFidelity(await K.renderDocx(lossy), exp)
    for (const c of [htmlCheck, docxCheck]) {
      expect(c.status).toBe("FAIL")
      expect(findingsOf(c).some((f) => f.startsWith("TEXT_CHANGED 4.1.2 ") && f.includes("control = catu daya"))).toBe(true)
    }
  })
})
