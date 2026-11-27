# Denslab Trading

Dashboard analisa teknikal yang berjalan **lokal** di komputermu. Data pasar diambil dari API publik Bybit, indikator dan setup **BBMA OA** dihitung otomatis, dan ada **paper trading** (simulasi, tanpa uang asli) untuk menguji rencana level. Dashboard tidak terhubung ke akun trading mana pun. Terpisah dari dashboard, ada **auto-trader** opsional (`bot/`) yang bisa mengeksekusi futures di Bybit secara otomatis dengan API key milikmu sendiri.

> **Disclaimer:** alat bantu baca chart berdasarkan perhitungan indikator. Bukan nasihat keuangan, bukan sinyal beli/jual, dan tidak menjamin hasil. Keputusan dan risiko sepenuhnya milikmu.

## Fitur

- **Chart candlestick live** (Bybit, kategori `linear`) dengan EMA 20/50/200, VWAP harian, dan garis support/resistance terdekat. Waktu chart dalam WIB. Legenda indikator bisa diklik untuk menyembunyikan garis. Refresh otomatis tiap 10 detik.
- **Statistik pasar 24 jam**: tertinggi/terendah, volume, mark price, funding rate dengan hitung mundur, dan open interest.
- **Panel Auto-trader**: status bot paper portofolio (berjalan/berhenti, equity, tier, filter regime BTC, posisi, trade terakhir). Entry dan stop bot digambar di chart koin yang sedang dibuka.
- **Bias teknikal**: skor -6 sampai +6 dari EMA, MACD, RSI, dan VWAP, lengkap dengan alasan tiap poin dan peringatan (RSI ekstrem, harga di luar Bollinger, volume sepi, squeeze).
- **BBMA OA**: overlay Bollinger Bands (20, 2) + MA5/MA10 High-Low + EMA50, deteksi **Extreme**, **MHV**, dan **zona re-entry**, serta pengecekan searah dengan timeframe yang lebih besar.
- **Rencana level (referensi)**: zona entry, SL, TP1/TP2 dihitung dengan rumus transparan, plus kalkulator ukuran posisi dari modal dan risiko yang kamu isi.
- **Paper trading**: pasang limit entry virtual, server memantau harga 1 menit, lalu mencatat hasil SL/TP ke log (dengan fee, leverage, dan estimasi likuidasi).
- **Sesi pasar** dengan jam WIB tetap: Tokyo 07:00–13:59, London 14:00–20:29, New York 20:30–02:59. Status sesi tampil di header, dan **pembatas sesi** (area berwarna + garis awal sesi) digambar di chart pada timeframe 1H ke bawah. Sumbu waktu chart memakai UTC (WIB = UTC+7).
- Tema gelap/terang dan pintasan keyboard. Catatan riset UI/UX: [docs/ui-ux-research.md](docs/ui-ux-research.md).

Simbol bawaan: BTCUSDT, ETHUSDT, SOLUSDT, HYPEUSDT, XAUUSDT (emas), dan QQQUSDT (proxy Nasdaq). Simbol linear Bybit lain bisa dicari lewat kolom pencarian.

**Dokumen kerja:** [docs/HANDOFF.md](docs/HANDOFF.md) (status & cara melanjutkan) · [docs/DECISIONS.md](docs/DECISIONS.md) (keputusan yang mengikat) · [docs/ui-ux-research.md](docs/ui-ux-research.md) (riset UI/UX).

## Mulai cepat

Butuh **Node.js 18 atau lebih baru**. Tidak ada dependensi yang perlu di-install.

```bash
npm start
```

Lalu buka <http://localhost:4817>.

> Script `start` memakai sintaks shell POSIX (macOS/Linux). Di Windows jalankan langsung:
> `set BYBIT_BASE_URL=https://api.bybit.nl && node server.js`

Tes mesin paper trading:

```bash
npm test
```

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

## Cara kerja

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

## Auto-trader futures (opsional)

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

## Meja analisa + agent (`/desk`)

Halaman kedua di <http://localhost:4817/desk>: tab chart, panel chat agent Claude di kanan, dan dock bawah
(Trade, Plans, Alerts, Journal, Runs). Agent membaca **data** chart (OHLCV ringkas, EMA/RSI/ATR/BB, struktur swing
HH/LH/HL/LL) lewat tools, bukan screenshot, jadi hemat token. Ia juga bisa mencari berita (WebSearch), menyimpan
plan dan menggambarnya di chart (zona entry, SL, TP, invalidasi, panah, label), memasang alert harga, menulis
journal, dan menyiapkan **proposal** order MT5.

- **Order tidak pernah terkirim otomatis.** Proposal muncul di tab Trade; order baru dikirim setelah kamu klik
  Konfirmasi (kedaluwarsa 15 menit, SL wajib).
- **Backend agent:** Claude Code CLI (`claude -p`) memakai langganan Claude-mu, tanpa API key. Login sekali di
  terminal: jalankan `claude` lalu `/login`. Agent hanya punya tools Denslab + WebSearch/WebFetch (tanpa shell/file).
- **Tools agent** ada di `lib/desk-tools.js`, disajikan sebagai MCP stdio oleh `bot/desk-mcp.js`.
- **MT5:** terminal MetaTrader 5 build 6275+ punya MCP bawaan di `http://127.0.0.1:22346/mcp` (lihat
  `config/assistant.ini` di folder MT5). Endpoint ini butuh Bearer token: salin token MCP dari pengaturan terminal MT5
  ke `.env` sebagai `MT5_MCP_TOKEN`. Server membaca statusnya (`GET /api/mt5/status`, `GET /api/mt5/tools`).
  Simbol MT5 (mis. `XAUUSDm`, `USTECm`) tampil dengan data broker; status bar menampilkan saldo/equity/margin.
  Agent tidak memegang MCP MT5 langsung: tools Denslab memanggilnya lewat server, yang hanya mengizinkan 22 tool
  read-only (whitelist di `lib/mt5.js`: candle, quote, akun, posisi, riwayat, berita, kalender, cek order).
  Tool file, web, chart, service, dan trade MT5 tidak pernah dipanggil untuk agent.
  Eksekusi proposal memakai `trade_send_market_order` / `trade_send_pending_order` setelah `trade_check_*`, dan
  ikut izin Trading di MT5 (Tools → Options → AI Assistant).

### Akun MT5 dan auto trading demo

- **Pilih akun** di kanan atas Desk. Daftarnya diambil dari riwayat login terminal MT5 (nomor + server, tanpa
  password), dikelompokkan Demo / Real / Lainnya. Mengganti akun menutup lalu membuka ulang MetaTrader 5 dengan akun
  itu; MT5 memakai password yang tersimpan di terminal (bila tidak tersimpan, isi di jendela login MT5).
- **Auto trading (tab Auto)** hanya berjalan saat akun aktif bertipe **DEMO** menurut MT5. Di akun real ia jeda
  otomatis. Plan MT5 aktif yang ditandai "Ikut" dieksekusi market order saat harga masuk zona entry (SL dari plan,
  TP = TP1, lot dari risiko % equity lewat kalkulator MT5). Plan dibatalkan bila invalidasi/SL/TP1 tersentuh lebih
  dulu. Pengaman: maks posisi, satu posisi per simbol, batas rugi harian. Butuh Algo Trading menyala di MT5.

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
server.js            Server HTTP lokal, proxy data Bybit, API paper trading, pemantau order
lib/
  indicators.js      EMA, WMA, RSI, ATR, MACD, Bollinger, VWAP, swing
  analysis.js        Skor bias, level, peringatan
  bbma.js            Deteksi Extreme / MHV / re-entry dan cek multi-timeframe
  plan.js            Rencana level (entry, SL, TP)
  paper.js           Mesin paper trading (order, isi, SL/TP, fee, likuidasi)
public/
  index.html         UI (desain flat) + CSS
  app.js             Logika UI
  vendor/            TradingView Lightweight Charts (disalin lokal)
  strategy.js        Aturan entry otomatis (auto-trader)
  risk.js            Tier compounding, ukuran posisi, pengaman
  sim.js             Simulasi posisi (backtest & paper bot)
  backtest.js        Mesin backtest
  bybit.js           Klien REST Bybit v5 (bertanda tangan)
  research.js        5 keluarga strategi + walk-forward (riset)
  portfolio.js       Backtest portofolio multi-posisi
  pfstep.js          Langkah bot portofolio per candle (paper)
  regime.js          Filter regime pasar (BTC > EMA) untuk engine portofolio
  xsection.js        Riset faktor cross-sectional (ide dari HKUDS/Vibe-Trading)
bot/
  config.json        Parameter strategi, tier, pengaman
  autotrader.js      Bot (paper / demo / live) + status/halt/resume
  backtest.js        CLI backtest data historis (BBMA)
  portfolio-backtest.js  CLI backtest portofolio
  research.js        CLI riset walk-forward
  xs-research.js     CLI riset faktor cross-sectional
  fetch-history.js   Unduh data historis ke data/cache/hist
test/
  paper.test.js      Tes mesin paper trading
  risk.test.js       Tes risiko, tier, simulasi, backtest
data/                File data paper trading (tidak masuk git)
```

## API lokal

| Endpoint | Fungsi |
|---|---|
| `GET /api/analysis?symbol=BTCUSDT&interval=5` | Candle, analisis, BBMA, dan rencana level |
| `GET /api/ticker?symbol=BTCUSDT` | Statistik 24 jam, mark price, funding, open interest |
| `GET /api/bot` | Status bot paper portofolio (hanya baca `data/bot/`) |
| `GET /api/paper` | Akun, statistik, order, dan harga terakhir |
| `POST /api/paper/order` | Pasang limit order simulasi |
| `POST /api/paper/cancel` | Batalkan order pending |
| `POST /api/paper/account` | Atur modal awal, leverage, risiko % |
| `POST /api/paper/reset` | Hapus semua order dan log (`{"confirm": true}`) |

Endpoint `POST` hanya menerima `Content-Type: application/json` dan menolak `Origin`/`Host` selain localhost, untuk mencegah situs lain memanggil server lokal ini.

## Keamanan dan privasi

- Server dashboard hanya mendengarkan `127.0.0.1` dan tidak memakai API key apa pun (hanya data pasar publik). API key hanya dipakai oleh auto-trader mode demo/live, dibaca dari `.env`.
- Jangan menaruh API key akun asli di proyek ini. Jika suatu saat menambah integrasi, simpan di `.env` (sudah diabaikan git).
- `data/paper.json` berisi riwayat paper trading pribadimu dan tidak ikut masuk git.

## Lisensi dan atribusi

- Kode proyek ini: belum ditentukan (tambahkan file `LICENSE` sesuai kebutuhan).
- Chart memakai [TradingView Lightweight Charts™](https://github.com/tradingview/lightweight-charts) v4.1.3, © TradingView, Inc., berlisensi [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0). Salinan ada di `public/vendor/`. Sesuai ketentuannya, pertahankan atribusi ini.
