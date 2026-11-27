# Changelog Swarm 1.1.0 sampai 1.3.9

Disusun 2026-11-13 (bagian 1.2.8 dan 1.2.9 ditambahkan 2026-11-14, bagian 1.3.0, 1.3.1 dan koreksi bagian lama 2026-11-15, bagian 1.3.2 2026-11-16, bagian 1.3.3, 1.3.4 dan 1.3.5 2026-11-18, bagian 1.3.5 dilengkapi 2026-11-19, bagian 1.3.6 2026-11-20, bagian 1.3.7 2026-11-23, bagian 1.3.8 2026-11-25, bagian 1.3.9 2026-11-26) dari catatan rilis, laporan akhir, log keputusan dan pesan commit tiap versi (sumber di akhir tiap bagian; path `docs/...` ada di folder kerja Swarm_OnDevice, di luar repo ini). Urutan terbaru di atas. "Diperbaiki" = cacat yang dibetulkan; "Baru" = fitur atau perilaku yang ditambahkan.

Catatan penomoran: sampai 1.1.4 versi app dan CLI tetap 1.19.3 (warisan basis); nomor rilis Swarm dibaca dari `SwarmRelease`. Mulai 1.2.0 versi app ikut nomor rilis Swarm.

| Versi | Tanggal | Cara rilis | Fokus |
|---|---|---|---|
| 1.3.9 | 2026-11-26 | Patch menu dari 1.2.0 (satu berkas, `migration=forward`; belum dibangun) | Perbaikan sesudah pemakaian 1.3.8: register sumber dicatat sendiri, peringatan register, kartu persetujuan dibuka host, jawaban data lama hanya dari orang, laporan kerja sebagai output baris, CLI attach, koreksi Keychain |
| 1.3.8 | 2026-11-25 | Patch menu dari 1.2.0 (satu berkas, `migration=forward`; belum dibangun) | Seluruh backlog 1.3.7: pertanyaan data lama ke basis data proyek, /init, pegangan misi, B7, jenis diagram baru, perapian halaman, penanda pesan orang dan kunci pemanggil, tanpa permintaan Keychain saat start di macOS, OK di pemberitahuan patch |
| 1.3.7 | 2026-11-23 | Patch menu dari 1.2.0 (satu berkas, `migration=forward`: Undo di menu ditolak sesudah dipasang; belum dibangun) | Alur misi enterprise, keutuhan Mission Control, keputusan tersinkron dengan chat, folder 11_deliverables, huruf revisi, hasil researcher tersimpan, judul, kunci dan catatan diagram di pita yang dicadangkan, basis data proyek untuk data pengumpulan dan riset |
| 1.3.6 | 2026-11-20 | Patch menu dari 1.2.0 (satu berkas; belum dibangun) | Tingkat permintaan G0-G3, agen analyst dan architect, enam skill bawaan, protokol tim, tipe misi design |
| 1.3.5 | 2026-11-18 | Patch menu dari 1.2.0 (satu berkas; belum dibangun) | Add-in Office membaca seluruh dokumen dan mengubahnya di tempat (Word tracked changes, Excel langsung dengan Undo dan Revert), backlog T-02 sampai T-16, skill komunikasi dan lint bahasa Studio |
| 1.3.4 | 2026-11-18 | Patch menu | Kebocoran memori render, render yang terputus, Restart dan buka ulang memori melanjutkan kerja agen, brief whats-new untuk 1.3.2 sampai 1.3.4 |
| 1.3.3 | 2026-11-18 | Patch menu | 29 perbaikan: Mission Control (panggilan teks, alasan akhir giliran, deliverable di folder proyek), mesin diagram dan dokumen Studio, pustaka pengetahuan teknis GSP, kestabilan memori dan cache, tiga skill |
| 1.3.2 | 2026-11-16 | Patch menu dari 1.2.8 ke atas (satu berkas) | Kasatmata: alat yang di-offer tiap turn, sebab kegagalan dan matinya koneksi MCP, stderr anak lokal; tanpa perubahan perilaku pada jalur misi, MCP, dan tampilan; satu fitur baru opsional: add-in Office (mati sampai di-Enable) |
| 1.3.1 | 2026-11-15 | Patch menu dari 1.2.0 sampai 1.3.0 (satu berkas) | Perbaikan cepat Obsidian: membuka graph saat Obsidian tertutup |
| 1.3.0 | 2026-11-15 | Patch menu dari 1.2.0 sampai 1.2.9 (satu berkas) | Masalah pengguna 1.2.9 (Obsidian, memori proyek di sesi, drift misi, salinan memori ke vault), backlog 1.2.9, perbaikan keamanan proxy swarm-web dan inbox vault (S-6); 1.2.10 tidak dirilis |
| 1.2.9 | 2026-11-14 | Patch menu dari 1.2.0 sampai 1.2.8 (satu berkas) | Backlog 1.2.8: diagram dan alat Studio, memori, vault dan skill, Mission Control dan pemindahan misi; perbaikan keamanan id sesi Mission Control |
| 1.2.8 | 2026-11-14 | Patch menu dari 1.2.0 sampai 1.2.7 (satu berkas) | Sisa 1.2.7 dan audit Swarm, kelola skill, memori ke Obsidian, sub-proyek, indeks memori, diagram setara minimum Visio |
| 1.2.7 | 2026-11-13 | Patch menu dari 1.2.0 sampai 1.2.6 (satu berkas) | Mission Control per sesi, CLI `swarm autonomy`, izin subagen, tempel dari Word, Add folder, polesan render |
| 1.2.6 | 2026-11-13 | Patch menu dari 1.2.5 | 62 temuan research-case: diagram, MCP, mode otonom, Mission Control, subagen, panduan |
| 1.2.5 | 2026-11-10 | Patch menu | Hapus lint C-27 |
| 1.2.4 | 2026-11-09 | Patch menu | Kunci versi templat bawaan |
| 1.2.3 | 2026-11-09 | Patch menu | Gerbang verifikasi Studio benar, workflow Swarm sendiri, vision dan PDF |
| 1.2.2 | 2026-11-08 | dmg | Subagen spesialis, workflow otomatis, cakupan Mission Control |
| 1.2.1 | 2026-11-08 | dmg | Mission Control dan gerbang verifikasi output Studio |
| 1.2.0 | 2026-11-07 | dmg (tanpa patch dari 1.1.x) | DATUM Studio di dalam Swarm |
| 1.1.4 | 2026-11-06 | Dibangun, tidak pernah diterbitkan | Isinya masuk ke 1.2.0 |
| 1.1.3 | 2026-11-06 | Patch menu | Mode otonom tanpa menunggu |
| 1.1.2 | 2026-11-05 | Patch menu (pertama) | Menu "Update from File…" |
| 1.1.1 | 2026-11-04 | Installer | Mode otonom dengan persetujuan |
| 1.1.0 | 2026-11-03 | Installer | Knowledge Library, pemasang tools, CLI `swarm` |

---

## 1.3.9 (2026-11-26)

Rilis perbaikan, dibangun di branch `release/1.3.9` dari `f346ff35cd` (kepala `release/1.3.8`). Isinya temuan dari pemakaian 1.3.8 oleh pemilik pada hari pemasangan (H139-01 sampai H139-11) dan satu sisa 1.3.8 yang diambil (K1, U3). Identitas penandatanganan tetap tidak termasuk (U3).

**Data lama dan register sumber**
1. Bila orang menjawab ya pada pertanyaan data lama, Swarm kini mencatat sendiri sumber-sumber yang sudah dihitung sidik jarinya ke `docs/00_register/sources.md`, satu baris tujuh kolom per sumber di bawah judul `## Sources`, dan balasannya menyebut berapa sumber yang dicatat (H139-01). Agen tidak lagi harus menebak format register.
2. `studio_data_open` dengan scanRoots kini memberi peringatan bila `sources.md` tidak punya judul `## Sources` atau ada baris yang diabaikan (H139-01). Sebelumnya format yang salah dibaca diam-diam sebagai "0 baru".
3. Format baris register kini tertulis di skill `database-standard` dan di petunjuk penolakan `DATA_SOURCE_UNKNOWN` (H139-01).
4. Penolakan format tanggal kini menyebut bahwa nilai ISO 8601 tidak perlu `dateFormat`, dan skill `database-standard` mendapat aturan penamaan dengan contoh (H139-10).

**Persetujuan dan jawaban orang**
5. Sesudah jawaban ya, Swarm sendiri membuka permintaan persetujuan di kartu misi, sehingga kartunya benar-benar ada saat agen meminta orang menyetujui (H139-02). Jawaban ya hanya berlaku untuk misi yang masih draf. Petunjuk penolakan `APPROVAL_NEEDS_USER_DECISION` dan balasan jawaban ya menyebut langkah kartu itu.
6. Misi data lama tidak bisa disetujui sendiri oleh agen, juga dalam mode otonom: keputusan persetujuan mandiri untuk misi itu kini ditolak, dan petunjuk misi tidak lagi mengajak menyetujui sendiri (H139-04).
7. Jawaban ya atau tidak untuk pertanyaan data lama kini hanya diterima dengan kutipan kata-kata yang diketik orang di jendela Swarm; jawaban buatan agen atau subagen ditolak `DATA_BACKFILL_PERSON_ONLY` (H139-03). Selama pertanyaan itu terbuka, alat pertanyaan tidak lagi menutupnya sendiri atau menyuruh agen memilih; agen diminta bertanya di balasannya dan menunggu orang mengetik jawabannya. Jawaban yang diketik bersifat final; hanya orang yang dapat mengubahnya dengan menghapus docs/00_register/backfill.json.

**Mission Control**
8. Baris misi boleh menyebut laporan kerjanya sendiri (docKey `row-<id>`) sebagai output, dan baris itu selesai begitu laporan kerjanya dikirim (PV-09, H139-05). Uji mandiri 1.3.8 butuh tiga baris tambahan dan tiga keputusan untuk hal ini.
9. Skill `mission-control` kini membedakan dua keadaan: dalam mode otonom subagen langsung bisa menulis ke Studio; di luar mode otonom penulisan subagen menunggu orang (H139-11). Tidak ada cacat pada izin atau pegangan misi; kalimat lama hanya tidak menyebut syarat mode.

**Agen dan panduan**
10. Brief agen `swarm-whats-new` mendapat bagian 1.3.9. Langkah 2 kini berbunyi "satu catatan per versi yang belum ada di memori" (U3, H139-09), dan butir uji mandiri 1.2.7 kini membedakan dua hal: subagen planner menjalankan `ls` lewat shell bacanya sendiri tanpa izin tambahan, sedangkan izin tambahan untuk peran baca ditolak `TASK_GRANT_ROLE_DENIED` (H139-08). Aturan itu sudah berlaku sejak 1.2.7; butir lama hanya tidak menyebutnya. Catatan 1.3.7 yang belum ada di memori Swarm masih harus disimpan sesudah pemasangan; itu langkah pemakaian, bukan perubahan kode.
11. `/init` tidak berubah: templatnya tidak menyebut nomor versi dan perilakunya tidak tersentuh rilis ini.

**CLI**
12. `swarm run` lewat peluncur, yang terhubung ke server aplikasi, kembali bisa membuat sesi (H139-06). Penyebabnya: password server dibaca sekali saat modul dimuat, sebelum pengaturan Swarm menyalinnya, sehingga server menjawab 401. Bila pembuatan sesi gagal, CLI kini menulis status dan alasan dari server, bukan "Session not found", tanpa pernah menampilkan password.

**macOS Keychain (koreksi 1.3.8)**
13. Butir 17 dan 18 bagian 1.3.8 keliru: start pertama setiap build baru masih membaca kunci "Swarm Safe Storage" sekali, sehingga satu atau dua dialog Keychain bisa muncul (H139-07). Pembacanya Chromium di dalam Electron, bukan kode Swarm dan bukan add-in Office. Kalimat di brief agen sudah dibetulkan; pilih **Always Allow** bila dialog muncul. Pilihan itu berlaku sampai build berikutnya.

**Diagram**
14. Di halaman sempit (128 mm), label dependensi pada diagram timeline tidak lagi bertabrakan dengan garis wadah lajur, dan label kepala diagram sequence yang lebih lebar dari kotaknya kini dibungkus di dalam kotak itu. Keduanya bersih sejak render pertama, tanpa putaran perapian (K1, C17, C18). Label pesan sequence tidak perlu diubah: di 128 mm sudah bersih.

**Versi**
15. Versi rilis naik ke 1.3.9 di aplikasi desktop, host Studio, dan lockfile, dan versi manifest add-in Office naik ke 1.0.0.8. Paket `datum-studio` tetap 1.2.0.

**Perbaikan dari verifikasi (U10)**
16. Aplikasi desktop, juga jalur WSL, kini mengabaikan `SWARM_SERVER_PASSWORD` dan `SWARM_SERVER_USERNAME` yang diwarisi dari lingkungan, sehingga password server miliknya sendiri selalu berlaku. Server kini menolak menyala bila dua pembaca passwordnya tidak sepakat apakah password terpasang.
17. Teks galat dari server yang ditulis CLI kini dibersihkan dari karakter kendali dan jeda baris, sehingga selalu tampil sebagai satu baris.
18. Perlindungan berkas catatan data lama (`docs/00_register/backfill.json` dan kawannya) dari alat tulis kini juga menangkap ejaan Unicode yang mirip, nama pendek Windows (8.3), akhiran stream, dan nama sementara yang memuat titik dua.
19. Jawaban data lama untuk satu proyek kini diproses satu per satu, dan jawaban yang ditolak tidak pernah memindai folder. Penolakan `DATA_BACKFILL_PERSON_ONLY` kini memberi langkah berikutnya per alasan dan meminta agen bertanya kepada orang, bukan mengulang panggilan.
20. Judul pada kartu persetujuan kini dibersihkan dari karakter tak terlihat dan karakter pengatur arah teks. Judul yang tersimpan tidak berubah.

**Batasan yang diketahui**
- Dialog Keychain tetap muncul sekali per build baru selama aplikasi ditandatangani ad hoc; hanya identitas penandatanganan yang tetap yang menghilangkannya, dan itu di luar 1.3.9 (U3).
- Jawaban data lama yang sudah tercatat sebelum 1.3.9 tidak ditanyakan ulang (U3). Proyek Default yang jawabannya dipilih agen tetap tercatat menjawab ya.
- Teks panduan tidak membuktikan perilaku. Pencatatan sumber, kartu persetujuan, dan penolakan jawaban agen masih harus diuji langsung sesudah aplikasi dipasang.

Sumber: `docs/2026-11-26_swarm_1_3_9_hotfix/` (identification/02_structured.md, masterplan/00_names_register.md, masterplan/01_specs_*.md, masterplan/03_size_budget.md, research/03a_cli_attach_cause.md, research/03b_keychain_cause.md, research/03c_subagent_writes_verdict.md, implementation/*.md, decisions/decisions.md).

---

## 1.3.8 (2026-11-25)

Rilis perbaikan, dibangun di branch `release/1.3.8` dari `b14aa8750a` (kepala `release/1.3.7`). Pemilik memutuskan 1.3.8 mengambil seluruh backlog H138-01 sampai H138-17 tanpa dipecah menjadi perbaikan cepat dan rilis berikutnya (U25), ditambah dua hal yang muncul saat memasang 1.3.7: pemberitahuan patch yang menampilkan "Cancel" dan permintaan password login Mac saat start pertama sesudah pembaruan (U26). Rencana revisi 2 disetujui pemilik bersama jawaban sepuluh pertanyaannya (U28), dan untuk permintaan password dipilih jalan B1 dengan saran B0 (U29). Patch dipasang dari 1.2.0 sebagai `migration=forward`, sama seperti 1.3.7. 1.3.8 tidak dikirim sebelum uji langsung 1.3.7 selesai dan dinilai.

**Data lama dan basis data proyek**
1. Saat sesi dimulai, Swarm memeriksa cepat apakah proyek masih menyimpan data mentah hanya di tabel Markdown, CSV, XLSX, atau JSON yang belum masuk ke basis data proyek (H138-09). Bila ada, agen membaca statusnya lewat alat data baru `studio_data_backfill` lalu bertanya sekali kepada orang, dengan kata-kata biasa, apakah semua data itu dipindah ke basis data. Agen tidak pernah memutuskan sendiri, dan di mode otonom pertanyaan itu menunggu orang.
2. Jawaban itu disimpan di `docs/00_register/backfill.json` (U28), sehingga proyek yang sama tidak ditanya lagi. Bila orang menjawab tidak, jawaban dicatat dan tidak ada yang dibuat. Bila ya, agen menyusun satu misi riset dengan satu baris per sumber; misi itu hanya disetujui lewat jawaban orang di kartu (`APPROVAL_NEEDS_USER_DECISION`). Setiap sumber yang dipindah dicatat: apa, berapa banyak, dan dari berkas mana. Berkas yang namanya tampak seperti kunci atau rahasia, dan folder di luar proyek, tidak ditawarkan; berkas seperti itu tidak dibaca, hanya dihitung, dan agen menyampaikan jumlahnya saja. Satu misi memuat paling banyak 480 sumber; sisanya dipindah dengan misi lanjutan.
3. Angka di dokumen yang sudah selesai tidak diubah. Angka itu dikutip ulang dari kueri saat dokumen direvisi berikutnya.
4. Saat misi dipindah ke folder grup, path di dalam register yang menunjuk ke dalam grup kini ditulis ulang ke tempat barunya (H138-08). Path yang hanya ada di folder asal dibiarkan, dicatat di `carry.json` sebagai `originOnly`, dan balasan register menyebutnya `inOrigin`, bukan hilang, supaya agen tidak mengumpulkannya ulang.
5. Pembaca basis data di balik pemeriksaan baris dirapikan menjadi satu jalur bersama (H138-06). Jawabannya tetap sama persis; ini perapian kode tanpa perubahan perilaku.

**Mission Control**
6. Baris yang masih pending tetap tidak bisa langsung ditutup done dalam satu panggilan (B7, H138-02). Penolakan `STATUS_TRANSITION` kini menyebut langkah yang kurang dan membawa patch untuk menjalankan baris, sehingga agen mengirimnya lalu menutup baris di panggilan berikutnya. Setiap penulisan misi yang ditolak dicatat di log dengan kodenya.
7. Satu misi hanya bisa ditulis oleh sesi akar yang memegangnya (H138-12). Sesi akar lain, atau panggilan tanpa bukti pemanggil yang sah, ditolak dengan `MISSION_HELD`. Laporan kerja ke misi itu mengikuti pegangan yang sama. Pengambilalihan diminta lewat permintaan keputusan dan hanya dijawab orang di Mission Control, tidak pernah dari chat. Pegangan yang menganggur lebih dari 6 jam boleh diambil oleh penulis berikutnya.
8. Peringatan baris publikasi (PV-04, H138-16) kini dihitung dari ketergantungan build baris publikasi itu sendiri, lalu ketergantungan kontrak di belakangnya. Rencana yang benar tidak lagi mendapat peringatan palsu.
9. Daftar deliverable menunjukkan keadaan tiap salinan pada baris yang sudah ada: "Berubah sesudah disalin" atau "Belum diperiksa" (H138-14). Tidak ada panel baru.

**Agen dan /init**
10. `/init` kini mengenal 1.3.7 (H138-01): langkah 4 menyebut skill `enterprise-mission`, `database-standard`, dan `project-glossary`, dan langkah 5 mencari alat data di daftar alat tanpa memanggilnya serta menyebut basis data proyek pilihan, kecuali untuk misi enterprise G3 yang mewajibkannya. Langkah 5 juga memanggil status `studio_data_backfill` sekali dan menuliskan apakah ada data lama dan apakah orang sudah ditanya, tanpa menjawab atau memindahkan apa pun; keputusan tetap di tangan orang saat sesi dimulai. Batas ukuran templatnya naik dari 6.656 ke 7.878 byte, dengan alasan tertulis.
11. Penyelidikan cache prompt (C5, H138-03) selesai. Prompt sistem Swarm terbukti sama byte demi byte dari giliran ke giliran, dan sebuah tes kini menjaganya. Apakah GSP-AI membaca cache bergantung pada servernya; Swarm tidak mengirim pengaturan cache ke sana.

**Diagram dan lembar gambar**
12. Empat jenis diagram baru (F11, H138-04): `gatetree` (pohon AND/OR), `relmatrix` (relasi padat), `timeline` (sumbu waktu), dan `scaleplan` (denah atau peta berskala sebenarnya). Tiga jenis lama ditingkatkan: `sld` (rel, cabang, interlock), `sequence` (fragmen dan penomoran pesan), dan `rack` (posisi U). Bidang tiap jenis bisa dibaca di `studio://skema/diagram-kinds`, dengan pemeriksaan baru DATUM-42 sampai DATUM-55. Pada `gatetree`, bila setiap daun diberi probabilitas, setiap gerbang mencetak probabilitasnya. Baris notasi baku (gerbang, tanda matriks, simbol garis waktu, interlok) masuk ke key dengan sendirinya. Pesan ke diri sendiri pada `sequence` kini digambar sebagai lingkaran pada garis hidupnya sendiri, dan pesan yang berakhir di luar garis hidupnya ditolak.
13. Router kini menggeser satu dari dua garis yang berbagi lajur ke lajurnya sendiri, 1,2 mm lalu 2,4 mm bila perlu (H138-05). Gambar tanpa garis berbagi lajur tidak berubah sama sekali.
14. Halaman yang hampir kosong karena gambar kini dirapikan otomatis, tidak hanya dilaporkan (H138-07, U7). Balasan render menyebut `PAGE_REFLOWED` hanya bila halaman memang dirapikan.
15. Lembar A3 dan A1 berbingkai (H138-15): tanggal ditulis dalam bentuk Tabel 7.3, misalnya 24-XI-2026; blok judul mendapat isian penyetuju, status, dan dokumen induk; teks blok judul diukur dengan pengukur huruf yang terkalibrasi sehingga tidak meluber. Gambar di lembar diperbesar hanya sejauh yang dibutuhkan agar teks terkecil tetap terbaca (2,5 mm di A3, 3,5 mm di A1), sesuai pilihan pemilik D1-c (U28). Denah berskala yang dicetak pada skala selain 1 mendapat pemberitahuan `SCALE_RATIO_DROPPED`, dan blok judulnya mencetak skala sebenarnya dari gambar sebagaimana ditempatkan, misalnya 1:83 untuk gambar 1:100 yang diperbesar 1,2 kali, bukan skala penulis; batang skala tetap benar (U30). Keterangan lajur di indeks skill standar diagram dibetulkan.

**Aplikasi desktop**
16. Pemberitahuan patch yang hanya punya satu tombol kini menampilkan "OK", bukan "Cancel" (H138-18). Pertanyaan dengan dua tombol tetap punya "Cancel".
17. Di macOS enkripsi cookie dimatikan, sehingga Swarm tidak lagi membaca Keychain saat start (H138-19, B1). Itulah sumber tiga permintaan password login sesudah memasang 1.3.7. Swarm tidak menyimpan cookie yang berisi data rahasia; satu-satunya cookie adalah kode bahasa tampilan. Windows dan Linux tidak berubah.
18. Bila dialog "Swarm Safe Storage" masih muncul saat start pertama 1.3.8, pilih **Always Allow** sekali (B0). Sesudah itu dialog tidak muncul lagi untuk versi ini.
19. Batas ukuran aplikasi SZ-5 ditinjau sebelum kode ditambahkan (H138-10) dan naik dari 760.000 ke 770.000 KB, dengan alasan tertulis.

**Keamanan (H138-11)**
20. Pesan yang diketik orang di jendela Swarm kini diberi penanda oleh server (R-08). Hanya teks yang diketik di jendela Swarm yang dihitung sebagai kata-kata orang; giliran add-in Office, CLI, pesan yang dikirim lewat rute server, dan teks sisipan tidak pernah dihitung. Penanda itu dibuang dari setiap kiriman lain, termasuk pengubahan bagian pesan. Teks yang dibuat aplikasi (jawaban dan instruksi dari Mission Control) membawa tanda asalnya sendiri, menggantikan daftar awalan yang dulu dipakai.
21. Pesan atau bagian pesan dengan id yang sudah ada kini ditolak sebelum apa pun disimpan (RC-1). Sebelumnya pesan lama bisa dikirim ulang dengan id yang sama sehingga waktunya bergeser, dan jawaban lama tampak seperti jawaban baru. Bukti kutipan jawaban kini memakai waktu pesan yang tersimpan di basis data; bila bukti itu tidak tersedia, kutipan ditolak.
22. Rute `sync/replay` tidak lagi bisa dipakai untuk menulis pesan orang palsu atau mengubah waktu pesan lama. Rute itu ditolak bila fitur workspaces mati, dan aplikasi memaksa fitur itu mati; bila hidup, sesi yang tidak cocok dan id yang dipakai ulang ditolak dan penanda kepercayaan dibuang. Agen yang memanggilnya lewat shell perlu persetujuan orang.
23. Setiap peluncuran aplikasi kini membuat satu kunci pemanggil yang diserahkan ke server dan ke host Studio lewat pesan start, tidak pernah lewat variabel lingkungan, berkas, log, atau Keychain. Setiap panggilan ke alat Studio membawa bukti yang dibuat dengan kunci itu.
24. Menjalankan peluncur Studio dari shell agen ditolak. Penjaga ini lapis kedua, bukan pengaman utamanya, karena hanya membaca teks perintah.

**Versi**
25. Versi rilis naik ke 1.3.8 di aplikasi desktop, Studio, dan lockfile, dan versi manifest add-in Office naik ke 1.0.0.7.
26. Perapian kecil dari tinjauan 1.3.7 (H138-13: SR-7, SR-8, SR-14 sampai SR-18) tanpa perubahan perilaku: pemeriksaan path deliverable memakai satu pembantu bersama, satu definisi karakter path aman, daftar kode pemberitahuan yang dianggap bersih, perbandingan baris kunci yang dihilangkan menurut identitasnya, dan pengendali misi bersama dibuat sekali di aplikasi.

**Batasan yang diketahui**
- Jawaban dari chat tetap tidak terbukti berasal dari orang dan dicatat "User (chat, unattested)" dengan batas 1.3.7. Celah pemalsuan jawaban lewat shell agen (R-16) kini ditutup untuk aplikasi macOS yang sudah dipaket: penanda pesan orang, penolakan id yang dipakai ulang, dan kunci pemanggil per peluncuran yang diperiksa di jembatan Studio. Penutupan ini berlaku dengan fitur eksperimental workspaces mati; server Swarm kini memaksanya mati dan tidak lagi mewarisinya dari shell login.
- Perlindungan itu hanya berlaku untuk aplikasi macOS yang sudah dipaket. Di Windows dan Linux program milik pengguna yang sama masih bisa membaca memori Swarm, dan build pengembangan tidak termasuk. Penjaga peluncur adalah lapis kedua, bukan pengaman utamanya. Jawaban chat tetap dicatat "User (chat, unattested)" dengan batas 1.3.7.
- Pesan yang diketik sebelum 1.3.8 tidak membawa penanda, sehingga tidak bisa lagi dikutip sebagai jawaban (`quote-not-verified`). Jawab di kartu, atau ketik ulang jawabannya.
- Sebuah sesi yang punya password server masih bisa menyuruh sesi lain bertindak dengan bukti yang sah. Pegangan misi menghentikan penulisan silang oleh sesi yang jujur, tetapi tidak menghentikan satu sesi menyuruh sesi lain; tidak ada catatan chat yang mendapat wewenang dari situ.
- Sesudah B1 hilang pula permintaan Keychain yang dulu muncul bila berkas aplikasi diubah lalu ditandatangani ulang. Berkas aplikasi di `/Applications/Swarm.app` bisa ditulis oleh pengguna sendiri, sehingga perubahan seperti itu kini tidak memicu dialog apa pun.
- Bahwa B1 benar-benar menghilangkan semua pembacaan Keychain saat start, dan bahwa sertifikat add-in Office tetap terbaca, baru dibuktikan pada build 1.3.8 dengan pemilik hadir.
- Penghapusan otomatis revisi Studio lama belum berubah (H138-17): 1.3.8 tetap hanya menandai. Peninjauannya menunggu uji langsung 1.3.7 dan keputusan pemilik.
- Undo di menu ditolak sesudah patch dipasang, karena patch memakai `migration=forward` seperti 1.3.7.
- Teks panduan tidak membuktikan perilaku. Pertanyaan data lama, pegangan misi, dan jenis diagram baru masih harus diuji langsung sesudah aplikasi dipasang.

Sumber: `docs/2026-11-25_swarm_1_3_8_hotfix/` (identification/02_structured.md revisi 2, masterplan/01_specs_reconciliation.md, masterplan/00_names_register.md, masterplan/03_size_budget.md, research/04_security_impact.md, research/04b_s1_sync_replay.md, research/03_keychain_options.md, research/03_c5_prompt_cache.md, decisions/decisions.md termasuk U25 sampai U30 dan C1 sampai C47, delegation_progress/rows/).

---

## 1.3.7 (2026-11-23)

Rilis cara kerja misi besar, dibangun di branch `release/1.3.7` dari `320726ebaa` (kepala `release/1.3.6`). Pemilik melihat misi dokumen, desain, dan riset yang besar berjalan tanpa pegangan: baris ditutup dalam hitungan detik tanpa hasil, persetujuan datang dari subagen, jawaban di chat tidak tercatat di misi, berkas final tercecer, dan kunci diagram menimpa gambar. Jawabannya ada di lima kelompok yang disetujui pemilik (U1): alur misi enterprise, keutuhan Mission Control, keputusan yang tersinkron dengan chat, berkas final dan revisi, serta judul, kunci, dan catatan diagram. Atas keputusan pemilik pada 2026-11-24 (U12) ada kelompok keenam: basis data proyek, tempat data dari pengumpulan dan riset disimpan dan dihitung, sehingga angka dalam laporan bisa ditelusuri ke sumbernya. Basis data Mission Control mendapat satu migrasi baru (0012), sehingga patch ini dipasang sebagai `migration=forward` dan Undo di menu ditolak sesudah dipasang (lihat Batasan).

**Alur misi enterprise**
1. Skill bawaan baru `enterprise-mission` memandu pekerjaan dokumen, desain, dan riset tingkat G3 dari inventaris awal sampai revisi dan berkas final, dalam sebelas langkah (S0 sampai S10). Skill ini menggantikan bagian 8 dari draf skill `gsp-workflow-norms` (U3), dan jumlah skill bawaan naik dari 16 menjadi 17.
2. Misi G3 tidak lagi dibatasi jumlah barisnya. Brief yang membatasi jumlah baris dianggap salah dan diangkat sebagai isu. Skill `swarm-grading` menunjuk ke skill baru ini, dan `swarm-workflow` mendapat satu baris penunjuk.
3. Kartu architect mendapat tabel inventaris dengan rumus jumlah baris dan daftar periksa mandiri SR-1 sampai SR-8; kartu request-translator mendapat bagian kontrak cakupan.
4. Rencana misi kini diperiksa saat dibuat dan saat baris ditambah (PV-01 sampai PV-10). Empat kesalahan ditolak dengan `PLAN_INVALID`: ketergantungan kontrak sintesis pada baris yang bukan spesifikasi, baris gerbang yang tidak dipegang controller, agen thinker di tingkat pekerja, dan output yang tidak menyebut berkas atau dokumen. Temuan lain hanya peringatan. Baris gerbang kini otomatis dipegang controller.

**Keutuhan Mission Control**
5. Hanya orang yang menyetujui misi, dan hanya lewat opsi yang berarti setuju. Persetujuan oleh subagen ditolak (`APPROVE_BY_SUBAGENT`), begitu pula persetujuan selagi permintaan keputusan masih terbuka (`APPROVAL_REQUEST_OPEN`) atau dengan jawaban yang bukan persetujuan (`APPROVAL_ANSWER_NOT_APPROVE`).
6. Baris hanya boleh selesai dengan hasil nyata. Baris harus dijalankan dulu lalu ditutup di panggilan berikutnya (`DONE_WITHOUT_START`), dan output yang dinyatakan harus ada serta lebih baru dari saat baris dimulai (`OUTPUT_MISSING`, `OUTPUT_STALE`). Baris tanpa output yang dinyatakan ditandai belum terbukti. Baris yang terikat ke dokumen Studio dan pemeriksaannya memuat `merge-check` ditolak saat ditutup bila ada bab yang belum lengkap (`CHAPTER_INCOMPLETE`): bab tanpa teks judul, bab yang tidak dibuka dengan paragraf, atau gambar tanpa nomor dan keterangan. Baris lain tidak menjalankan pemeriksaan ini.
7. Satu baris boleh dipecah menjadi paling banyak 40 anak, dan baris tidak bisa selesai selama ada anak yang masih terbuka (`CHILDREN_OPEN`).
8. Hal terbuka dicatat sebagai temuan dengan item, dibawa ke misi lanjutan, dan hal milik pemilik hanya bisa ditutup oleh pemilik dengan keputusan yang tercatat sah.
9. Sesudah persetujuan, rencana diubah dengan memensiunkan baris dan menambah baris pengganti. Menulis ulang agen, judul, output, fase, atau jenis baris di tempat ditolak (`ROW_REWRITE_REFUSED`).
10. Satu id misi dipegang satu sesi (`MISSION_ID_TAKEN`). Pegangan yang lebih tua dari 6 jam ditampilkan sebagai basi, dan agen bertanya kepada orang sebelum mengambil alih.
11. Panel Mission Control menunjukkan umur detak setiap baris, baris yang ditutup terlalu cepat atau macet, serta status "Idle, waiting for you" bila misi menunggu orang. Aplikasi memberi pemberitahuan saat misi selesai, menunggu orang, atau dibuka kembali.

**Keputusan tersinkron dengan chat**
12. Permintaan keputusan di misi dan jawaban di chat kini satu jalur: jawaban di salah satunya menutup keduanya. Agen mencatat jawaban chat dengan mengutip kata-kata orang persis, dan kutipan itu dicocokkan dengan pesan orang yang sebenarnya, bukan dengan pesan agen, ringkasan, atau hasil alat.
13. Jawaban dari chat dicatat sebagai "User (chat, unattested)", tidak setara dengan jawaban di kartu. Jawaban chat tidak pernah menyetujui misi, tidak membuka gerbang, rilis, atau publikasi, dan tidak menutup hal milik pemilik. Kutipan pendek seperti "ok" hanya berlaku untuk opsi yang direkomendasikan atau opsi yang namanya disebut, dan satu kutipan tidak boleh dipakai untuk dua permintaan.
14. Permintaan yang menggantikan permintaan lama menyebut yang lama, sehingga yang lama ditarik. Kartu keputusan muncul di dekat kolom ketik dengan label "Answered in chat" dan kutipannya ditampilkan sebagai teks biasa, dan kolom ketik menunjukkan berapa keputusan yang menunggu.
15. Misi yang sudah selesai bisa dibuka kembali untuk revisi atau perluasan, tetapi hanya atas kata orang dan hanya ke draf, sehingga baris baru tetap perlu persetujuan orang. Pekerjaan lanjutan lain menjadi misi baru yang menunjuk misi induknya.

**Berkas final dan huruf revisi**
16. Berkas final kini disimpan di `docs/<misi>/11_deliverables/`, fase bernomor sesudah `10_report` (U2). Misi lama tetap memakai `deliverables/` dan tetap terbaca. Agen tidak boleh menulis sendiri ke folder itu atau ke akar folder misi lewat alat tulis (`MISSION_ROOT_WRITE`); hanya render yang menyalin ke sana.
17. Render mengikuti misi dan baris yang sedang dikerjakan, dan bisa berjalan di latar dengan `wait` false lalu ditanya lewat `jobId`. Ekspor misi menulis `README.md` dan tidak menimpa folder berkas final. Kepala Mission Control dan panel deliverable menunjukkan berkas final terbaru, dan aplikasi desktop bisa membuka dan menunjukkannya di Finder.
18. Revisi B atau C sebuah dokumen diminta lewat satu permintaan keputusan, dan orang menjawabnya di kartu. Bila orang meminta Rev B atau C di chat, agen mengajukan satu permintaan itu.
19. Revisi Studio lama yang sudah digantikan hanya ditandai sesudah render seluruh dokumen yang terverifikasi; tidak ada yang dihapus (OQ-3).

**Agen dan sesi**
20. Jawaban akhir researcher kini disimpan otomatis ke `docs/<misi>/02_research/`.
21. Setiap giliran dan setiap brief subagen dimulai dengan baris "Project folder:", sehingga agen tidak lagi mencari berkas proyek di Default Project. Berkas aturan yang dimuat dari luar proyek ditandai sebagai berkas di luar proyek.
22. Eskalasi yang tidak dijawab atau jawabannya tidak sah kini menghasilkan `ESCALATION_NO_ANSWER` dengan alasannya; agen melanjutkan dan mencatat panggilan itu.

**Diagram**
23. Judul diagram menjadi bidang resmi dan berisi kesimpulan gambar; `notes` dicetak sebagai CATATAN; kunci dibuat otomatis dari simbol yang dipakai dengan label KETERANGAN (KEY dalam bahasa Inggris), dan `legend` bisa berupa pasangan simbol dan label. Contoh garis dan kotak kini tergambar di kunci, di SVG, HTML, dan DOCX.
24. Judul, kunci, catatan, dan sumber mendapat pita yang dicadangkan sebelum simpul dan garis ditempatkan (U5). Kunci yang tidak muat dipecah ke lebih banyak kolom atau baris, tinggi gambar ditambah, atau ditolak dengan `DATUM-33-pita`, dan tidak pernah digambar di atas gambar. Ada dua jalan mundur yang diputuskan pemilik, dan pada keduanya kunci memang dipersingkat. Pertama, bila contoh garis dan kotak membuat gambar melampaui batasnya padahal kunci teks seperti di 1.3.6 masih muat, kunci dicetak sebagai teks saja dengan pemberitahuan `KEY_SAMPLE_TEXT_ONLY`, supaya kapasitas 1.3.6 tidak turun (C41). Kedua, bila gambar sudah dekat batas tingginya dan kunci teks pun tidak muat, baris kunci bawaan yang dibuat otomatis dihilangkan dengan pemberitahuan `KEY_DEFAULT_ROWS_DROPPED`; baris dari penulis dan baris simbol selalu tetap ada (U8). Sesudah pemberitahuan itu agen wajib memutuskan: bila arti yang hilang penting bagi pembaca, agen menyesuaikan atau menggambar ulang gambar (menulis legenda untuk arti itu, memendekkan label, memecah gambar, atau memakai lembar yang lebih lebar), dan bila tidak penting, agen menulis alasannya di catatan baris (U9).
25. Gambar yang diekspor sendiri (SVG dan PNG) membawa judul, kunci, catatan, dan SUMBER. Lembar A3 dan A1 dengan bingkai, kisi zona, dan blok judul hanya berlaku untuk ekspor gambar yang berdiri sendiri. Di dalam dokumen, pengaturan lembar diabaikan dengan pemberitahuan `SHEET_IN_DOCUMENT`. PNG lembar dibuat seukuran kertas dengan resolusi 300 dpi. Pita tingkat diberi nomor bila muat. Batas keras tetap 25 simpul. Target spesifikasi 13 sampai 20 simpul pada lebar 166 mm belum tercapai untuk semua gambar: pada korpus contoh pemilik di lebar 166 mm hasilnya 17 gambar lolos, 18 tergambar dengan cacat, dan 19 ditolak, dibanding 13, 15, dan 26 di 1.3.6.
26. Penomoran cadangan "Gambar 0.0" dihapus. Lint baru DATUM-40 dan DATUM-41 memberi pemberitahuan untuk kunci dan untuk judul yang hanya mengulang keterangan gambar. Halaman yang hampir kosong karena gambar kini dideteksi dan dilaporkan (`PAGE_NEAR_EMPTY`), belum dirapikan otomatis.

**Versi**
27. Versi rilis naik ke 1.3.7 di aplikasi desktop, Studio, dan lockfile, dan versi manifest add-in Office naik ke 1.0.0.6.

**Perbaikan sesudah uji jalan misi dan render ulang (C75, C77)**
28. Baris gerbang hanya bisa selesai sesudah orang menjawab permintaan keputusan yang menyebut baris itu di `blockingRows`, dan jawaban itu harus datang sesudah rencana disetujui. Tanpa jawaban itu baris ditolak dengan `GATE_UNDECIDED`. Jawaban pengendali, jawaban subagen, dan persetujuan rencana tidak dihitung. Pertanyaan cakupan hanya boleh terbuka satu per misi, dan pertanyaan cakupan yang baru harus menyebut yang lama di `supersedes` (`SCOPE_OPEN`). Aturan rencana untuk baris yang ditambah dalam satu panggilan kini dinilai sekali untuk semua baris itu bersama-sama.
29. Dokumen Studio milik sebuah baris kini ditutup berdasarkan pemeriksaan tulisnya, yaitu dokumen lengkap dan status rilis tidak gagal, tanpa harus dirender dulu. Render seluruh dokumen hanya dilakukan di gerbang S9-1 dan S10-1, dengan `mission` dan baris render (`row`) agar salinan proyeknya tercatat di baris itu. Setiap entri `finalFiles` membawa `fileId` untuk `studio_file_verify`. Bila sebuah baris ditolak `OUTPUT_STALE` karena render dibuat tanpa `row`, petunjuk langkah berikutnya kini menyebut `mission` dan `row`.
30. Dua garis penghubung yang berbeda tidak lagi tergambar sebagai satu garis. Router memberi masing-masing garis jalurnya sendiri, dan pemeriksaan baru `GEOM_EDGE_SHARED` menggagalkan gambar bila pasangan itu tidak bisa dipisahkan.
31. Kotak subjek utama kini digambar seperti standar pemilik: kotak polos dengan garis tepi aksen yang lebih tebal, tanpa arsir. Contoh "subjek utama" di kunci mengikuti bentuk yang sama.
32. Lajur di bawah blok judul pada lembar A3 dan A1 berbingkai kini berbahasa Indonesia dan mengikuti register block DATUM (Bab 07 bagian 7.4): `GSP · <nomor gambar>`, `REV <huruf> · <tanggal>`, `LEMBAR n DARI N`, dan klasifikasi. Label blok judul TANGGAL menjadi TANGGAL TERBIT.

**Basis data proyek (kelompok G, U12 sampai U17)**

Kelompok ini masuk ke 1.3.7 atas keputusan pemilik pada 2026-11-24 (U12) dan disetujui di gerbang G-GATE (U15). Tujuannya satu: data besar dari pengumpulan dan riset disimpan dan dihitung di basis data, bukan diurai dari berkas md, sehingga angka dalam laporan bisa ditelusuri ke sumbernya.

33. Setiap proyek kini bisa punya satu basis data lokal, berupa satu berkas SQLite di folder proyek. Basis data ini wajib dalam misi enterprise: langkah S0 membuatnya, dan inventaris misi tinggal di sana. Di misi lain pemakaiannya pilihan.
34. Semua berkasnya ada di `docs/00_register/`: berkas data di `data/project.sqlite`, cadangan sebelum perubahan struktur di `data/backups/`, daftar istilah di `glossary.md`, dan daftar sumber di `sources.md`.
35. Agen memakai tujuh alat baru di kelompok alat `missions`, dan orang tidak pernah menulis atau membaca SQL:
    - `studio_data_open` membuka atau membuat basis data proyek dan menampilkan isinya secara ringkas.
    - `studio_data_import` memasukkan sumber mentah (CSV, XLSX, JSON, tabel Markdown) dengan kolom seperti aslinya.
    - `studio_data_concept` mencatat arti baru di kamus arti, termasuk singkatan proyek.
    - `studio_data_migrate` mengubah struktur tabel lewat migrasi bernomor yang bisa dibalik, dengan cadangan lebih dulu.
    - `studio_data_upsert` menulis data ke tabel entitas yang baku, lengkap dengan rujukan sumbernya.
    - `studio_data_query` menjalankan kueri baca saja dan bisa menyimpannya dengan nomor Q yang bisa dikutip.
    - `studio_data_check` mencocokkan angka dan istilah dalam dokumen dengan hasil kueri dan daftar istilah.
36. Nama tabel dan kolom mengikuti standar yang dijaga alat, bukan selera agen. Nama ditulis dalam bahasa Inggris (U13), misalnya `ent_vendor`, `source_ref`, dan `product.price`; penjelasan, arti istilah, dan jawaban kepada orang tetap dalam bahasa Indonesia. Ada tiga lapis dengan pola nama tetap: data mentah `src_`, entitas baku `ent_` (dengan relasi `rel_`), dan tampilan analisis `v_`. Setiap tabel entitas membawa kolom wajib seperti id yang mudah dibaca, rujukan sumber, misi dan baris yang menulisnya, waktu dibuat dan diubah, serta status. Baris tidak pernah dihapus, hanya ditandai usang.
37. Kamus arti menjaga aturan satu arti, satu nama. Setiap atribut adalah satu konsep dengan tipe, satuan, penjelasan, dan sinonim. Nama baru yang artinya sudah ada ditolak dengan daftar calon yang sudah ada, dan dua nama yang sama sesudah dinormalkan tidak bisa dipaksa masuk. Satuan tidak menjadi bagian nama. Singkatan hanya boleh dari daftar rilis yang berisi 36 singkatan, termasuk istilah sehari-hari proyek pemilik seperti CCTV, VMS, PIDS, BOQ, RAB, dan HPS (C95). Singkatan lain untuk satu proyek perlu keputusan yang tercatat, dan keputusan itu boleh dicatat oleh agen asalkan tercatat dan bisa diperiksa (U14, U15).
38. Pengumpulan data masuk ke basis data (U16). Dalam proyek yang punya basis data, sumber yang dikumpulkan dan catatan yang diambil darinya disimpan di basis data. Catatan baris, laporan kerja, dan berkas riset hanya mencatat bahwa data sudah masuk: apa, berapa banyak, dan dari sumber mana. Baris pengumpulan yang ditandai ditolak bila tidak ada bukti impor atau penulisan (`DATA_COLLECTION_NOT_STORED`), dan tabel data mentah panjang di berkas md diberi peringatan (`DATA_RAW_IN_MARKDOWN`).
39. Analisis dan perhitungan hanya lewat kueri (U17). Baris analisis yang ditandai ditutup dengan bukti kueri, bukan dengan angka dari berkas md (`ANALYSIS_WITHOUT_QUERY`). Angka dalam dokumen mengutip kueri yang tersimpan atau tampilan analisis, sehingga setiap angka punya asal yang bisa diperiksa ulang. Di proyek yang punya basis data, rencana misi memberi peringatan PV-11 bila ada baris yang tampak seperti pengumpulan atau analisis tetapi belum ditandai.
40. Pemeriksaan angka di S9. Sebelum dokumen final, `studio_data_check` mencocokkan setiap angka yang dikutip dengan hasil kuerinya saat ini. Baris pemeriksaan S9 ditolak bila ada angka yang tidak cocok atau rujukan yang tidak dikenal (`DATA_CHECK_NOT_CLEAN`).
41. Pertentangan antarsumber dicatat sebagai temuan (U14). Bila dua sumber memberi nilai berbeda untuk hal yang sama, keduanya disimpan, pertentangan dicatat sebagai temuan di misi, dan sisi yang kalah ditandai usang saat diselesaikan. Tidak ada yang dihapus. Pertentangan terbuka tampil di Mission Control tetapi tidak menghalangi S9 dan S10.
42. Daftar istilah dibuat dari kamus arti. `glossary.md` ditulis ulang oleh alat sesudah setiap perubahan, di dalam transaksi yang sama, sehingga berkas dan basis data tidak pernah berbeda. Berkas yang diubah tangan ditolak. Blok daftar istilah di templat Studio diisi dari kamus yang sama, sehingga istilah data dan istilah dokumen selalu sama.
43. Mission Control mendapat satu baris data di panel yang sudah ada, misalnya "Data proyek: 3 sumber, 4 entitas, 1.420 baris, 12 konflik terbuka". Baris ini tidak tampil bila proyek tidak punya basis data, dan berwarna peringatan bila ada pertentangan terbuka.
44. Saat misi dipindah ke folder grup, `docs/00_register/` ikut disalin (U14, U15). Asalnya tidak pernah dipindah atau dihapus, dan asal salinan dicatat di `carry.json`. Berkas data hanya disalin sesudah dipastikan tidak sedang dipakai. Bila grup sudah punya register sendiri, misi tetap dipindah, salinan dilewati, dan sebuah temuan dicatat.
45. Dua skill bawaan baru: `database-standard` (aturan nama, kolom wajib, relasi, kamus arti, pengumpulan, analisis, dan pemeriksaan) dan `project-glossary` (cara membuat dan memakai daftar istilah proyek). Jumlah skill bawaan naik dari 17 menjadi 19.
46. Keamanan. Kueri hanya bisa membaca: penulisan, lampiran berkas lain, perluasan SQLite, dan kueri rekursif ditolak, serta hanya satu perintah per panggilan. Kueri berjalan di proses terpisah dengan batas waktu 5 detik; proses itu dimatikan dan diganti bila waktunya habis, sehingga kueri yang terlalu berat tidak membuat aplikasi macet. Struktur berkas data diperiksa saat dibuka dan setiap kali strukturnya berubah, terhadap objek yang dibuat Swarm sendiri (tabel tetap, objek dari migrasi yang tercatat, dan tabel hasil impor). Berkas dengan trigger, tampilan, tabel, atau indeks asing ditolak (`DATA_FILE_FOREIGN`) dan tidak disentuh.
47. Impor kini lebih tahan terhadap berkas yang sengaja dibuat merusak. Setiap impor punya batas waktu 10 detik, dan pada berkas XLSX satu tag yang lebih panjang dari 32.768 karakter ditolak. Keduanya ditolak dengan `DATA_IMPORT_TOO_LARGE`, dengan batas `time` atau `xlsx-tag`. Bila waktunya habis, pecah berkasnya atau ekspor ke CSV lalu impor lagi. Penolakan yang dicatat di log aplikasi hanya membawa kode dan jumlah, dan berkas data disebut dengan path di dalam proyek, bukan path lengkap di disk. Kueri yang membaca `attr_value` kini menyebut sumber data di balik konsep yang dibacanya pada baris `data-log:`.

**Batasan yang diketahui**
- Undo di menu ditolak sesudah patch dipasang. Patch dari 1.2.0 ke 1.3.7 memakai `migration=forward` karena migrasi 0012 menambah tabel dan kolom di basis data Mission Control. Untuk kembali ke 1.3.6, langkah turun 0012 harus dijalankan dengan sengaja pada basis data yang sudah dicadangkan, lalu 1.3.6 dipasang. Bila sudah ada data baru, langkah turun itu perlu persetujuan kehilangan data dan membuang anak baris, hal terbuka, perluasan misi, asal keputusan, dan catatan berkas di `11_deliverables` (berkasnya sendiri tetap di disk).
- Jawaban dari chat tidak terbukti berasal dari orang. Agen yang punya akses shell, atau program lain milik pengguna yang sama di Mac ini, bisa memalsukan jawaban yang tercatat dari chat. Jawaban palsu itu bisa memilih salah satu opsi pada permintaan keputusan, atau membuka kembali misi yang sudah selesai ke draf. Jawaban itu tidak pernah bisa menyetujui misi, membuka gerbang, menjawab permintaan yang hanya boleh dijawab orang, menutup hal milik pemilik, atau mengesahkan huruf revisi. Celah serupa sudah ada di 1.3.6 untuk persetujuan mandiri mode otonom dan tidak dibuat oleh 1.3.7. Perbaikannya (penanda asal pada pesan yang dibuat aplikasi, dan penjaga shell atau kunci pemanggil per peluncuran) direncanakan untuk 1.3.8.
- Sesi akar lain masih bisa menulis ke misi yang sedang dipegang sesi pertama; penolakannya kandidat 1.3.8.
- Tidak ada penghapusan otomatis revisi Studio lama. Revisi hanya ditandai; penghapusan tetap tindakan operator (OQ-3).
- Halaman yang hampir kosong hanya dideteksi dan dilaporkan; perapian otomatisnya pindah ke 1.3.8 (OQ-2).
- Butir P3 pindah ke 1.3.8 (U4): transisi pending ke done dan kode error `update_row` (B7), penyelidikan cache prompt (C5), dan jenis diagram baru (F11). Kelompok E (HTML saksi dan penggantian gambar figur) tidak termasuk 1.3.7.
- Penulisan ke `11_deliverables` lewat shell tidak dicegah; yang ditolak hanya alat tulis agen. Berkas yang ditimpa lewat shell kehilangan label Verified di daftar deliverable, karena daftar itu menghitung ulang sidik berkas sebelum menampilkan label.
- Sampel korpus 12.3 dan 20.4 ditolak pada lebar 128 mm karena gambarnya terlalu padat; lebar korpus sendiri 166 mm.
- Sampel korpus 18.2 tergambar lengkap pada 166 mm, tetapi masih membawa cacat rute garis `GEOM_EDGE_ALONG`.
- Pembacaan JSON dengan `python3` sebagai perintah baca tidak dibangun; perintah itu tetap ditolak.
- Berkas aturan global Anda tercantum di `instructions` dalam `~/.config/swarm/swarm.jsonc` dan berada di `Documents/Default Project/docs/2026-11-09_gsp-workflow-adopsi-swarm/adopsi/install/gsp-core-rules.md`. Setiap sesi dan subagen membacanya, dan foldernya membuat agen mencari berkas proyek di Default Project. 1.3.7 menandainya sebagai berkas di luar proyek dan tidak mengubah konfigurasi Anda. Bila ingin, pindahkan berkas itu ke `~/.config/swarm/gsp-core-rules.md` dan ubah entrinya ke path itu.
- Teks panduan tidak membuktikan perilaku. Alur misi enterprise, sinkron keputusan, dan pita diagram masih harus diuji langsung dengan misi sungguhan sesudah aplikasi dipasang.
- Rumus Excel yang tidak punya nilai tersimpan masuk ke basis data sebagai sel kosong, karena rumus tidak pernah dihitung saat impor. Pada berkas uji GSP UJI RAB.xlsx ada 9 rumus seperti itu. Balasan impor menyebut jumlah rumusnya, dan agen diminta memberi tahu orang. Jalan keluarnya: buka berkas itu di Excel lalu simpan (atau ekspor ke CSV) sebelum mengandalkan kolom tersebut. Agen tidak boleh mengisinya dengan hitungan tangan.
- Basis data proyek dan proses kueri terpisah baru diuji di lingkungan pengembangan. Pemeriksaan bahwa `node:sqlite` dan proses kueri benar-benar ikut dan berjalan di aplikasi yang sudah dipaket masih harus dilakukan saat pembangunan (baris G-V7) dan dalam uji langsung pemilik. Bila proses kueri tidak ada di paket, kueri ditolak dengan `DATA_QUERY_UNAVAILABLE`, bukan dijalankan tanpa batas waktu.
- Tampilan analisis (`v_`) hanya bisa dibuat di host aplikasi, yang punya `node:sqlite`. Di lingkungan uji berbasis bun pembuatan tampilan ditolak dengan `DATA_QUERY_UNAVAILABLE`, sehingga uji jalan G-13 mengutip kueri tersimpan, bukan tampilan. Pembuatan dan pengutipan tampilan diuji di tes otomatis; di aplikasi yang dipaket ikut diperiksa di G-V7.
- Ringkasan data di Mission Control menghitung isi tabel dengan satu hitungan panjang. Pada tabel yang sangat besar hitungan itu tidak bisa dihentikan di tengah jalan, sehingga panel bisa lambat sesaat. Batas waktu dan penghentian paksa hanya berlaku untuk kueri agen, bukan untuk ringkasan ini.

Sumber: `docs/2026-11-23_swarm_1_3_7_patch/` (identification/02_structured.md revisi 2, identification/02_structured_g.md revisi 3b, masterplan/01_specs_reconciliation.md, masterplan/01_specs_g_register.md revisi 3, research/04_security_impact.md, masterplan/01_specs_c_runtime.md bagian 2.5, decisions/decisions.md termasuk U12 sampai U18 dan C83 sampai C130, delegation_progress/rows/) dan `docs/2026-11-24_swarm_database_plan/00_owner_notes.md`.

---

## 1.3.6 (2026-11-20)

Rilis cara kerja tim agen, dibangun di branch `release/1.3.6` dari `a745c76256` (kepala `release/1.3.5` termasuk perbaikan installer Windows). Pemilik melihat Swarm memperlakukan setiap permintaan sebagai permintaan sederhana: permintaan besar mendapat jalur sependek permintaan kecil, hasil analisis dan desain tipis, pelaksana mengambil jalan pintas, dan verifier menemukan kesalahan terlambat dan kebanyakan lewat linter. Jawabannya ada empat: setiap permintaan diberi tingkat G0 sampai G3 sebelum jalurnya dipilih, dua agen bawaan baru (analyst dan architect) dengan kartu peran masing-masing, protokol tim yang mengatur jalur isu sampai ke agen utama, dan tipe misi baru `design`. Perubahan sistem dibatasi: Mission Control hanya mendapat satu tipe misi baru sebagai data, tanpa perubahan basis data, skema, atau transisi tahap. Sampai catatan ini ditulis, kode sedang dikerjakan dan diuji per bagian; aplikasi belum dibangun, belum dipasang, dan belum diuji langsung.

**Tingkat permintaan dan jenis alur kerja**
1. Sebelum memilih jalur, agen utama memberi setiap permintaan satu tingkat: G0 Langsung (pertanyaan, pencarian, atau satu edit yang jelas pada paling banyak satu berkas), G1 Standar (satu domain, sekitar dua sampai lima berkas, risiko rendah), G2 Kompleks (lebih dari satu domain, perlu spesifikasi atau riset luar, sebab belum jelas, atau lebih dari lima berkas), dan G3 Enterprise (deliverable desain, banyak pemangku kepentingan, risiko keamanan, data atau rilis, atau dampak yang sulit dibalik). Kriteria tertinggi yang terpenuhi menentukan tingkatnya, dan bila ragu dipilih tingkat yang lebih tinggi.
2. G0 tetap secepat sekarang: tanpa misi dan tanpa dokumen kerja. G1 mendapat rencana dan misi dengan coder dan verifier. G2 menambahkan usulan dari request-translator, rincian dari task-architect, baris riset, paling sedikit satu peran analyst, dan spesifikasi sebelum implementasi. G3 menambahkan misi `design` (atau baris desain) dengan solution-architect dan system-designer, paling sedikit dua peran analyst, baris tinjauan keamanan, dan persetujuan orang sesudah desain.
3. Tingkat dicatat sebagai satu keputusan misi yang diawali `Grade G<n> <Name>; workflow <type-id>; criteria: ...`, atau di berkas keputusan bila Studio tidak tersedia. Penilaian ulang adalah keputusan baru yang menggantikan keputusan lama.
4. Jenis alur kerja dipilih terpisah dari tingkat: direct, enhancement, new-project, refactor, migration, debug, research, design, document, dan administration. Masing-masing punya tipe misi bawaan; migration selalu membawa baris rollback.

**Agen bawaan baru: analyst dan architect**
5. Agen `analyst` menangani analisis per peran: data, product, business, system, market, document, dan PM. Agen `architect` menangani rincian misi, desain solusi, dan desain sistem. Keduanya tidak mengubah kode.
6. Izin kedua agen sama persis dengan izin planner, tidak lebih luas: jalur Markdown yang sama, perintah shell baca saja yang sama, dan akses baca Studio yang sama tanpa alat tulis Studio. Kesamaan ini dibuktikan oleh uji baru yang membandingkan izin ketiga agen. Keduanya memakai tingkat model thinker, sama seperti planner, di peta tingkat aplikasi desktop dan di Mission Control.
7. Agen planner kini hanya memegang dua peran: request-translator dan project-planner. Prompt planner dan verifier ditulis ulang sesuai peran barunya, sedangkan prompt data-collector hanya mendapat satu butir serah terima baru. Jumlah subagen spesialis naik dari lima menjadi tujuh.
8. Nama peran yang dipakai di delegasi diterjemahkan ke agen kelompoknya. Nama baru: project-planner (ke planner); product-analyst, business-analyst, system-analyst, dan market-analyst (ke analyst); solution-architect dan system-designer (ke architect). Nama lama data-analyst, document-analyst, dan pm-analyst kini menuju analyst, dan task-architect menuju architect. Setiap nama peran membawa satu baris yang menyebut skill dan bagian kartu yang harus dimuat.

**Enam skill bawaan baru**
9. `swarm-grading`: cara menentukan tingkat dan jenis alur kerja, cara mencatatnya, baris dan gerbang per tingkat, dan cara misi tumbuh lewat keputusan.
10. `planner-roles`, `analyst-roles`, dan `architect-roles`: satu kartu per peran dengan enam bagian yang sama (kapan dipakai, masukan, langkah, keluaran, standar mutu, serah terima). Project-planner wajib pada misi G3 yang punya lebih dari 12 baris atau lebih dari tiga gelombang kerja; di luar itu perannya opsional. Kartu task-architect memuat tabel baris dengan sebelas kolom.
11. `design-spec`: standar mutu untuk HLD, LLD, diagram blueprint, dan spesifikasi alur kerja, tempat dokumen desain disimpan (Markdown di folder kerja dan dokumen Studio bila tersedia), serta cara menjalankan misi desain. Skill ini dimuat otomatis pada misi bertipe `design`.
12. `team-protocol`: jaringan tim, jalur isu, mediasi, serta prinsip pelaksana dan verifier (butir 14 sampai 18).
13. Jumlah skill bawaan naik dari 10 menjadi 16, dan keenam nama baru menjadi nama yang dicadangkan.

**Jalur isu dan mediasi**
14. Tim berbentuk bintang: setiap subagen melapor hanya kepada agen utama. Isu adalah apa pun yang tidak diselesaikan oleh spesifikasi barisnya, misalnya aturan yang bertentangan dengan tugas, kebutuhan yang tidak jelas, perubahan di luar berkas barisnya, pemeriksaan yang tetap gagal, risiko terhadap data atau berkas orang, atau jalan pintas yang tergoda diambil. Subagen menuliskannya sebagai baris `ISSUE I<baris>-<n>` dengan tingkat keparahan, bukti, dan usulan pemilik, dan tidak menyelesaikannya sendiri.
15. Setiap isu melewati tahap raised, recorded, mediated, dan resolved, atau escalated kepada orang. Hanya agen utama yang mencatat temuan dan keputusan di misi, dan ia memilih satu dari lima cara mediasi: perbaiki sekarang, baris baru, terima, tunda, atau tanya orang. Tidak ada agen yang menjawab permintaan keputusan; jawaban itu milik orang.

**Prinsip pelaksana dan verifier**
16. Pelaksana membaca aturan, kebutuhan, dan tujuan di balik tugas sebelum menulis kode, lalu bekerja langkah demi langkah tanpa jalan pintas: tanpa stub, tanpa pemeriksaan yang dilewati, dan tanpa error yang dibungkam.
17. Verifier menilai hasil dengan bukti terkuat lebih dulu: menjalankan hasilnya seperti orang memakainya, lalu melihat sendiri tampilan yang dirender, baru kemudian uji otomatis serta lint dan typecheck. Semua jenis bukti yang ada tetap dijalankan, dan uji yang hijau tidak pernah mengalahkan hasil yang gagal dijalankan atau tampilan yang salah. Putusannya PASS, PASS-WITH-FINDINGS, atau FAIL. Perbaikan diusulkan sebagai baris `HEAL` dan tidak pernah diterapkan sendiri oleh verifier; batas tiga kali percobaan tidak berubah.
18. Data-collector menyerahkan fakta beserta sumbernya, celah, dan pertanyaan terbuka kepada analyst pada pekerjaan G2 dan G3.

**Mission Control**
19. Tipe misi baru `design` (versi 1) dengan lima fase: identifikasi, analisis, desain tingkat tinggi, desain tingkat rendah, dan tinjauan. Tipe ini ditambahkan di urutan terakhir sebagai data; empat tipe lama, basis data, skema, dan migrasinya tidak berubah, dan misi yang tersimpan tetap terbaca bila Swarm kembali ke 1.3.5. Uji kompatibilitas baru membuktikan hal ini.
20. Skill Mission Control menyebut analyst dan architect pada tingkat thinker dan sebagai agen yang boleh membaca misi, serta menjelaskan pencatatan tingkat dan kapan memakai tipe `design`.

**Versi**
21. Versi rilis naik ke 1.3.6 di aplikasi desktop, Studio, dan lockfile, dan versi manifest add-in Office naik ke 1.0.0.5.

**Batasan yang diketahui**
- Teks panduan tidak membuktikan perilaku. Tingkat, peran, dan jalur isu baru teruji sebagai teks dan izin; uji langsung dengan permintaan sungguhan masih harus dijalankan sesudah aplikasi dipasang.
- Enam skill baru menambah ukuran prompt di setiap sesi.
- Label tampilan untuk tipe `design` dan untuk agen baru di panel aplikasi belum dibuat.
- Tabel ketergantungan baris untuk misi desain belum ada di skill `design-spec`; skill itu baru memuat uraian per fase. Ditunda ke 1.3.7.
- Butir sistem di backlog 1.3.6 (antara lain penjaga pengulangan untuk semua alat dan aturan pemeriksa bahasa yang belum punya definisi) tidak termasuk patch ini.

Sumber: `docs/2026-11-20_swarm_1_3_6_patch/` (identification/02_structured.md revisi 2, research/03_analysis.md bagian 9, masterplan/01_specs_a_grading_workflow.md, masterplan/01_specs_b_analyst_design_team.md, masterplan/01_specs_c_execution_discipline.md, masterplan/01_specs_d_mission_control.md, decisions/decisions.md, implementation/).

---

## 1.3.5 (2026-11-18)

Rilis add-in Office dan penutupan backlog 1.3.4, dibangun di branch `release/1.3.5` dari `85648d380c` (main sesudah 1.3.4). Isinya: add-in Office kini membaca seluruh dokumen dan mengubahnya di tempat, delapan butir backlog dan dua temuan add-in ditutup, skill komunikasi Swarm diperkaya dari manual penulisan pemilik, dan atas permintaan pemilik tanggal 19 November ditambahkan tanda sumber PUSTAKA, label revisi baru, sisa backlog keamanan, add-in dan Studio, serta perintah /init yang baru. Sampai catatan ini ditulis, kode sudah lulus uji per bagian dan tinjauan, tetapi aplikasi belum dibangun, belum dipasang, dan belum diuji di Word dan Excel terpasang; pemeriksaan singkat Word 16.115 dan Excel 16.115 di mesin pemilik sudah dijalankan sebelum jalur edit dibangun.

**Add-in Office: memahami dan mengubah dokumen yang terbuka**
1. Agen kini memahami seluruh dokumen. Setiap giliran membawa kerangka dokumen yang terbuka (judul bagian, paragraf dan tabel di Word; sheet, area terpakai, nilai dan rumus di Excel) beserta rujukan seleksi bila ada, dan agen dapat membaca bagian mana pun secara bertahap (paling banyak 200 paragraf atau 10.000 sel per bacaan, 80 bacaan per giliran). Teks tersembunyi dan teks yang sudah dihapus terlacak tidak ikut dibaca. Tombol cakupan seleksi atau seluruh dokumen dihapus karena konteks kini otomatis.
2. Edit diterapkan langsung di dokumen yang terbuka, tanpa salin-tempel dan tanpa konfirmasi per edit; agen hanya menyentuh berkas yang terbuka di panel. Di Word, setiap ganti, sisip, dan hapus ditulis sebagai tracked changes atas nama pengguna, sehingga dapat diterima atau ditolak seperti revisi biasa; bila tracked changes tidak tersedia, edit ditolak dan tidak pernah ditulis tanpa pelacakan. Di Excel, nilai ditulis langsung (paling banyak 2.000 sel per aksi), satu Cmd+Z membatalkan satu tulisan agen, dan panel menyimpan salinan sel sebelumnya untuk tombol Revert. Teks yang diawali `=`, `+`, `-` atau `@` ditulis sebagai teks, bukan rumus, dan sel berumus tidak ditimpa kecuali agen memintanya secara tegas.
3. Rumus Excel hanya masuk lewat satu aksi tegas, set formula; teks balasan tidak pernah menjadi rumus. Rumus diperiksa sebelum ditulis: fungsi yang menjangkau ke luar workbook (tautan ke berkas lain, WEBSERVICE, FILTERXML, fungsi makro lama, dan sejenisnya) ditolak dengan alasan yang menyebut fungsinya, dan rumus harus memakai pemisah koma.
4. Agen memeriksa hasilnya sendiri. Setiap aksi tulis membaca ulang bagian yang diubah di dalam aksi yang sama dan melaporkan apakah hasilnya cocok dengan maksudnya; tulisan yang gagal atau tidak cocok dilaporkan, bukan disembunyikan.
5. Balasan akhir berupa laporan singkat tentang apa yang diubah dan di mana (paragraf, bagian, sel, sheet) serta apa yang tidak dilakukan, bukan isi dokumen lengkap.
6. Daftar aktivitas di bawah setiap giliran menampilkan bacaan dan edit agen, alasan bila sebuah aksi ditolak, dan tautan yang memilih lokasinya di dokumen; edit Excel punya tombol Revert di daftar itu.
7. Keamanan. Sesi add-in hanya mendapat aksi Office yang terdaftar (baca, edit, set formula), bukan seluruh alat Swarm, dan alat MCP tidak tersedia di sesi itu. Hasil aksi hanya diterima dari panel: rute hasil kini hanya milik orang, juga bila mode otonom menyala dengan aturan izin "izinkan semua", sehingga agen tidak dapat memalsukan hasil lewat panggilan langsung ke server. Jumlah tulisan dibatasi 40 per giliran, permintaan ganda dengan id yang sama tidak dieksekusi dua kali, dan konten dokumen diperlakukan sebagai data, bukan perintah.
8. Versi manifest add-in naik ke 1.0.0.4.

**Backlog yang ditutup**
9. T-02. Membuat misi dengan baris tanpa fase kini memberi peringatan bila semua baris jatuh ke fase pertama, lengkap dengan daftar fase tipe misi itu; dryRun menampilkannya sebelum apa pun disimpan.
10. T-03. Skill Mission Control dan alur kerja Swarm kini meminta laporan akhir menyebut setiap objek Studio yang dibuat atau diubah (misi termasuk draf, dokumen, draf skill) beserta id-nya.
11. T-04. Simpan ulang draf skill dengan nama yang sama memang menimpa draf itu (sesuai rancangan, bukan cacat penyimpanan); pesan keluarannya kini mengatakan draf lama diganti dan menyebut bila draf bernama sama menunggu di lingkup lain.
12. T-05. Menyetujui draf yang menggantikan skill proyek yang sudah disetujui tidak lagi ditolak SKILL_CHANGED ketika skill bernama sama juga ada di folder global; perubahan berkas yang nyata tetap ditolak.
13. T-13. Folder kerja render yang tertinggal di folder sementara dibersihkan saat Studio mulai: folder yang pemiliknya sudah mati atau yang berumur lebih dari 7 hari (folder milik proses ini sendiri tidak pernah), dan folder bentuk lama tanpa penanda pemilik yang berumur lebih dari 24 jam, dihapus; jumlahnya dicatat di log.
14. T-14. Menambah gambar swimlane lewat `studio_edit` ke dokumen TERBIT dengan lembar kendali tidak lagi gagal dengan HTTP 500; penolakan integritas yang masih terjadi kini bernama STRUCTURE_INTEGRITY_REFUSED dan menyebut blok yang berbeda.
15. T-15. Baris draf pada misi dokumen kini mendapat keluaran bawaan yang menyebut kunci dokumennya, dan baris itu tidak bisa pindah ke tinjau atau selesai sebelum ada dokumen misi yang membawa kunci tersebut (DELIVERABLE_NOT_BOUND, dengan langkah perbaikannya).
16. T-16. Kegagalan lint D16 untuk kolofon cap terbitan kini menyebut cara mengisinya (slot cover lewat `studio_slot_fill`), `studio_template_get` mendaftar bagian wajib di luar slot per tier, dan skill house-style memakai kalimat yang sama.
17. F-132-5. Giliran Office yang berakhir tanpa teks tidak lagi tampil sebagai gelembung kosong; panel menampilkan pemberitahuan dengan tombol Retry, dan agen diminta selalu menutup dengan laporan singkat.
18. FI-1. Seleksi kosong tidak lagi berarti "No context": giliran membawa konteks seluruh dokumen, dan label di panel menyebut berkas, atau berkas dan seleksi.

**Komunikasi**
19. Skill `gsp-document-prose` ditulis ulang menjadi skill komunikasi Swarm untuk dokumen dan chat dalam bahasa Indonesia dan Inggris, termasuk laporan kerja singkat dan bentuk laporan add-in Office. Isinya diambil dari manual penulisan Indonesia Rev B, manual penulisan Inggris Rev D, dan kartu chat pemilik, disesuaikan dengan Swarm; jumlah skill bawaan tetap 10.
20. Skill `diagram-flow` mendapat resep alur baru (antara lain aliran pesan antar pool dan batas jumlah langkah per lebar gambar), dan contoh yang dulu menyuruh agen mengisi `labels_verified: true` diperbaiki: penanda itu hanya boleh diberikan orang.
21. House style mengikuti manual Rev B: tingkat klasifikasi ditanyakan dan tidak dipilih sendiri, dan kalimat PPN serta kolofon disesuaikan. Aturan tanda sumber yang semula hanya untuk dokumen kerja internal diganti oleh aturan pada butir 23.
22. Lint Studio mendapat lima aturan bahasa baru dari pemeriksa penulisan pemilik, semuanya hanya melapor dan tidak pernah menggagalkan dokumen: istilah teknis di prosa (C-30), konsistensi format angka (C-33), panjang kalimat (C-38), daftar kata tidak baku (C-A4), dan kata peremeh (C-16.6). Alat baru `studio_text_check` memeriksa teks lepas, termasuk balasan chat, dengan aturan yang sama ditambah enam aturan chat. Pemisah kalimat Studio kini linear pada teks panjang.

**Tanda sumber dan label revisi**
23. Tanda sumber kelima, PUSTAKA (◫), dipakai untuk sumber yang diterbitkan untuk publik, seperti buku dan artikel. Penanda lama `[PUBLIC-SOURCE]` kini dibaca sebagai PUSTAKA. Di semua dokumen, hanya tanda PEMASOK (◇) dan PUSTAKA beserta nilai penilaian sumbernya yang dicetak. Tanda untuk data internal, seperti TERUKUR, tetap wajib ada sebagai data tetapi tidak lagi dicetak, dan legenda DATUM-34 hanya meminta baris untuk tanda yang dicetak. Data dan putusan rilis dokumen yang sudah tersimpan tidak berubah. Dengan ini konflik tanda di dokumen eksternal yang tercatat di awal 1.3.5 (U11) selesai lewat keputusan U12 dan U16.
24. Label revisi kini satu bentuk, `Rev C.012`: huruf terbit diikuti nomor revisi tiga digit. Bentuk ini dipakai di nama berkas, salinan di folder proyek (misalnya `012-GSP-KT-XI-2026 Rev C.012.pdf`), chip di panel misi, ekspor misi, dan muka dokumen (sampul, punggung, footer). Salinan lama bernama seperti `RevA rev7` tetap sah dan tetap lolos pemeriksaan. Render ulang revisi lama menghasilkan berkas baru dengan nama baru; berkas lama dan catatannya tetap ada.
25. Huruf terbit hanya diubah oleh pengguna. Agen yang mencoba mengubahnya ditolak dan tidak ada yang disimpan. Agen boleh mengusulkan huruf berikutnya lewat permintaan keputusan, tetapi hanya bila huruf saat ini sudah benar-benar terbit, yaitu revisinya final dan rilisnya lulus. Huruf baru ditulis sesudah pengguna menyetujuinya.

**Add-in Office: sisa backlog**
26. Aksi Office yang sama persis untuk keenam kalinya berturut-turut kini ditolak sebelum sampai ke dokumen, dan aksi Office yang masih terbuka ditutup ketika giliran berakhir.
27. Hasil aksi dari panel hanya diterima bila membawa kode rahasia per peluncuran yang ditambahkan oleh jembatan aplikasi desktop, sehingga hasil palsu lewat panggilan langsung ke server tidak terhitung. Pemeriksaan "hanya orang" yang gagal membaca sebuah panggilan kini menolak panggilan itu, bukan meloloskannya. Panel hanya dapat membuat sesi untuk host pasangannya sendiri.
28. Penjaga rumus Excel kini memakai daftar fungsi bawaan Excel (505 fungsi). Rumus yang memanggil nama yang bukan fungsi bawaan dan bukan nama terdefinisi di workbook ditolak sebelum ditulis. Set formula menolak menulis ke sel yang sedang diisi spill rumus lain dan menyebut sel rumus tersebut. Seleksi Excel yang besar dibaca hanya sampai 200 sel yang dipakai prompt, dan bacaan yang terpotong menyebut baris mana yang masih perlu dibaca.
29. Balasan yang berakhir dengan teks kosong kini menampilkan "The model returned no answer." dengan tombol Retry. Chat yang dibuka ulang kembali menampilkan daftar aksi Office yang sudah dijalankan, dalam mode baca saja dan tanpa tombol Revert.

**Studio: sisa backlog**
30. Templat dengan dua lembar kendali, atau pengaturan jenis grafik yang tersimpan, tidak lagi membuat penulisan dokumen TERBIT atau SERAH gagal dengan STRUCTURE_INTEGRITY_REFUSED.
31. Baris yang keluarannya menyebut kunci dokumennya sendiri kini ditolak DELIVERABLE_NOT_BOUND sampai dokumen dengan kunci itu terikat, juga ketika dokumen lain sudah terikat ke baris tersebut.
32. Aturan lint C-30 tidak lagi melaporkan tanda PEMASOK, PUSTAKA, atau nilai penilaian sumber di dalam prosa, dan kini menangkap identifier huruf campuran. Pemisah kalimat tidak lagi memotong kalimat sesudah singkatan seperti "Profile S." atau "Table B.", sehingga C-38 tidak lagi salah hitung.
33. Skill house-style, skill komunikasi, skill Mission Control, dan panduan agen Studio memakai aturan tanda sumber dan label revisi yang baru.

**Perintah /init**
34. /init kini mengenalkan Swarm pada cara kerja pengguna: alur kerja, Studio dan Mission Control sebagai alat kerja utama, Obsidian sebagai memori praktis, indeks knowledge library, dan gaya bahasa sesuai skill. Peta library disimpan sebagai paling banyak delapan catatan memori jenis "init" dengan tiga tingkat kedalaman (tahap kerja, kelompok folder atau domain, dan baris penunjuk), lalu diganti per kunci ketika /init dijalankan ulang. /init juga memeriksa Studio, Mission Control, vault, dan skill bahasa.
35. /init tidak pernah mengganti persona yang sudah dibuat pengguna. Ia hanya memperbarui blok bertanda miliknya di SWARM.md atau AGENTS.md. Swarm menolak tulisan yang mengubah teks di luar blok itu, baris yang diedit pengguna di dalam blok tidak boleh dibuang, dan di berkas yang belum punya blok /init hanya menambahkan di akhir. Catatan memori buatan atau editan pengguna tidak pernah diganti. Di akhir, subagen init-check yang hanya membaca (alat init_check) membandingkan blok /init dan catatan init dengan teks dan catatan pengguna. /init hanya membuang barisnya sendiri yang mengulang isi pengguna; topik yang mirip, sama, atau bertentangan dilaporkan sebagai usulan, dan teks serta catatan pengguna tidak pernah diubah.
36. SWARM.md kini termasuk berkas yang ditahan seperti AGENTS.md: dalam mode otonom, tulisan agen ke berkas itu menunggu persetujuan pengguna.

**Batasan yang diketahui**
- Untuk alat selain Office, panggilan identik keenam masih berjalan sekali sebelum penjaga pengulangan menghentikannya.
- Templat belum dapat mengubah glyph atau warna PUSTAKA.
- Fungsi Excel yang dirilis Microsoft sesudah daftar fungsi dibuat akan ditolak sampai daftar itu diperbarui.
- Saat Swarm dijalankan sebagai server tanpa aplikasi desktop, hasil panel belum memakai kode rahasia per peluncuran.
- Sebab giliran Office pertama yang kosong (F-132-5) belum ditemukan; yang diperbaiki adalah gejalanya.
- /init: perubahan yang dibuat agen di dalam blok atas permintaan pengguna dianggap teks Swarm pada /init berikutnya. Penghapusan berkas, penulisan lewat shell, dan penanda yang berada di dalam blok kode belum dijaga.
- PowerPoint dan Outlook belum didukung.
- Ditunda ke 1.3.6 (keputusan U18 dan C64, `report/backlog_1_3_6.md`): penjaga pengulangan untuk semua alat di tingkat processor, aturan pemeriksa yang belum punya definisi di manual (C-14, C-21, C-24, C-26a, C-28, C-29) dan aturan berbasis makna, ambang lint sebagai parameter templat, pemeriksa diagram GG-04/05/12 sebagai cacat preview, pemecahan berkas excel.ts, jawaban 503 dini sidecar beserta koreksi komentar harness uji, serta sisa temuan lama F-SG2-4, F-10, F-11 dan F-132-1 sampai 4.

Sumber: `docs/2026-11-18_swarm_1_3_5_patch/` (masterplan/01_specs.md, masterplan/03_comm_spec.md, masterplan/04_spec_rev_pustaka_backlog.md, masterplan/05_spec_init.md, report/backlog_1_3_6.md, decisions/decisions.md, implementation/, test/00_s5_live_check.md); temuan asal di `docs/2026-11-18_swarm_1_3_3_uji_diagram/test/03_temuan.md` dan `docs/2026-11-17_swarm_1_3_2_patch/test/01_live_test_installed.md`.

---

## 1.3.4 (2026-11-18)

Rilis perbaikan dari uji diagram GSP pada 1.3.3 terpasang, dibangun di branch `release/1.3.4` dari `8ab639f506`. Fokusnya satu masalah: pada 18 November Swarm 1.3.3 dua kali berhenti karena memori proses utama habis saat lima sesi merender dokumen. Penyebabnya ditemukan, diperbaiki, dan diukur pada build uji; tiga masalah yang muncul di sekitar crash itu ikut diperbaiki.

**Diperbaiki**
1. Kebocoran memori render. Menu klik kanan dipasang untuk seluruh aplikasi dan tidak pernah melepas jendela yang sudah ditutup, sehingga setiap jendela render tersembunyi beserta HTML dokumennya (9 sampai 18 MB per render) tertahan di memori. Pada build 1.3.3 heap proses utama naik ke 1.090 MB sesudah 106 render dan crash di sekitar 3.800 MB. Menu kini dipasang per jendela dan dilepas saat jendela ditutup, dan jendela render dibongkar sampai habis sesudah tiap job. Dengan beban yang sama heap tinggal 46 MB sesudah 117 render dan 28 MB sesudah 325 render.
2. Peringatan memori kini muncul tepat waktu. Pemantau dulu hanya membaca RSS, yang di macOS turun karena kompresi memori, sehingga tawaran buka ulang tidak pernah muncul sebelum crash. Kini ambang 2.700 MB dan 3.300 MB dibandingkan dengan nilai yang lebih besar antara RSS dan heap.
3. Render yang terputus tidak lagi menyumbat. Job render yang sedang berjalan saat Swarm crash atau dibuka ulang dulu tetap berstatus RUNNING selamanya dan menolak render ulang revisi yang sama (RENDER_IN_PROGRESS). Saat Studio mulai, job seperti itu kini ditutup sebagai FAILED dengan kode RENDER_INTERRUPTED.

**Baru**
4. Restart dari menu Swarm dan tombol buka ulang pada peringatan memori kini melanjutkan kerja agen. Dulu keduanya menghentikan server dengan cara yang menandai giliran yang sedang berjalan sebagai dihentikan, sehingga sesi diam sampai diberi pesan. Kini server menyerahkan giliran itu ke proses berikutnya, yang melanjutkannya sendiri. Keluar lewat Quit tetap menghentikan giliran.
5. Persetujuan mode otonom dibawa sekali melewati restart yang dimulai oleh orang (keputusan pemilik U4). Persetujuan disimpan di satu berkas yang hanya dapat dibaca pengguna, dibaca sekali lalu dihapus, ditolak bila umurnya lebih dari dua menit, dan hanya berlaku untuk lingkup sesi dan folder. Sesudah crash, orang tetap diminta menyetujui ulang seperti di 1.3.3.
6. Brief whats-new untuk agen kini mencakup 1.3.2, 1.3.3, dan 1.3.4, dan build berhenti (gerbang WHATS-NEW) bila brief tidak punya bagian untuk versi yang dibangun atau CHANGELOG tidak punya judulnya. 1.3.3 terkirim dengan brief yang berhenti di 1.3.1.

**Terbukti pada build uji**
Restart di tengah lima render pada build `a8f57f5719`: proses baru hidup dalam dua detik, sesi melanjutkan sendiri tanpa permintaan izin, dua job yang terputus ditutup RENDER_INTERRUPTED, lalu kelima render ulang selesai SUCCEEDED dan giliran berakhir normal. Kedua basis data lolos `PRAGMA quick_check`.

**Batasan yang diketahui**
- Langkah model pertama sesudah restart bisa makan beberapa menit bila server model sedang sibuk (terukur 488 detik pada uji); itu antrean server, bukan macet.
- Menyetujui draf skill yang menggantikan skill proyek yang sudah disetujui masih ditolak SKILL_CHANGED sampai skill lama dipindahkan (T-05); belum diperbaiki di rilis ini.
- Patch 1.3.4 belum dipasang dan belum diuji pada sesi kerja penuh di mesin pemilik.

Sumber: `docs/2026-11-18_swarm_1_3_3_uji_diagram/` (test/03_temuan.md T-06, T-07, T-10, T-12; leak/01_investigasi.md; test/01_log.md; decisions/decisions.md U1, U4); commit `77b78fc0e5`, `e7796e7dba`, `a795f0fd75`, `a8f57f5719`, `8ab639f506`.

---

## 1.3.3 (2026-11-18)

Rilis perbaikan dari 29 butir spek patch 1.3.3, dibangun di branch `release/1.3.3` dari `office-addin` d463b707b9 (isi 1.3.2 terpasang). Sampai catatan ini ditulis, kode sudah lulus uji penuh dan tinjauan, tetapi aplikasi belum dibangun, belum dipasang, dan belum diuji di mesin pengguna. Karena itu kriteria terima yang hanya bisa diukur di aplikasi terpasang masih menunggu penerimaan; tiap butir di bawah menyebut bagian yang sudah terbukti dan bagian yang belum. Butir yang hanya sebagian ditandai "Sebagian".

**Mission Control**
1. Panggilan alat yang ditulis sebagai teks tidak lagi mengakhiri giliran. Bila jawaban akhir model berisi panggilan alat terdaftar dengan argumen yang lolos skema (bentuk `<tool_call><function=...>` maupun bentuk `nama {json}`), sesi menyisipkan satu pesan koreksi dan melanjutkan; langkah akhir yang kosong sementara ada baris misi `running` juga dilanjutkan. Paling banyak dua koreksi berturut-turut, dan panggilan dari teks tidak pernah dijalankan langsung. Jawaban biasa yang memuat JSON contoh tidak memicu apa pun. Belum terbukti: uji 20 pembuatan misi pada lima sesi sejajar menunggu aplikasi terpasang.
2. Giliran yang berakhir tanpa kerja kini menyebut alasannya (panggilan tertulis sebagai teks, alat server tidak tersedia, langkah kosong) di panel Activity dan di log, dan daftar alat menunggu sambung-ulang MCP yang sedang berjalan sehingga alat Studio tidak lagi hilang diam-diam. Hasil subagen yang selesai juga tidak lagi dibaca sebagai akhir giliran induk.
3. Skill Mission Control ditulis ulang dan disatukan dengan skill operasi misi. Semua contoh berbentuk `nama {json}` dibuang, nama alat ditulis persis seperti yang dapat dipanggil, ada tabel perpindahan status dan tabel medan baris, batas permintaan keputusan dinyatakan, dan gerbang selesai ditulis sebagai prosedur. Ada uji yang memastikan setiap nama alat di skill terdaftar.
4. Sebagian. Membuat misi cukup dengan id, judul, tipe, dan daftar judul langkah; medan lain terisi bawaan di sisi server. Penolakan skema dan perpindahan status mengembalikan `corrected` (argumen siap kirim) atau daftar medan yang salah dengan nilai sahnya. Diputar ulang terhadap 51 penolakan nyata, hanya 19 yang menjadi lolos; target spek 35 dari 42 tidak tercapai, dan 8 dari 27 penolakan skema hanya mendapat daftar medan karena pembetulan pastinya tidak ada.
5. Gerbang tutup baris kini merinci per keluaran apa yang kurang, termasuk aturan lint yang tidak dijalankan dan halaman tanpa gambar saksi. Dokumen yang belum diperiksa mata manusia tidak lagi ditolak: baris ditutup dengan penanda "menunggu pemeriksa". Dari tiga penolakan nyata yang diputar ulang, dua kini tertutup dan satu tetap ditolak dengan sebab yang dapat dikerjakan agen.
6. Sesudah pemadatan otomatis, pesan lanjut diawali perintah membaca keadaan misi, dan ringkasan memuat id misi, baris yang berjalan, kunci yang dipegang, dan pustaka yang berlaku untuk baris itu. Tiap giliran menerima satu baris fakta (token terpakai, batas, ambang padat), dan skill menyatakan bahwa berhenti karena "konteks penuh" hanya sah di atas ambang. Belum terbukti: tidak ada henti "konteks penuh" di bawah 85 persen pada uji penerimaan.
7. Perintah baca murni di dalam proyek dan skrip yang dibundel di skill bawaan kini termasuk perintah rutin sehingga tidak ditahan. Sesudah aplikasi dibuka ulang, sesi yang tadinya otonom menampilkan satu permintaan persetujuan ulang pada dialog yang sudah ada; sebelumnya mode bertahan dan persetujuan hilang diam-diam. Persetujuan tetap milik pengguna.
8. Sebagian. Berkas dokumen (DOCX, PDF, HTML) dari render yang terverifikasi disalin ke `<proyek>/deliverables/<id-misi>/` dengan sha256 dicocokkan, tanpa agen perlu mengirim `downloadDir`. Baris berkeluaran dokumen tidak bisa pindah ke tinjau atau selesai bila berkasnya tidak ada atau hash-nya beda (kode `DELIVERABLE_NOT_IN_PROJECT`), dan Mission Control menampilkan tautan Buka dan Pratinjau pada baris, kartu keputusan, dan ringkasan misi, tanpa panel baru. Batasan: Pratinjau hanya bekerja bila folder misi sama dengan folder sesi (selain itu hanya Buka); laporan kerja dan berkas pendukung belum ikut disalin; berkas gambar hasil render tidak disalin ke proyek.

**Diagram dan dokumen Studio**
9. Sebagian. Blok gambar dan chart menerima `width` (`text` 128 mm atau `full` 166 mm) yang dihormati sama oleh pratinjau dan render; kolom terakhir graph tidak lagi ditempatkan tepat di tepi, pesan kapasitas menghitung dari lebar yang dipakai dan menawarkan `full` atau pecah, dan tabel kapasitas per keluarga dan lebar dibuat dari render nyata dan tersedia bagi agen. Gambar 16.6 pada manual tetap belum bersih: ia terpecah 13 dan 8 simpul dan kedua bagian terender, tetapi masih membawa cacat perutean garis.
10. Chart jadwal W-07 kini dapat ditulis: tugas, mulai, selesai, float, kritis, milestone, garis status, dan satuan waktu memakai satu kontrak untuk tulis, pratinjau, dan render. Kasus rujukan jadwal manual lolos; pemeriksaan oleh mata manusia masih terutang.
11. Tata letak label diperbaiki: baris KUNCI dan SUMBER di bawah isi gambar, tidak ada arsir di belakang teks, label garis tidak menimpa garis wadah, huruf sumber label (Mb/s, kW) dipertahankan, anggaran label dihitung dari ruang yang ada, satu bentuk baris kunci, simpul sendirian memakai lebar bawaan, dan ujung pesan pada garis hidup tidak ditolak. Pada 16 spec putaran 2 yang dirender ulang: 0 kunci tercoret, 0 label di arsir, 0 label di garis wadah, 0 beda huruf. Satu pengecualian terukur: hub yang melintasi celah berjudul wadah tetap direntang.
12. Simpul penghubung luar-halaman (`offpage`) membawa `ref` dan dicocokkan dengan kembarannya di gambar tujuan; labelnya dibangkitkan dari nomor gambar sebenarnya ("ke Gambar 2.2"). Tanpa kembaran atau tanpa `ref`, render ditolak dengan `OFFPAGE_UNPAIRED`, dan penolakan kapasitas menawarkan kerangka pecahan dua bagian dengan pasangan sudah terisi.
13. Medan yang diterima kini dicetak atau ditolak: `{{kunci}}` yang tidak terisi ditolak di pratinjau, lint, dan render (termasuk di prosa dan sel tabel), `notes[]` dicetak sebagai baris catatan, `external` tingkat simpul dibaca seperti `class.external`, `tiers[]` berlabel diterima, dan awalan SUMBER ganda hilang (28 menjadi 0 pada 33 spec putaran 1).
14. Jenis garis tidak lagi berebut anggaran warna: pola garis dan tanda asal nilai tidak dihitung sebagai warna, sehingga enam jenis garis manual dapat dipakai bersama. Penjaga anggaran tetap ada, tetapi dengan palet sekarang ia tidak dapat tercapai oleh spec nyata.
15. Sebagian. Pratinjau menjalankan pemeriksaan yang sama dengan render dan menyebut pemeriksaan yang hanya mungkin saat render sebagai "belum diperiksa". Dari enam gambar yang dulu lolos pratinjau lalu ditolak render, dua yang dapat dibangun ulang kini ditolak sama seperti render, dan empat tidak dapat diverifikasi karena masukan aslinya tidak ada.
16. Sebagian. `studio_render` mengembalikan path tiap berkas gambar, skrip pembingkai lembar dibundel di skill diagram dengan path tetap, dan SVG berbingkai diterima lewat `studio_asset_put` (diperiksa, lalu disimpan sebagai PNG 300 dpi) dan dicetak pada lebar pilihan. Pengubahan ke PNG diuji dengan jembatan tiruan, bukan perenderan Electron sungguhan, dan enam lembar p3 yang tertahan terbit hanya sesudah dibingkai ulang; batas lebar (128 mm menjadi 142 mm, 166 mm menjadi 180 mm) tertulis di skill.
17. Render kini membuat gambar saksi untuk setiap halaman bergambar tanpa batas 12, dan satu alat mengembalikan path semuanya. Spec yang diubah agen dikirim dengan `labels_verified: false`; agen yang mengirim `true` ditolak; hanya keputusan bertanda pengguna yang menaikkannya. Dokumen dirender berstatus draf dengan tanda "label belum diperiksa manusia" di lembar kendali, dan laporan lint menyebut aturan yang tidak dijalankan beserta sebabnya. Batasan: sekitar 17 gambar per permintaan keputusan pemeriksaan label; bila perender tidak ada, hasilnya dinyatakan "render owed".
18. Impor ulang bab mempertahankan blok gambar dan chart atau menolak dengan daftar blok yang akan hilang; `baseRevisionNo` dihormati saat impor; pagar ```chart ditolak; nilai negatif pada chart ditolak saat tulis; `studio_edit` dan `studio_write` menerima bentuk blok gambar yang sama; pesan "/edits must be array" menyebut medan yang benar-benar salah.
19. Edit tidak lagi merender seluruh dokumen (sepuluh edit berurutan: dari sepuluh render menjadi nol). Penulisan ganda blok dihapus, retensi revisi (10 revisi, tanda hapus-lunak 14 hari, cadangan sebelum pembersihan) dan vacuum ditambahkan dengan migrasi yang dapat dibatalkan, ditambah indeks kunci asing yang membuat pembersihan 17 menit menjadi 17,7 detik. Pada salinan toko 1,84 GB hasilnya 0,84 GB tanpa kehilangan satu pun revisi rujukan; perkiraan 0,35 GB tidak tercapai. Migrasi pada toko hidup belum dijalankan.
20. Sebagian. Lint peringatan baru untuk huruf kecil sesudah titik dan kalimat tanpa predikat (pada naskah rujukan: 18 temuan, presisi 9 dari 10), lint bukti caption, dan strip klasifikasi, kolofon, serta cap sampul kini diambil dari satu medan. Lint bukti caption hanya menangkap 5 dari 10 gambar putaran 1 yang caption-nya tidak terbukti (presisi 8 dari 10): sisanya bertumpu pada kata biasa atau kontradiksi makna yang tidak dapat dibaca aman tanpa parser.

**Pustaka pengetahuan teknis GSP**
21. Indeks struktur dan indeks pemicu dibangkitkan dari pustaka bawaan saat staging build dan dimuat sebagai ringkasan 4,0 KB di badan skill (batas 4096 byte); staging gagal bila ada domain tanpa kata pemicu atau urutan baca. Staging membutuhkan python3 versi 3.7 ke atas di mesin build. Deskripsi skill menyebut nama pustaka dalam beberapa bahasa dan kata domain utama.
22. Pemicu di tengah misi tidak lagi bergantung pada ingatan model: saat misi dibuat dan saat baris menjadi `running`, judul dan uraian dicocokkan dengan indeks pemicu, hasilnya disimpan di baris, dan balasan alat memuatnya. Baris berpustaka tidak dapat `done` tanpa membaca berkas pustaka atau mencatat alasan satu baris (`KNOWLEDGE_NOT_CONSULTED`). Belum terbukti: 10 dari 13 sesi teknis membaca pustaka tanpa disuruh menunggu aplikasi terpasang.
23. Skill, templat, dan panduan menyebut "pustaka pengetahuan teknis GSP" pada penyebutan pertama lalu "pustaka teknis", dan lint dokumen memperingatkan singkatan internal di judul, caption, dan paragraf. Nama folder lama hanya muncul sebagai lokasi berkas.
24. Paket rujukan diagram (indeks, 30 halaman contoh, tabel kapasitas, cara membingkai) dibundel bersama skill diagram di luar `app.asar`, masuk indeks pemicu, dan dapat dibaca lewat alat baca pustaka dengan path `skill:<nama>/<path>`. Paket sekitar 4,5 MB; batas ukuran `app.asar` dibuat fleksibel atas keputusan pemilik.

**Kestabilan**
25. Pendengar JS untuk sinyal crash dihapus agar kehabisan heap mengakhiri proses dan dapat dipulihkan, memori proses utama dicatat berkala dengan tawaran buka ulang terkendali di ambang, dan jembatan PDF kini berbatas waktu 8 detik dengan sebab yang benar. Penyebab pertumbuhan memori yang terukur adalah penggabungan potongan soket jembatan dengan HTML pemeriksaan halaman sebaris: permintaan 4 MiB dari 1.030 MB dialokasikan menjadi 4 MB, RSS dari 425 menjadi 88 MB, dan permintaan jadi sekitar 13,9 KB. Belum terbukti: lima sesi sejajar selama dua jam menunggu aplikasi terpasang; angka pemantau adalah RSS, sedangkan angka insiden adalah footprint macOS, sehingga tawaran buka ulang bisa terlambat.
26. Permintaan berikutnya sesudah ada gambar kini mengulang yang sebelumnya byte demi byte (diukur pada 20 gambar, MCP tersambung, melewati tengah malam): gambar tidak mengubah byte permintaan, sedangkan yang berubah (prompt sistem saat MCP tersambung, tanggal di tengah malam, pemangkasan keluaran alat lama) dipindahkan atau distabilkan, dan baris fakta konteks diletakkan di pesan terbaru. Token ter-cache dicatat per langkah di log. Belum terbukti: lebih dari 90 persen awalan dari cache pada konteks 20 gambar nyata.

**Skill**
27. Skill `gsp-diagram-standard` (43 KB) ditambah tujuh pelajaran: daftar sambungan dan tag dicocokkan dengan sumber sebelum render, vonis kepatuhan mengutip bunyi aturan, gerbang mata membandingkan dengan halaman sumber, paritas memakai daftar benda wajib, tabel kapasitas per lebar, deliverable di folder proyek pada tahap tinjau, dan resep satu raster per halaman bergambar. Sepuluh id aturan dibetulkan dan klaim usang dibuang.
28. Skill `gsp-document-prose` berisi dua belas aturan dengan contoh sebelum dan sesudah, dan penulis dokumen memuatnya sebelum menulis prosa pembaca.
29. Skill `studio-mission-ops` disatukan ke skill Mission Control (tidak ada dua skill yang berbeda soal `running` ke `done`), dengan aturan baru: setiap angka turunan dihitung ulang oleh pihak kedua sebelum bab dikirim, dengan rumus dan sumbernya di tabel. Belum terbukti: tiga paket uji ulang pada 1.3.3 tanpa brief tambahan.

**Batasan yang diketahui**
- Kriteria terima yang membutuhkan aplikasi terpasang (butir 1, 6, 22, 25, 26, 29 dan uji klik di Mission Control) dilaporkan sebagian sampai pemilik menjalankannya pada build terpasang.
- Tanda `labels_verified: true` yang disetel agen sebelum 1.3.3 tidak direset otomatis; itu perubahan data pada toko hidup dan diputuskan pemilik saat uji penerimaan.
- Perutean garis umum pada mesin diagram besar di luar cakupan 1.3.3; Gambar 16.6 tetap contoh yang belum lolos.
- Toko Studio memakai migrasi baru (0009 sampai 0011) dengan jalur mundur; keduanya diuji pada salinan, belum pada toko hidup. Pembersihan revisi hanya dijalankan operator dengan cadangan.

**Catatan pemasangan**
- Rilis ini belum dibangun, belum ditandatangani, dan belum dipasang. Pembangunan, penandatanganan, dan pemasangan tetap langkah terpisah; tidak ada skrip build yang dijalankan untuk entri ini. Versi produk 1.3.3 sudah tercatat di semua konstanta rilis, dan versi manifest add-in Office naik ke 1.0.0.2 mengikuti kebijakan satu kenaikan per rilis.

Sumber: `docs/2026-11-17_swarm_1_3_3_patch/` (status_tasks.md, decisions/decisions.md: U1 sampai U9, C1 sampai C42) dan `docs/2026-11-17_swarm_studio_mc_guidance/handoff/patch_1_3_3/03_spek.md`.

## 1.3.2 (2026-11-16)

Hotfix logging dibangun dari `3206f23757` (1.3.1), digabung dengan pekerjaan add-in Office (merge `e4058bf99b`). Hotfix kasatmata: rilis ini menambahkan baris log, bukan mengubah perilaku. Tidak ada yang berubah pada alur misi, MCP, vault atau tampilan; yang berubah adalah apa yang tercatat di `opencode.log` saat sesuatu terjadi.

**Diperbaiki**
- Alat yang di-offer ke model kini tercatat. Setiap turn provider menulis satu baris `provider tool set` berisi `toolCount`, kontribusi tiap server MCP (`mcp.<nama-server>=<jumlah>`), `nonMcpCount`, dan `zeroToolServers` — daftar server yang **terkonfigurasi dan tidak dimatikan** tetapi tidak menyumbang satu alat pun. Sebelumnya tidak ada catatan tentang apa yang benar-benar dikirim, sehingga "alatnya tidak muncul" tidak bisa dibedakan dari "model tidak pernah memanggil". Barisnya dibatasi 2.048 byte, dan kalau terlalu banyak server, hitungan per server dikoersen jadi `mcpTotal` sementara yang terpotong selalu dinyatakan (`mcpCountsCoarsened`, `zeroToolServersOmitted`, `keysOmitted`) — tidak ada pemotongan yang diam-diam. Nama alat lengkap hanya ditulis pada kasus ada server yang nol kontribusi.
- Server aktif yang tidak menyumbang alat kini bersuara. Kalau server MCP terhubung, mengaku punya kapabilitas `tools`, dan hasilnya nol alat, muncul peringatan `connected server contributed no tools`. Yang tadinya paling sunyi — terhubung tapi nol — justru tidak tercatat sama sekali. Server yang sejak awal tidak mengaku punya alat (misalnya hanya prompts) sengaja tidak memicu peringatan ini, supaya tidak menjadi peringatan palsu pada tiap pergantian prompt.
- Kegagalan klien MCP tidak lagi menjadi status tanpa sebab. Kegagalan mengambil daftar alat dulu berubah jadi status `failed` dengan satu kalimat tetap; kini sebab yang sebenarnya ikut tertulis: `MCP create failed` membawa sebab yang diringkas, dan `server unavailable` membawa isi `status.error` sehingga alasan peluncur yang keluar dengan kode 3 masih terbaca. Sesi yang diinterupsi tetap tidak menulis baris ini, karena interupsi bukan kegagalan.
- Matinya sebuah koneksi kini tercatat alasannya. Koneksi yang masih hidup saat instance dimatikan dulu menghilang tanpa jejak; sekarang tiap klien yang hidup menulis satu baris `MCP connection closing` dengan `reason="instance disposed"` sebelum ditutup.
- stderr anak lokal akhirnya sampai ke log. Sampai 1.3.1, stderr anak MCP ditampung lalu dibuang. Kini tiap baris dibaca sejak anaknya dibuat — bukan setelah handshake selesai — jadi `BRIDGE_START`, `HOST_UNREACHABLE` dan `TOKEN_REJECTED` dari bridge datum-studio tetap ada meskipun bridge mati di tengah handshake. Sebelum ditulis, nilai kredensial disamarkan jadi `[redacted]` (pola Bearer/Basic/API key/secret/password/token, kredensial di dalam URL, dan rangkaian token panjang); sisinya dibatasi: maksimal 500 byte per baris, maksimal 1.000 baris per klien lalu satu baris `MCP server stderr truncated`, dan kegagalan baca menyatakan dirinya sendiri, bukan berhenti diam-diam. Isi stderr lainnya ditulis apa adanya, hanya jalurnya yang disamarkan.
- Nama alat yang tidak dikenal meninggalkan jejak. Panggilan yang tidak cocok dengan alat mana pun menulis satu baris `unknown tool name` dengan kandidat terdekat: `registered=…` kalau cuma satu, atau `candidates=… candidateCount=…` kalau lebih dari satu sama masuk akalnya — tidak lagi menunjuk satu secara sepihak. Jujur di sini: model sendiri sudah mendapat pesan dari AI SDK yang menyebut kunci yang terdaftar, jadi kontribusi 1.3.2 pada butir ini adalah jejak di log, bukan pesan baru untuk model.

**Baru**
- Add-in Office untuk Word dan Excel di macOS, mati sampai Anda menyalakannya lewat menu Swarm > Office Add-in > Enable. Panel add-in berbicara dengan Swarm lewat bridge HTTPS lokal di mesin ini, dan panel baru bisa memakai Swarm setelah Anda menyetujui pemasangannya di Swarm dengan memilih kode yang cocok dari tiga kode yang ditampilkan; sesi dari Office berjalan tanpa alat (tidak ada akses berkas, shell atau MCP) dan dengan prompt yang dirampingkan. Belum ada: Windows, PowerPoint, Outlook, dan Office di web. Hotfix log di atas tetap berlaku apa adanya; add-in ini satu-satunya perilaku baru di build gabungan ini, dan tidak menyala tanpa langkah Enable.

**Batasan yang diketahui**
- Rilis ini tidak bisa membuat model memanggil alat yang tidak ingin ia panggil. Buktinya justru menunjukkan alat-alatnya di-offer; yang belum pernah terbukti adalah panggilan keluarnya. 1.3.2 membuat keheningan itu mustahil tidak terlihat — ia tidak memperbaiki pembentukan misi.
- Kesimpulan audit kami sendiri ikut dikoreksi di sini: dugaan bahwa log-nya hilang itu salah. Log ada (42.507 baris diagnostik Electron di mesin ini) dan nol di antaranya menyebut kata kunci Studio. Karena itu rilis ini soal menampilkan, bukan soal mengangkut.
- F0 menyala tiap turn, bukan hanya saat daftar alat berubah. Emit-on-change sengaja ditunda ke 1.3.3 sampai volume minggu pertama setelah pemasangan terukur; yang ditunda pengendalian laju, bukan lebar — satu baris tipikalnya ≤ 256 byte dan plafon kerasnya 2.048 byte. Mematikan F0 atau membatasi F4 akan mengulangi kesalahan yang sama: membungkam saksi demi kerapian.
- Yang dengan sadar tidak ikut build ini: F5 (baca ulang deskriptor datum-studio dan batas reconnect per request) — teresklusi sebagai penyebab hilangnya panggilan dan menambah bidang ledak hotfix; batas kapasitas katalog seperti yang pernah diusulkan untuk Q4=A — dicabut, jalur itu dua kali terbukti tidak menyalurkan data ke store (C46); dan perbaikan kode pada proxy hasil stage — didokumentasikan sebagai batas di bawah, tidak diubah di sini.
- Proxy `swarm-web` hasil stage (C43). Di sebagian mesin tersimpan salinan proxy lama di `~/.swarm/setup/bin`, dan jalur itu tidak menyegarkannya sendiri. Pemulihannya: jalankan ulang pemasang tools dari aplikasi yang terpasang sekarang. **Jangan menghapus `~/.swarm/setup/bin`** untuk memaksa provision ulang — kelayakan stage hanya memeriksa bahwa berkasnya ada di sana, jadi menghapusnya bisa mematikan `swarm-web` tanpa ada yang memulihkannya (C44).
- Backlog yang sudah dicadangkan untuk 1.3.2 tidak dikonsumsi build ini. Item vault Obsidian lewat tautan simbolik (butir kedua di bagian 1.3.1) dan seluruh bekas backlog 1.3.1 (daftar B13-xx di bagian 1.3.0) tetap berstatus backlog. Nomor 1.3.2 di berkas ini dipakai untuk hotfix kasatmata ini, supaya tabrakan penomorannya terlihat dan tidak diam-diam.

**Catatan pemasangan**
- Patch menu 1.3.2 diterima oleh aplikasi 1.2.8 ke atas lewat satu berkas, `swarm-1.2.8-to-1.3.2.swarmpatch`, dengan `--migration none`: tidak ada migrasi data. Pembaruan ini juga membawa `Resources/office-addin/` (panel add-in Office); `~/.swarm/setup/` tetap tidak ditulis. Versi 1.1.x tetap memakai DMG.
- Tanda tangan dan pemasangan tetap langkah manusia: `make` tidak pernah menandatangani dan tidak menyentuh kunci privat, dan gerbang pemasangan masih menunggu jawaban Anda. Setelah 1.3.2 terpasang, Undo mengembalikan ke **1.2.8**, bukan ke 1.3.1; pemulihan dari build yang salah adalah membangun ulang dari branch dan memasang manual.
- Yang berubah bagi Anda hanya isinya `opencode.log`. Cara membacanya setelah pemasangan: cari baris `provider tool set` pada turn pertama, cek `mcp.datum-studio=` menyebut jumlah alat yang Anda harapkan, lalu cari `unknown tool name` bila panggilan tetap tidak muncul. Baris-baris inilah yang memutuskan bentuk 1.3.3, bukan perkiraan kita.

Sumber: keputusan U14, C30, C39, C58 sampai C60, C64, C65; commit `1922d81d44` (isi log) dan commit versi di branch yang sama; laporan `docs/2026-11-16_swarm_repo_work_history_study/`.

## 1.3.1 (2026-11-15)

Dibangun dari `b28f52c052` (1.3.0). Perbaikan cepat untuk satu masalah Obsidian yang Anda temui setelah memasang 1.3.0; tidak ada perubahan lain.

**Diperbaiki**
- Obsidian. Di 1.3.0, "Open graph in Obsidian" menolak dengan pesan "tutup Obsidian dulu" padahal Obsidian sudah tertutup, sehingga vault Swarm tidak pernah terdaftar dan Obsidian tidak terbuka. Penyebabnya: saat Obsidian tertutup, macOS menjawab pemeriksaan "apakah Obsidian berjalan" dengan satu baris kosong, bukan jawaban kosong, dan 1.3.0 menganggap jawaban itu belum pasti. Kini baris kosong dibaca sebagai "Obsidian tertutup": Swarm mendaftarkan vault lalu membuka Obsidian. Jawaban lain yang tidak dikenal tetap ditolak seperti sebelumnya, dan bila Obsidian memang terbuka, Swarm tetap meminta Anda menutupnya dulu.
- Pesan hasil di tampilan memori (terdaftar, tutup Obsidian dulu, tidak terdaftar) kini menyebut folder vault yang Anda atur, bukan folder bawaan.

**Batasan yang diketahui**
- Bila folder vault Swarm berupa tautan simbolik (symlink) dan Obsidian sudah mendaftarkannya lewat tautan itu, Obsidian bisa tetap menjawab "vault not found". Tambahkan folder aslinya di Obsidian ("Open folder as vault"). Masuk backlog 1.3.2.
- Backlog 1.3.1 yang disebut di bagian 1.3.0 kini menjadi backlog 1.3.2.

**Catatan pemasangan**
- Patch menu 1.3.1 terpasang pada 1.2.0 sampai 1.3.0 lewat satu berkas, `swarm-1.2.0-to-1.3.1.swarmpatch`, dengan `--migration none`: tidak ada migrasi data. Versi 1.1.x tetap memakai DMG.
- Langkah Anda: tanda tangani patch, pasang lewat menu, tutup Obsidian, lalu tekan "Open graph in Obsidian" di tampilan memori satu kali. Obsidian terbuka dengan vault Swarm.

Sumber: keputusan U16, C127 sampai C129; commit `a3b4eac067`, `6711fa38f8`, `0bf06732ba`.

## 1.3.0 (2026-11-15)

Dibangun dari `a3e3c4c93a` (1.2.9). 1.2.10 tidak dirilis; isinya masuk 1.3.0. Isinya: empat masalah yang Anda laporkan pada 1.2.9 terpasang (Obsidian "vault not found", tombol memori proyek hilang di tengah misi, perubahan langkah setelah persetujuan yang tidak tercatat, catatan memori yang tidak sampai ke vault), sebagian besar backlog 1.2.9 (kode B10-xx di bawah), dan satu perbaikan keamanan yang memblokir rilis ini (S-6). Pekerjaan 1.3.0 lain yang sudah dirancang tetapi belum dikerjakan pindah ke backlog 1.3.1; yang penting bagi Anda tercantum di "Batasan yang diketahui". Hasil suite penuh, review keamanan dan uji langsung pada app terbangun dicatat di laporan rilis.

**Baru**
- Obsidian. "Open graph in Obsidian" kini memeriksa dulu apakah vault Swarm sudah ada di daftar vault Obsidian, lalu mendaftarkannya sendiri sebelum membuka Obsidian, sehingga pesan "vault not found" tidak muncul lagi. Daftar vault Obsidian ditulis utuh atau tidak sama sekali: entri lain tetap, dan cadangan daftar lama dibuat sekali sebelum perubahan pertama. Pendaftaran hanya berjalan saat Obsidian tertutup; bila Obsidian terbuka, tampilan memori meminta Anda menutupnya dulu dan tidak ada yang ditulis. Folder yang tidak aman sebagai vault (akar disk, folder rumah atau induknya, folder data Obsidian sendiri) ditolak. Hasilnya tampil sebagai pemberitahuan singkat di tampilan memori: terdaftar, tutup Obsidian dulu, atau tidak terdaftar. Teks persetujuan Obsidian di Install tools kini menyebut entri daftar vault dan cadangannya.
- Memori proyek di sesi. Baris Project memory kini tampil di bawah kotak tulis sesi selama seluruh sesi, juga saat pertanyaan atau izin sedang terbuka; sebelumnya hanya di layar sesi baru. `/memory` tetap bekerja seperti biasa.
- Memori ke vault. Catatan memori yang ditandai hanya-di-perangkat (device-only) kini bisa Anda salin ke vault Obsidian sendiri: di tampilan memori, catatan seperti itu mendapat tombol "Copy to vault", dan catatan yang sudah disalin mendapat "In vault: remove". Kedua tombol hanya ada di aplikasi desktop Swarm dan hanya Anda yang bisa memakainya; agen tidak bisa. Tampilan memori menyebut alasan sebuah catatan tidak ikut ke vault, ditambah satu kalimat aturannya. Catatan hub di vault menyebut berapa catatan yang tidak disalin per alasan (device-only, berisi kata klasifikasi, tampak memuat kata sandi atau kunci) dan cara menyalin catatan device-only.
- Mission Control. Perubahan pada langkah misi setelah persetujuan (termasuk dependensi) kini tercatat di `derived.drift.changed`, dan baris drift di panel menghitung langkah yang diubah setelah persetujuan, selain langkah yang ditambah. Skill `mission-control` menyebut perubahan baris ini.

**Diperbaiki**
- Memori dan vault: salinan laporan dari catatan indeks yang diekspor hanya dibuat selama laporannya tidak berubah sejak Anda menyalinnya; bila berubah, vault hanya menyimpan tautan dengan keterangan "berubah sejak Anda menyalinnya". Catatan yang sudah disalin lalu berubah menjadi catatan berkata klasifikasi atau tampak memuat kredensial kehilangan salinan vault-nya pada sinkronisasi berikutnya. "In vault: remove" menghapus salinan yang dibuat Swarm; salinan yang sudah Anda edit sendiri tetap. Skill `obsidian-memory` menyebut pengecualian device-only dan bahwa hanya Anda yang mengekspor; skill inbox melarang agen menyalin catatan memori proyek Swarm ke inbox.
- Studio dan diagram: lint grafik kini melaporkan konektor yang menyusuri garis tepi kotak, termasuk kotak ujungnya sendiri, di laporan render, pemberitahuan pratinjau dan catatan FIGURE_FIT, sebagai informasi saja, bukan cacat (B10-02); pratinjau contoh g04 kembali tanpa masalah tata letak. Penolakan `PATH_OUTSIDE_ROOTS` dan deskripsi `downloadDir` kini menyebut folder sesi Anda sendiri, juga setelah sesi dipindahkan ke dalam grup (B10-14). Skill `diagram-flow` menjelaskan mesin diagram Studio, perubahan 1.2.8 dan 1.2.9, diagram alur lama dan saran rute lewat titik `via`; sebuah tes kini memastikan setiap nama alat, kode fit dan token di skill itu memang ada di kode.
- Mission Control: penolakan pesan pemilik lewat `studio_mission_update_row` punya kalimatnya sendiri, dan petunjuk sesudah penolakan mengikuti alat yang sebenarnya dipanggil, dengan petunjuk `OWNER_ONLY` untuk pesan pemilik (B10-11).
- Perbaikan backlog 1.2.9 lainnya: petunjuk sistem menulis `swarm-web_search` dan `swarm-web_fetch` dengan nama lengkap (B10-01); pembersih jalur log kini juga menangani jalur yang menempel pada karakter sebelumnya, folder rumah yang diikuti titik lalu tanda baca, jalur yang di-encode untuk URL, folder rumah dengan huruf besar-kecil berbeda, dan tautan `file:` (tercatat sebagai `file:<path>`) (B10-04); persetujuan draf skill terikat pada versi draf yang Anda lihat, sehingga draf yang diganti agen saat konfirmasi masih terbuka ditolak dengan `SKILL_CHANGED` dan daftar dimuat ulang (B10-07); setelah sebuah berkas di path Default Project disingkirkan, klik Recreate pertama kini membuat folder (B10-17); pemuatan ulang Pulihkan atau Recreate yang tidak pernah selesai kini dibatasi waktunya, sehingga pemberitahuannya tidak lagi tercatat terbuka selamanya (B10-15, sebagian).
- Perubahan internal tanpa efek yang terlihat: penjaga ekspor lebih teliti (pembaca dicocokkan per ikatan, entri usang palsu tidak lagi menggagalkan build dan pesan menyebut `--prune-stale`, berkas produksi yang mengimpor harness uji ditolak) (B10-05, B10-09, B10-13); tes yang mengunci jumlah baris ekspor diganti tes kasus (B10-12); tes A09/A10 memeriksa kode yang tepat; pin topik pemindahan misi membaca nilai sebenarnya (B10-10); pin deklarasi kuota gambar (B10-06); tes `submit` app lulus bila dijalankan sendiri (B10-16); `script/swarm` punya typecheck sendiri.

**Keamanan**
- Diperbaiki, tingkat tinggi (S-6). Sampai 1.2.9, patch menu tidak pernah memperbarui salinan proxy `swarm-web` yang dipasang Install tools di folder setup Swarm. Pada Mac yang dipasang lewat patch, pemeriksaan kata klasifikasi untuk inbox vault dari 1.2.9 (B01) karena itu tidak aktif. Di 1.3.0: aplikasi menyegarkan salinan proxy itu dari bundel aplikasi sekali setiap kali dibuka, bila isinya berbeda, dan hanya bila foldernya sudah ada dan aman (milik Anda, bukan tautan, tidak bisa ditulis pengguna lain); Swarm sendiri menolak catatan inbox vault yang memuat kata klasifikasi (nama, slug, isi) sebelum pertanyaan persetujuan dan sebelum panggilan MCP, sehingga penolakan berlaku walau proxy lama masih terpasang; kesehatan tool menandai salinan proxy yang isinya berbeda dari bundel; dan proxy melaporkan versi build-nya yang sebenarnya.
- Agen tidak bisa lagi menulis langsung ke folder `inbox/` vault lewat Write, Edit atau `apply_patch` di mode apa pun; di mode otonom, tulisan shell ke folder itu juga ditolak. Membaca tetap boleh.
- Proxy `swarm-web` dan alat setup tidak lagi memuat `bunfig.toml` atau `.env` dari folder proyek tempat keduanya dijalankan, sehingga berkas di proyek tidak bisa mengubah perilaku keduanya. Tulisan agen ke folder setup Swarm kini ditolak, juga dengan persetujuan Anda dan di mode otonom.
- Ekspor catatan device-only ke vault hanya bisa dilakukan Anda di aplikasi desktop (lewat rute khusus orang yang memeriksa nonce desktop); permintaan tanpa nonce ditolak dengan `MEMORY_PERSON_ONLY` dan tidak ada yang ditulis. Mengubah tanda device-only lewat `PATCH /memory/:id` juga butuh nonce itu, dan penyimpanan memori sendiri menolak perubahan tanda device-only yang tidak dibuktikan berasal dari Anda. Setiap ekspor, pembatalan dan penolakan meninggalkan satu baris audit di log, tanpa isi catatan.

**Diubah (perilaku)**
- Inbox vault: tulisan agen ke `inbox/` vault lewat alat berkas ditolak (lihat "Keamanan"). Pakai `swarm-web_vault_inbox` untuk catatan inbox.
- Obsidian: membuka graf memori di Obsidian kini bisa mengubah daftar vault Obsidian Anda (satu entri ditambah untuk vault Swarm, cadangan dibuat sekali). Obsidian harus tertutup untuk langkah ini.
- Memori: catatan device-only bisa masuk vault, tetapi hanya lewat "Copy to vault" oleh Anda. Pengalihan model tidak berubah: catatan device-only tetap hanya dipakai model di perangkat.
- Diagram: konektor grafik yang menyusuri kotak kini muncul sebagai informasi di laporan render dan pratinjau; render tidak gagal karenanya.

**Batasan yang diketahui**
- Keamanan memori dan desktop (backlog 1.3.1): teks catatan device-only masih bisa dibaca oleh shell agen lewat `GET /memory` atau berkas store memori (B13-04); catatan yang ditambah atau diubah tanpa nonce desktop masih tercatat sebagai `source: "user"` (B13-05); konfirmasi ekspor ke vault masih ditampilkan di dalam aplikasi, belum dialog native dari proses utama, jadi tidak bertahan terhadap renderer yang sudah dibobol (B13-06); handler `open-path` di desktop belum memeriksa pengirim dan belum menolak berkas yang bisa dijalankan (B13-03); `project.dir` di luar folder sesi masih diterima (B13-07).
- Inbox vault: dengan mode otonom mati, tulisan shell agen ke `inbox/` vault tidak ditolak, tetapi sampai ke pertanyaan persetujuan Anda (sama seperti folder memori Swarm); tolak bila tidak Anda kehendaki (B13-44). Pemeriksaan kata klasifikasi tetap pengaman terhadap kekeliruan, bukan penyaring terhadap ejaan yang disengaja (huruf berspasi, karakter tak terlihat, huruf yang mirip).
- Pemeriksaan kredensial memori bisa salah menolak entri indeks yang panjang (B13-08). Peran baca menolak `git --format='…'` yang berkutip (B13-09).
- Memori ke vault: setelah laporan sebuah catatan indeks berubah, tampilan memori hanya menawarkan "In vault: remove"; untuk menyalin versi baru, pilih remove lalu "Copy to vault" (B13-35). "Copy to vault" kadang ditawarkan untuk catatan yang tidak bisa ditulis mirror (B13-36).
- Teks: baris drift di panel misi masih menulis "1 steps added" (B13-22); baris hub vault berbahasa Inggris menulis "1 notes", dan teks Indonesianya untuk catatan yang tampak memuat kata sandi memakai kata klasifikasi (B13-23); penolakan pesan pemilik belum menyatakan bahwa tidak ada yang tersimpan (B13-21).
- Diagram dan Studio: label tepi belum bisa digeser ke samping garis (`label_side`, B13-11); persilangan tegak lurus di titik belok belum dilaporkan (B13-12); lattice gambar belum sampai ke agen di pratinjau (B13-15); contoh g04 masih dibekukan dengan label tertutup dan konektor di tepi atas kotak (B13-17); `studio_write` masih menolak `{diagram}` di laporan kerja, sedangkan jalur Markdown menerimanya (B13-19); belum ada petunjuk untuk status `RENDER_VERIFY_PENDING` (B13-20); galat konversi masih bisa tampil sebagai `DOC_KEY_MISMATCH` (B13-18).
- Pemberitahuan folder: dua pemberitahuan untuk path yang sama dalam satu jendela masih digabung (B13-24), dan bila aplikasi tidak tahu folder mana yang gagal, pemberitahuan folder lain masih menyembunyikan galatnya (B13-25).
- Daftar lengkap ada di `docs/2026-11-15_swarm_1_2_10_patch/report/backlog_1_3_1.md`.

**Catatan pemasangan**
- Patch menu 1.3.0 terpasang pada 1.2.0 sampai 1.2.9 lewat satu berkas, `swarm-1.2.0-to-1.3.0.swarmpatch`, dengan `--migration none`: tidak ada migrasi data baru. Store memori mendapat dua kolom opsional untuk ekspor ke vault; catatan lama tidak diubah. Versi 1.1.x tetap memakai DMG.
- Undo Last Update setelah 1.3.0 berjalan kembali ke versi yang terpasang sebelum patch, dengan catatan yang sama seperti 1.2.9 untuk versi di bawah 1.2.8.
- Saat aplikasi 1.3.0 pertama kali dibuka, salinan proxy `swarm-web` yang lama diganti otomatis (S-6). Sampai 1.3.0 terpasang, anggap isi inbox vault bisa dibaca siapa pun yang punya akses ke vault.
- Langkah Anda: tanda tangani patch, pasang lewat menu, lalu jalankan prompt pasca-pemasangan 1.3.0. Pin `mcp_timeout` di `swarm.jsonc` Anda boleh dilepas atau dipertahankan; nilai bawaannya sama.

**Koreksi bagian lama (errata)**
Baris berikut diubah di tempatnya dan diberi tanda "(dikoreksi di 1.3.0)":
- 1.2.9, paragraf pembuka: ditambah commit tempat angka tes diukur, asal angka app browser, dan lokasi log dengan sha256.
- 1.2.7, "Perlu diketahui", kalimat `mcp_timeout`: "sudah menjadi default" diganti dengan nilai dasar di kode beserta lokasinya, dan dicatat bahwa pin pengguna menutupi nilai itu dan perilaku tanpa pin belum diuji langsung.
- 1.2.7, "Perlu diketahui", kalimat D01: angka D01 di catatan 1.2.6 dijelaskan sebagai total dokumen uji sintetis, dan total pada dokumen riset nyata ditambahkan.
- 1.2.6, "Baru", kuota gambar: dinyatakan bahwa kuota hanya berlaku bila parameter templatnya diisi, dan tidak ada templat bawaan yang mengisinya.
- 1.2.6, "Perlu diketahui", hitungan diagram: dinyatakan sebagai hasil sapuan pratinjau sebelum rilis, ditambah hasil uji langsung pada app terpasang yang berbeda; nama dokumen riset diganti sebutan netral.

Angka uji: report/numbers_1_3_0.md (sha256 diisi saat rilis)

Sumber: `docs/2026-11-15_swarm_1_2_10_patch/decisions/decisions.md` (U1, U5, U6, U12, U13, C35 sampai C114), `masterplan/01h_spec_1_3_0_handoff.md`, `research/04d_handoff_changelog_release.md`, `report/backlog_1_3_1.md`, `implementation/` per baris, `git log a3e3c4c93a..HEAD`.

## 1.2.9 (2026-11-14)

Cabang `release/1.2.9`, dibangun dari `d4282fcfd8` (1.2.8). Isinya seluruh backlog 1.2.9: 34 butir dalam tiga kelompok, yaitu A diagram dan alat Studio (13), B memori, vault dan skill (10), dan C Mission Control dan pemindahan misi (11), ditambah satu perbaikan keamanan tingkat tinggi yang sudah ada sejak 1.2.7. Kode A01 sampai C11 di bawah adalah nomor butir backlog. Semua 48 baris penerimaan diperiksa: 21 terpenuhi, 16 terpenuhi dengan sisa yang diterima (tercantum di bawah), 11 terpenuhi di kode dan lulus uji langsung pada app terbangun, 0 tidak terpenuhi. Tes saat pembekuan kode: datum-studio 5984 lulus, opencode 8641, app 1481 unit dan 118 browser, setup 1368, desktop 1549; yang gagal hanya dua kegagalan dasar yang sudah dikenal dari 1.2.8, dan typecheck 32 dari 32 bersih. Review keamanan akhir, review keamanan delta dan senior review dijalankan; tidak ada temuan High atau Medium yang terbuka, dan satu temuan major dari senior review diperbaiki sebelum rilis. Angka tes diukur di `dbaa0c4b2f`; commit sesudahnya diuji dengan suite delta; app browser 118 adalah hasil dua jalan ulang setelah satu timeout hook. Log dan sha256: `docs/2026-11-14_swarm_1_2_9_patch/test/logs/SHA256SUMS`, ringkasan `test/01_test_report.md`. (dikoreksi di 1.3.0)

**Diperbaiki**
- Diagram dan alat Studio (kelompok A): label pendek pada render pertama tidak lagi tertimpa potongan garis putus-putus (A04); tanda TERUKUR kini berada di dekat lingkaran yang dilabelinya dan bergeser ke samping bila sebuah konektor masuk ke lingkaran itu dari arah tanda (A05); bingkai zona berjarak paling sedikit 1,5 mm dari garis tepi simpul, baik simpul anggota zona maupun bukan (A06); setelah membelok, konektor masuk tegak lurus ke simpul berbentuk kotak (A08); titik berulang di jalur konektor dihapus (A02). Perbaikan A02, A04, A06 dan A08, serta pergeseran tanda TERUKUR ke samping, berlaku untuk diagram yang bukan diagram alur lama (keluarga `flow` tanpa `direction`); lihat "Keterbatasan yang diketahui". Di modul grafik, flowchart BPMN menggambar event sebagai lingkaran dan menyusun simpul menurut urutan alur (A11). `studio_figure_preview` kini melaporkan `backupResidue` dan `studio_mission_export` melaporkan `backupRemoved`, seperti alat lain yang menyimpan cadangan di folder `.bak/` (A12). Setiap deskripsi alat host DATUM Studio kini paling banyak 450 karakter; alat, kode dan aturannya tetap sama (A13). Tiga pemeriksaan diagram baru, lihat "Diubah (perilaku)" (A09, A10).
- Memori, vault dan skill (kelompok B): catatan inbox vault yang memuat kata klasifikasi ditolak (B01, lihat "Diubah (perilaku)"); salinan laporan di vault memutus pembuka Templater (`<%`) di dalam kode (span dan blok kode) dan di nilai frontmatter yang dibuat Swarm (misalnya `aliases`) dengan spasi lebar-nol yang tidak terlihat, sehingga Templater tidak menjalankannya; salinan yang sudah ada ditulis ulang sekali pada sinkronisasi berikutnya (B02); petunjuk sistem kini menulis nama alat `swarm-web_vault_inbox` dengan lengkap (B03); di Settings > Skills, draf skill yang menjalankan perintah di proyek yang belum dipercaya langsung ditolak, tanpa meminta konfirmasi kedua lebih dulu (B08); log kini memakai satu pembersih jalur untuk semua tempat (B06, lihat "Keamanan"); skill `swarm-whats-new` memuat brief 1.2.9 untuk agen dan memulihkan tiga batasan kalimat yang hilang di 1.2.8 (menambah atau menyambungkan server MCP; tes dan build yang dikenali; hanya opsi curl/httpie/xh yang terdaftar, selain itu ditolak) serta aturan bahwa proyek percobaan dibuat di luar Default Project atau di folder yang Anda sebutkan (B10).
- Mission Control dan pemindahan misi (kelompok C): hasil pemindahan memakai bentuk tunggal untuk satu misi ("1 mission moved" / "1 misi dipindahkan"), begitu juga tombol rapikan berbahasa Inggris ("Approve and move 1 mission") (C04); lokasi yang ternyata berkas, bukan folder, ditolak dengan `LOCATION_NOT_FOLDER` (HTTP 400) alih-alih galat server 500 (C07); bila ada berkas di path Default Project, aplikasi hanya menampilkan pemberitahuan folder, tanpa halaman galat, dan setelah berkas itu disingkirkan tombol Pulihkan memuat ulang aplikasi tanpa halaman galat dan tanpa memulai ulang; bila pemberitahuan itu ditutup dengan X atau Choose folder, galat yang tadinya disembunyikan tampil sebagai halaman galat biasa, sehingga tidak ada panel kosong; pemberitahuan dicatat per folder, sehingga pemberitahuan untuk satu folder tidak menyembunyikan galat folder lain (C07); berkas hasil (deliverables) dicari di folder misi, Open dan Reveal memakai folder tempat berkas itu ditemukan, dan folder yang tidak ada dijawab dengan daftar kosong dan satu baris peringatan, tidak lagi memenuhi log dengan galat berulang (C08); pada layar 1024x640, membuka Berkas di lembar keputusan tidak lagi menggeser tombol pilihan keluar dari jangkauan (C09); tautan sesi di `studio_mission_create` yang bukan sesi pemanggil dibuang dengan catatan `SESSION_REF_IGNORED`, sehingga misi tidak bisa ditautkan ke sesi yang dikarang (C03). Pemindahan misi ditolak bila ada terminal yang masih berjalan di dalam folder misi, juga bila folder proyek terminal itu sudah dihapus dari disk; di 1.2.8 pemeriksaan terminal terbuka ini tidak bekerja sama sekali, karena tidak melihat terminal yang sebenarnya berjalan (C05). Lokasi yang ditulis dengan garis miring di akhir (`Alias/`) yang sebenarnya tautan kini ditolak seperti tautan lain (C11).
- Perubahan internal tanpa efek yang terlihat: `route.ts` mesin diagram dipecah menjadi tiga modul tanpa perubahan byte (A01); nama yang tidak dipakai dihapus, ekspor yang hanya dipakai di berkasnya sendiri dijadikan lokal, dan penjaga baru menggagalkan build bila muncul ekspor baru tanpa pembaca di luar berkasnya (A03); penjaga manifest SVG aktif kembali (A07); `moved.renamed` kini ada di skema HTTP dan SDK (B04); tes yang sebelumnya bisa lulus tanpa memeriksa apa pun kini benar-benar memeriksa (B05, B07, C02); kait reset khusus uji untuk penyimpanan Secrets (B09).

**Keamanan**
- Diperbaiki, tingkat tinggi (S9-01). Sejak 1.2.7, proses lain di Mac yang sama yang dapat membaca log Swarm bisa memakai ulang id sesi Mission Control milik aplikasi untuk mencatat jawaban atas nama Anda. Di 1.2.9 kunci Mission Control diperiksa pada setiap permintaan, bukan hanya saat sesi dibuka, dan id sesi itu tidak lagi ditulis ke log. Masalah ini sudah ada di 1.2.7 dan 1.2.8 (bukan dibawa oleh 1.2.8) dan hanya dapat dipakai oleh proses lokal yang bisa membaca log Swarm.
- Jawaban dan keputusan atas nama Anda hanya diterima dari Mission Control di aplikasi Swarm (C01); pemindahan misi diperiksa sendiri oleh server terhadap jawaban Anda yang tersimpan di DATUM Studio (C06). Rinciannya di "Diubah (perilaku)".
- Default Project tidak lagi dibuat atau dipakai lewat folder Documents yang berupa tautan, dan pemindahan lewat induk Default Project yang berupa tautan ditolak (C10), sehingga pemindahan yang Anda setujui tidak bisa dialihkan ke luar Documents.
- Log: jalur di folder rumah Anda kini tercatat sebagai `<path>` atau dengan `~` sebagai ganti folder rumah, lewat satu pembersih yang sama untuk log dan catatan vault (B06). Beberapa bentuk jalur yang tidak biasa masih lolos; lihat "Keterbatasan yang diketahui".

**Diubah (perilaku)**
- Klien dari luar app tidak bisa lagi bertindak sebagai Anda (C01). Mulai 1.2.9, jawaban dan keputusan atas nama Anda (`by: user`) hanya diterima dari Mission Control di aplikasi Swarm. Klien MCP dari luar aplikasi, misalnya sesi Claude Code, tidak bisa lagi mencatat jawaban (`studio_mission_answer_decision`) atau keputusan (`studio_mission_record_decision`, termasuk keputusan di dalam `studio_mission_create`) sebagai Anda, dan tidak bisa lagi mengirim pesan yang tampil sebagai pesan dari Anda (pemilik) di Mission Control. Permintaan seperti itu ditolak dengan kode `SESSION_NOT_ATTESTED` dan tidak ada yang disimpan. Klien itu tetap bisa meminta keputusan Anda dengan `studio_mission_request_decision` lalu menunggu jawaban Anda di Mission Control; jawaban Anda tercatat sebagai keputusan `U<n>` dan bisa dipakai untuk menyetujui misi. Hanya saat mode otonom Swarm aktif, sebuah agen boleh mencatat keputusannya sendiri sebagai pengendali (`by: controller`, keputusan `C<n>`). Agen Swarm sendiri tidak terpengaruh.
- Pemindahan misi butuh jawaban Anda yang sudah tercatat (C06). Saat memindahkan misi (penempatan atau rapikan), Swarm kini memeriksa sendiri di DATUM Studio bahwa Anda yang menjawab, sebelum folder dipindahkan. Jika DATUM Studio tidak berjalan, belum tersambung, terlalu lambat (lebih dari 5 detik), atau diganti oleh konfigurasi proyek, pemindahan ditolak dan tidak ada yang dipindahkan. Pesannya: "Swarm tidak dapat memastikan jawaban Anda untuk pemindahan ini di DATUM Studio." Jika Anda mematikan DATUM Studio di konfigurasi Anda sendiri (`"enabled": false`), pemindahan misi juga ditolak.
- Documents yang berupa tautan (C10). Jika folder Documents Anda sendiri adalah tautan (symlink) ke folder lain, Swarm tidak lagi membuat Default Project lewat tautan itu dan tidak memindahkan misi di dalamnya. Aplikasi lalu menampilkan bahwa Default Project belum disiapkan, karena Swarm sengaja tidak meneruskan lokasi yang melewati tautan. Folder Documents biasa tidak terpengaruh.
- Inbox vault (B01). Catatan inbox vault (`swarm-web_vault_inbox`) yang nama, nama berkas, atau isinya memuat kata klasifikasi ditolak dengan `BLOCKED_BY_POLICY: classified_content`, dan tidak ada yang ditulis.
- Jenis cacat FIGURE_FIT baru (A09, A10). FIGURE_FIT kini menggagalkan gambar karena `GEOM_EDGE_ALONG` (konektor yang menyusuri garis tepi simpul lain), `GEOM_EDGE_HEADER` (konektor yang melintasi teks judul pool atau lane) dan `GEOM_EDGE_DOUBLE_BACK` (rute yang terjepit di tepi gambar lalu berbalik); untuk masing-masing, pemeriksaan atas 410 render tidak menemukan laporan keliru. Preview melaporkan ketiganya. Render ulang dokumen lama yang memuat salah satu pola ini kini gagal FIGURE_FIT sampai diagramnya diperbaiki.
- Render ulang dokumen lama dengan diagram yang bukan diagram alur lama bisa berubah sedikit: posisi label, tanda TERUKUR, bingkai zona, jalur ke kotak setelah membelok, dan titik berulang (lihat "Diperbaiki"). Diagram alur lama tidak berubah.

**Keterbatasan yang diketahui**
- Diagram alur lama (keluarga `flow` tanpa `direction`) sengaja dibekukan pada byte 1.2.5 agar dokumen yang sudah ada tidak berubah. Akibatnya perbaikan A02, A04, A06 dan A08 tidak berlaku di sana: konektor yang membelok mengitari simpul lalu masuk ke simpul berbentuk kotak masih bisa menyusuri sisi kotak itu dan dilaporkan sebagai `GEOM_ARROW_TANGENT`; jalurnya masih bisa memuat titik berulang (tidak terlihat pada gambar); label pendek pada render pertama masih bisa menyimpan potongan garis putus-putus; bingkai zona masih bisa menyentuh garis tepi simpul; dan rute yang berbalik di tepi gambar tetap digambar seperti semula (kini dilaporkan sebagai `GEOM_EDGE_DOUBLE_BACK`). Tambahkan `direction` (`TB` atau `LR`) pada diagram alur untuk mendapatkan perilaku baru. Penyempitan tata letak untuk memberi ruang bingkai zona hanya berlaku pada tata letak layered, topology dan stack.
- Tanda TERUKUR: pada lingkaran kecil (jari-jari sekitar 4,8 mm atau kurang) dan lingkaran bertag, tanda tetap di tempat biasanya dan bisa berada di garis konektor yang masuk ke lingkaran itu.
- Contoh grafik g04 di galeri: label "beres" tertutup kotak dan satu konektor berjalan di tepi atas kotak; lint grafik belum memeriksa kedua hal ini (sudah ada di 1.2.8; contoh ini sengaja tidak diubah). Periksa flowchart di modul grafik dengan mata.
- Documents yang berupa tautan: tidak ada Default Project lewat tautan itu, pemindahan ditolak, dan aplikasi menampilkan "Default Project not set up" (lihat "Diubah (perilaku)"). Pindahkan Default Project ke folder Documents biasa bila Anda butuh pemindahan misi.
- Pemindahan misi ditolak (tidak ada yang dipindah) bila DATUM Studio mati, belum tersambung, lebih lambat dari 5 detik, diganti oleh konfigurasi proyek, atau dimatikan di konfigurasi Anda sendiri.
- Jawaban dan keputusan yang sudah tersimpan sebelum 1.2.9 tidak diubah: keputusan `by: user` lama yang dicatat oleh klien luar masih bisa dipakai untuk menyetujui misi.
- Pemberitahuan folder, Recreate pertama: bila ada berkas di path Default Project saat aplikasi mulai lalu berkas itu Anda singkirkan, klik Recreate pertama ditolak dengan teks yang keliru ("parent folder is missing too", padahal induknya ada). Klik Pulihkan dulu, lalu Recreate, dan folder dibuat. Tidak ada halaman galat dan tidak ada data yang berubah (B10-17).
- Pemberitahuan folder tanpa folder yang diketahui: bila aplikasi tidak tahu folder mana yang gagal, misalnya pada sesi yang tidak pernah termuat, pemberitahuan folder mana pun yang sedang terbuka menyembunyikan galat `LOCATION_NOT_FOLDER` sampai pemberitahuan itu ditutup (B10-15).
- Sisa kecil pemberitahuan folder: dua pemberitahuan untuk path yang sama dalam satu jendela digabung menjadi satu, dan pemuatan ulang Pulihkan atau Recreate yang tidak pernah selesai membuat pemberitahuannya tetap tercatat terbuka (B10-15).
- Inbox vault: pemeriksaan kata klasifikasi adalah pengaman terhadap kekeliruan, bukan penyaring terhadap ejaan yang disengaja: huruf berspasi, karakter tak terlihat, huruf yang mirip dan entitas HTML lolos. Pemeriksaan hanya berlaku untuk `swarm-web_vault_inbox`; penulisan berkas langsung ke vault tidak diperiksa. Nilai yang tampak seperti rahasia (kata sandi, token) juga belum diperiksa oleh kode: jangan menaruhnya di catatan. Templater dengan pembatas buatan sendiri (bukan `<%`) tidak dicakup.
- Skill: jika agen mengganti draf skill saat konfirmasi kedua masih terbuka, yang disetujui adalah draf penggantinya. Periksa lagi perintahnya bila agen masih bekerja.
- Log: beberapa bentuk jalur yang tidak biasa masih lolos dari pembersih. Jalur yang menempel pada karakter sebelumnya (misalnya `-C` diikuti jalur) tetap menyimpan nama folder di bawah `~`; jalur tanpa tanda kutip yang memuat spasi menyisakan bagian setelah spasi; folder rumah yang diikuti titik lalu `)` atau `,` tidak diganti; jalur yang di-encode untuk URL (`%2F...`) atau folder rumah dengan huruf besar-kecil berbeda yang menempel pada kata lain tetap memuat nama akun; tautan `file://` di bawah folder rumah tercatat sebagai `file://~/<folder>`. Log tetap hanya di perangkat ini.

**Catatan pemasangan**
- Patch menu 1.2.9 terpasang pada 1.2.0 sampai 1.2.8 lewat satu berkas, `swarm-1.2.0-to-1.2.9.swarmpatch`, dengan `--migration none`: tidak ada migrasi data baru (store Studio, DB dan storage opencode, dan store memori tidak berubah). Versi 1.1.x tetap memakai DMG.
- Undo Last Update setelah 1.2.9 berjalan kembali ke versi yang terpasang sebelum patch. Bila versi itu di bawah 1.2.8, store Studio sudah bermigrasi ke 0008 sejak 1.2.8, sehingga Studio versi di bawah 1.2.8 menolak store itu sampai 1.2.8 atau yang lebih baru dipasang ulang (seperti dicatat di 1.2.8). Undo ke 1.2.8 tidak terkena hal ini.
- Uji langsung pada app terbangun sudah lulus untuk butir yang menunggunya (setelah perbaikan Pulihkan, diuji ulang pada build rilis): flowchart BPMN di modul grafik (A11), konfirmasi skill (B08), penolakan klien luar dan id sesi di log (C01), teks bentuk tunggal en dan id (C04), pemindahan dengan DATUM Studio mati (C06), Pulihkan (C07), Open dan Reveal berkas hasil (C08), lembar keputusan dengan Berkas terbuka (C09).
- Langkah Anda: tanda tangani patch, pasang lewat menu, lalu jalankan prompt pasca-pemasangan 1.2.9 (belajar, ingat, tanya, uji mandiri opsional di proyek percobaan). Pilihan yang menunggu keputusan Anda: build Linux/Windows (tetap ditahan) dan penghapusan cabang uji `swarm/*` (`swarm/main` terpisah).
- Pekerjaan lanjutan: 17 butir backlog 1.2.10 (B10-01 sampai B10-17), antara lain sisa pembersih jalur log, mengikat konfirmasi kedua skill ke versi draf, cek lint grafik g04, pengetatan penjaga ekspor, sisa pemberitahuan folder, dan teks penolakan Recreate pertama, ada di `docs/2026-11-14_swarm_1_2_9_patch/report/backlog_1_2_10.md`.

Sumber: `docs/2026-11-14_swarm_1_2_9_patch/verification/01_verification.md`, `verification/02_security.md`, `verification/03_code_review.md`, `masterplan/01_specs.md` §8-§10, `decisions/decisions.md` (sampai C125), `test/01_test_report.md`, `test/05_live_1_2_9r.md`, `implementation/79a_not_folder_app.md`, `79a2_notice_count.md`, `79a3_boundary_directory.md`, `79b_tidy_button_plural.md`, `report/backlog_1_2_10.md`, `git log d4282fcfd8..99b2f38974`.

## 1.2.8 (2026-11-14)

Cabang `release/1.2.8`, dibangun dari `main` `e1f9673772` (1.2.7). Dua bagian: menutup sisa dan backlog 1.2.7 (poin 1) serta temuan audit Swarm pasca-uji 1.2.7 (poin 2), dan lima kemampuan baru: kelola skill (poin 3), memori sebagai graf Obsidian (poin 4), sub-proyek di Default Project (poin 5), entri indeks memori setelah laporan akhir (poin 6), dan diagram setara standar minimum MS Visio (poin 7). Semua 103 baris penerimaan ditelusuri: 62 terpenuhi, 34 terpenuhi dengan sisa yang diterima (tercantum di bawah), 6 menunggu pemeriksaan oleh pengguna, 1 menunggu uji langsung akhir pada app terbangun. Tes rilis 1.2.8: 103 berkas, 1373 lulus, 0 gagal; suite penuh hijau kecuali dua kegagalan dasar yang sudah dikenal sejak 1.2.7. Review keamanan akhir, review keamanan delta dan senior review dijalankan; tidak ada temuan High atau Medium yang terbuka. Setelah uji langsung akhir, tiga kegagalannya diperbaiki (konektor diagram, rapikan misi, kunci pengulangan pemindahan) dan skill bawaan `swarm-whats-new` ditambahkan; uji langsung ulang untuk ketiganya menyusul pada app terbangun.

**Ditambahkan**
- Skill (poin 3): bagian Skills di Settings (tanpa panel baru) mendaftar semua skill (bawaan, global, proyek, `.agents/skills`) dengan sumber, deskripsi dan pemicu; skill bisa dibaca, diaktifkan atau dinonaktifkan (`skills.disabled` di config global), dibuat, diedit (konflik edit dideteksi) dan dihapus ke arsip. Agen menyusun draf lewat tool `skill_draft` dengan bantuan skill bawaan `skill-authoring`; draf baru tersimpan setelah Anda setujui, dan draf yang menjalankan perintah shell butuh konfirmasi kedua. Tiap skill yang disetujui mendapat satu catatan memori (nama, tujuan, pemicu). Frontmatter `triggers:` opsional (kata kunci atau frasa, pola berkas, tipe misi; tidak peka huruf besar) hanya menyarankan skill kepada agen, tidak memuatnya paksa. Skill baru langsung muncul tanpa restart.
- Obsidian (poin 4): memori proyek, entri indeks misi dan laporan akhir disalin sebagai catatan bertaut dengan nama yang terbaca (`<judul>-<id 6 hex>`) ke `~/.swarm/vault/swarm-memory/<proyek>/`. Tampilan memori mendapat satu tombol "Open graph in Obsidian" yang membuka catatan hub proyek (graph view tinggal satu perintah). Bila tidak ada handler `obsidian://` terdaftar, tombol membuka salinan Obsidian dari Install tools setelah cek integritas dan tanda tangan; Obsidian memang bagian dari bundel Install tools (keputusan pengguna U3). Skill bawaan wajib `obsidian-memory` (tampil "Required", tidak bisa dinonaktifkan) meminta agen menulis catatan vault saat misi ditutup dan saat keputusan penting dicatat, lewat `swarm-web_vault_inbox`.
- Sub-proyek (poin 5): sub-proyek = satu tingkat folder di bawah Default Project. Saat misi dibuat, kartu keputusan Mission Control menawarkan gabung ke grup X, buat grup baru Y, atau tetap di root; tidak ada yang dipindah sebelum Anda mengklik. Rapikan misi yang sudah ada: Swarm menyiapkan satu daftar usulan, Anda menyetujuinya sekali, lalu Swarm memindahkan misi beserta memorinya dengan jurnal, rollback dan cadangan. Skill bawaan `project-folders` memuat aturan pengelompokan.
- Indeks memori (poin 6): setelah laporan akhir, setiap misi mendapat satu entri indeks (tanggal, id misi, hasil, sampai 5 kata pemicu, path laporan; teks paling banyak 300 karakter, isi 2000). Paling banyak 40 entri per proyek; entri lama digabung menjadi ringkasan per kuartal atau per tahun, tidak ada yang dipotong. Sesi baru memuat entri indeks dalam anggaran sekitar 2000 token dan membuka isi dua entri yang paling cocok. Tampilan memori menampilkan grup indeks.
- Diagram (poin 7): set bentuk Basic Flowchart, Cross-Functional (lajur dan fase, vertikal atau horizontal) dan BPMN Basic (event, task, sub-process, gateway, pool/lane, data object, message flow). Konektor lurus, siku atau lengkung; menempel ke sisi atau titik sambung; titik belok; mata panah di kedua ujung dengan jenis dan ukuran; garis putus-putus dan tebal; label dengan posisi; lompatan garis di persilangan. Label event dan gateway BPMN diletakkan di bawah bentuk. Katalog lengkap di resource baru `studio://skema/diagram-visio`; skill bawaan baru `diagram-flow` untuk menyusun diagram alur bisnis. Semua lewat spesifikasi diagram dan preview; tidak ada editor seret-lepas.
- Brief agen per versi: skill bawaan `swarm-whats-new` memuat brief untuk agen dari 1.2.0 (termasuk 1.1.4) sampai 1.2.8, terbaru di atas, masing-masing berisi apa yang bisa dilakukan, apa yang wajib, dan batasnya; dipicu kata seperti "versi baru", "fitur baru", "apa yang bisa", "what's new" atau "changelog". Setelah pembaruan agen mempelajari dulu (memeriksa bahwa tool, skill dan rute yang disebut memang ada), menyimpan catatan memori per versi beserta entri indeks, lalu bertanya "Apakah Anda mau saya uji semua update barunya?"; uji mandiri yang aman dan tidak merusak hanya berjalan setelah Anda menjawab ya, di misi atau proyek uji, dan hasilnya (PASS/FAIL dengan bukti) disimpan sebagai catatan memori. Apa pun yang memindahkan misi, menghapus, mengubah config atau menyentuh proyek nyata butuh "ya" tersendiri. Prompt siap tempel untuk dijalankan setelah pasang ada di `docs/2026-11-13_swarm_1_2_8_patch/report/post_install_memory_prompt.md`: Swarm membuat misi Mission Control `2026-11-14_swarm-1-2-8-whats-new`, menulis laporan lalu entri indeks, dan bertanya sebelum menutup misi.

**Diperbaiki**
- Sisa 1.2.7 (poin 1): `autonomy-table.ts` dipecah menjadi modul tanpa perubahan perilaku (R-1); tabel opsi httpie/xh satu sumber dan penelusuran `cd` disatukan (R-2); `gen-lock.ts` tidak lagi bergantung pada path build (R-3); flag tersembunyi `swarm run` (`--yolo`, `--dangerously-skip-permissions`) tidak melewati penolakan apa pun, termasuk `run` bersarang (R-4); lalu lintas app ke servernya sendiri di loopback tidak lagi lewat proxy yang dipasang dengan `--proxy-server`, dan daftar bypass dari pengguna dipertahankan (R-5); kunci i18n yang tidak dipakai dihapus (R-6); mode uji menyimpan Documents dan Default Project di dalam root uji (R-7); roda tetikus di atas entri Keputusan yang tertutup (R-8); di jendela 1024x640 dengan opsi keputusan panjang area pertanyaan tidak lagi mengempis (R-12); pembaca perintah subagen mengenali fungsi `f()` di skrip paket dan program dari config git global (R-17); perubahan skill terdeteksi walau waktu ubah dan ukurannya sama (R-18a); folder hilang ditangani juga pada tambah proyek, onboarding dan hapus workspace (R-18c); log sukses saat menampilkan berkas di Finder (R-18f).
- Perbaikan dari audit Swarm (poin 2): `studio_mission_create` menolak `session` yang tidak dikenal dengan `SESSION_UNKNOWN` (H-N12); blok `diagram` kini tersimpan lewat semua jalur agen (`chapter_submit` objek atau string, blok markdown, `studio_write`, `studio_edit`, dokumen v1) dan importer menghitung serta menyebut konstruksi yang tidak terpetakan, dengan cek token caption (H-NA, H-N13); `detail:true` pada `studio_mission_get` dan `studio_registry` berfungsi dan sha256 deliverable tampil penuh, juga di tampilan ringkas (H-N14, H-MC08); `studio_edit` memperingatkan tabel yang akan gagal `OVERLAP_CLIP` saat render (H-N15); `DOC_KEY_MISMATCH` memberi contoh payload dan batas 20 kolom tertulis di skema (H-N16); peran verifier boleh menulis berkas Markdown setelah bertanya (H-N17); `GEOM_ENTRY_COLLISION` dilaporkan pada diagram mesin saat dua ujung konektor menempel di slot yang sama, dan panduan diperbarui (H-N6); anggaran jenis garis DATUM-25L ditegakkan (jenis + putus-putus + tebal) (H-T06); kuota gambar terbaca tanpa hak admin (H-T18); teks aturan peran lama diperbarui (H-N1); kelas baca peran baca mencakup `mdls`, `pgrep` dan `git -C … log/status` (H-U7, H-U4b); rute baca server Swarm sendiri yang aman berjalan di bawah mode otonom bersetuju (H-U10).
- Diagram dari audit Swarm (poin 2): `hexagon` dan `parallelogram` diterima lewat set notasi (H-D35); mata panah lebih besar, 3,2 mm secara default, terbaca di ukuran cetak (H-ARW); glyph tag di dalam `stadium` tidak lagi terpotong (H-TAG); pemberitahuan AUTO_FIT tidak lagi menggemakan hitungan cacat sebelum fit, koreksi otomatis `CAPACITY_ADAPT`/`EDGE_LANES` dilaporkan, dan saran `GEOM_STUB_SEGMENT` menyebut perbaikan sebenarnya (jalur lebih panjang) (H-NB, H-NB2, H-NB3); DATUM-37 dipecah menurut penyebab: `-rank` (peringkat penuh) dan `-sheet` (node keluar lembar) (H-NB4).
- Celah cakupan dari audit Swarm (poin 2) ditutup dengan tes atau uji langsung tanpa cacat baru: H-N11, H-T12, H-T17, H-W13, H-F4, H-MC01, T-03, M-05, DOC1, S-02, PT-3, N-9, M-02, MC-03, MC-05, S-03, W-16.
- Ditemukan selama rilis: jalur blok render membuang `lane_orientation`, `phases`, `pools` dan `jumps` (kini terbawa dan diuji ujung ke ujung, dengan tes yang mengikat daftar field ke skema); bingkai pool yang melewati tepi gambar kini terdeteksi (`GEOM_FRAME_OUTSIDE`); label yang menutupi mata panah kini cacat (`GEOM_LABEL_COLLISION`); belokan kecil (jog) di jalur start ke keputusan dan konektor yang berjalan di atas garis lajur diluruskan; bayangan digambar sebelum konektor; rapikan dua misi yang berbagi satu sesi tidak lagi berhenti di misi kedua; saran skill menurut tipe misi kini muncul; pemindahan memori yang bertemu id catatan yang sama memberi id baru alih-alih menghilangkan catatan, dan penyimpanan memori serta jurnal di-fsync; teks catatan memori skill tanpa titik ganda dan menyebut pola berkas dan tipe misi; `VAULT_NOTE_FOREIGN` dicatat sekali per catatan per proses.
- Ditemukan pada uji langsung akhir, konektor diagram: konektor dengan titik belok tidak lagi menembus node ujungnya, tetapi memutarinya dan masuk ke sisi yang menghadap; titik belok di tepi lembar digeser setengah baris kisi ke dalam; konektor tetap di dalam gambar dan tidak lagi masuk ke area caption; ujung konektor selalu di garis tepi bentuk tujuan, tidak di bingkai zona. Konektor lurus yang menembus node tetap lurus tetapi kini dilaporkan (`GEOM_EDGE_NODE`); cacat baru `GEOM_EDGE_OUTSIDE` (konektor keluar gambar) dan `GEOM_EDGE_END` (ujung tidak di bentuk). Preview kini melaporkan setiap jenis cacat yang ditolak render penuh (FIGURE_FIT), sehingga preview yang bersih tidak lagi berakhir sebagai dokumen tidak terverifikasi.
- Ditemukan pada uji langsung akhir, rapikan misi: rapikan menolak memindahkan misi yang salah satu sesinya ada di folder lain ("lives in another folder"), kecuali sesi itu sudah dipindah oleh persetujuan yang sama. Persetujuan kini dikenali dari id permintaan plus misi pemegangnya, karena id permintaan bernomor per misi (dua rapikan bisa sama-sama D-1). Pemindahan yang diulang hanya menjadi no-op bila misi, asal, tujuan, id permintaan, misi pemegang dan kompensasinya sama dan folder misi masih di tempat pemindahan itu menaruhnya; pemindahan misi lain dengan id yang sama tidak lagi dianggap pengulangan.
- Ditemukan pada uji langsung ulang: tombol kartu keputusan Mission Control kadang terlihat tetapi tidak menerima klik (area utama yang tergulir oleh kode menaruh panel tertutup di atas tombol); area itu kini tidak bisa digulir, setiap tombol yang terlihat menerima klik pada 1280x800 dan 1024x640. Pada peluncuran pertama profil baru, pemindahan dan rapikan tidak lagi ditolak "Groups must be inside the Default Project": Default Project diteruskan sejak peluncuran itu dan diperiksa saat Anda bertindak. Bila Default Project atau folder grup tidak ada di disk saat Anda bertindak, pesannya menyebut folder yang hilang (`REHOME_FOLDER_MISSING`, en dan id) dan tidak ada yang dipindah; tidak lagi HTTP 500. Pesan `REHOME_ROOT_UNKNOWN` hanya untuk Default Project yang sama sekali belum dikenal. Default Project, folder asal, atau folder grup yang berupa symlink kini ditolak (`REHOME_SYMLINK`) sehingga pemindahan yang Anda setujui tidak bisa dialihkan ke luar Documents.
- Skill `swarm-whats-new` diperketat: uji mandiri hanya di proyek percobaan khusus yang dibuat agen setelah Anda menjawab ya, tidak ada percobaan menulis ke folder skill atau vault, brief 1.2.8 menyebut daftar rute server Swarm yang boleh dibaca agen, dan catatan vault hanya lewat `swarm-web_vault_inbox`.

**Keamanan**
- Di bawah mode otonom bersetuju, rute GET/HEAD server Swarm sendiri yang boleh berjalan tanpa agen utama hanya daftar tetap (tanpa override direktori di luar worktree pemanggil, hanya opsi curl/httpie/xh yang terdaftar); rute yang bisa membaca rahasia atau isi berkas tetap menunggu keputusan seperti di 1.2.7.
- Penulisan config (`PATCH /config`, `/global/config`), rute tulis skill dan pemindahan sub-proyek memerlukan nonce per peluncuran dari app desktop. Penempatan misi memakai kredensial Mission Control per peluncuran yang hanya ada di pesan start host Studio, tidak di `datum-studio.env`; asal jawaban keputusan dicatat.
- Satu baris kode interpreter (`python3 -c`, `node -e`, `perl -e`, `ruby -e`, `| python3 -`, di dalam `sh -c` dan heredoc, termasuk PHP, vim/nvim `-c` dan bentuk tulis lain) yang menulis ke folder skill atau ke `swarm-memory` di vault ditolak di semua mode, untuk agen utama dan subagen; bila ragu, ditolak. Satu baris yang hanya membaca tetap seperti semula.
- Salinan vault dibersihkan: blok kode yang bisa dieksekusi (dataviewjs, dataview, button, dan yang tidak ada di daftar izin) menjadi teks di tingkat bersarang mana pun; query Dataview inline dinetralkan; tautan non-web dinetralkan; catatan yang memuat kata TERBATAS, RAHASIA, CONFIDENTIAL atau RESTRICTED, catatan khusus perangkat dan nilai yang tampak seperti rahasia tidak disalin. `Skill.fmt` meng-escape `& < >`.
- Membuka salinan Obsidian dari Install tools hanya setelah sha256 biner cocok, `codesign --verify --deep --strict` lulus dan TeamIdentifier sama dengan pin yang dikirim bersama Swarm; dijalankan tanpa shell, alasan gagal tanpa path.
- Pemindahan sub-proyek: preflight semua-atau-tidak, sesi yang sedang bekerja ditolak, jurnal dengan rollback dan pemulihan saat start, berkas sementara dibuat eksklusif dengan nama acak, peta id aman terhadap nama seperti `constructor`.

**Diubah (perilaku)**
- Tool edit agen tidak lagi bisa menulis ke folder skill atau ke folder `swarm-memory` di vault dalam mode apa pun, juga dengan "always" (sebelum 1.2.8 mereka bertanya). Pakai Settings > Skills atau memori Swarm.
- Dengan mode otonom mati, perintah shell yang menulis berkas skill atau catatan cermin vault, serta `swarm run --yolo` dari agen, tampil kepada Anda sebagai prompt izin biasa: tolak dan pakai Settings > Skills atau memori Swarm.
- Mission Control menolak menutup misi sebagai `done` sebelum entri indeks memorinya ada; klien lain mendapat peringatan; dengan memori mati penutupan hanya memperingatkan. Misi lama tidak diisi mundur.
- Jawaban "oleh pengguna" yang direkam dari luar app Swarm ditandai sebagai direkam agen atas nama Anda; penolakan umum menyusul di 1.2.9.
- Perubahan config hanya diterima dari app desktop Swarm yang menjalankan server; TUI yang menempel ke server itu tidak bisa menulis config. `swarm serve` menolak penulisan skill dan pemindahan sub-proyek.
- Render ulang dokumen lama mengubah mata panahnya (lebih besar) dan jalur konektor flowchart (tanpa jog mundur). `GEOM_LABEL_COLLISION`, `GEOM_FRAME_OUTSIDE`, `GEOM_EDGE_OUTSIDE` dan `GEOM_EDGE_END` kini termasuk cacat yang menggagalkan FIGURE_FIT, dan konektor lurus yang menembus node kini dilaporkan sebagai `GEOM_EDGE_NODE`. Pool horizontal di lebar 128 mm ditolak dengan saran memakai pool vertikal. `P1-labels_verified` tetap cacat draf: agen harus memeriksa label.
- Kode DATUM-37 kini bersufiks `-rank` atau `-sheet`; peringatan baru `POOL_FLOW_CROSSES` untuk sequence flow yang keluar dari pool-nya.

**Keterbatasan yang diketahui**
- Skill dan vault: skill tingkat pengguna yang Anda taruh sendiri dengan blok shell dan cache `skills.urls` belum dicek kepercayaannya (1.2.9); di proyek tidak tepercaya, menyetujui draf yang menjalankan perintah meminta konfirmasi kedua dulu sebelum ditolak `SKILL_SHELL_UNTRUSTED`; dengan mode menyala, program di luar daftar baca yang menyebut path folder skill atau cermin vault (mis. `git -C ~/.agents/skills log`) ditolak, tool Read tetap jalan; skrip BERKAS, path yang dirakit dari variabel dan kode yang dienkode atau dibangkitkan (base64 + exec, `eval "$(...)"`) tidak dibaca; catatan inbox vault yang ditulis agen belum dicek kata klasifikasinya oleh kode (hanya oleh teks skill).
- Obsidian: catatan vault terbaca oleh Obsidian, plugin-nya dan sinkronisasi yang Anda nyalakan; catatan yang Anda edit tidak diperbarui lagi dan bisa menyimpan tautan basi setelah ganti nama; bahasa label mengikuti bahasa app, selain itu Indonesia; pengecualian klasifikasi berdasar empat kata utuh (catatan dengan kata biasa "rahasia" ikut dikecualikan); cermin baru disegarkan pada penulisan memori berikutnya setelah pemindahan; jeda singkat antara cek integritas dan peluncuran, versi `current.json` tidak dibandingkan dengan `tools.lock.json`, penilaian Gatekeeper (spctl) tidak diulang saat peluncuran. Bila Obsidian menolak membuka catatan, buka `~/.swarm/vault` sebagai vault.
- Sub-proyek: cadangan memori dan jurnal pemindahan disimpan tanpa batas (pembersihan 1.2.9); hanya pemindahan root ke grup (grup ke grup dan grup ke root belum ada); daftar rapikan lebih dari 200 misi dibagi per 200, masing-masing disetujui sekali, dan rapikan yang dihentikan diusulkan lagi sebagai permintaan baru; bila Default Project ada di dalam repo git langkah memori adalah no-op; cek terminal terbuka hanya melihat folder awal terminal; sesi yang dipakai beberapa misi dalam satu daftar pindah bersama misi pertama beserta catatannya; status sesi yang tersimpan di ejaan folder lain (`/var` vs `/private/var`) tetap di kunci lama dan tata letak tab sesi yang dipindah direset; teks hasil masih "1 missions moved" (bentuk jamak, 1.2.9); misi tanpa folder hanya punya id permintaan plus misi pemegang sebagai kunci no-op (panggilan lama tanpa misi pemegang tidak pernah dianggap pengulangan untuknya); proses lain milik pengguna yang sama yang berlomba dengan rename di luar model ancaman.
- Memori dan Mission Control: `studio/memoryIndex` mempercayai id agen yang dinyatakan sendiri (gerbang kepatuhan, bukan kontrol akses); isi indeks tak tepercaya disisipkan dengan labelnya; catatan memori biasa masih bisa menyimpan ref absolut (render vault membersihkannya); ref sesi di dalam `mission.sessions` belum dicek seperti `session` tingkat atas; beberapa deskripsi tool host melebihi 450 karakter (sudah ada sebelum 1.2.8).
- Izin: `indirectStateWrite` tetap membaca lebih luas; `git -C <dir>` tanpa repo di atasnya tetap ditahan untuk peran baca; di bawah persetujuan, `cd ~/x && ./run.sh` dari subagen coder berjalan seperti agen utama; skrip berkas yang dimulai `swarm run --yolo/--auto/--dangerously-skip-permissions` tidak dibaca.
- Diagram: katalog mata panah, posisi label, titik belok dan label di dalam bentuk non-BPMN adalah pilihan Swarm, bukan klaim paritas Visio; lebar pool horizontal memuat 2 kolom node pada 166 mm dan 1 pada 128 mm, 3 lajur atau fase muat di 166 mm dan ditolak di 128 mm; lompatan garis digambar di atas garis yang tidak terputus dan ujung garis sekitar 0,1 mm bisa terlihat di ujung mata panah pada garis 0,45 mm; persilangan tepat di belokan konektor lain diberi lompatan tetapi tidak dihitung lint; leader dipakai bila celah 4,8 mm tidak cukup; dua masukan di satu sisi diamond datar tanpa sudut bebas tetap di sisi miring (masuk ke keputusan dari atas); tag keluarga box berjarak 0,075 mm dari tepi garis untuk node di tepi lembar; `figure.lattice` berasal dari tata letak pertama; masuk tegak lurus ke sisi node setelah memutar hanya berlaku untuk bentuk non-box, konektor ke box tetap memakai jalur lama dan dilaporkan sebagai cacat (1.2.9); lebar gambar 166 mm tidak bisa dihasilkan dari app karena templat menetapkan 128 mm dan agen tidak bisa mengubahnya.
- Tampilan: entri Keputusan yang terbuka dengan detail pendek masih menahan roda tetikus; menyalin sel tabel daftar ID yang terlalu lebar dari Word membawa tanda putus tak terlihat (U+200B).
- Tidak termasuk dari Visio: expanded sub-process, loop task, pemicu event selain none/message/timer, manual input, delay, event-based gateway, memutar label lajur, mengubah ukuran swimlane, memindahkan separator setelah ditempatkan, editor seret-lepas.

**Catatan pemasangan**
- Patch menu 1.2.8 terpasang pada 1.2.0 sampai 1.2.7 lewat satu berkas, `swarm-1.2.0-to-1.2.8.swarmpatch`, dengan `--migration none` (alat patch hanya melacak sumber DB dan storage opencode, yang tidak berubah sejak 1.2.0). Versi 1.1.x tetap memakai DMG.
- Studio menjalankan migrasi store 0008 (asal jawaban keputusan) saat app mulai. Akibatnya: Undo ke versi di bawah 1.2.8 setelah 1.2.8 berjalan membuat Studio menolak store sampai 1.2.8 dipasang ulang (seperti 1.2.6).
- Pemeriksaan oleh pengguna setelah pasang: satu peluncuran dengan proxy sistem macOS; Obsidian (graph view, tautan, tampilan baca); tautan catatan inbox dengan swarm-web tersambung; deskripsi PNG oleh model vision nyata; cetak 100 % contoh mata panah; pemilih folder native (Add folder, tambah proyek dengan folder hilang); tempel dari Word asli; daftar H-UI (U-1, U-2, U-3, U-4, U-5, U-8, U-9, U-12, U-13a, U-13b, indikator, Agents, SK-2); review native string locale selain en/id (R-9); hapus pin `mcp_timeout: 600000` dari `swarm.jsonc` lalu uji render besar (H-M01); jalankan rapikan misi yang sudah ada di app terpasang. Build Linux/Windows tetap ditahan (R-10).

Sumber: `docs/2026-11-13_swarm_1_2_8_patch/verification/01_verification.md`, `masterplan/01_specs.md` §9-§11, `decisions/decisions.md`, `identification/01_translated.md`, `implementation/68a_via_glue_live.md`, `implementation/68b_tidy_session_elsewhere.md`, `implementation/68c_replay_key.md`, `implementation/58c_whats_new_skill.md`.

## 1.2.7 (2026-11-13)

Cabang `release/1.2.7`, dibangun dari `main` `04067a9d02` (1.2.6). Menindaklanjuti sembilan temuan pengguna (U-1 s.d. U-9), empat tambahan pengguna (U-10 s.d. U-13), audit pasca-uji 1.2.6 (N-1 s.d. N-11, sisa T-xx dan M-xx) dan tindak lanjut F-2 s.d. F-7. Sesuai keputusan pengguna U11, tahap review akhir (verifier, security review diff akhir, senior review) dilewati; cakupannya bertumpu pada review milestone, review keamanan spesifikasi, tes merah-ke-hijau per butir dan gerbang suite penuh.

**Diperbaiki**
- Mission Control (U-1 s.d. U-5): daftar misi difilter menurut sesi jendela yang dilihat; deliverable bisa dibuka (dokumen dibuka, lainnya ditampilkan di Finder/File Explorer; skrip dan app tidak pernah dijalankan); blok berkas yang diedit banyak agen pindah ke tab sendiri; feed terbaru di atas, termasuk pesan dari job yang sama, dengan satu penggulir feed dan sekitar 10 entri terlihat bila panel cukup tinggi (di jendela kecil lebih sedikit, sisanya digulir di dalam feed); popup keputusan dan tab Keputusan punya tinggi tetap dengan isi yang bisa digulir sehingga tombol setujui/jawab selalu terlihat dan terjangkau; membuka deliverable berupa dokumen kini menampilkan panel berkas; indikator mode otonom ikut berubah langsung saat mode diubah dari CLI.
- Folder kerja misi (U-6): ekspor baru memakai folder bernomor `01_identification` sampai `11_deliverables` sesuai urutan standar.
- Folder proyek hilang (U-8): Swarm tetap berjalan, memberi tahu folder tidak ada dan meminta pemulihan atau pembuatan ulang, juga di tata letak baru.
- Tampilan Agents (bug 1.2.6): setelah restart, tampilan Agents kini ditawarkan juga saat jendela tersembunyi.
- Blok thinking (U-9): setiap blok punya tombol tampil/sembunyi; pengaturan "Show reasoning summaries" hanya menentukan keadaan awal.
- Tempel dari Word (U-13): teks dipaste sebagai teks, gambar dilampirkan hanya bila tidak ada teks; gambar transparan dialasi putih agar terbaca model.
- Mesin render dan diagram: hitungan D01 dan kode lain menghitung temuan dengan baris total berlabel (N-3); baris AUTO_FIT menyebut sisa sebenarnya (N-7); teks render menyebut HTML pengukuran, menandai PNG halaman sebagai pendekatan (`witness-pNNN.png`) dan mencetak sha256 penuh serta jumlah FAIL per kode (N-4, N-5, M-03); `studio_write` menampilkan penolakan render yang sebenarnya dan retry mengembalikan dokumen yang sama (N-10); sel tabel DOCX/HTML dengan daftar ID panjang boleh putus setelah `,` `;` `/` hanya bila melebihi kolom, URL, nomor dokumen dan path tidak pernah diputus (N-11); OVERLAP_CLIP tingkat bab membaca margin halaman (T-13); `figure_revise` menerima patch parsial termasuk `{spec:{direction:"LR"}}` (T-11); preview mandiri melaporkan perabot (KUNCI, SUMBER, tinggi) (T-12); penolakan DATUM-25 menyebut warna yang dihitung (T-06); nama kontrak tabrakan tepi dipublikasikan (N-6).
- Keamanan dan build (F-2 s.d. F-7): build dari jalur netral `/opt/swarm-build-1.2.7` dengan gerbang pemeriksa pemilik dan mode (F-2); nomor dokumen GSP dinetralkan dari contoh diagram (F-3); penolakan API server sendiri tidak lagi hanya mencocokkan host+port literal (F-4); revert dikunci terhadap penulisan agen serentak (F-5); pemeriksaan Tailscale tidak lagi menerima VPN lain di 100.64/10 (F-7).

**Baru**
- Perintah CLI `swarm autonomy on | off | status` (U-10): `on` hanya di terminal interaktif, menampilkan teks persetujuan dan butuh ketikan `yes`; agen tidak pernah bisa menjalankannya.
- Tombol "Add folder" di composer chat (U-12): folder dikirim sebagai referensi `@folder`, isinya tidak diunggah; folder di luar proyek mengikuti prompt izin biasa.
- Skill dibaca ulang saat berkas skill berubah, jadi skill dari CLI muncul di app desktop tanpa restart; skill baru default ke `~/.config/swarm/skills` (U-11).
- Izin subagen (U-7, N-1, P-01a, U4): shell subagen berjalan seperti agen utama untuk pekerjaan rutin, skrip dan di luar folder, serta tes dan build yang dikenali, di bawah mode otonom bersetuju; tool `task` menerima `permissions {bash:[perintah literal]}` yang berakhir bersama subagen; inspeksi baca-saja pada folder state Swarm berjalan, dengan pesan penolakan yang menyebut penggantinya; planner dan data-collector mendapat kelas baca/diagnostik (ls, wc, file, du, head, tail, cat, find, checksum, pdftotext, unzip -l, mdls, git log/show/diff/status, graft, `--version`). Deploy, publish, push image, penambahan paket bernama, perintah tulis `gh` dan alias/fungsi yang dipakai kemudian tetap menunggu keputusan agen utama.
- Di bawah mode otonom yang disetujui (U9): graft (kecuali `graft init`), builtin jaringan zsh (aturan seperti curl), pencarian atas folder state Swarm (nilai tersamar), opsi baca yang menjalankan program dan `print >|` zsh (dengan checkpoint) diizinkan; dengan mode mati semuanya tetap bertanya.
- Agen boleh memanggil API server Swarm sendiri (U10), kecuali rute yang bertindak sebagai manusia: mode/persetujuan otonom, menjawab keputusan/izin/pertanyaan, revert checkpoint dan kosongkan arsip, revert sesi, trust, tulis config/auth/lanes, shell sebagai pengguna, pembuatan terminal (pty), seluruh kontrol TUI, commit/apply/git init repo, perubahan worktree/workspace, sync steal, tambah/hubungkan MCP, upgrade dan dispose. Penulisan trust-store lewat glob, link atau variabel kembali menunggu manusia. Keluaran `swarm.json(c)`/`opencode.json(c)` disamarkan per baris.

**Perlu diketahui**
- Patch menu 1.2.7 terpasang pada 1.2.0 sampai 1.2.6 lewat satu berkas, `swarm-1.2.0-to-1.2.7.swarmpatch` (keputusan pengguna U12; mulai sekarang tiap rilis membawa satu patch dengan batas bawah rilis tertua yang masih didukung). Tidak ada migrasi store sejak 1.2.0. Versi 1.1.x tetap memakai DMG.
- Misi yang dibuat sebelum 1.2.7 atau di sesi lain tidak tampil di daftar jendela ini; minta agen "resume mission <id>" untuk memunculkannya di jendela saat ini. Tool `studio_mission_*` milik agen tidak berubah.
- Kunci revert (F-5) hanya berlaku dalam satu proses server; perintah shell lain (mis. build yang menulis keluaran) tidak mengambilnya, dan sesi subagen dengan root yang tidak terkait dengan direktori instance tidak tercakup.
- Skill yang disimpan di `.swarm/skills` suatu proyek hanya terlihat di proyek itu. Di sel tabel, U+200B yang disisipkan ikut tersalin saat daftar ID ditempel dari DOCX. Sejak 1.2.6 nilai dasar bawaan `experimental.mcp_timeout` adalah 600000 (`packages/core/src/swarm-permission-baseline.ts`, commit `ee1df6f0f7`). Nilai di `swarm.jsonc` pengguna tetap menang, jadi pin manual yang masih terpasang menutupi nilai bawaan ini; perilaku tanpa pin belum diuji langsung (H-M01). (dikoreksi di 1.3.0) Catatan akhir 1.2.6 menyebut "daftar D01 (145)": angka itu total D01 pada dokumen uji sintetis (uji penerimaan 1.2.6 §5), bukan dokumen riset nyata; pada dokumen nyata total D01 terukur 245 (100 dirinci, 145 tidak dirinci). Baris total kini diberi label (N-3). (dikoreksi di 1.3.0)
- Undo ke 1.2.6: tidak ada migrasi store yang ditambahkan (diff `04067a9d02..HEAD` pada `packages/datum-studio/src/store/migrations`, `packages/opencode/migration` dan `packages/core/src/database` kosong), jadi Undo ke 1.2.6 aman.

Sumber: `docs/2026-11-13_swarm_1_2_7_patch/report/release_note_inputs.md`, `decisions/decisions.md`, `identification/01_translated.md`.

## 1.2.6 (2026-11-13)

Commit `f7ecc46b0c` (`release/1.2.6`, 173 commit di atas 1.2.5), digabung ke `main` sebagai `dc850e06ed`. Menindaklanjuti handoff 62 butir dari uji semua workflow pada research case internal.

**Diperbaiki**
- Mesin diagram Studio (T-01 s.d. T-18): gerbang AUTO_FIT tidak lagi lolos palsu; jenis cacat geometri baru (`edgeEntryCollision`, `stubSegment`, `arrowTangent`); inset tepi graf, label tepi, warna, tinggi diamond, fan-out, batang jujur `BAR_SUBMIN`; flow mendukung arah `TB`/`LR` dan multikolom; caption tidak boleh diawali token label gambar; halaman temuan lint (batas 100 dicabut, daftar penuh bisa di-page).
- Render dan MCP: batas waktu render 540 s diteruskan; jembatan stdio tidak lagi memutus permintaan senyap tepat di 300 s (cacat Bun `fetch`); reconnect MCP tidak lagi menjalankan ulang panggilan yang sedang berjalan (render atau tulis misi ganda); gambar gagal tidak lagi menggagalkan seluruh DOCX; nama berkas selalu memuat ` rev<N>`; preview dan gerbang render kini sepakat.
- Mode otonom: `cp`/`mv` ke nama baru tidak dianggap penggantian; teks penolakan lengkap; `apply_patch` tidak lagi melewati checkpoint.
- Mission Control: `running -> done` dengan catatan, `set_status` idempoten, patch catatan tanpa gerbang dependensi, petunjuk skema, hasil per patch.
- Subagen: alasan diberikan saat hasil kosong (planner tidak lagi diam), `expected_outputs` dengan `SUBAGENT_OUTPUT_MISSING`.
- Keamanan: agen tidak bisa memanggil API server Swarm sendiri lewat loopback (masalah sejak 1.2.5); pengerasan penyamaran rahasia dan revert checkpoint.

**Baru**
- Semua baca diizinkan di mode otonom, nilai rahasia tetap tersamar `[hidden:NAME]`; tindakan yang tidak bisa dibatalkan didahului checkpoint, dengan tombol Revert khusus manusia.
- Memori proyek model indeks + referensi: indeks 2000 karakter, isi catatan 10000, maksimal 10 referensi per catatan, muat 8000 token.
- Kesehatan tool: runtime, SearXNG, Firecrawl, render bridge, layout runtime diperiksa saat Swarm mulai dan dihidupkan ulang lewat `swarm-setup start`; skill bawaan `tool-health` dan `flux3-image-gen`.
- Tautan dokumen lintas misi (migrasi Studio 0007), deteksi drift setelah persetujuan, register keputusan saat misi selesai.
- `studio_asset_put` untuk gambar PNG/JPEG eksternal; revisi diagram parsial dengan `FIGURE_GRAPH_DELTA`; folder `.bak/` retensi 5; kuota gambar per dokumen yang bisa diaktifkan lewat parameter templat `figure.quota.maxPerDocument` (lint D22; bawaan kosong, jadi tidak ada templat bawaan yang membatasi) dengan pengecualian tercatat `figure.quota.exceptionReason`. (dikoreksi di 1.3.0)
- Konfigurasi bawaan dari `swarm.jsonc` pengguna: batas konteks/output per model GSP (thinker 784000/120000, worker 512000/90000, worker-fast 512000/60000), `mcp_timeout` 600000, compaction `{auto:true, max_context:0}`; nilai pengguna tetap menang.
- Panduan ditulis ulang sesuai perilaku baru: skill mission-control, house style, STUDIO-AGENT-GUIDE, resep dokumen-klien, deskripsi tool MCP; mode juri buta di verifier.

**Perlu diketahui**: setelah 1.2.6 berjalan, Undo ke 1.2.5 membuat Studio menolak store (pulihkan dengan memasang ulang 1.2.6). Sapuan pratinjau sebelum rilis atas dokumen riset nyata (row 115, revisi 256, rute pratinjau figur lalu FIGURE_FIT pada SVG-nya) memberi 23 dari 24 diagram gagal karena `stubSegment`/`arrowTangent`; uji langsung pada app 1.2.6 terpasang atas dokumen yang sama mencatat empat figur bermasalah (dua FIGURE_FIT FAIL, dua ditandai pratinjau). Selisih kedua cara ukur belum dijelaskan. (dikoreksi di 1.3.0)

Sumber: `docs/2026-11-12_swarm_1_2_6_patch/report/release_note_1_2_6.md`, `report/report.md`.

## 1.2.5 (2026-11-10)

Commit `e363918a69`.

**Diperbaiki**
- Lint C-27 (jumlah kata per kalimat) dan parameternya dihapus; templat bawaan dinaikkan versinya.

Sumber: commit `e363918a69`.

## 1.2.4 (2026-11-09)

Commit `08bb40547d`.

**Diperbaiki**
- Templat bawaan yang isinya berubah (datum-gsp di 1.2.2, datum-kanonik di 1.2.3) masih bernomor versi 1, sehingga store yang sudah mem-pin versi itu gagal `TEMPLATE_VERSION_CONFLICT` dan semua jalur templat (get, preview, render) gagal. Kini ada `version-lock.json`; datum-gsp dan datum-kanonik naik ke v2, store lama ter-upgrade tanpa langkah manual.

**Baru**
- Tes kunci versi: gagal bila isi templat berubah tanpa kenaikan versi.
- Panduan: bentuk kolofon dan contoh payload sampul minimal yang valid.

Sumber: commit `08bb40547d`.

## 1.2.3 (2026-11-09)

Commit `a3a2e99a45` s.d. `ae174f84ae`.

**Diperbaiki**
- OVERLAP_CLIP selalu FAIL palsu: dengan mouse terpasang macOS menggambar scrollbar 15 px di jendela render bridge, halaman flow ditata 779 px, bukan 794 px. Scrollbar kini disembunyikan; tata letak yang lebih sempit dinilai UNKNOWN, bukan FAIL. DATUM-37 ikut konsisten.
- Rincian verifikasi kini sampai ke klien (dibatasi 16 KB, dinetralkan); lint tiga keadaan (pass/fail/unknown).
- Kolom METODE/OBJEK/HASIL di verificationChain kini tercetak dan bisa diedit.
- datum-kanonik menyisakan kolom rail (preview tidak lagi gagal DATUM-15).
- Kartu agen tidak lagi mengulang "What failed".
- JSON provider bawaan dijaga di bawah batas 1000 byte launcher Windows; string baru diterjemahkan ke 60 locale.

**Baru**
- Workflow milik Swarm sendiri: aturan bawaan, SWARM.md, AGENTS.md; berkas Claude mati secara default (`claude_compat`); skill bawaan swarm-workflow dan mission-control.
- Misi tertaut otomatis ke sesi pemanggil; penolakan menyebut panggilan berikutnya; persetujuan otonom hanya saat mode otonom aktif, agen tidak pernah menjawab keputusan atas nama pengguna.
- Model GSP AI thinker, worker, worker-fast menerima gambar (vision).
- PDF bisa dibaca model tanpa input PDF native (teks dengan penanda halaman).
- Mode otonom boleh memakai folder di luar proyek, kecuali path yang dilindungi.
- Panduan serah terima tim (HANDOVER.md).

Sumber: `docs/2026-11-09_swarm_1_2_3_patch`, commit `c3661f8805` s.d. `ae174f84ae`.

## 1.2.2 (2026-11-08)

Commit `9bf7bf2838`.

**Baru**
- Lima subagen spesialis bawaan (coder, planner, verifier, data-collector, document-writer) pada tier GSP AI, dengan aturan routing.
- Workflow master-controller dimuat otomatis untuk pekerjaan terorkestrasi; nama peran Claude dipetakan ke agen Swarm.
- Agen wajib mengikuti Mission Control dan Studio: misi di folder sesi, status baris langsung, gerbang sebelum selesai.
- Mission Control: tampilan kosong, misi di subfolder sesi dan sesi (sub)agen yang tertaut, batas cakupan aman.
- Persiapan lintas platform: staging dan konfigurasi build untuk linux-x64 dan win32-x64, launcher Windows/Linux (build Linux dan Windows masih ditahan).

**Diperbaiki**
- Penolakan agen bersifat final; skill tingkat pengguna menang bila namanya bentrok; bypass lewat @-mention dibatasi; alias ke agen yang dimatikan memberi error.

Sumber: commit `9bf7bf2838`, `docs/2026-11-05_swarm_linux_installer_patcher`.

## 1.2.1 (2026-11-08)

Commit `acaf31e217`, build terpasang `67156edcfd`.

**Baru**
- Mission Control di tampilan Agents: HQ radial dengan ruang dan kru, keputusan dijawab di tempat, panel Deliverables berisi output terverifikasi per baris, refresh langsung.
- Gerbang verifikasi output Studio: output dihitung hanya bila FIDELITY, OVERLAP_CLIP dan LINT lulus; UNKNOWN tidak pernah lulus; baris misi tidak bisa selesai dengan output yang belum terverifikasi; draf usang bisa di-retire.
- Tata letak ELK.js untuk diagram kompleks dan keluarga chart Vega-Lite V-01 s.d. V-08; penolakan kapasitas untuk gambar terlalu besar.
- Tier misi memakai tier GSP AI (thinker, worker, worker-fast, inherit); panduan format misi.
- Prompt izin menyebut tool dan server yang meminta; panel About menampilkan nama, versi, tanggal update.

**Diperbaiki**
- Perbaikan Rev A Studio: blok kontrol sampul 4 x 2 dengan 8 field manual, lembar kontrol dengan pernyataan metode dan tiga kolom tanda tangan, aturan halaman, warna rail, gambar vektor dengan label terbaca, gambar berdiri sendiri dengan caption/KUNCI/SUMBER, berkas dikirim dengan nama judul.
- Lembar simbol dan klasifikasi; injeksi marker PDF dan pemalsuan nama (tinjauan keamanan).

Sumber: `docs/2026-11-06_swarm_1_2_0_datum_installer/report/report.md`, commit `acaf31e217`.

## 1.2.0 (2026-11-07)

Commit `1eb98be8e2`. Diterbitkan sebagai dmg saja, tanpa patch dari 1.1.x; menggantikan 1.1.4.

**Baru**
- DATUM Studio di dalam Swarm: store, host MCP dengan 39 tool, render bridge, wrapper stdio untuk Claude. Pekerjaan dokumen tidak lagi butuh installer terpisah.
- House style Rev A di mesin Studio dan builder Python bawaan.
- Layanan templat dengan form lock dan penjaga Rev A.
- Fondasi data misi (migrasi 0003, tool misi).
- Preview PDF dan HTML Studio di tab berkas.
- Tahap packaging dan gerbang build baru.
- Seluruh isi 1.1.4 (lihat di bawah).

Sumber: commit `1eb98be8e2`, `docs/2026-11-06_swarm_1_2_0_datum_installer/decisions/decisions.md` (U3).

## 1.1.4 (2026-11-06, tidak pernah diterbitkan)

Dibangun dan dibuat paketnya (`029c07829a`), tetapi pengguna memutuskan paket ini tidak diterbitkan (U3 1.2.0); isinya ikut dalam 1.2.0.

**Diperbaiki**
- Tombol sesi di chat kembali mendaftar sesi proyek: pemilih sesi lama dihapus, diganti panel Home di samping chat.
- Fokus: `mod+b` memindahkan fokus ke kotak cari panel, Esc menutupnya; fokus tidak pernah otomatis jatuh ke baris papan (mencegah ketikan menjawab izin).

**Baru**
- Setiap prompt izin non-otonom menawarkan "Always allow in this session"; semua "always" non-otonom kini berlaku per sesi, termasuk yang dulu berlaku per proyek. Prompt batas biaya hanya Stop / Continue.
- Knowledge Library edisi baru (pin `f60afc8`).

Sumber: `docs/2026-11-06_swarm_1_1_4_patch` (README, decisions U1-U7, C1-C13).

## 1.1.3 (2026-11-06)

Commit `aba880de69`.

**Baru**
- Di mode otonom yang sudah disetujui tidak ada keputusan yang membuat agen menunggu: tindakan destruktif langsung dijawab "pakai metode arsip" (pindah ke arsip atau Trash), tidak dijalankan dan tidak ditanyakan.
- Keputusan kelas P diputuskan agen utama tanpa model penimbang (tidak ada lagi tunda karena model tidak tersedia).
- Jaring pengaman: keputusan yang masih akan menunggu diubah jadi jawaban teks ke agen.
- Folder hasil build (`dist`, `build`, `.next`, `coverage`, `target`, dan lain-lain) boleh dihapus skrip.
- Laporan akhir otonom punya bagian "Dialihkan ke metode arsip"; tulis ke `.git/config` dan hooks dicatat di Open issues.

Mode tanpa persetujuan (perilaku 1.1.0) tidak berubah.

Sumber: `docs/2026-11-05_swarm_1_1_3_patch/report/release_note_1_1_3.md`.

## 1.1.2 (2026-11-05)

Commit `4abef3c60d`.

**Baru**
- Menu Swarm "Update from File…": pilih berkas `.swarmpatch`, diverifikasi tanda tangannya, lalu dipasang dan Swarm dibuka ulang; Undo ke versi sebelumnya tersedia.
- Penandatanganan paket cukup dengan double-click skrip `.command` yang hanya meminta password kunci.

**Diperbaiki**
- Pemasang menunggu terus karena crashpad handler Electron tetap hidup; kini hanya handler milik Swarm yang dihentikan.
- dmg 1.1.1 diperbaiki agar bisa menerima update lewat menu.

Sumber: catatan rilis internal 1.1.2, `docs/2026-11-02_swarm_system_patch_updates`.

## 1.1.1 (2026-11-04)

Commit `efdadd14eb` s.d. `e23f38c958`.

**Baru**
- Mode otonom dengan persetujuan: satu layar persetujuan setiap kali dinyalakan; approval dilewati, agen utama memutuskan dan setiap keputusan tercatat di Activity; berkas yang dihapus dipindah ke arsip; laporan saat mode dimatikan (yang dikerjakan, diputuskan, ditolak, dan semua yang dikirim ke luar).
- Aturan otonom: perintah pengembangan yang dikenali jalan tanpa bertanya; jaringan ke lokal, LAN, container, atau situs yang disebut pengguna jalan; push tanpa force ke remote proyek jalan; tindakan yang tidak bisa dibatalkan (`git reset --hard`, force push, drop tabel) dan `sudo` ditolak.
- Tab Decisions lebih sederhana: "Waiting" dan "History", bahasa biasa, detail teknis di balik expand.
- Pindah sesi lewat daftar di header sesi.
- Cara kerja agen utama yang baku: tujuan, rencana, persetujuan, riset, penyesuaian, kerja, cek, laporan.
- Balasan dalam bahasa pengguna dengan istilah teknis umum tetap apa adanya.

**Diperbaiki (lebih ketat di mode 1.1.0)**
- Tulis lewat symlink diikuti `..` dinilai di lokasi sebenarnya; awalan setting sederhana (`CI=1`) dinilai seperti perintah tanpa awalan; `HOME` yang diubah tidak dibaca sebagai home; perintah terlalu panjang menunggu.

Sumber: `docs/2026-11-03_swarm_1_1_1_patch/verification/55_release_note.md`.

## 1.1.0 (2026-11-03)

Commit `55c9f7b2ff`.

**Baru**
- Knowledge Library bawaan.
- Aturan otonomi U11: perintah shell majemuk dinilai per langkah (tree-sitter); tulis lewat shell di dalam folder diizinkan seperti edit, di luar folder ditolak; git baca diizinkan.
- Pemasang tools (colima, docker, SearXNG, Firecrawl, dan lain-lain) dengan tombol Install; runtime terpasang di Mac mana pun dengan Homebrew (Apple Silicon dan Intel, macOS 13+).
- CLI `swarm` ikut di app (memakai state, provider dan server app yang sedang berjalan); menu Install Command Line Tool.
- "Always allow in this session" pada keputusan di Activity; Allow biasa berlaku untuk jenis yang sama sepanjang sesi.
- Lebih banyak perintah aman tanpa tanya: `npm test`, `npm run check:*`, `npx vitest` lokal, `git -C`, `grep -r`, `sed -n`.

**Diperbaiki**
- Giliran ganda di Activity dari satu kirim.
- Satu persetujuan sesudah restart meloloskan pengulangan agen.
- Entri yang sudah dijawab tertinggal di "Waiting for you"; satu keputusan kini satu baris "Decided" dengan satu Undo.
- Versi formula brew runtime dipakai sebagai minimum (`brew upgrade` bila lebih lama); image SearXNG/Firecrawl ditarik sebelum `up`.
- Tombol Install di atas dan isi dialog tools bisa di-scroll.

Sumber: `docs/2026-11-01_knowledge_library_default/report/report.md`, catatan rilis internal 1.1.0.
