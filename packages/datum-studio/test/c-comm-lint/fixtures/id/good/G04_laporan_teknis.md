<!-- expect: | mode=doc lang=ID -->
# Hasil uji penyimpanan rekaman

Uji berlangsung selama 14 hari di laboratorium Rekadaya dengan 128 kamera beresolusi 4 MP. Setiap kamera mengirim aliran video 6 Mbps, sehingga total beban tulis mencapai 768 Mbps.

Server perekam menulis seluruh aliran tanpa kehilangan bingkai. Pemakaian prosesor rata-rata 41 %, dan puncaknya 63 % saat empat operator memutar ulang rekaman bersamaan. Kapasitas diska 288 TB cukup untuk retensi 30 hari dengan sisa ruang sekitar 12 %.

Satu diska gagal pada hari kesembilan. Larik RAID 6 membangun ulang data dalam 19 jam, dan perekaman tetap berjalan selama proses itu. Waktu bangun ulang ini menjadi dasar jadwal pemeliharaan di Lampiran D.

| Ukuran | Nilai | Satuan |
|---|---|---|
| Beban tulis | 768 | Mbps |
| Prosesor, rata-rata | 41 | % |
| Bangun ulang RAID 6 | 19 | jam |
