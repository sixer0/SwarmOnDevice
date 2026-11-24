// Swarm 1.3.7 group G row G-2b: the normaliser and the duplicate-meaning guard (spec G 3.3 steps 1-5; register
// revision 2 section 5 rows 25, 27, 28; delta abbreviation 5; decisions U12, U14, C95).
// Owner rule (U12): names follow meaning; no two names for one meaning. Sources are Indonesian or mixed, so the cases
// below use "Harga Satuan", "unit_cost", "Price" side by side.
import { describe, expect, test } from "bun:test"
import { DataToolError } from "../../src/data-store/codes.ts"
import { DISTINCT_REASON_MIN, GUARD_CANDIDATES_MAX } from "../../src/data-store/constants.ts"
import {
  type GuardConcept,
  guardConcept,
  guardConcepts,
  normaliseTokens,
  unitsCompatible,
} from "../../src/data-store/concept-guard.ts"

const NONE: ReadonlyMap<string, string> = new Map()

function refusal(fn: () => unknown): DataToolError {
  try {
    fn()
  } catch (e) {
    if (e instanceof DataToolError) return e
    throw e
  }
  throw new Error("expected a DataToolError, nothing was thrown")
}

const VENDOR_NAME: GuardConcept = {
  id: "vendor.name",
  term: "Nama Vendor",
  type: "text",
  description: "Nama resmi perusahaan vendor sesuai akta pendirian.",
  synonyms: ["supplier name", "nama perusahaan"],
}

const UNIT_PRICE: GuardConcept = {
  id: "product.unit_price",
  term: "Harga Satuan",
  type: "money",
  unit: "IDR",
  description: "Harga satu unit produk sebelum pajak, menurut penawaran vendor.",
  synonyms: ["Unit Cost", "Price"],
}

const REASON = "Nama pemasok di surat jalan bisa berbeda dari nama resmi vendor di akta."

// ---- Step 1: normaliser ----

describe("normaliser (spec 3.3 step 1)", () => {
  test("lower case, accents folded, split on _ and case", () => {
    expect(normaliseTokens("unit_price", NONE)).toEqual(["unit", "price"])
    expect(normaliseTokens("UnitPrice", NONE)).toEqual(["unit", "price"])
    expect(normaliseTokens("HARGA SATUAN", NONE)).toEqual(["harga", "satuan"])
    expect(normaliseTokens("HargaSatuan", NONE)).toEqual(["harga", "satuan"])
    expect(normaliseTokens("Harga Satúan", NONE)).toEqual(["harga", "satuan"])
    expect(normaliseTokens("CCTVZone", NONE)).toEqual(["closed", "circuit", "television", "zone"])
    expect(normaliseTokens("  harga-satuan / unit ", NONE)).toEqual(["harga", "satuan", "unit"])
  })

  test("English singular: -ies -> y, -es after s/x/z/ch/sh, -s; status, analysis kept", () => {
    expect(normaliseTokens("unit_prices", NONE)).toEqual(["unit", "price"])
    expect(normaliseTokens("quantities", NONE)).toEqual(["quantity"])
    expect(normaliseTokens("boxes", NONE)).toEqual(["box"])
    expect(normaliseTokens("addresses", NONE)).toEqual(["address"])
    expect(normaliseTokens("batches", NONE)).toEqual(["batch"])
    expect(normaliseTokens("statuses", NONE)).toEqual(["status"])
    expect(normaliseTokens("status", NONE)).toEqual(["status"])
    expect(normaliseTokens("analysis", NONE)).toEqual(["analysis"])
    expect(normaliseTokens("address", NONE)).toEqual(["address"])
    expect(normaliseTokens("pieces", NONE)).toEqual(["piece"])
  })

  test("abbreviation expansion: release list (incl. C95 domain terms), project list, compiled list", () => {
    expect(normaliseTokens("unit_qty", NONE)).toEqual(normaliseTokens("unit_quantity", NONE))
    expect(normaliseTokens("invoice_no", NONE)).toEqual(normaliseTokens("invoice_number", NONE))
    expect(normaliseTokens("boq_item", NONE)).toEqual(["bill", "quantity", "item"])
    expect(normaliseTokens("discount_pct", NONE)).toEqual(normaliseTokens("discount_percent", NONE))
    // delta abbreviation 5: after a project adds nm, supplier_nm and supplier_name normalise alike
    const project = new Map([["nm", "name"]])
    expect(normaliseTokens("supplier_nm", project)).toEqual(normaliseTokens("supplier_name", NONE))
    // free-text synonyms from sources: compiled short forms are expanded too
    expect(normaliseTokens("Total Amt", NONE)).toEqual(["total", "amount"])
  })

  test("stop words dropped, English and Indonesian", () => {
    expect(normaliseTokens("Harga per Satuan", NONE)).toEqual(["harga", "satuan"])
    expect(normaliseTokens("price per unit", NONE)).toEqual(["price", "unit"])
    expect(normaliseTokens("date of the order", NONE)).toEqual(["date", "order"])
    expect(normaliseTokens("nama dari vendor yang terdaftar", NONE)).toEqual(["nama", "vendor", "terdaftar"])
    // naming conventions are meaning, not stop words
    expect(normaliseTokens("is_certified", NONE)).toEqual(["is", "certified"])
    expect(normaliseTokens("created_at", NONE)).not.toEqual(normaliseTokens("created_on", NONE))
  })

  test("units are never part of a name: unit tokens dropped from source headers", () => {
    expect(normaliseTokens("Harga Satuan (Rp)", NONE)).toEqual(["harga", "satuan"])
    expect(normaliseTokens("Berat (kg)", NONE)).toEqual(["berat"])
    // a text made only of stop words or units keeps its tokens rather than becoming empty
    expect(normaliseTokens("Rp", NONE)).toEqual(["rp"])
    expect(normaliseTokens("per", NONE)).toEqual(["per"])
    expect(normaliseTokens("", NONE)).toEqual([])
  })
})

// ---- Acceptance 2 ----

describe("acceptance 2: vendor.supplier_name after vendor.name with synonym 'supplier name'", () => {
  const candidate = {
    id: "vendor.supplier_name",
    term: "Nama Pemasok",
    type: "text",
    description: "Nama pemasok sebagaimana tertulis pada dokumen pengiriman barang.",
  }

  test("refused DATA_CONCEPT_DUPLICATE with vendor.name as the candidate", () => {
    const e = refusal(() => guardConcept(candidate, [VENDOR_NAME], NONE))
    expect(e.code).toBe("DATA_CONCEPT_DUPLICATE")
    const cands = e.details.candidates as Array<Record<string, unknown>>
    expect(cands.map((c) => c.id)).toEqual(["vendor.name"])
    expect(cands[0]).toMatchObject({ id: "vendor.name", term: "Nama Vendor", unit: null, match: "synonym" })
    expect(cands[0]!.description).toBe(VENDOR_NAME.description)
    expect(e.details.overridable).toBe(true)
    expect(e.message).toContain("vendor.name")
    expect(e.message).toContain("distinctFrom")
  })

  test("accepted with distinctFrom and a reason; the reason is returned for meta_concept_distinction", () => {
    const out = guardConcept({ ...candidate, distinctFrom: [{ concept: "vendor.name", reason: REASON }] }, [VENDOR_NAME], NONE)
    expect(out.id).toBe("vendor.supplier_name")
    expect(out.overridden).toEqual(["vendor.name"])
    expect(out.distinctions).toEqual([{ concept: "vendor.name", reason: REASON }])
  })

  test(`a reason under ${DISTINCT_REASON_MIN} characters does not cover the candidate`, () => {
    const e = refusal(() =>
      guardConcept({ ...candidate, distinctFrom: [{ concept: "vendor.name", reason: "beda makna" }] }, [VENDOR_NAME], NONE),
    )
    expect(e.code).toBe("DATA_CONCEPT_DUPLICATE")
    expect(e.details.uncovered).toEqual(["vendor.name"])
  })

  test("distinctFrom naming another concept does not cover vendor.name", () => {
    const other: GuardConcept = { id: "vendor.city", term: "Kota", type: "text", description: "Kota tempat kantor pusat vendor berada." }
    const e = refusal(() =>
      guardConcept({ ...candidate, distinctFrom: [{ concept: "vendor.city", reason: REASON }] }, [VENDOR_NAME, other], NONE),
    )
    expect(e.code).toBe("DATA_CONCEPT_DUPLICATE")
  })

  test("distinctFrom naming a concept the entity does not have is refused DATA_CONCEPT_UNKNOWN", () => {
    const e = refusal(() =>
      guardConcept(
        { ...candidate, distinctFrom: [{ concept: "vendor.name", reason: REASON }, { concept: "vendor.nickname", reason: REASON }] },
        [VENDOR_NAME],
        NONE,
      ),
    )
    expect(e.code).toBe("DATA_CONCEPT_UNKNOWN")
    expect(e.details.concept).toBe("vendor.nickname")
  })
})

// ---- Step 2: exact ----

describe("step 2 exact: strict on true duplicates", () => {
  test("same normalised attribute (plural, abbreviation) is refused and distinctFrom cannot override it", () => {
    for (const [existingId, newId] of [
      ["product.unit_price", "product.unit_prices"],
      ["invoice.invoice_number", "invoice.invoice_no"],
      ["product.quantity", "product.qty"],
    ] as const) {
      const existing: GuardConcept = { id: existingId, term: "Istilah Lama", type: "text", description: "Deskripsi konsep yang sudah terdaftar lebih dulu." }
      const e = refusal(() =>
        guardConcept(
          {
            id: newId,
            term: "Istilah Baru",
            type: "text",
            description: "Deskripsi lain untuk konsep baru ini.",
            distinctFrom: [{ concept: existingId, reason: REASON }],
          },
          [existing],
          NONE,
        ),
      )
      expect(e.code).toBe("DATA_CONCEPT_DUPLICATE")
      expect(e.details.overridable).toBe(false)
      expect((e.details.candidates as Array<{ id: string; match: string }>)[0]).toMatchObject({ id: existingId, match: "attribute" })
      expect(e.message).toContain("cannot")
    }
  })

  test("project abbreviation: supplier_nm meets supplier_name", () => {
    const existing: GuardConcept = { id: "vendor.supplier_name", term: "Nama Pemasok", type: "text", description: "Nama pemasok pada dokumen pengiriman barang." }
    const e = refusal(() =>
      guardConcept({ id: "vendor.supplier_nm", term: "Nama Supplier", type: "text", description: "Nama supplier dari daftar harga." }, [existing], new Map([["nm", "name"]])),
    )
    expect(e.code).toBe("DATA_CONCEPT_DUPLICATE")
    expect(e.details.overridable).toBe(false)
  })

  test("mixed sources: unit_cost and Price meet the existing synonyms of product.unit_price", () => {
    for (const id of ["product.unit_cost", "product.price"]) {
      const e = refusal(() =>
        guardConcept({ id, term: "Biaya", type: "money", unit: "Rp", description: "Biaya yang dibayar untuk mendapatkan barang ini." }, [UNIT_PRICE], NONE),
      )
      expect(e.code).toBe("DATA_CONCEPT_DUPLICATE")
      expect((e.details.candidates as Array<{ id: string; match: string; unit: string }>)[0]).toMatchObject({
        id: "product.unit_price",
        match: "synonym",
        unit: "IDR",
      })
    }
  })

  test("the reverse: a new synonym equal to an existing attribute", () => {
    const e = refusal(() =>
      guardConcept(
        { id: "product.list_amount", term: "Nilai Daftar", type: "text", description: "Nilai yang tercantum pada katalog.", synonyms: ["Unit Prices"] },
        [UNIT_PRICE],
        NONE,
      ),
    )
    expect(e.code).toBe("DATA_CONCEPT_DUPLICATE")
    expect((e.details.candidates as Array<{ match: string }>)[0]!.match).toBe("attribute-of-synonym")
    expect(e.details.overridable).toBe(true)
  })

  test("the update of the same concept id and concepts of other entities are not candidates", () => {
    const update = { ...UNIT_PRICE, description: "Harga satu unit produk sebelum pajak, versi revisi." }
    expect(guardConcept(update, [UNIT_PRICE], NONE).overridden).toEqual([])
    const otherEntity: GuardConcept = { ...VENDOR_NAME, id: "customer.name" }
    expect(guardConcept({ ...VENDOR_NAME }, [otherEntity], NONE).overridden).toEqual([])
  })
})

// ---- Step 3: similar ----

describe("step 3 similar", () => {
  test("token Jaccard >= 0.5 with the same type and a compatible unit", () => {
    const e = refusal(() =>
      guardConcept({ id: "product.list_price", term: "Harga Katalog", type: "money", unit: "USD", description: "Angka yang tertera pada katalog resmi pabrikan." }, [UNIT_PRICE], NONE),
    )
    expect(e.code).toBe("DATA_CONCEPT_SIMILAR")
    const c = (e.details.candidates as Array<Record<string, unknown>>)[0]!
    expect(c).toMatchObject({ id: "product.unit_price", term: "Harga Satuan", unit: "IDR", match: "name" })
    expect(c.score as number).toBeGreaterThanOrEqual(0.5)
  })

  test("different type or incompatible unit: name similarity alone does not refuse", () => {
    const base = { id: "product.list_price", term: "Harga Katalog", description: "Angka yang tertera pada katalog resmi pabrikan." }
    expect(() => guardConcept({ ...base, type: "text" }, [UNIT_PRICE], NONE)).not.toThrow()
    const weight: GuardConcept = { id: "product.net_weight", term: "Berat Bersih", type: "number", unit: "kg", description: "Berat produk tanpa kemasan apa pun." }
    // weight vs net_weight: Jaccard 0.5; liter is not a mass, so not similar
    expect(() =>
      guardConcept({ id: "product.weight", term: "Takaran", type: "number", unit: "liter", description: "Isi produk dalam wadah tertutup." }, [weight], NONE),
    ).not.toThrow()
    // integer and number are one numeric family; ton and kg are one dimension
    const e = refusal(() =>
      guardConcept({ id: "product.weight", term: "Takaran", type: "integer", unit: "ton", description: "Isi produk dalam wadah tertutup." }, [weight], NONE),
    )
    expect(e.code).toBe("DATA_CONCEPT_SIMILAR")
  })

  test("edit distance <= 2 catches a misspelt name", () => {
    const address: GuardConcept = { id: "vendor.address", term: "Alamat", type: "text", description: "Alamat kantor pusat vendor menurut akta." }
    const e = refusal(() => guardConcept({ id: "vendor.adress", term: "Alamat Kirim", type: "text", description: "Tujuan pengiriman barang ke gudang." }, [address], NONE))
    expect(e.code).toBe("DATA_CONCEPT_SIMILAR")
    expect((e.details.candidates as Array<{ match: string }>)[0]!.match).toBe("name")
  })

  test("Indonesian description overlap >= 0.6 refuses whatever the names and types", () => {
    const e = refusal(() =>
      guardConcept(
        { id: "product.base_tariff", term: "Tarif Dasar", type: "number", unit: "percent", description: "Harga satu unit produk sebelum pajak menurut penawaran vendor." },
        [UNIT_PRICE],
        NONE,
      ),
    )
    expect(e.code).toBe("DATA_CONCEPT_SIMILAR")
    const c = (e.details.candidates as Array<{ match: string; score: number }>)[0]!
    expect(c.match).toBe("description")
    expect(c.score).toBeGreaterThanOrEqual(0.6)
  })

  test("a reworded Indonesian description is caught; shared boilerplate is not", () => {
    const e = refusal(() =>
      guardConcept(
        { id: "product.base_tariff", term: "Tarif Dasar", type: "text", description: "Harga satuan produk sebelum pajak dari penawaran vendor." },
        [UNIT_PRICE],
        NONE,
      ),
    )
    expect(e.code).toBe("DATA_CONCEPT_SIMILAR")
    // "perusahaan sesuai akta pendirian" in both: a founding date is not a name
    expect(() =>
      guardConcept(
        { id: "vendor.established_on", term: "Tanggal Berdiri", type: "date", description: "Tanggal pendirian perusahaan sesuai akta notaris." },
        [VENDOR_NAME],
        NONE,
      ),
    ).not.toThrow()
  })

  test("ordinary attributes of one entity pass", () => {
    const vendor: GuardConcept[] = [
      VENDOR_NAME,
      { id: "vendor.city", term: "Kota", type: "text", description: "Kota tempat kantor pusat vendor berada." },
      { id: "vendor.country", term: "Negara", type: "text", description: "Negara asal vendor menurut akta." },
      { id: "vendor.address", term: "Alamat", type: "text", description: "Alamat kantor pusat vendor menurut akta." },
    ]
    for (const c of [
      { id: "vendor.phone", term: "Telepon", type: "text", description: "Nomor telepon kantor yang bisa dihubungi." },
      { id: "vendor.code", term: "Kode Vendor", type: "text", description: "Kode singkat vendor di sistem pengadaan instansi." },
      { id: "vendor.is_certified", term: "Bersertifikat", type: "boolean", description: "Vendor memegang sertifikat ISO 9001 yang masih berlaku." },
    ]) {
      expect(() => guardConcept(c, vendor, NONE)).not.toThrow()
    }
  })

  test(`at most ${GUARD_CANDIDATES_MAX} candidates, strongest first, total reported`, () => {
    const existing: GuardConcept[] = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf"].map((x, i) => ({
      id: `product.price_${x}`,
      term: `Harga Varian ${x}`,
      type: "money",
      unit: "IDR",
      description: `Deskripsi berbeda nomor ${i} tentang ${["gudang", "kapal", "kontrak", "lelang", "musim", "promo", "grosir"][i]}.`,
    }))
    const e = refusal(() =>
      guardConcept({ id: "product.price", term: "Harga", type: "money", unit: "IDR", description: "Harga jual eceran kepada pembeli akhir." }, existing, NONE),
    )
    expect(e.code).toBe("DATA_CONCEPT_SIMILAR")
    expect((e.details.candidates as unknown[]).length).toBe(GUARD_CANDIDATES_MAX)
    expect(e.details.total).toBe(7)
    const scores = (e.details.candidates as Array<{ score: number }>).map((c) => c.score)
    expect([...scores].sort((a, b) => b - a)).toEqual(scores)
  })

  test("distinctFrom covering every similar candidate accepts; a partial cover is refused with the rest", () => {
    const shipping: GuardConcept = { id: "product.list_shipping_price", term: "Ongkos Kirim", type: "money", unit: "IDR", description: "Biaya pengiriman dari gudang vendor ke lokasi proyek." }
    const input = { id: "product.list_price", term: "Harga Katalog", type: "money", unit: "IDR", description: "Angka yang tertera pada katalog resmi pabrikan." }
    const partial = refusal(() =>
      guardConcept({ ...input, distinctFrom: [{ concept: "product.unit_price", reason: REASON }] }, [UNIT_PRICE, shipping], NONE),
    )
    expect(partial.code).toBe("DATA_CONCEPT_SIMILAR")
    expect(partial.details.uncovered).toEqual(["product.list_shipping_price"])
    const out = guardConcept(
      {
        ...input,
        distinctFrom: [
          { concept: "product.unit_price", reason: "Harga katalog adalah harga daftar sebelum negosiasi dan diskon." },
          { concept: "product.list_shipping_price", reason: "Ongkos kirim bukan harga barang, melainkan biaya logistik." },
        ],
      },
      [UNIT_PRICE, shipping],
      NONE,
    )
    expect(out.overridden).toEqual(["product.list_shipping_price", "product.unit_price"])
    expect(out.distinctions.length).toBe(2)
  })
})

// ---- Step 5: synonym taken ----

describe("step 5 synonym taken (strict)", () => {
  test("a synonym already belonging to another concept is refused even with distinctFrom", () => {
    const e = refusal(() =>
      guardConcept(
        {
          id: "product.list_price",
          term: "Harga Katalog",
          type: "money",
          unit: "IDR",
          description: "Angka yang tertera pada katalog resmi pabrikan.",
          synonyms: ["Harga per Satuan (Rp)"],
          distinctFrom: [{ concept: "product.unit_price", reason: "Harga katalog adalah harga daftar sebelum negosiasi dan diskon." }],
        },
        [UNIT_PRICE],
        NONE,
      ),
    )
    expect(e.code).toBe("DATA_SYNONYM_TAKEN")
    expect(e.details.taken).toEqual([{ synonym: "Harga per Satuan (Rp)", concept: "product.unit_price", as: "term" }])
    expect(e.message).toContain("product.unit_price")
  })

  test("mixed-language synonyms: 'HARGA SATUAN' and 'unit cost' are taken", () => {
    const base = { id: "product.catalogue_note", term: "Catatan Katalog", type: "text", description: "Catatan bebas dari halaman katalog pabrikan." }
    const e = refusal(() => guardConcept({ ...base, synonyms: ["HARGA SATUAN", "unit-cost"] }, [UNIT_PRICE], NONE))
    expect(e.code).toBe("DATA_SYNONYM_TAKEN")
    expect(e.details.taken).toEqual([
      { synonym: "HARGA SATUAN", concept: "product.unit_price", as: "term" },
      { synonym: "unit-cost", concept: "product.unit_price", as: "synonym" },
    ])
    expect(e.message).toContain("product.unit_price")
  })

  test("a new term equal to another concept's synonym is taken", () => {
    const e = refusal(() =>
      guardConcept({ id: "vendor.legal_entity", term: "Nama Perusahaan", type: "text", description: "Bentuk badan hukum vendor seperti PT atau CV." }, [VENDOR_NAME], NONE),
    )
    expect(e.code).toBe("DATA_SYNONYM_TAKEN")
    expect(e.details.taken).toEqual([{ synonym: "Nama Perusahaan", concept: "vendor.name", as: "synonym" }])
  })
})

// ---- Batch and safety ----

describe("batch and refusal text", () => {
  test("guardConcepts: a concept earlier in the same call counts as existing", () => {
    const a = { id: "vendor.tax_number", term: "NPWP Vendor", type: "text", description: "Nomor pokok wajib pajak milik vendor.", synonyms: ["npwp"] }
    const b = { id: "vendor.tax_numbers", term: "Nomor Pajak", type: "text", description: "Nomor registrasi pajak perusahaan." }
    const e = refusal(() => guardConcepts([a, b], [VENDOR_NAME], NONE))
    expect(e.code).toBe("DATA_CONCEPT_DUPLICATE")
    expect(e.details.concept).toBe("vendor.tax_numbers")
    expect(guardConcepts([a], [VENDOR_NAME], NONE).map((r) => r.id)).toEqual(["vendor.tax_number"])
  })

  test("crafted text in a synonym never reaches the message raw", () => {
    const e = refusal(() =>
      guardConcept(
        { id: "vendor.alias", term: "Alias", type: "text", description: "Nama lain vendor di pasar lokal.", synonyms: ["supplier‮ name\n"] },
        [VENDOR_NAME],
        NONE,
      ),
    )
    expect(e.message).not.toMatch(/[‮\n]/)
  })

  test("unitsCompatible: aliases, currencies for money, dimensions for numbers", () => {
    expect(unitsCompatible("money", "Rp", "IDR")).toBe(true)
    expect(unitsCompatible("money", "IDR", "USD")).toBe(true)
    expect(unitsCompatible("number", "%", "persen")).toBe(true)
    expect(unitsCompatible("number", "kg", "ton")).toBe(true)
    expect(unitsCompatible("number", "kg", "liter")).toBe(false)
    expect(unitsCompatible("number", "kg", undefined)).toBe(false)
    expect(unitsCompatible("text", undefined, undefined)).toBe(true)
  })
})
