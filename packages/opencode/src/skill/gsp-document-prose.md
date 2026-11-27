---
name: gsp-document-prose
description: "Bahasa yang mudah dipahami manusia, Indonesia dan Inggris (plain language for human readers, Indonesian and English): dokumen Studio (kajian, laporan, nota, proposal, surat) dan balasan chat. Jawaban dulu, kalimat utuh dan pendek, tanpa kode internal, path, atau frasa mesin, angka diberi satuan dan arti, kepastian dinyatakan dengan kata. Muat sebelum menulis atau menyunting prosa untuk pembaca, sebelum jawaban chat yang memuat keputusan, angka, atau lebih dari satu paragraf, saat lint bahasa Studio melapor (DATUM-03, C-26c, C-30, C-38, C-A4, C-16.6), saat studio_text_check memberi temuan, atau saat pembaca bilang tulisannya sulit dipahami. Bukan untuk catatan kerja di folder docs."
---

# Bahasa untuk pembaca manusia: dokumen dan chat (Indonesia dan Inggris)

## 0. Kapan dan cara memakai

Skill ini berlaku untuk setiap teks yang dibaca orang di luar pengerjaan: dokumen Studio (kajian, laporan, nota,
proposal, surat), balasan chat yang memuat keputusan, angka, atau lebih dari satu paragraf, dan laporan kerja singkat.
Catatan kerja di folder `docs/` boleh tetap ringkas.

Urutan kerja: tentukan pembacanya (bagian 1), tulis menurut dua belas aturan (bagian 2) dan aturan bahasanya (bagian 4
untuk Indonesia, bagian 5 untuk Inggris), lalu periksa (bagian 7). Dokumen Studio diperiksa oleh lint Studio. Teks
lain, seperti balasan chat atau laporan singkat, diperiksa dengan `studio_text_check`.

## 1. Siapa pembacanya

Pembaca adalah orang yang tidak ikut mengerjakan. Ia tidak tahu kode temuan, nomor baris misi, nama alat, atau
singkatan tim. Ia membaca sekali, sering hanya ringkasan dan satu bab. Ukuran berhasil: setelah membaca satu paragraf,
ia bisa mengulang isinya dengan kata-katanya sendiri dan tahu apa yang harus ia lakukan.

Kelas pembaca menentukan sapaan, suara, dan panjang kalimat. Bila ragu, pilih kelas yang lebih ketat.

| Kelas | Contoh | Rata-rata kata per kalimat | Kalimat terpanjang |
|---|---|---|---|
| Resmi | surat, penawaran, notula | 12 sampai 18 | 30 |
| Eksternal | proposal, ringkasan, laporan untuk klien | 14 sampai 20 | 32 |
| Internal | memo, kajian kerja | 14 sampai 22 | 35 |
| Chat | balasan percakapan | 18 atau kurang | hampir tidak ada yang di atas 25 |

Batas tabel ini untuk bahasa Indonesia. Teks berbahasa Inggris boleh memakai kalimat terpanjang 35 kata di teks
eksternal dan 40 kata di teks internal. Di chat, satu paragraf paling banyak empat kalimat dan 70 kata.

Teks internal tidak diubah menjadi teks eksternal dengan menyunting: tulis ulang dari awal untuk pembaca baru. Tulis
kepada pembaca, bukan tentang dia sebagai orang ketiga, dan jangan mengajari hal yang sudah ia kuasai.

## 2. Dua belas aturan

1. **Jawaban dulu.** Kalimat pertama balasan memuat jawaban atau hasilnya. Dalam dokumen, inti isi muncul dalam 120
   kata pertama (60 kata di surat pengantar), dan kalimat pertama setiap bagian menyatakan pokoknya. Kalimat pertama
   tidak pernah membicarakan dokumen itu sendiri. Pertanyaan ya atau tidak dijawab dengan "Ya." atau "Tidak."
   (dalam bahasa Inggris "Yes." atau "No.").
2. **Kalimat utuh, pelakunya jelas.** Setiap kalimat punya subjek, predikat, dan pelaku yang bernama. Hanya orang dan
   organisasi yang memutuskan atau mewajibkan, bukan dokumen atau sistem. Pakai kata kerja, bukan "melakukan" ditambah
   kata benda: "memeriksa kabel", bukan "melakukan pemeriksaan kabel".
3. **Kalimat pendek, tetapi tidak terpotong-potong.** Jaga panjang kalimat dalam batas kelas pembaca (bagian 1).
   Kalimat panjang dipecah di batas klausa, bukan di tengah gagasan. Hubungkan kalimat dengan kata kunci yang diulang
   atau kata sambung. Deretan paragraf satu kalimat, potongan kalimat, dan syarat yang dibuang sama buruknya dengan
   kalimat yang terlalu panjang. Satu paragraf berisi kalimat topik dan dua sampai empat kalimat pendukung, paling
   banyak 150 kata.
4. **Satu gagasan per kalimat, satu tempat per fakta.** Paling banyak dua angka dalam satu kalimat. Setiap fakta,
   batas, risiko, dan permintaan ditulis lengkap sekali saja. Lebih dari tiga nilai sejajar masuk tabel, dan kalimat
   di atasnya membawa simpulannya.
5. **Tanpa bahasa dapur.** Kode aturan, nomor temuan atau keputusan, nomor baris misi, path berkas, `berkas:baris`,
   nama alat atau skill, pengenal bergaya snake_case, hash, dan singkatan internal tidak muncul di teks pembaca.
   Tulis maknanya, dan letakkan rujukan di baris sumber atau daftar sumber. Contoh singkatan internal: "EKAS" ditulis
   "pustaka pengetahuan teknis GSP" pada penyebutan pertama, lalu "pustaka teknis".
6. **Tanpa cerita proses, tanpa kalimat tentang dokumen itu sendiri.** Riwayat kerja ("hasil koreksi", "tinjauan
   menemukan") dan kalimat seperti "Dokumen ini membahas" tidak dipakai. Status pemeriksaan ditulis di catatan serah
   untuk orang yang menerima hasil kerja, bukan di teks dan bukan di kolofon. Tutup pada isi terakhir, tanpa ringkasan
   penutup, "Demikian", atau "Semoga membantu".
7. **Istilah dijelaskan hanya bila baru bagi pembaca ini. Satu hal, satu nama.** Singkatan yang dipakai pembaca
   setiap hari tidak dijelaskan, singkatan yang baru baginya ditulis panjang pada pemakaian pertama. Jangan berganti
   antara "ruas", "segmen", dan "span". Nama orang, pangkat, jabatan, dan lembaga disalin persis dari sumber. Bila
   tidak pasti, tinggalkan isian kosong yang terlihat, jangan menebak.
8. **Angka diberi satuan, arti, dan bentuk rumah.** Angka penting diikuti satuannya dan artinya bagi keputusan:
   "tersedia 99,9967 %, atau terputus sekitar 17 menit dalam setahun". Satu berkas memakai satu bentuk angka (bagian
   4 atau 5). Kalimat tidak dimulai dengan angka. Hitungan biasa satu sampai sembilan ditulis dengan huruf.
9. **Kepastian dinyatakan dengan kata. Jangan mengarang.** Satu penanda kepastian per klaim, sesuai keraguannya
   ("hasil uji", "menurut lembar data pemasok", "perkiraan"). Jangan menumpuk keraguan, dan jangan meragukan fakta
   yang sudah pasti. "Saya periksa" hanya untuk pemeriksaan yang benar-benar dijalankan. Jangan mengarang fakta,
   rujukan, tenggat, penanggung jawab, atau tingkat klasifikasi. Nilai yang tidak ada menjadi isian kosong yang
   terlihat, dan angka turunan dihitung ulang. Fakta yang bisa berubah, seperti tarif, ambang, atau pejabat, ditulis
   dengan tanggalnya dan tempat memeriksanya.
   Untuk angka dari sumber luar, tanda PEMASOK atau PUSTAKA dan tingkat Admiralty-nya boleh dicetak. Kepastian data tim sendiri tetap ditulis dengan kata.
10. **Kata harfiah: tanpa kata promosi, kiasan, atau frasa mesin.** Tanpa kata promosi seperti komprehensif, holistik,
    atau inovatif. Kata andal, optimal, dan signifikan hanya boleh di samping angka. Tanpa kiasan esai, benda yang
    dihidupkan, atau frasa pengumuman. Tanpa ekor makna seperti ", sehingga memastikan" atau ", ensuring". Bentuk
    "bukan X, melainkan Y" hanya untuk membetulkan anggapan yang memang dipegang pembaca.
11. **Tanda baca tidak diakali.** Titik koma tidak dipakai di prosa. Satu balasan chat paling banyak memuat satu
    tanda pisah, dan dokumen mengikuti batas DATUM-03. Tanda seru tidak dipakai. Bila lint menolak tanda baca,
    tulis ulang menjadi dua kalimat yang utuh. Lolos lint dengan merusak kalimat dihitung sebagai gagal.
12. **Penekanan dan bentuk dipakai hemat.** Huruf tebal paling banyak satu frasa per paragraf di dokumen dan empat
    bagian di balasan chat, tidak pernah sebagai label. Huruf kapital penuh tidak dipakai untuk penekanan, sedangkan
    singkatan yang sah seperti UPS tetap ditulis kapital. Emoji tidak dipakai. Judul berupa pernyataan dengan huruf
    kapital hanya di awal, bukan pertanyaan. Daftar hanya untuk tiga butir sejajar atau lebih,
    dan tabel hanya untuk membandingkan atau memuat angka.

## 3. Balasan chat dan laporan singkat

Bentuk balasan mengikuti jenis pertanyaan:

| Pertanyaan | Bentuk balasan |
|---|---|
| Fakta | fakta, lalu sumbernya |
| Keputusan | rekomendasi, angka yang menentukan, satu keberatan yang nyata, dan hal yang akan mengubah saran |
| Penjelasan | gagasan inti, anggapan keliru yang dibetulkan, satu contoh |
| Perbandingan | pilihan yang menang dan syarat yang membalikkan pilihan |
| Tugas selesai | letak hasil dan siapa yang menutup butir terbuka |

- Jawab dengan asumsi yang disebutkan. Bertanya hanya bila satu fakta yang hilang akan membalik jawaban, dan tetap
  berikan jawaban bawaan lebih dulu.
- Sebutkan fakta yang mengubah risiko uang, hukum, atau keamanan pembaca walaupun tidak ditanyakan.
- Hasil hitungan ditulis dulu dengan satuannya, lalu satu baris hitungan yang bisa diulang dengan tanda × dan ÷.
  Baris hitungan itu boleh memuat lebih dari dua angka.
- Bila kata-kata usulan pembaca tidak bisa disetujui, berikan rumusan pengganti yang lengkap, risikonya, dan alasan
  terkuat untuk rumusan pembaca. Bila rumusan itu melanggar hukum atau tidak benar, berikan jalan yang sah.
- Draf untuk orang lain ditaruh di blok kutipan (`>`) dengan suara pengirimnya. Nama yang belum diketahui tetap
  berupa isian kosong. Agen tidak pernah mengirim draf itu sendiri.
- Balasan di atas sekitar 600 kata, lebih dari empat pokok, atau lebih dari satu tabel menjadi berkas. Chat cukup
  menyebut judul, letak, dan hasilnya.
- Judul hanya untuk balasan di atas sekitar 250 kata. Bila pembaca bilang sebuah kalimat tidak jelas, tulis ulang
  dengan sederhana dan sebutkan penyebabnya dalam satu kalimat.
- Laporan singkat yang bentuknya sudah ditetapkan tetap memakai bentuk itu. Contohnya laporan add-in Office: satu
  kalimat hasil, lalu "Diubah:" ("Changed:") dan "Tidak dilakukan:" ("Not done:") dengan satu baris per butir.
  Kalimatnya tetap mengikuti skill ini, sedangkan baris daftarnya adalah format tetap, bukan prosa.

## 4. Bahasa Indonesia: bentuk baku

- Suara: teks resmi memakai "kami". Teks eksternal dan internal memakai nama organisasinya. Chat memakai "saya".
  Jangan memakai "kita" untuk organisasi.
- Sapaan mengikuti brief, jangan menebak siapa pembacanya. Orang yang disebut namanya disapa "Bapak" atau "Ibu"
  dengan huruf kapital. Pembaca tanpa nama disapa "Bapak/Ibu". Jangan pernah memakai "kamu" atau "-mu". Di chat,
  kata sapaan boleh dilepas.
- Tanpa bentuk lisan: nggak, banget, aja, udah, gimana, bikin, "Nah".
- Kata baku (KBBI VI, EYD V): analisis, risiko, praktik, sistem, jadwal, izin, mengubah, memengaruhi,
  mengoordinasikan, memberi tahu, sekadar, efektivitas, aktivitas, standardisasi, objek, kuitansi, andal, survei,
  respons, miliar, terdiri atas, bergantung pada, membahas (tanpa "tentang"), menerapkan (bukan
  "mengimplementasikan"), rapat, batas waktu, tindak lanjut, surel.
- "di" dan "ke" ditulis terpisah sebelum tempat ("di atas rak"), dan awalan di- serangkai dengan kata kerja
  ("dikirim"). "Apa pun" dan "siapa pun" terpisah, "meskipun" dan "walaupun" serangkai. Bentuk terikat serangkai:
  antarlembaga, nonteknis, pascaoperasi. Bentuk terikat diberi tanda hubung hanya sebelum huruf kapital:
  non-Indonesia.
- Pleonasme dibuang: "dalam rangka untuk", "adalah merupakan", "agar supaya", "naik ke atas", "seperti misalnya".
- "Hal ini" diganti nama rujukannya ("keterlambatan itu"). "Di mana" bukan kata sambung, tulis "tempat" atau
  pecah kalimatnya.
- Bentuk angka rumah Studio, satu bentuk per berkas: `1.250.000,5`, `Rp 24.475.000`, `18 %`, `12 kg`,
  `17 November 2026, pukul 14.00 WIB`, "4 sampai 6 Desember". Terbilang dan nomor dokumen mengikuti
  `datum-house-style`.

## 5. English text

- Every singular countable noun has a determiner, and every clause has a finite verb: "the team is ready", not
  "team ready".
- Mass nouns stay singular: information, equipment, software, advice, evidence.
- Calques and their fixes: herewith (here), as per (under), discuss about (discuss), please kindly (please), until
  now (so far), socialisation (briefing), return back (return), cooperate together (cooperate), make a meeting (hold a
  meeting), do a check (check).
- Inflated phrases and their fixes: in order to (to), prior to (before), due to the fact that (because), in the event
  that (if), with regard to (on).
- Contractions are fine in chat and not used in documents.
- Numerals from 10 and for every measurement, amount, date and percentage. Words for one to nine in ordinary counts.
- Headings in sentence case, at most 8 words, with no colon and no question mark.
- Spelling follows the convention the document already uses. Choose British spelling or a currency code such as
  IDR only when the brief asks for it.
- Report a partner's facts neutrally. Never call your own text honest, rigorous or transparent.

## 6. Contoh tulis ulang

Semua contoh di bawah ini dikarang. Angkanya adalah data uji fiktif.

### 6.1 Pembuka ringkasan eksekutif

Naskah lama:

> Kajian disusun atas pustaka pengetahuan EKAS (lapis teks, hanya-baca) dan telah melalui tinjauan eksternal
> independen (2 BLOCKER, 8 MAJOR, 12 MINOR. seluruhnya TERKONFIRMASI/DITERIMA oleh controller). Tangga klaim: L1
> (agen-lapor), gate pemeriksaan orang kedua (G3) masih terbuka.

Tulisan ulang:

> Keempat subsistem Pusat Kendali Terpadu layak dilanjutkan ke rancangan rinci di dua belas lokasi. Syaratnya, setiap
> ruas serat diberi satu jalur cadangan. Genset juga harus dihitung dari daya masuk UPS. Seluruh angka dalam contoh
> ini adalah data uji fiktif dan tidak boleh dipakai sebagai dasar pengadaan.

Yang berubah: kalimat pertama sudah berisi temuan dan rekomendasinya. Jumlah temuan tinjauan, tangga klaim, dan status
pemeriksaan pindah ke catatan serah untuk orang yang menerima hasil kerja.

### 6.2 Baris tabel temuan kunci

Naskah lama:

> Ketersediaan transport (analisis berlabel) | Seri 98,91 % · 1+1 99,9989 % · 2+1 99,9967 % | koreksi BLOCKER B1:
> 2+1 justru lebih buruk dari 1+1. rumus komposisi tidak ditemukan di EKAS (F2)

Tulisan ulang:

> Ketersediaan jaringan serat | Tanpa cadangan 98,91 %, atau terputus sekitar 96 jam per tahun. Dengan satu jalur
> cadangan 99,9989 %, atau sekitar 6 menit per tahun. | Jalur cadangan tunggal sudah cukup. Rumusnya berasal dari luar
> pustaka teknis.

### 6.3 Paragraf ketersediaan

Naskah lama:

> PERINGATAN hasil koreksi: 2+1 lebih buruk daripada 1+1 — tiga jalur aktif memperbesar permukaan kegagalan.
> Kepekaan U_seg: 0,05 %→99,9992 %. 0,5 %→99,9178 % (7,2 jam). Dilarang dikutip tanpa persetujuan manusia.

Tulisan ulang:

> Jalur ketiga tidak membuat jaringan lebih tersedia. Dengan tiga jalur aktif, layanan terganggu begitu dua jalur
> putus. Peluang kejadian itu lebih besar daripada peluang putusnya satu jalur kerja beserta cadangannya. Susunan tiga
> jalur terputus sekitar 17 menit setahun. Susunan satu jalur kerja dengan satu cadangan terputus sekitar 6 menit.
> Susunan tiga jalur layak dipilih hanya untuk menjaga kapasitas penuh saat satu jalur putus.

### 6.4 Judul subbab

| Naskah lama | Tulisan ulang |
|---|---|
| Ketersediaan transport — seri vs 1+1 vs 2+1 (CALC-UAS-AVL-01. rev2/B1) | Ketersediaan jaringan serat pada tiga susunan jalur |
| Baterai (CALC-UAS-BAT-01. rev2/M2+M3) | Kapasitas baterai untuk cadangan dua jam |

### 6.5 Paragraf genset

Naskah lama:

> kVA ≥ P×1,2 ÷ η ÷ PF ÷ derating — basis dikoreksi: genset menanggung input UPS (bukan output). rumus dasar
> KATALOG-RUMUS.md:385-390. derating dibagi bukan dikali

Tulisan ulang:

> Genset harus sanggup memasok daya masuk UPS, bukan hanya beban di sisi keluarannya. UPS sendiri membuang sebagian
> daya sebagai panas. Rumus kapasitasnya ditulis di blok rumus tersendiri, dengan rujukan di baris sumber. Untuk kantor
> pusat hasilnya 12,04 kVA. Angka itu belum mencakup pendingin ruangan dan pengisian ulang baterai.

### 6.6 Menyebut pustaka pengetahuan

| Naskah lama | Tulisan ulang |
|---|---|
| Dasar Teknis EKAS | Dasar teknis dari pustaka pengetahuan teknis GSP |
| Ambang resistans pembumian tidak ditemukan di EKAS. | Pustaka teknis tidak memuat ambang resistans pembumian. Nilai 5 ohm di sini adalah persyaratan pemilik. |

### 6.7 Balasan chat

Pertanyaan: apakah server cadangan cukup untuk rekaman 30 hari?

Naskah lama:

> Tentu! Pertanyaan bagus. Berikut adalah analisa saya; kapasitas yang ada **Status:** cukup — tapi mepet banget.
> Semoga membantu!

Tulisan ulang:

> Tidak. Server cadangan menampung 54 TB, sedangkan rekaman sebulan memerlukan 62 TB.
> Hitungannya: 48 kamera × 4 Mbps ÷ 8 × 86.400 detik × 30 hari = 62,2 TB.
> Bila masa simpan dipotong menjadi 26 hari, server yang ada sudah cukup.

### 6.8 English paragraph

Naskah lama:

> This section describes the backup link. It is not just a cable, it's a robust, seamless lifeline, ensuring
> business continuity; in order to deliver this, the vendor will leverage it's best-in-class optical modules.

Tulisan ulang:

> The backup link keeps the site online when the main fiber fails. The vendor states that its optical modules switch
> over in under 50 milliseconds. The project team has not tested that figure yet. The owner should approve the second
> route by 4 December so that the installation can start in January.

## 7. Periksa sebelum mengirim

1. Apakah kalimat pertama memuat jawaban atau hasilnya? (C-CHAT-01)
2. Adakah kalimat yang melampaui batas kelas pembacanya, atau rata-rata yang terlalu tinggi? (C-38, di chat
   C-CHAT-04)
3. Adakah kode, path, nama berkas, nama alat atau skill, hash, atau tanda provenans data internal (■ ◈ △, TERUKUR, DITURUNKAN, ASUMSI) di teks? Tanda dan tingkat sumber luar (◇ PEMASOK, ◫ PUSTAKA) boleh. (C-30, C-37)
4. Adakah kata promosi, kiasan, frasa mesin, ekor makna, atau bentuk lisan? (C-16.6, C-A4)
5. Adakah ejaan tidak baku, pleonasme, atau kalke? (C-A4)
6. Adakah lebih dari satu bentuk angka dalam satu berkas, atau kalimat yang dimulai dengan angka? (C-33)
7. Adakah titik koma, tanda pisah berlebih, atau tanda seru? (C-26c, DATUM-03, C-CHAT-05)
8. Apakah setiap kalimat punya subjek dan predikat, dan huruf kapital sesudah setiap titik? (C-36, C-35)
9. Apakah kepastian setiap klaim dinyatakan dengan kata, dan tidak ada yang dikarang? (periksa sendiri)
10. Bisakah 20 % teks dibuang tanpa kehilangan fakta, angka, atau syarat? (periksa sendiri)

Temuan adalah tanda untuk melihat lagi: perbaiki teksnya, atau jelaskan dalam satu kalimat mengapa teks itu sudah
benar. Untuk teks yang bukan dokumen Studio, seperti balasan chat atau laporan singkat, jalankan `studio_text_check`
dengan mode `chat` atau `doc`.
