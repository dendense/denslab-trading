# Denslab Trading

Dashboard analisa teknikal yang berjalan **lokal** di komputermu. Data pasar diambil dari API publik Bybit, indikator dan setup **BBMA OA** dihitung otomatis, dan ada **paper trading** (simulasi, tanpa uang asli) untuk menguji rencana level. **Entry tetap kamu lakukan manual** di broker; aplikasi ini tidak terhubung ke akun trading mana pun.

> **Disclaimer:** alat bantu baca chart berdasarkan perhitungan indikator. Bukan nasihat keuangan, bukan sinyal beli/jual, dan tidak menjamin hasil. Keputusan dan risiko sepenuhnya milikmu.

## Fitur

- **Chart candlestick live** (Bybit, kategori `linear`) dengan EMA 20/50/200, VWAP harian, dan garis support/resistance terdekat. Refresh otomatis tiap 10 detik.
- **Bias teknikal**: skor -6 sampai +6 dari EMA, MACD, RSI, dan VWAP, lengkap dengan alasan tiap poin dan peringatan (RSI ekstrem, harga di luar Bollinger, volume sepi, squeeze).
- **BBMA OA**: overlay Bollinger Bands (20, 2) + MA5/MA10 High-Low + EMA50, deteksi **Extreme**, **MHV**, dan **zona re-entry**, serta pengecekan searah dengan timeframe yang lebih besar.
- **Rencana level (referensi)**: zona entry, SL, TP1/TP2 dihitung dengan rumus transparan, plus kalkulator ukuran posisi dari modal dan risiko yang kamu isi.
- **Paper trading**: pasang limit entry virtual, server memantau harga 1 menit, lalu mencatat hasil SL/TP ke log (dengan fee, leverage, dan estimasi likuidasi).
- **Sesi pasar** (Asia, London, New York), tema gelap/terang, dan pintasan keyboard.

Simbol bawaan: BTCUSDT, ETHUSDT, SOLUSDT, HYPEUSDT, XAUUSDT (emas), dan QQQUSDT (proxy Nasdaq). Simbol linear Bybit lain bisa dicari lewat kolom pencarian.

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

## Pintasan keyboard

| Tombol | Aksi |
|---|---|
| `1`–`6` | Timeframe 1m, 5m, 15m, 1H, 4H, 1D |
| `[` `]` | Simbol sebelumnya / berikutnya |
| `/` | Cari simbol |
| `B` | Overlay BBMA OA |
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
test/
  paper.test.js      Tes mesin paper trading
data/                File data paper trading (tidak masuk git)
```

## API lokal

| Endpoint | Fungsi |
|---|---|
| `GET /api/analysis?symbol=BTCUSDT&interval=5` | Candle, analisis, BBMA, dan rencana level |
| `GET /api/paper` | Akun, statistik, order, dan harga terakhir |
| `POST /api/paper/order` | Pasang limit order simulasi |
| `POST /api/paper/cancel` | Batalkan order pending |
| `POST /api/paper/account` | Atur modal awal, leverage, risiko % |
| `POST /api/paper/reset` | Hapus semua order dan log (`{"confirm": true}`) |

Endpoint `POST` hanya menerima `Content-Type: application/json` dan menolak `Origin`/`Host` selain localhost, untuk mencegah situs lain memanggil server lokal ini.

## Keamanan dan privasi

- Server hanya mendengarkan `127.0.0.1` dan tidak memakai API key apa pun (hanya data pasar publik).
- Jangan menaruh API key akun asli di proyek ini. Jika suatu saat menambah integrasi, simpan di `.env` (sudah diabaikan git).
- `data/paper.json` berisi riwayat paper trading pribadimu dan tidak ikut masuk git.

## Lisensi dan atribusi

- Kode proyek ini: belum ditentukan (tambahkan file `LICENSE` sesuai kebutuhan).
- Chart memakai [TradingView Lightweight Charts™](https://github.com/tradingview/lightweight-charts) v4.1.3, © TradingView, Inc., berlisensi [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0). Salinan ada di `public/vendor/`. Sesuai ketentuannya, pertahankan atribusi ini.
