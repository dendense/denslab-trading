<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-header-dark.svg">
    <img src="docs/assets/readme-header-light.svg" alt="Denslab Trading" width="600">
  </picture>
</p>

<h3 align="center">Jangan suruh AI menebak dari screenshot. Beri dia angka chart, dan tombol eksekusi tetap di tanganmu.</h3>

<p align="center">
  <img alt="version v0.1.0" src="https://img.shields.io/badge/version-v0.1.0-3b82f6">
  <img alt="Node.js 18+" src="https://img.shields.io/badge/node-%E2%89%A518-2ebd85?logo=nodedotjs&logoColor=white">
  <img alt="0 dependencies" src="https://img.shields.io/badge/dependencies-0-2ebd85">
  <img alt="98 tests passing" src="https://img.shields.io/badge/tests-98%20lulus-2ebd85">
  <img alt="Claude Code agent" src="https://img.shields.io/badge/agent-Claude%20Code-D97757?logo=anthropic&logoColor=white">
  <img alt="MetaTrader 5 MCP" src="https://img.shields.io/badge/MetaTrader%205-MCP-0b5394">
  <img alt="data Bybit and MT5" src="https://img.shields.io/badge/data-Bybit%20%C2%B7%20MT5-f0b90b">
  <img alt="runs on 127.0.0.1" src="https://img.shields.io/badge/server-127.0.0.1%20only-566361">
</p>

Membaca chart lewat screenshot membakar token, dan AI tetap menebak angka dari piksel. Mengirim order langsung dari chat tanpa rem lebih berbahaya lagi.

**Denslab Trading** adalah meja trading yang berjalan **lokal** di komputermu. Dashboard analisa (Bybit, BBMA OA, paper trading) berdampingan dengan **Desk**: chart MetaTrader 5 atau Bybit dan agent Claude yang membaca *data* chart lewat tools. Agent mencari berita, menggambar plan di chart, memasang alert, dan menyiapkan proposal order. Order ke akun real hanya terkirim setelah kamu klik **Konfirmasi**. Auto trading hanya jalan di akun **demo**. Tidak ada dependensi npm: cukup `npm start`.

<p align="center">
  <img src="docs/assets/desk.png" alt="Halaman Desk: chart XAUUSDT M15 dengan box sesi Asia/London/NY, box FVG 1H dan 4H, fibonacci dengan label di kanan, EMA 50/100/200; dock Plans; panel chat agent Hana di kanan" width="100%">
</p>
<p align="center">
  <sub><b>Desk</b>: chart XAUUSDT M15 dengan box sesi Asia · London · NY, FVG 1H/4H yang belum terisi, dan fibonacci. Agent Hana di kanan membaca chart sebagai angka.
  Data chart asli Bybit; akun MT5 di gambar fiktif. <a href="docs/DESK.md">Panduan Desk</a> · <a href="public/desk.js">Source</a></sub>
</p>

<p align="center">
  <a href="#mulai-cepat"><b>Mulai cepat</b></a> ·
  <a href="#desk--agent-claude">Desk + agent</a> ·
  <a href="docs/DESK.md#metatrader-5">MetaTrader 5</a> ·
  <a href="docs/DESK.md#auto-trading-demo-d-15">Auto trading demo</a> ·
  <a href="#auto-trader-futures-bybit">Auto-trader Bybit</a> ·
  <a href="#api-lokal">API</a>
</p>

## Isi

- **Dashboard analisa** (`/`): candlestick live Bybit dengan EMA 20/50/200, VWAP, support/resistance, statistik 24 jam + funding, bias teknikal -6..+6 dengan alasan per poin, overlay **BBMA OA** (Extreme, MHV, re-entry, cek multi-timeframe), rencana level, dan pembatas sesi Tokyo/London/New York (WIB).
- **Desk + agent Hana** (`/desk`): tab chart, chat dengan **Hana**, trader profesional (fundamental, fisikal, teknikal) yang personanya diatur di [`agent/SOUL.md`](agent/SOUL.md) dan hanya memproses topik trading. Sebelum memberi entry model, Hana membaca kalender ForexFactory dan berita bisnis. Berjalan lewat `claude -p` (akun Claude milikmu) atau `codex exec` (akun ChatGPT milikmu), dengan 16 tools yang memberi agent **angka** (OHLCV ringkas, indikator, struktur HH/LH/HL/LL), bukan gambar. Plan, zona, panah, dan label digambar langsung di chart. Chart punya box sesi Asia/London/NY, box **FVG** 15M/30M/1H/4H, fibonacci dengan ekstensi 1.382/1.618, penanda entry/SL/TP posisi berjalan, dan history yang dimuat otomatis saat chart digeser ke kiri.
- **MetaTrader 5 lewat MCP bawaan**: chart broker (mis. `XAUUSDm`, `USTECm`), saldo/equity/margin, posisi, dan pemilih akun dari riwayat login terminal. Hanya 22 tool MT5 read-only yang diizinkan.
- **Statistik akun**: balance, PnL hari ini, winrate, jumlah entry per sesi, dan kalender PnL harian dari riwayat posisi MT5.
- **Order dengan rem**: proposal order wajib SL, kedaluwarsa 15 menit, dicek `trade_check_*` (fail-closed), dan baru terkirim setelah kamu klik Konfirmasi.
- **Auto trading khusus demo**: plan yang ditandai "Ikut" dieksekusi saat harga masuk zona, dengan lot dari risiko %, maks posisi, dan batas rugi harian. Jeda otomatis di akun real.
- **Paper trading**: limit entry virtual dipantau tiap menit, hasil SL/TP tercatat dengan fee, leverage, dan estimasi likuidasi.
- **Auto-trader futures Bybit + riset**: compounding bertier dari $20, mode paper/demo/live, dan riset walk-forward yang jujur soal edge.

Simbol bawaan dashboard: BTCUSDT, ETHUSDT, SOLUSDT, HYPEUSDT, XAUUSDT (emas), dan QQQUSDT (proxy Nasdaq). Simbol linear Bybit lain bisa dicari lewat kolom pencarian.

> **Disclaimer:** alat bantu baca chart berdasarkan perhitungan indikator dan analisa agent. Bukan nasihat keuangan, bukan sinyal beli/jual, dan tidak menjamin hasil. Keputusan dan risiko sepenuhnya milikmu.

---

## Mulai cepat

Butuh **Node.js 18 atau lebih baru**. Tidak ada dependensi yang perlu di-install.

### 1. Setup (sekali)

```bash
npm run setup
```

Wizard memeriksa Node.js, CLI Claude, dan MetaTrader 5, lalu memandu yang belum siap:

- **Agent AI**: pilih **Claude**, **ChatGPT**, **Lokal**, atau kombinasinya, lalu model default (Claude Opus/Sonnet/Haiku, GPT-6.2 Sol/Astra, GPT-6 Luna). Pilihan disimpan ke `.env` (`AGENT_PROVIDER`, `AGENT_MODEL`) dan bisa diganti per pesan di dropdown chat.
  - **Claude** memakai akun Claude **milikmu sendiri** lewat `claude -p`. Kalau belum login, wizard membuka `claude auth login` di browser. Bisa pakai langganan Claude atau Anthropic Console (API). `ANTHROPIC_API_KEY` di environment juga diterima.
  - **ChatGPT** memakai akun ChatGPT **milikmu sendiri** lewat Codex CLI (`codex exec`). Wizard menawarkan `npm i -g @openai/codex` dan `codex login`. Tool shell Codex dimatikan, sandbox read-only, kontrol komputer, browser, konektor akun, dan plugin Codex juga dimatikan. Run langsung dihentikan bila Codex memakai apa pun selain tools Denslab dan web search. Akun ChatGPT Free/Go terdeteksi otomatis (hanya GPT-6 Luna); tanpa langganan bisa juga menempel API key OpenAI (bayar per token).
  - **Lokal** gratis tanpa akun: Codex CLI `--oss` menjalankan model di komputermu lewat [Ollama](https://ollama.com) atau [LM Studio](https://lmstudio.ai). Wizard menawarkan pasang Ollama, mengunduh model sesuai RAM (`gpt-oss:20b` untuk ≥16 GB, `qwen3:4b` di bawahnya), dan memilih model terpasang. Tanpa pencarian web, dan model kecil sering salah memakai tools.
- **MetaTrader 5** memakai terminal dan token MCP **milikmu sendiri**. Di MT5 (build 6275+), buka **Tools → Options → MCP**, centang *Enable internal server* (`http://127.0.0.1:22346/mcp`), lalu klik **Copy**. Tempel token di wizard. Ketikanmu tidak ditampilkan di layar, token dites ke MT5, lalu disimpan ke `.env` dengan izin `600`.

Dashboard Bybit tidak butuh akun apa pun. Agent dan MT5 opsional. `npm run setup -- --check` hanya memeriksa tanpa bertanya atau menulis apa pun.

### 2. Jalankan

```bash
npm start
```

Dashboard ada di <http://localhost:4817>, dan Desk di <http://localhost:4817/desk>.

> Script `start` memakai sintaks shell POSIX (macOS/Linux). Di Windows jalankan langsung:
> `set BYBIT_BASE_URL=https://api.bybit.nl && node server.js`

**Selalu hidup (macOS).** Agar server tetap jalan setelah sleep atau terminal ditutup, pasang sebagai LaunchAgent. Server jalan saat login, hidup lagi bila mati, dan auto trader demo ikut berjalan terus:

```bash
scripts/launchagent.sh install      # port 4818; ganti dengan PORT=xxxx
scripts/launchagent.sh status       # restart | logs | uninstall
```

Log ada di `data/logs/server.log`.

> **Jalankan di komputermu sendiri, jangan di-hosting untuk orang lain.** Server ini tidak punya login dan hanya mendengarkan di `127.0.0.1`. Siapa pun yang bisa membukanya bisa memakai akun MT5 dan langganan Claude pemilik server. Setiap orang meng-clone repo dan memakai akunnya masing-masing.

Pengaturan manual, izin trading, dan troubleshooting ada di [docs/DESK.md](docs/DESK.md).

### Tes

```bash
npm test
```

Isinya 98 tes: paper trading, risiko/tier, Desk (validasi, tools, MCP stdio, argumen agent, FVG, statistik sesi/kalender), auto trading demo, dan wizard setup.

---

## Konfigurasi

Semua lewat variabel lingkungan (opsional):

| Variabel | Bawaan | Fungsi |
|---|---|---|
| `PORT` | `4817` | Port server lokal. Server hanya listen di `127.0.0.1`. |
| `BYBIT_BASE_URL` | `https://api.bybit.nl` (lewat `npm start`) | Domain API Bybit untuk data pasar publik. |
| `DATA_FILE` | `data/paper.json` | Lokasi file data paper trading. |

Contoh: `PORT=5050 npm start`.

### Bybit tidak bisa diakses (blokir ISP)?

Di beberapa jaringan di Indonesia, `api.bybit.com` diarahkan ke halaman blokir dan gagal dengan error sertifikat SSL. Mengganti DNS saja sering tidak cukup. Domain regional resmi yang terbukti lolos saat pengembangan: `api.bybit.nl` (bawaan) dan `api.bybit.kz`. Alternatifnya VPN atau jaringan lain. Cek koneksi:

```bash
curl https://api.bybit.nl/v5/market/time
```

Jangan menonaktifkan verifikasi SSL untuk menyiasati error ini.

---

## Desk + agent Claude

Panduan lengkap (setup, tools agent, akun MT5, auto trading demo, API, troubleshooting): [docs/DESK.md](docs/DESK.md).

```mermaid
flowchart LR
  U["Kamu di /desk"] -->|pesan + chart aktif| S["server.js"]
  S -->|"claude -p (langganan)"| A["Agent Claude"]
  A -->|"MCP stdio: 16 tools"| T["tools Denslab"]
  T --> S
  A -.->|WebSearch| N["Berita"]
  S -->|REST publik| B[("Bybit")]
  S -->|"MCP HTTP · 22 tool read-only"| M[("MetaTrader 5")]
  S ==>|"order: hanya setelah Konfirmasi / auto di akun demo"| M
```

| | |
|---|---|
| **Data, bukan gambar** | Overview D1/H4/H1/M15 sekitar 1,4 ribu karakter (kira-kira 500 token): tren EMA, RSI, swing HH/LH/HL/LL, S/R. `get_chart` memberi OHLCV ringkas dalam WIB |
| **Agent terkunci** | `claude -p` dengan system prompt sendiri. Hanya tools Denslab + WebSearch/WebFetch: tanpa shell, tanpa file, tanpa `.env` |
| **Meja** | Plan (zona, SL, TP1/TP2, invalidasi), alert harga, journal, riwayat run dengan token/biaya, dan rail tools gambar: trendline, panah, garis horizontal/vertikal, rectangle, fibonacci, teks, ukur, penghapus |
| **MetaTrader 5** | MCP bawaan terminal (`127.0.0.1:22346`, Bearer `MT5_MCP_TOKEN`). Dari 104 tool MT5, server hanya mengizinkan 22 yang read-only; tool file, web, chart, service, dan trade tidak pernah dipanggil untuk agent |
| **Chart** | Box sesi Asia 07:00–13:59, London 14:00–20:29, NY 20:30–03:00 WIB (TF ≤ 1 jam). Box FVG 15M/30M/1H/4H yang belum terisi penuh, bisa dinyalakan per TF. Fibonacci 0–1.618 dengan label di kanan. Garis entry/SL/TP posisi dan order MT5 yang berjalan. Geser ke kiri untuk memuat 1000 candle sebelumnya (sampai 20.000) |
| **Statistik akun** | Tombol grafik di kanan atas: balance, PnL hari ini, winrate 7/30/90 hari, entry per sesi (jam buka posisi, WIB) dan kalender PnL harian per bulan |
| **Order ke akun real** | Tidak pernah otomatis. Proposal wajib SL, kedaluwarsa 15 menit, dicek `trade_check_*` (fail-closed), dan dikirim setelah kamu klik Konfirmasi |

<p align="center">
  <img src="docs/assets/desk-stats.png" alt="Modal Statistik akun MT5: balance, PnL hari ini, winrate, tabel entry per sesi Asia/London/New York, dan kalender PnL Desember" width="100%">
</p>
<p align="center"><sub><b>Statistik akun</b>: entry per sesi dan kalender PnL harian. Angka akun di gambar fiktif.</sub></p>

Kode: `agent/SOUL.md` (persona Hana), `lib/desk-tools.js` (tools), `lib/calendar.js` (ForexFactory), `bot/desk-mcp.js` (MCP stdio), `lib/agent.js` (runner + aturan tetap), `lib/mt5.js` (MT5).

### Akun MT5 dan auto trading demo

- **Pilih akun** di kanan atas Desk. Daftarnya diambil dari riwayat login terminal MT5 (nomor + server, tanpa
  password), dikelompokkan Demo / Real / Lainnya. Mengganti akun menutup lalu membuka ulang MetaTrader 5 dengan akun
  itu; MT5 memakai password yang tersimpan di terminal (bila tidak tersimpan, isi di jendela login MT5).
- **Auto trading (tab Auto)** hanya berjalan saat akun aktif bertipe **DEMO** menurut MT5. Di akun real ia jeda
  otomatis. Plan MT5 aktif yang ditandai "Ikut" dieksekusi market order saat harga masuk zona entry (SL dari plan,
  TP = TP1, lot dari risiko % equity lewat kalkulator MT5). Plan dibatalkan bila invalidasi/SL/TP1 tersentuh lebih
  dulu. Pengaman: maks posisi, satu posisi per simbol, batas rugi harian. Butuh Algo Trading menyala di MT5.

---

## Cara kerja dashboard

### Bias teknikal
Skor dijumlah dari: tren EMA20/EMA50 (±2), posisi terhadap EMA200 (±1), MACD histogram (±1), RSI di atas 55 atau di bawah 45 (±1), dan posisi terhadap VWAP harian (±1).

### BBMA OA (tafsiran umum dari materi komunitas)
- **Extreme**: MA5 High keluar di atas Top BB (potensi sell) atau MA5 Low keluar di bawah Low BB (potensi buy).
- **MHV**: setelah Extreme, harga kembali melewati Mid BB, lalu menyentuh band lagi tapi gagal menutup di luar band.
- **Zona re-entry**: harga kembali menyentuh area MA5/10 (High untuk sell, Low untuk buy) setelah Extreme/MHV.
- Dihitung dari candle yang **sudah close**. CSA/CSAK/CSM belum diimplementasikan karena definisinya berbeda antar penulis.

Pasangan timeframe untuk cek searah: 5m→15m, 15m→1H, 1H→4H, 4H→1D, 1D→1W.

### Rencana level
- **Zona entry**: area MA5/10 High (sell) atau Low (buy).
- **SL**: di balik harga ekstrem sejak Extreme terakhir + 0,25 ATR (minimal 0,5 ATR dari entry).
- **TP1 / TP2**: Mid BB dan band berlawanan (Low BB untuk sell, Top BB untuk buy), lengkap dengan RR.

### Paper trading
Asumsi simulasi yang **konservatif**:
- Limit terisi saat range candle 1 menit menyentuh harga entry (mulai candle berikutnya setelah order dibuat).
- Di candle yang sama dengan pengisian, hanya SL/likuidasi yang dicek; TP dicek mulai candle berikutnya.
- Jika SL dan TP tersentuh dalam satu candle, SL dianggap kena lebih dulu. Gap melewati SL keluar di harga open.
- Fee maker 0,02% (entry, TP) dan taker 0,055% (SL). Funding dan slippage **tidak** dihitung.
- Order pending kedaluwarsa setelah 48 jam. Order yang sisi limit-nya salah dari harga sekarang ditolak.
- Server harus tetap berjalan agar order dipantau.

---

## Auto-trader futures Bybit

Bot otomatis untuk USDT perpetual Bybit: sinyal BBMA OA (15m, searah 1H), SL/TP dipasang di bursa sejak entry, compounding dari modal awal **$20**, dan risiko/leverage naik bertahap setelah profit **200%** (equity $60). Detail aturan dan tabel tier ada di [.claude/skills/bybit-autotrader/SKILL.md](.claude/skills/bybit-autotrader/SKILL.md); semua angka bisa diubah di `bot/config.json`.

Urutan yang disarankan:

```bash
npm run bot:backtest -- --days 90     # uji di data historis
npm run bot:paper                     # simulasi dengan harga asli, tanpa API key
npm run bot:demo                      # Demo Trading Bybit (uang virtual), butuh key demo di .env
npm run bot:live                      # UANG ASLI, butuh key + BOT_LIVE_CONFIRM di .env
npm run bot:status -- --mode paper    # ringkasan equity, tier, posisi
```

**Mode portofolio (paper):** strategi hasil riset walk-forward, Donchian 4H long-only di 15 koin, hingga 8 posisi sekaligus dengan risiko kecil per posisi. Entry baru hanya saat BTC harian di atas EMA100 (`portfolio.regime`). Edge-nya tipis dan dengan modal $20 sebagian besar sinyal terlewat karena order minimum Bybit; detail riset ada di skill.

```bash
npm run bot:fetch                                   # data historis 2 tahun (riset & backtest)
npm run bot:backtest:portfolio -- --capital 20      # backtest portofolio dengan filter order Bybit asli
npm run bot:paper:portfolio                         # paper trading portofolio dengan harga asli
node bot/autotrader.js status --engine portfolio
```

Pengaman bawaan: maks 1 posisi, kill switch di equity $10, stop harian di rugi 8%, jeda 12 jam setelah 4 rugi beruntun, turun tier saat drawdown 25% dari puncak. Bot hanya memakai porsi modal yang dialokasikan (modal awal + PnL realisasi bot), bukan seluruh saldo akun. Buat API key **tanpa izin withdraw/transfer**, batasi ke IP-mu, dan simpan di `.env` (contoh: `.env.example`).

> Dengan modal $20, qty minimum Bybit membuat banyak sinyal ETH/BTC tidak bisa diambil tanpa melebihi risiko; bot melewatinya dan mencatat alasannya. Hasil backtest bukan jaminan, dan futures berleverage bisa menghabiskan modal.

---

## Pintasan keyboard

| Tombol | Aksi |
|---|---|
| `1`–`6` | Timeframe 1m, 5m, 15m, 1H, 4H, 1D |
| `[` `]` | Simbol sebelumnya / berikutnya |
| `/` | Cari simbol |
| `B` | Overlay BBMA OA |
| `S` | Pembatas sesi Tokyo / London / New York |
| `P` | Tampil/sembunyikan panel samping |
| `F` | Chart layar penuh |
| `T` | Ganti tema |

## Struktur proyek

```
server.js            Server HTTP lokal: dashboard, Desk, proxy Bybit, API paper/desk/agent/MT5, pemantau
lib/
  indicators.js      EMA, WMA, RSI, ATR, MACD, Bollinger, VWAP, swing
  analysis.js        Skor bias, level, peringatan
  bbma.js            Deteksi Extreme / MHV / re-entry dan cek multi-timeframe
  plan.js            Rencana level (entry, SL, TP)
  paper.js           Mesin paper trading (order, isi, SL/TP, fee, likuidasi)
  strategy.js        Aturan entry otomatis (auto-trader Bybit)
  risk.js            Tier compounding, ukuran posisi, pengaman
  sim.js             Simulasi posisi (backtest & paper bot)
  backtest.js        Mesin backtest
  bybit.js           Klien REST Bybit v5 (bertanda tangan)
  research.js        5 keluarga strategi + walk-forward (riset)
  portfolio.js       Backtest portofolio multi-posisi
  pfstep.js          Langkah bot portofolio per candle (paper)
  regime.js          Filter regime pasar (BTC > EMA) untuk engine portofolio
  xsection.js        Riset faktor cross-sectional (ide dari HKUDS/Vibe-Trading)
  desk.js            Penyimpanan Desk: plan, gambar, alert, journal, proposal, thread, run
  desk-tools.js      Tools agent (data chart sebagai teks) + handler
  agent.js           Runner agent Hana: `claude -p` / `codex exec` (SOUL.md + aturan tetap, JSON stream → SSE)
  calendar.js        Kalender ekonomi ForexFactory (feed resmi, cache 30 menit)
  mt5.js             Client MCP MT5: whitelist read-only, candle/quote/akun/posisi, kirim order
  mt5-accounts.js    Daftar akun dari riwayat login MT5 + ganti akun (restart terminal)
  autotrade.js       Auto trading khusus demo: eksekusi plan MT5
  stats.js           Statistik akun MT5: PnL harian, winrate, entry per sesi, kalender PnL
  fvg.js             Deteksi Fair Value Gap (pola 3 candle) yang belum terisi
public/
  index.html, app.js Dashboard (desain flat)
  desk.html, desk.js Desk: chart + gambar agent, chat, dock, pemilih akun
  vendor/            TradingView Lightweight Charts (disalin lokal)
bot/
  config.json        Parameter strategi, tier, pengaman
  autotrader.js      Bot (paper / demo / live) + status/halt/resume
  desk-mcp.js        MCP stdio untuk agent Desk
  mt5-tester.js      Runner Strategy Tester MT5 (EA NAS/XAU)
  backtest.js        CLI backtest data historis (BBMA)
  portfolio-backtest.js  CLI backtest portofolio
  research.js        CLI riset walk-forward
  xs-research.js     CLI riset faktor cross-sectional
  fetch-history.js   Unduh data historis ke data/cache/hist
agent/
  SOUL.md            Persona, lingkup, dan cara kerja Hana (agent Desk)
test/
  paper.test.js      Tes mesin paper trading
  risk.test.js       Tes risiko, tier, simulasi, backtest
  desk.test.js       Tes Desk: validasi, tools, MCP stdio, argumen agent, soul Hana, kalender
  autotrade.test.js  Tes auto trading demo (akun real tidak pernah mengirim order)
  setup.test.js      Tes wizard setup: tulis .env (izin 600), probe MCP MT5
scripts/
  setup.js           Wizard `npm run setup`: Node, provider AI (Claude/ChatGPT) + model, token MCP MT5
  launchagent.sh     Server sebagai LaunchAgent macOS
  readme-assets.js   Header README (SVG)
  readme-shots.js    Screenshot README lewat Chrome headless (data akun MT5 diganti fiktif)
data/                Data lokal: paper, bot, desk, agent (tidak masuk git)
docs/                HANDOFF, DECISIONS, DESK (panduan Desk), riset UI/UX
```

## API lokal

| Endpoint | Fungsi |
|---|---|
| `GET /api/analysis?symbol=BTCUSDT&interval=5` | Candle, analisis, BBMA, dan rencana level |
| `GET /api/candles?symbol=BTCUSDT&interval=15&before=<unix>` | History chart: maks 1000 candle sebelum waktu `before` (`source=mt5` untuk MT5) |
| `GET /api/fvg?symbol=BTCUSDT&tfs=15,30,60,240` | FVG yang belum terisi per timeframe (10 terbaru per TF) |
| `GET /api/ticker?symbol=BTCUSDT` | Statistik 24 jam, mark price, funding, open interest |
| `GET /api/bot` | Status bot paper portofolio (hanya baca `data/bot/`) |
| `GET /api/paper` | Akun, statistik, order, dan harga terakhir |
| `POST /api/paper/order` | Pasang limit order simulasi |
| `POST /api/paper/cancel` | Batalkan order pending |
| `POST /api/paper/account` | Atur modal awal, leverage, risiko % |
| `POST /api/paper/reset` | Hapus semua order dan log (`{"confirm": true}`) |
| `GET /desk` · `/api/desk/*` · `/api/agent/*` · `/api/mt5/*` · `/api/auto` | Desk, agent, MetaTrader 5, auto trading demo. Daftar lengkap di [docs/DESK.md](docs/DESK.md#api) |

Endpoint `POST` hanya menerima `Content-Type: application/json` dan menolak `Origin`/`Host` selain localhost, untuk mencegah situs lain memanggil server lokal ini.

## Keamanan dan privasi

- Server dashboard hanya mendengarkan `127.0.0.1` dan tidak memakai API key apa pun (hanya data pasar publik). API key hanya dipakai oleh auto-trader mode demo/live, dibaca dari `.env`.
- Jangan menaruh API key akun asli di proyek ini. Jika suatu saat menambah integrasi, simpan di `.env` (sudah diabaikan git).
- `data/paper.json` berisi riwayat paper trading pribadimu dan tidak ikut masuk git.
- Desk: endpoint aksi (konfirmasi order, ganti akun, auto trading) hanya menerima request dari panel. Token proposal tidak pernah masuk hasil tool agent, dan login akun MT5 tidak diteruskan ke agent.
- `MT5_MCP_TOKEN` hanya dibaca dari `.env`, dan hanya kunci itu; isi `.env` lain tidak dimuat ke proses agent. Agent tidak punya akses shell, file, atau `.env`.

---

**Dokumen kerja:** [docs/HANDOFF.md](docs/HANDOFF.md) (status & cara melanjutkan) · [docs/DESK.md](docs/DESK.md) (Desk, MT5, auto demo) · [docs/DECISIONS.md](docs/DECISIONS.md) (keputusan yang mengikat) · [docs/ui-ux-research.md](docs/ui-ux-research.md) (riset UI/UX).

Header README dibuat dengan `node scripts/readme-assets.js`. Screenshot dibuat dengan `node scripts/readme-shots.js` (server harus jalan): data chart asli Bybit, sedangkan akun, saldo, dan statistik MT5 diganti data fiktif sebelum diambil.

- Kode proyek ini: belum ditentukan (tambahkan file `LICENSE` sesuai kebutuhan).
- Chart memakai [TradingView Lightweight Charts™](https://github.com/tradingview/lightweight-charts) v4.1.3, © TradingView, Inc., berlisensi [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0). Salinan ada di `public/vendor/`. Sesuai ketentuannya, pertahankan atribusi ini.

<p align="center"><sub>© Denslab</sub></p>
