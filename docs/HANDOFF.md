# Handoff — Denslab Trading

Diperbarui: 2026-11-27. Baca ini dulu sebelum melanjutkan kerja. Keputusan yang mengikat ada di
[DECISIONS.md](DECISIONS.md); riset UI ada di [ui-ux-research.md](ui-ux-research.md).

## Isi repo dalam satu paragraf

Dashboard analisa teknikal lokal (Bybit publik, BBMA OA, paper trading manual) plus **auto-trader futures Bybit**
dengan compounding bertier dari modal $20. Riset strategi menemukan satu edge tipis (Donchian 4H long-only,
portofolio multi-posisi, difilter tren BTC). Edge itu baru dijalankan sebagai **bot paper**; belum ada versi
demo/live untuk engine portofolio.

## Status saat ini

| Bagian | Keadaan |
|---|---|
| Dashboard (`npm start`, port 4817) | Berjalan. Navbar baru, waktu chart WIB, statistik 24j + funding, pembatas sesi, panel Auto-trader |
| Bot paper portofolio (`npm run bot:paper:portfolio`) | Berjalan di tab terminal sejak 14 Nov 2026. 30 koin, filter BTC > EMA100 harian. Equity $20, 0 trade (regime BTC TURUN saat ditulis) |
| Bot engine BBMA (paper/demo/live) | Ada, tapi backtest menunjukkan rugi; jangan dipakai untuk uang asli |
| Mode live | Kode ada (`npm run bot:live`), dijaga `BOT_LIVE_CONFIRM`. **Claude tidak pernah menjalankannya**; hanya user |
| Meja analisa `/desk` (2026-11-27) | Chart + gambar plan/alert, chat agent (`claude -p`), dock Trade/Plans/Alerts/Journal/Runs. MT5 MCP terhubung (token `MT5_MCP_TOKEN` di .env, akun demo Exness-MT5Trial14): chart, akun, posisi dari MT5. Agent belum diuji jalan penuh: CLI `claude` belum login. Izin trading MT5 sedang mati (`trading is not permitted`), jadi format respons `trade_check_*` belum terverifikasi |
| Akun MT5 + auto demo (2026-11-27) | Pilih akun dari riwayat login MT5 (ganti = restart MT5, belum diuji: butuh password tersimpan). Auto trading demo mengeksekusi plan MT5 (lib/autotrade.js, 11 tes). Belum pernah mengirim order nyata: Algo Trading MT5 mati, format respons trade_check belum terverifikasi |
| Git | Branch `feat/auto-trader`, PR #1 ke `main` di github.com/dendense/denslab-trading |
| Tes | `npm test` — 25 tes paper + 12 tes risiko/portofolio, semua lulus |

## Cara menjalankan

```bash
npm start                                    # dashboard http://localhost:4817
npm run bot:paper:portfolio                  # bot paper portofolio (biarkan terminal terbuka)
node bot/autotrader.js status --engine portfolio
npm run bot:fetch                            # data 2 tahun ke data/cache/hist (1H/4H/D)
node bot/fetch-history.js --funding          # riwayat funding
npm run bot:backtest:portfolio -- --capital 100   # backtest portofolio dengan filter order Bybit asli
node bot/universe.js --top 45                # susun ulang daftar koin likuid
npm test
```

Bybit sering timeout di koneksi pertama dari jaringan ini (`api.bybit.nl`); skrip sudah retry. Sandbox Claude
tidak bisa mengakses Bybit — unduhan data dijalankan lewat tab terminal user.

## Peta berkas

| Berkas | Isi |
|---|---|
| `server.js` | Server lokal, `/api/analysis`, `/api/ticker`, `/api/bot`, `/api/paper/*` |
| `public/` | UI (index.html + app.js), tanpa build |
| `bot/config.json` | Semua parameter bot: tier, pengaman, engine, blok `portfolio` (strategi, regime, 30 simbol) |
| `bot/autotrader.js` | Bot (paper/demo/live), engine `bbma` atau `portfolio` (paper saja) |
| `lib/risk.js` | Tier compounding, ukuran posisi, pengaman |
| `lib/research.js`, `lib/portfolio.js`, `lib/pfstep.js`, `lib/regime.js` | Strategi riset, backtest portofolio, langkah bot paper, filter regime |
| `lib/xsection.js`, `bot/xs-research.js` | Riset faktor cross-sectional (ide dari HKUDS/Vibe-Trading) |
| `.claude/skills/bybit-autotrader/SKILL.md` | Skill operasional + seluruh catatan riset dengan angka |
| `public/desk.html`, `public/desk.js` | Halaman Desk (chart + gambar agent, chat, dock, pemilih akun) |
| `lib/desk.js`, `lib/desk-tools.js`, `lib/agent.js`, `bot/desk-mcp.js` | Store Desk, tools agent, runner `claude -p`, MCP stdio |
| `lib/mt5.js`, `lib/mt5-accounts.js`, `lib/autotrade.js` | Client MCP MT5 (whitelist), daftar/ganti akun, auto trading demo. Panduan: [DESK.md](DESK.md) |
| `data/` | Cache data, state & log bot, `desk.json` (tidak masuk git) |

## Hasil riset singkat (angka lengkap di SKILL.md)

- BBMA 15m: $20 → $12.22 dalam 90 hari, rugi bahkan sebelum fee. Tidak ada varian yang lolos latih/uji.
- 5 keluarga strategi, walk-forward 2 tahun, 15 koin: semua 1H rugi; satu-satunya yang tahan uji Donchian 4H long-only.
- Filter BTC > EMA100 harian: 0.11R → 0.38R per trade (t 3.2), positif di kedua paruh, mengalahkan entry acak 20/20,
  tetap ~0.36R setelah funding. Ekspektasi jujur 0.2–0.35R (EMA100 dipilih setelah melihat hasil).
- Memperluas universe ke ~30 koin likuid membantu (+105% vs +76% di uji yang adil), memilih koin dari backtest tidak.
- Dengan $20, order minimum Bybit membuat sebagian besar sinyal terlewat; rencana "naikkan risiko setelah +200%"
  bertentangan dengan kebutuhan strategi ini (risiko kecil per posisi karena posisi berkorelasi).

## Langkah berikutnya yang masuk akal

0. Meja analisa: login `claude` sekali di terminal lalu uji agent. Sebelum eksekusi proposal dipakai, verifikasi format
   respons `trade_check_market_order` di akun demo (deteksi gagal di `sendOrder()` `lib/mt5.js` masih heuristik).

1. Biarkan bot paper berjalan beberapa minggu; bandingkan trade nyata paper dengan backtest.
2. Kalau ingin realistis, naikkan `initialCapital` simulasi (mis. $100–300) supaya sinyal tidak terlewat order minimum.
3. Versi demo/live engine portofolio **belum dibuat**; butuh: order market + SL di bursa per posisi, trailing stop
   lewat amend order, rekonsiliasi posisi dengan bursa. Jangan buat tanpa permintaan eksplisit user.
4. UI: watchlist 30 koin bot; menyatukan Paper trading manual dan Auto-trader.
