# Riset UI/UX panel trading (2026-11-14)

Catatan riset singkat untuk dashboard Denslab Trading: apa yang lazim di terminal trading, apa yang kurang di
halaman ini, dan apa yang sudah diubah.

## Pola yang lazim di terminal trading

- **Hierarki, bukan kepadatan mentah.** Kalau puluhan angka punya bobot visual sama, mata pengguna berkeliaran.
  Data penting tampil dulu, detail dibuka saat dibutuhkan (progressive disclosure). Pengguna profesional tahan
  kepadatan lebih tinggi daripada pemula. ([HRT][hrt], [devexperts][dx], [DEV][dev])
- **Status penting jangan disembunyikan.** Studi kasus HRT: pengguna tetap memakai terminal lama untuk melihat
  ringkasan error karena di UI baru ringkasan itu ada di tab yang tidak mereka sadari. ([HRT][hrt])
- **Chart di tengah, alat di tepi; permukaan hampir monokrom** supaya dua warna aksen (naik/turun) tetap terbaca di
  huruf kecil (TradingView, Binance). ([AdminLTE][alte])
- **Bar statistik pasar di atas chart.** Untuk perpetual: harga mark, perubahan 24 jam, tinggi/rendah 24 jam,
  volume, funding rate dengan hitung mundur, dan open interest, lengkap dengan tooltip penjelasan
  (Kraken Pro, Synthetix). ([Kraken][kraken], [Synthetix][snx])
- **Watchlist dan status portofolio selalu satu klik**, bukan terkubur di menu. ([DEV][dev])

## Audit halaman ini (sebelum perubahan)

| Temuan | Dampak |
|---|---|
| Sumbu waktu chart dalam UTC, padahal sesi, pill, dan jam header dalam WIB | Garis sesi London muncul di label "07:00", membingungkan |
| Tidak ada tinggi/rendah 24 jam, volume, funding, open interest | Konteks pasar perpetual harus dicek di aplikasi lain |
| "% hari ini" dihitung dari open 00:00 UTC (07:00 WIB) | Angka berbeda dengan "24h" di Bybit |
| Garis EMA20/50/200/VWAP tanpa legenda dan tidak bisa dimatikan | Pengguna menebak garis mana yang mana |
| Bot auto-trader tidak terlihat di UI sama sekali | Status bot (berjalan? posisi? filter regime?) hanya di terminal |
| Tombol teks "Panel samping" dan "Layar penuh" | Memakan ruang di atas chart |

## Perubahan yang dibuat

1. **Waktu chart dalam WIB.** Label sumbu dan crosshair memakai UTC+7 (crosshair menulis "WIB"), selaras dengan
   pembatas sesi Tokyo/London/New York.
2. **Bar statistik 24 jam** di bawah harga: tertinggi/terendah 24j, volume 24j, mark price, funding rate dengan
   hitung mundur detik per detik, dan open interest, dengan tooltip. Perubahan % di header kini 24 jam dari Bybit.
   Di HP bar ini bisa digeser ke samping. Endpoint baru: `GET /api/ticker?symbol=`.
3. **Legenda indikator yang bisa diklik**: chip berwarna EMA 20/50/200 dan VWAP di bawah OHLC; klik untuk
   sembunyikan/tampilkan (diingat di browser).
4. **Panel Auto-trader** (di atas Paper trading): status bot (berjalan / tidak berjalan / HALT / jeda), equity, return,
   PnL mengambang, posisi x/8, tier dan risiko, status filter regime BTC, posisi terbuka, dan trade terakhir.
   Klik posisi membuka chart 4H koin itu, dan entry/stop bot digambar di chart. Hanya membaca file lokal;
   bot tetap dijalankan dari terminal. Endpoint baru: `GET /api/bot`.
5. **Tombol ikon** untuk panel samping dan layar penuh (dengan `aria-label` dan tooltip).

Diverifikasi di browser: desktop 1440px, tema gelap dan terang, HP 375px (tanpa scroll horizontal), tanpa error
di console.

## Penyempurnaan navbar dengan prinsip oil-ui

Sumber: [oil-oil/oil-ui](https://github.com/oil-oil/oil-ui) (skill desain: visual language, layout & viewport).
Bintang utara: *terminal yang tenang; chart dan harga jadi protagonis, kontrol mundur ke abu-abu netral, warna hanya
untuk arah harga, status, dan overlay aktif.*

- **Satu fokus per area, warna punya tugas tetap.** Sebelumnya simbol aktif, timeframe aktif, BBMA, dan Sesi semuanya
  blok biru penuh. Sekarang tab terpilih memakai latar "terangkat" netral (`--seg-on`); biru hanya untuk toggle overlay
  yang aktif, dengan rona lembut, bukan blok penuh.
- **Jarak sebagai pemisah, bukan garis.** Garis pemisah vertikal dihapus; grup dipisah oleh jarak (rapat di dalam grup,
  longgar antar grup).
- **Kontrol satu tata bahasa.** Token `--ctl` (tinggi 32px), `--r` (radius 8px), `--r-in`, `--r-card` dipakai tombol,
  input, tab, toggle, dan kartu.
- **Label terbaca.** Label kecil 11px dinaikkan ke 12px (judul blok, tile, statistik, chip).
- **Tata letak per lebar yang disengaja.** ≥1300px satu baris; 721–1299px dua baris (navigasi + jam di atas, kontrol
  chart di bawah); HP: brand + ikon, simbol, timeframe + cari, jam + sesi selebar layar.
- Widget jam + sesi ringkas (TYO / LDN / NY), tooltip berisi jam WIB dan hitung mundur ke sesi berikutnya.

## Belum dikerjakan (kandidat berikutnya)

- Watchlist berisi 30 koin bot dengan harga dan perubahan 24 jam, supaya pindah koin tidak lewat pencarian.
- Menyatukan bagian Paper trading (manual) dan Auto-trader dalam satu area tab, karena keduanya simulasi.

[hrt]: https://www.hudsonrivertrading.com/hrtbeat/optimizing-ux-ui-design-for-trading/
[dx]: https://devexperts.com/blog/trading-platform-ux-ui-design-no-nos/
[dev]: https://dev.to/vinu_digital/crypto-exchange-ui-design-interface-design-for-trust-speed-and-risk-management-49f7
[alte]: https://adminlte.io/blog/trading-dashboard-design-examples/
[kraken]: https://support.kraken.com/articles/360022627732
[snx]: https://support.synthetix.io/en/articles/12521141-charts-and-market-data
