/**
 * Modul engine/lint/language (I37, 01_specs.md §8.2; S47): pemindai bahasa grup C.
 *
 * Kontrak: `lintLanguage(s, params)` mengembalikan LintIssue untuk ke-18 butir
 * C registri (`module: "language"`), setiap butir minimal satu isu:
 *  - 8 butir terimplementasi (D-34): PASS/FAIL (REPORT untuk C-INFO-OPENER),
 *    butir per blok boleh menghasilkan beberapa FAIL beralamat;
 *  - 10 butir ber-`notRunReason` (KT-13, G-07): NOT_RUN dengan alasan registri
 *    yang menyebut alat induk `lint_mutu.py`/`scan_ai_footprint.py`;
 *  - parameter ambang tidak sah, atau galat pemindai: NOT_RUN dengan sebabnya
 *    (tidak pernah PASS palsu, tidak melempar ke runner `engine/lint/scan`).
 * Tier dan gerbang `artifact.lint.enabled` ditangani runner (S44).
 *
 * Tokenisasi: lihat `tokenize.ts`; lapisan teks: lihat `prose.ts`.
 */
import type { LintIssue, NormDocSnapshot, ParamMap } from "../../../contract";
import { isLintImplemented, LINT_REGISTRY } from "../../../registry/lint";
import { buildContext, ID_ONLY_CHECKS, LANGUAGE_SCANNERS, type ScanContext } from "./checks";
import { ParamError } from "./params";
import { extractLayers } from "./prose";

export { LANGUAGE_SCANNERS } from "./checks";
export { countWords, splitSentences } from "./tokenize";

/** Entri registri milik modul ini (19, urutan registri). */
export const LANGUAGE_LINT_DEFS = LINT_REGISTRY.filter((d) => d.module === "language");

function errorDetail(e: unknown): string {
  if (e instanceof ParamError) return `${e.message}; pemeriksaan tidak dijalankan`;
  const msg = e instanceof Error ? e.message : String(e);
  return `galat pemindai engine/lint/language: ${msg}`;
}

/** Kata-kata NOT_RUN milik satu pemanggil (lint dokumen: bahasa Indonesia; `studio_text_check`: Inggris, tanpa teks galat). */
interface ScanNotRunText {
  noScanner: string;
  idOnly: string;
  error: (e: unknown) => string;
}

const LINT_NOT_RUN: ScanNotRunText = {
  noScanner: "pemindai belum terdaftar di engine/lint/language",
  idOnly: "meta.language EN; leksikon sapaan SG-L5-08 khusus bahasa Indonesia",
  error: errorDetail,
};

/** NOT_RUN jujur dengan notRunReason (KT-13). */
export function lintLanguage(s: NormDocSnapshot, params: ParamMap): LintIssue[] {
  const ids = LANGUAGE_LINT_DEFS.filter(isLintImplemented).map((def) => def.id);
  const scanned = new Map(scanLanguage(s, params, ids, LINT_NOT_RUN).map((issues, i) => [ids[i], issues]));
  return LANGUAGE_LINT_DEFS.flatMap((def) =>
    isLintImplemented(def) ? (scanned.get(def.id) ?? []) : [{ checkId: def.id, status: "NOT_RUN" as const, detail: def.notRunReason }],
  );
}

/**
 * Pemindai `ids` atas satu snapshot, satu konteks, dengan aturan NOT_RUN lint dokumen: pemindai tak terdaftar, butir
 * khusus ID pada teks EN, galat konteks atau galat pemindai. Tidak pernah melempar. Satu larik isu per id, urutan `ids`.
 * Dipakai `lintLanguage` dan alat teks bebas `studio_text_check` (Swarm 1.3.5 F-13), yang memberi kata-katanya sendiri.
 */
export function scanLanguage(s: NormDocSnapshot, params: ParamMap, ids: readonly string[], text: ScanNotRunText): LintIssue[][] {
  const language = s.doc?.meta?.language === "EN" ? "EN" : "ID";
  let ctx: ScanContext | undefined;
  let ctxError: unknown;
  try {
    ctx = buildContext(extractLayers(s), params, language, s);
  } catch (e) {
    ctxError = e;
  }
  return ids.map((id): LintIssue[] => {
    const scan = LANGUAGE_SCANNERS[id];
    if (!scan) return [{ checkId: id, status: "NOT_RUN", detail: text.noScanner }];
    if (language === "EN" && ID_ONLY_CHECKS.has(id)) return [{ checkId: id, status: "NOT_RUN", detail: text.idOnly }];
    if (!ctx) return [{ checkId: id, status: "NOT_RUN", detail: text.error(ctxError) }];
    try {
      return scan(ctx);
    } catch (e) {
      return [{ checkId: id, status: "NOT_RUN", detail: text.error(e) }];
    }
  });
}
