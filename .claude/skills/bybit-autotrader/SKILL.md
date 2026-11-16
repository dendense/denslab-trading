---
name: bybit-autotrader
description: Operasikan auto-trader futures Bybit Denslab (BBMA OA + compounding bertier, modal awal $20). Pakai saat user minta backtest strategi, menjalankan bot mode paper/demo, cek status/equity/tier bot, membaca log trade, menghentikan (halt) atau melanjutkan bot, atau mengubah aturan risiko/tier/simbol di bot/config.json. Trigger: "auto trading", "bot trading", "status bot", "backtest", "halt bot", "naikkan tier", "compounding".
---

# Bybit Auto-Trader (Denslab)

Status terkini dan cara melanjutkan: `docs/HANDOFF.md`. Keputusan yang mengikat: `docs/DECISIONS.md`.
Dashboard (`npm start`) punya panel Auto-trader yang membaca state bot paper portofolio (`/api/bot`, hanya baca).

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
- Filter regime: entry baru hanya saat `portfolio.regime.symbol` (BTC) close harian > EMA-nya; dicek di waktu entry
  memakai candle harian yang sudah close. Log tiap candle menampilkan status regime NAIK/TURUN.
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

## Riset ide dari HKUDS/Vibe-Trading (2026-11-14, 15 koin, 2 tahun)

Vibe-Trading = platform agent LLM (strategi ditulis AI dari prompt); yang bisa diuji dengan data Bybit: alpha zoo
"academic", skill volatility/correlation-regime, dan klaim funding di skill perp-funding-basis.
Alat: `node bot/xs-research.js --h 7` (faktor cross-sectional harian, lib/xsection.js),
`node bot/fetch-history.js --funding` (riwayat funding ke data/cache/hist/<SYM>_funding.json).

- **Faktor cross-sectional** (mom, strev, high, bab, lowvol, skew, illiq): high/bab/lowvol punya IC positif di latih & uji,
  tapi isinya hampir selalu long TRX/BNB/BTC, short SUI/ADA/DOT. Pembanding statis "pegang 3 terbaik periode lalu"
  memberi hasil hampir sama (+33% long-short). Tanpa TRX/BNB/BTC hanya BAB tersisa lemah (IC uji 0.10, t 1.9).
  Momentum & reversal tidak bekerja. Kesimpulan: taruhan regime "koin defensif > alt", bukan edge yang bisa diandalkan.
- **Filter regime untuk Donchian 4H long-only — temuan terkuat:** hanya entry saat BTC close harian > EMA100.
  avgR 0.11 -> 0.38 (t 3.23), positif di kedua paruh, mengalahkan entry acak di regime sama 20/20, tahan biaya 2x &
  5 set parameter. EMA50/200 juga membaik (0.21 / 0.23) — anggap 0.2–0.35R sebagai ekspektasi jujur (EMA100 dipilih
  setelah melihat hasil). Modal $100, 0.75%, 8 slot: +76% / DD 21% (tanpa filter +37% / DD 43%).
  HV persentil < 50 (skill volatility) juga membantu (0.19R kedua paruh), tapi digabung mengurangi jumlah trade.
  Korelasi de-grossing: tidak konsisten.
- **Funding:** rata-rata 3–6%/tahun (HYPE 10.5%, TRX negatif). Biaya funding Donchian hanya ~0.02R/trade
  (median pegang 16 bar 4H) -> 0.36R setelah funding dengan filter BTC.
  Klaim skill "funding > +0.05% x3 -> 70% koreksi 5–10%": turun >=5% dalam 7 hari memang 100% (18 kejadian) vs 58%
  dasar, tapi return 7 hari rata-rata +0.6% -> itu sinyal volatilitas, bukan arah. Klaim "funding < -0.03% -> pantulan":
  48% vs dasar 53%, gagal. Funding sebagai filter entry tidak membantu.
- **Sudah dipasang (2026-11-14):** `portfolio.regime` di config (bawaan BTCUSDT harian > EMA100, `null` = mati),
  `lib/regime.js`. Hanya memblokir entry baru; posisi terbuka tetap dikelola. Backtest bandingkan dengan `--no-regime`.

## Universe koin (2026-11-14)

- `node bot/universe.js --top 45` menyusun USDT perpetual Bybit aktif menurut nilai transaksi 24 jam ke
  `data/cache/universe.json` (stablecoin USDC/DAI/FDUSD/USDE dll. dan aset non-crypto seperti emas/saham dikeluarkan:
  stablecoin tidak punya tren, jadi tidak cocok untuk strategi ini).
- Uji 47 koin likuid (Donchian 4H + BTC>EMA100): 44 positif, tapi **memilih koin dari hasil backtest tidak berguna**:
  koin terbaik paruh 1 justru lebih jelek di paruh 2 (0.57R vs 0.89R untuk yang ditolak; korelasi peringkat -0.11).
  Jangan membuat "daftar koin terbaik" dari backtest.
- Yang berguna: universe lebih luas. $100/0.75%/8 slot: 15 koin +76% DD 21%; top 30 volume AWAL periode (tanpa
  melihat ke depan) +105% DD 25%; tanpa 5 penyumbang terbesar tetap +64%. Angka 47-koin-hari-ini (+192%) bias
  survivorship (ZEC/QNT masuk daftar karena sudah naik) — jangan dikutip sebagai ekspektasi.
- Aturan yang dipakai: `portfolio.symbols` = 30 teratas dari universe.js (umur >= 730 hari). Perbarui berkala
  (mis. bulanan) dengan menjalankan universe.js lalu menyalin daftar teratas; bukan berdasarkan hasil backtest.
- Dengan $20: order minimum BTC (~$67), ETH (~$19), ZEC (~$9), SOL/SUI/BNB (~$6–8) praktis tidak bisa diambil.

## Riset harmonic pattern (2026-11-15)

Detektor tanpa repaint di `lib/harmonic.js` (Gartley, Bat, Butterfly, Crab): pivot fraktal baru dipakai `w` bar
sesudahnya, order limit di D (PRZ), pola dilewati bila harga sudah menembus D sebelum C terkonfirmasi; tes
`npm test` memastikan trade sebelum waktu T identik dengan atau tanpa data sesudah T.
Uji: `node bot/harmonic-research.js --tf 240 --w 5 --tol 0.05 [--target 0.618] [--long-only]`.

- 4H (47 koin) dan 1H (15 koin), 2 tahun: aturan harmonic **negatif di 31/32 kombinasi** (w 3/5/8, toleransi 5/10%,
  TP 0.382/0.618 AD), contoh -0.265R/trade t -3.84 (4H, w5, ±5%). Satu-satunya positif (harian, +0.08R, t 0.89)
  tidak signifikan.
- Kontrol: struktur X-A-B-C **tanpa cek rasio** dan level D **acak** setara atau lebih baik -> rasio Fibonacci
  harmonic tidak membawa informasi di data ini; makin ketat aturannya, makin buruk.
- Mode konfirmasi candle pembalikan (`confirm: true`): **24/24 kombinasi tetap negatif**.
- Kesimpulan: jangan pakai harmonic sebagai sinyal entry bot. Laporkan ini bila user bertanya lagi.

## Riset MACD + RSI mean reversion (2026-11-15)

Dari postingan QuantifiedStrategies ("81,41% win rate", ETF, 169 trade, 0,62%/trade; aturan asli tidak dirinci).
Ditambahkan sebagai keluarga `macdRsi` di `lib/research.js` (7 tafsiran aturan); uji:
`node bot/research.js --tf D --only macdRsi --long-only`.

- Walk-forward (2 tahun, 47 koin harian/4H, 15 koin 1H): **negatif di semua timeframe** (harian -0.13R, 4H -0.03R,
  1H -0.04R), padahal win rate 56–67%. Win rate tinggi tanpa expectancy positif — contoh nyata kenapa klaim "81% win
  rate" tidak berarti.
- Satu setelan harian (RSI2<10, close < SMA5, > SMA200, MACD hist < 0) positif tipis: +0.53%/trade, +0.033R, t 1.94,
  positif di kedua paruh, tahan biaya 2x, mengalahkan entry acak. Tapi walk-forward tidak memilihnya konsisten.
- **Syarat MACD tidak membawa informasi**: RSI(2) saja memberi hasil sama (+0.032R); syarat MACD terbalik pun mirip.
  Sinyal kecil itu adalah efek RSI(2) harian yang sudah ditemukan sebelumnya (rsi2 long-only harian).
- Kesimpulan: tidak dipakai di bot. Stop 3 ATR harian (~15%) juga membuat ukuran posisi terlalu kecil untuk $20.

## Riset pullback, reversal, break of structure, martingale (2026-11-16)

Keluarga baru di `lib/research.js` (swing fraktal terkonfirmasi, tanpa lookahead; ada tes): `bos` (BOS searah
struktur HH/HL), `choch` (reversal change of character), `bosRetest` (pullback/retest level BOS), `sweep` (reversal
liquidity sweep). Pullback EMA lama = `emaPullback`. Uji: `node bot/research.js --tf 15 --only bos,choch,bosRetest,sweep,emaPullback`.
Data 15m (16 koin, 1 tahun) diambil dengan `node bot/fetch-history.js --days 365 --tf 15 --symbols ...`.

- Walk-forward setelah biaya, **tidak ada yang positif** di 15m/1H/4H. Terbaik: BOS 4H +0.011R (t 0.24, setara nol).
  Sweep (stop hunt) paling buruk: -0.12R (4H) s/d -0.50R (15m). emaPullback 15m -0.33R, 1H -0.13R.
- Sebelum biaya, BOS 15m sedikit di atas entry acak (+0.06R vs acak +0.02R, masih di dalam rentang acak), tapi biaya
  0,17%/trade memakan ~0,16R per trade di stop 15m. Timeframe kecil = biaya relatif besar; sama dengan temuan BBMA.
- Martingale ukuran posisi (`node bot/martingale-research.js --tf 60`): pada aliran trade ber-ekspektasi nol/negatif,
  x2 setelah rugi = 99,7% jalur bangkrut (300 trade, $20). Flat 2%: 0% bangkrut. Martingale tidak menciptakan edge.
- Grid/DCA martingale long ala bot Bybit: win rate siklus 97–100% tapi di 3x-10x leverage hampir semua koin likuidasi
  (10x: 15/15). Di 1x tidak likuidasi tetapi median akhir $11–19 dari $20 (pasar turun ~45% di periode uji).
  Simulasi 1H awal menunjukkan $20 -> $100: itu artefak urutan high/low di dalam candle; versi konservatif negatif.
- Kesimpulan: tidak ada yang dipakai di bot. Satu-satunya edge yang lolos tetap Donchian 4H long-only + filter BTC.
