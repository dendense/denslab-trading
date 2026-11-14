# Keputusan yang mengikat — Denslab Trading

Keputusan yang tidak boleh dibalik tanpa alasan baru. Kolom "alternatif yang ditolak" adalah yang terpenting.

| # | Tanggal | Keputusan | Alasan (mekanisme) | Alternatif yang ditolak |
|---|---|---|---|---|
| D-01 | 2026-11-14 | Claude tidak menjalankan mode live, tidak mengisi atau membaca API key, tidak memasang order manual | Eksekusi trade uang asli adalah keputusan dan tanggung jawab user; key di `.env` hanya diisi user | Claude menyalakan bot live atas permintaan |
| D-02 | 2026-11-14 | Strategi BBMA 15m tidak dipakai untuk uang asli | Backtest 90 hari: edge kotor -0.11R sebelum fee, tidak ada varian positif di latih dan uji | Menyetel parameter BBMA sampai backtest terlihat untung (overfit) |
| D-03 | 2026-11-14 | Perubahan strategi hanya diterima bila lolos walk-forward / split latih-uji dan kontrol entry acak | Satu periode backtest menipu: Donchian untung di semua parameter penuh tapi rugi di periode uji sebelum filter regime | Menilai dari backtest satu periode penuh |
| D-04 | 2026-11-14 | Engine portofolio: Donchian 4H long-only (n30/nx15/k2.5), ≥8 slot, risiko 0.75%/posisi, total maks 6% | Edge hanya muncul dengan banyak posisi sekaligus; posisi berkorelasi jadi risiko per posisi harus kecil | 1–3 slot (edge hilang, ~0R); risiko 2%/posisi (drawdown 74%) |
| D-05 | 2026-11-14 | Filter regime BTC close harian > EMA100 untuk entry baru | Lolos kedua paruh, tahan biaya 2x dan 5 set parameter, mengalahkan entry acak di regime sama 20/20 | Filter korelasi (tidak konsisten), filter funding (tidak membantu) |
| D-06 | 2026-11-14 | Universe = ~30 USDT perpetual paling likuid (`bot/universe.js`), diperbarui berkala | Memilih koin dari peringkat backtest tidak bertahan (korelasi peringkat -0.11); universe lebih luas memberi slot lebih banyak breakout | Daftar "koin terbaik" dari backtest; hanya 15 koin |
| D-07 | 2026-11-14 | Stablecoin dan aset non-crypto dikeluarkan dari universe | Harga dipatok/mengikuti pasar lain, tidak punya tren yang bisa diikuti | Trading stablecoin |
| D-08 | 2026-11-14 | Engine portofolio hanya mode paper | Belum ada eksekusi bursa untuk trailing stop multi-posisi dan rekonsiliasi | Menjalankan logika paper langsung di akun demo/live |
| D-09 | 2026-11-14 | Bot paper dan backtest memakai fungsi yang sama (`lib/pfstep.js` ⇄ `lib/portfolio.js`), dijaga tes paritas | Mencegah paper berperilaku beda dari yang diuji | Logika terpisah di bot |
| D-10 | 2026-11-14 | Waktu di UI dalam WIB; sesi Tokyo 07:00–13:59, London 14:00–20:29, New York 20:30–02:59 (WIB tetap) | Permintaan user; selaras dengan cara user membaca pasar | Jam bursa lokal dengan DST; sumbu chart UTC |
| D-11 | 2026-11-14 | Tab terpilih memakai latar netral; warna aksen hanya untuk toggle overlay aktif | Prinsip oil-ui: satu fokus per area, warna punya tugas tetap; sebelumnya 4 blok biru berebut perhatian | Semua status aktif blok biru penuh |
