---
name: bybit-autotrader
description: Operasikan auto-trader futures Bybit Denslab (BBMA OA + compounding bertier, modal awal $20). Pakai saat user minta backtest strategi, menjalankan bot mode paper/demo, cek status/equity/tier bot, membaca log trade, menghentikan (halt) atau melanjutkan bot, atau mengubah aturan risiko/tier/simbol di bot/config.json. Trigger: "auto trading", "bot trading", "status bot", "backtest", "halt bot", "naikkan tier", "compounding".
---

# Bybit Auto-Trader (Denslab)

Bot ada di repo ini. Semua keputusan entry/exit dibuat oleh kode secara mekanis; Claude membantu
mengoperasikan, menganalisis, dan menyetel — **bukan** mengeksekusi order.

## Batas tegas untuk Claude

- **Jangan pernah** menjalankan `--mode live`, `npm run bot:live`, atau perintah apa pun yang mengirim order dengan uang asli. Live dijalankan user sendiri di terminalnya.
- **Jangan** menulis, membaca-ulang, atau menampilkan API key/secret. User mengisi `.env` sendiri (contoh di `.env.example`).
- **Jangan** memasang/menutup order manual lewat API, browser, atau skrip ad-hoc. Kalau user ingin menutup posisi, sarankan `halt` lalu tutup di aplikasi Bybit.
- Boleh: backtest, mode `paper`, mode `demo` (uang virtual Bybit, jika user minta), `status`, `halt`, `resume`, membaca `data/bot/*`, mengubah `bot/config.json` atas permintaan user.
- Bukan penasihat keuangan. Laporkan angka backtest apa adanya, termasuk yang jelek; jangan menjanjikan hasil.

## Perintah

| Tujuan | Perintah |
|---|---|
| Backtest 90 hari (data publik) | `npm run bot:backtest -- --days 90` |
| Variasi | `--symbols SOLUSDT,XRPUSDT --target tp1\|tp2\|auto --capital 20 --interval 15 --htf 60 --json` |
| Paper (simulasi, harga asli) | `npm run bot:paper` (jalankan di background; berhenti dengan Ctrl+C) |
| Demo Bybit (uang virtual) | `npm run bot:demo` |
| Status | `node bot/autotrader.js status --mode paper\|demo\|live` |
| Hentikan entry baru | `node bot/autotrader.js halt --mode <mode> "alasan"` |
| Lanjutkan | `node bot/autotrader.js resume --mode <mode>` |
| Unduh data riset | `npm run bot:fetch` |
| Paper portofolio | `npm run bot:paper:portfolio` |
| Backtest portofolio | `npm run bot:backtest:portfolio -- --capital 20` |
| Riset walk-forward | `npm run bot:research -- --tf 240 --long-only` |
| Tes | `npm test` |

Data per mode: `data/bot/state-<mode>.json`, `trades-<mode>.jsonl`, `events-<mode>.log`.
Jika Bybit diblokir ISP, set `BYBIT_BASE_URL` (lihat README). Membaca status mode live itu aman (hanya file lokal).

## Aturan strategi (lib/strategy.js)

Entry otomatis hanya jika semua terpenuhi pada candle 15m yang sudah close:
setup BBMA Extreme/MHV aktif → zona re-entry MA5/10 terbentuk dan harga di dalamnya → searah setup 1H →
RR ke target ≥ `minRR` (1.2) → SL ≤ 3 ATR → umur setup ≤ 30 bar. Entry market, SL & TP dipasang di bursa
sejak order dibuat (tetap aktif walau bot mati). Tutup paksa setelah 96 bar (24 jam). Maksimal 1 posisi.
Jika ada beberapa sinyal, dipilih RR tertinggi.
Opsi (bawaan 0 = mati): `minSlPct` menolak SL lebih sempit dari x% (fee bolak-balik ~0.11% notional memakan
porsi besar risiko pada SL sempit), `cooldownBarsAfterLoss` melarang entry ulang di simbol yang sama N bar setelah rugi.

## Status edge strategi (backtest 90 hari s/d 2026-11-14)

Backtest pertama: $20 → $12.22 (-39%), 76 trade, win rate 36%, PF 0.51, max DD 44%. Edge kotor sebelum fee
sudah negatif (-0.11R/trade); fee menambah -0.21R/trade. Sweep varian (jeda, SL minimum, tp2, tanpa HTF, TF 1H/4H)
dengan split latih 60 hari / uji 30 hari: **tidak ada varian yang positif konsisten di kedua periode**.
Kesimpulan: jangan rekomendasikan demo/live untuk aturan ini. Tier tidak relevan sebelum ada edge positif.
Setiap ubahan strategi wajib diuji dengan split latih/uji (atau walk-forward) sebelum dianggap membaik.

## Riset strategi alternatif (2 tahun, 14 koin, s/d 2026-11-14)

Alat: `npm run bot:fetch` (unduh data ke `data/cache/hist`), `npm run bot:research -- --tf 240 [--long-only]`
(walk-forward 5 keluarga: donchian, emaPullback, rsi2, squeeze, tsmom), `lib/portfolio.js` (backtest multi-posisi USDT nyata).
Biaya simulasi 0.17%/trade + slippage stop 0.05%. Simulator sudah dicek bebas lookahead (random walk ≈ 0R).

- 1H: semua keluarga negatif setelah biaya. Jangan pakai TF kecil untuk modal kecil.
- Satu-satunya edge yang tahan uji: **Donchian 4H long-only** (breakout 30 bar, stop 2.5 ATR, trailing low 15 bar).
  Positif di semua 5 set parameter, di kedua tahun, dan mengalahkan entry acak 30/30 kali — padahal 12 dari 14 koin turun 40–84%.
- Edge itu hanya muncul sebagai **portofolio ≥ 8 posisi bersamaan** (3 slot: ~0R). Posisi saling berkorelasi, jadi risiko
  per posisi harus kecil: 0.5–0.75%. Contoh $300, 0.75%, 8 slot: +45% / 2 th, DD 44%; biaya 2x: +23%.
- Dengan $20: risiko 2%/posisi → DD 74% dan sering kena kill switch; risiko ≤1% → 90%+ sinyal dilewati karena qty/notional
  minimum Bybit. Rencana tier "naikkan risiko setelah +200%" bertentangan dengan kebutuhan strategi ini (risiko kecil).
- Setelah BTC ditambahkan (15 koin): walk-forward Donchian long-only turun ke +0.040R (t 0.43); $300/0.75%/8 slot
  jadi +25% DD 48%, biaya 2x +12%, param n55 +3%, dan tahun ke-2 negatif di hampir semua varian. Edge tipis dan rapuh:
  satu koin tambahan cukup menggeser hasil. Perlakukan sebagai kandidat paper trading, bukan siap live.
- **Mode portofolio paper sudah ada** (lihat bagian di bawah). Belum ada versi demo/live; jangan buatkan tanpa
  permintaan eksplisit user, dan sebutkan bahwa edge-nya tipis.

## Mode portofolio (Donchian 4H, paper saja)

- Config: `engine` dan blok `portfolio` di `bot/config.json` (strategi, params, `riskPct` per posisi yang diskalakan tier,
  `maxPositions`, `maxTotalRiskPct`, daftar simbol, biaya simulasi).
- Jalankan: `npm run bot:paper:portfolio` (atau `node bot/autotrader.js run --mode paper --engine portfolio`).
  Status: `node bot/autotrader.js status --engine portfolio`. halt/resume juga butuh `--engine portfolio`.
- Data: `data/bot/state-paper-portfolio.json`, `trades-paper-portfolio.jsonl`, `events-paper-portfolio.log`.
- Cara kerja: sekali per candle 4H baru (tunggu sampai semua simbol memuat candle baru, maks 3 menit), `lib/pfstep.js`
  memproses stop/trailing dari candle yang close, lalu membuka sinyal baru di open candle berjalan. Stop dicek per candle
  4H (bukan real-time), persis seperti backtest; tes `npm test` memastikan paper bar-demi-bar = backtest.
- Backtest dengan filter qty Bybit asli: `npm run bot:backtest:portfolio -- --capital 20 --risk 0.75 --slots 8 --total 6`
  (`--approx-filters` hanya bila API tidak terjangkau).

## Manajemen risiko (lib/risk.js)

- Risiko per trade = % dari equity bot saat ini → compounding otomatis.
- Equity bot = modal awal + PnL realisasi bot (dibatasi saldo dompet). Saldo lain di akun tidak dipakai.
- Leverage = terkecil yang cukup untuk margin (maks 90% equity), dibatasi plafon tier. Trade ditolak jika likuidasi lebih dekat dari SL.
- Tier (kelipatan modal awal $20):

| Tier | Equity mulai | Risk/trade | Leverage maks |
|---|---|---|---|
| 0 | $0 | 2.0% | 10x |
| 1 | $60 (profit 200%) | 2.5% | 12x |
| 2 | $100 | 3.0% | 15x |
| 3 | $160 | 3.5% | 20x |
| 4 | $240 | 4.0% | 25x |

- Turun tier: equity < ambang × 0.9, atau drawdown ≥ 25% dari puncak (turun 1 tier; naik lagi hanya setelah melewati puncak lama).
- Pengaman: kill switch di equity ≤ 50% modal awal ($10, bot halt permanen sampai `resume`), rugi harian ≥ 8% stop sampai besok (UTC), maks 6 trade/hari, 4 rugi beruntun → jeda 12 jam, 10 error API beruntun → halt.

## Alur kerja yang disarankan saat user minta "jalankan"

1. Backtest dulu (`bot:backtest`), tunjukkan: return, win rate, PF, max DD, jumlah sinyal yang dilewati karena qty minimum.
2. Jika user setuju, jalankan paper minimal 1–2 minggu, pantau dengan `status`.
3. Demo Bybit jika user ingin menguji eksekusi order sungguhan.
4. Live: beri tahu user langkahnya (isi `.env`, set `BOT_LIVE_CONFIRM`, jalankan `npm run bot:live` sendiri). Claude tidak menjalankannya.

## Saat menganalisis hasil

- Hitung dari `trades-<mode>.jsonl`: PnL dalam R (`pnl / riskUsd`), win rate per simbol, alasan keluar.
- Dengan modal $20, banyak sinyal ETH/BTC dilewati karena qty minimum Bybit; simbol harga kecil (SOL, XRP, DOGE) lebih bisa dipakai. Sebutkan ini jika relevan.
- Ubahan config harus diuji ulang dengan backtest sebelum dipakai di paper/live, dan jelaskan trade-off-nya.
