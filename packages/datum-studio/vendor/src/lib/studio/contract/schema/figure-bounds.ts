/**
 * SEC-FIX / SEC-FIX2 (D-501, D-506): batas kapasitas figur, SATU sumber untuk skema kontrak (`maxItems` /
 * `maxLength` chart/diagram v1, blok figur dokumen v1, blok figur v2) dan cek kapasitas pra-render
 * (`services/render/figure-limits.ts`). Mesin chart/diagram berjalan sinkron di event loop HQ dengan biaya
 * super-linear, jadi setiap larik yang masuk mesin wajib berbatas. Nilai dipilih dari biaya mesin terukur dan butir
 * terbesar di fixture nyata (laporan `delegation_progress/coder_execution_secfix.md` dan `coder_execution_secfix2.md`);
 * dikunci uji `secfix2-schema-walk` (tidak ada larik figur tanpa `maxItems`) dan `secfix2-figure-bounds`.
 */
export const FIGURE_BOUNDS = {
  /** Butir berlabel per larik: kategori, butir interval, titik OHLC, petak, baris/kolom matriks, nilai per seri. */
  items: 200,
  /** Seri per grafik seri. */
  series: 24,
  /** Titik xy (sebar/hexbin/gelembung). */
  xyPoints: 2000,
  /** Sel matriks (dihitung dari isi `values` DAN `rows` x `cols`). */
  matrixCells: 5000,
  /** Simpul / tautan grafik jaringan (bentuk data `graph`). */
  graphNodes: 200,
  graphLinks: 400,
  /** Grup distribusi, nilai per grup, total nilai semua grup, tepi bin. */
  distributionGroups: 50,
  distributionValues: 5000,
  distributionTotal: 20000,
  binEdges: 201,
  /** Aliran dan titik pada peta petak. */
  tileFlows: 400,
  tileDots: 1000,
  /** Himpunan dan irisan Venn (anggota satu irisan <= jumlah himpunan). */
  sets: 16,
  setOverlaps: 256,
  /** Panel komposit dan total butir berlabel semua panel. */
  panels: 24,
  panelItemsTotal: 600,
  /**
   * Simpul / tepi diagram (juga bentuk `steps`). Swarm 1.3.7 row 31 (BC-16, register 1.6 "Density"): 24 -> 25 =
   * the manual's hard limit (GD-04-19: at most 20 per sheet in practice, hard 25; Lampiran C `nodes maxItems 25`).
   */
  diagramNodes: 25,
  diagramEdges: 48,
  /** Zona diagram, anggota per zona, total anggota semua zona. */
  diagramZones: 24,
  zoneMembers: 24,
  zoneMembersTotal: 96,
  /** Butir legenda / catatan / sumber diagram. */
  diagramLegend: 24,
  diagramNotes: 24,
  diagramSources: 12,
  /** Swarm 1.3.7 row 31 (SF 4): characters of `legend[].symbol` in the `{ symbol, label }` form (an id, like `nodes[].symbol`). */
  diagramLegendSymbol: 64,
  /** Swarm 1.3.7 row 31 (SF 10): characters of `tiers[].note` (= node `sub` guide limit, GD-04-13). */
  diagramTierNote: 32,
  /**
   * Swarm 1.3.7 row 31 (SF 11, F9; OQ-6, OQ-7): framed-sheet title block and register panel. `judul` <= 25 characters
   * (manual p.102, ISO 7200); register at most 6 columns x 20 rows (overflow beyond the panel is the engine's
   * `DATUM-37-lembar`, row 99).
   */
  sheetTitleBlock: { judul: 25, field: 64 },
  sheetRegister: { columns: 6, rows: 20, cell: 120 },
  /**
   * Swarm 1.2.8 row 52 (VIS-0a, F-VISIO 01f §2.1, §3.1; register N8-473 = N8-253, N8-259): swimlane phases and pools
   * per diagram, bend points (`via`) per edge. The engine aliases them in `core/tokens.ts` LIMITS (max_phases,
   * max_pools, max_via); the contract does not import the engine.
   */
  diagramPhases: 8,
  diagramPools: 4,
  diagramVia: 8,
  /**
   * Swarm 1.3.8 row 54b (H138-04 F11; F11-A 8, F11-B 9 C5): sld interlocks, sequence fragments, operand separators per
   * fragment, characters of a fragment guard, relmatrix cells (25 x 25 = `diagramNodes` squared) and characters of a
   * timeline time value (`YYYY-MM-DDTHH:MM`).
   */
  diagramInterlocks: 8,
  diagramFragments: 8,
  diagramFragmentSplits: 4,
  diagramGuard: 40,
  diagramMatrixCells: 625,
  diagramTimeText: 16,
  /**
   * Panjang teks diagram yang masuk loop tata letak mesin (karakter): judul, label simpul/sub/tepi/zona, sumber,
   * butir legenda/catatan. Sama dengan `maxLength` skema diagram v1; cek kapasitas memakainya juga untuk spec
   * terkomposisi dari blok v2 (judul = caption) dan spec tersimpan. `sourcesTotal` = jumlah karakter semua butir
   * `sources` (cek kapasitas saja; biaya graph naik kira-kira kubik: total 600 = 30 ms, 1200 = 0,4-0,7 s,
   * 2400 = 3-6 s, 3600 = 10-20 s).
   */
  diagramText: { title: 300, label: 300, source: 1000, item: 1000, sourcesTotal: 1000 },
  /**
   * Karakter per string di `data` chart (label kategori/seri/simpul/petak, dst.; = `maxLength` skema 200). Cek kapasitas
   * juga menerapkannya pada spec tersimpan: pada 200 karakter setiap fixture paritas chart <= 29 ms, pada 2000
   * karakter hingga 10,9 s (W-06), 1,7 s (P-10, W-02).
   */
  chartDataChars: 200,
  /** Run teks per caption / sumber / baris kunci figur; tab per format paragraf figur. */
  figureRuns: 64,
  figureTabs: 20,
  /** `params` chart v1 (bebas bentuk): kunci per objek, butir per larik, karakter per string. */
  paramProperties: 256,
  paramItems: 256,
  /** Karakter per string mana pun di spec figur selain metadata `x` (cek kapasitas; skema per medan lebih ketat). */
  stringChars: 2000,
  /** Fallback per larik yang tidak dikenal cek kapasitas (= larik sah terbesar, nilai distribusi). */
  anyArray: 5000,
  /** Total elemen semua larik dalam satu spec figur (distribusi penuh 20000 + tepi bin + sisa; komposit xy). */
  totalElements: 30000,
  /** Ukuran serial JSON (UTF-8) satu spec / satu blok figur. */
  figureBytes: 1024 * 1024,
} as const;

/**
 * Swarm patch (1.2.6 row 27, T-01, register N-014): panjang caption figur yang muat satu baris di bawah label
 * "GAMBAR n.m" (karakter). Batas panduan, bukan batas skema: batas keras tetap `FIGURE_BOUNDS.diagramText.title`
 * (300, E-07). Dipakai pesan penolakan `CAPTION_TOKEN_DUPLICATE` dan pesan FAIL `CAPTION_WRAP` (row 28).
 */
export const CAPTION_GUIDE_MAX_CHARS = 100;
