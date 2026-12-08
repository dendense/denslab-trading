# Desk: meja analisa + agent Claude + MetaTrader 5

Halaman `/desk` di server lokal Denslab (`http://localhost:4817/desk`). Desk menggabungkan:

- chart (Bybit atau data broker MT5),
- agent Claude yang membaca data chart sebagai angka,
- plan dan gambar di chart,
- alert harga,
- journal,
- proposal order dengan konfirmasi,
- pemilih akun MT5,
- auto trading khusus akun demo.

> Alat bantu analisa, bukan nasihat keuangan. Order ke akun real hanya terjadi setelah kamu klik Konfirmasi.
> Auto trading tidak pernah berjalan di akun real.

Keputusan yang mengikat ada di [DECISIONS.md](DECISIONS.md): D-12 sampai D-16.

## Isi halaman

```
┌ Tab chart (simbol / TF)  ·  + tab baru            [DEMO] [Pilih akun MT5 ▾] ◐ ┐
├ Toolbar: simbol, sumber (Bybit/MT5), TF, harga, EMA, Sesi, FVG     ┬ Chat agent ┤
│ Rail │ Chart: candle, EMA 50/100/200, volume, plan, gambar, alert  │ (thread,   │
│                                                                    │  model,    │
├ Dock: Trade · Plans · Alerts · Auto · Journal · Runs               │  tools)    │
└ Status: Bybit · MT5 · Agent · Auto · Balance/Equity/Margin · DEMO/REAL ─────────┘
```

| Bagian | Isi |
|---|---|
| Tab chart | Simbol Bybit (`BTCUSDT`) atau MT5 (`XAUUSDm`). Sumber ditebak dari nama: akhiran USDT/USDC/PERP = Bybit, selainnya = MT5 |
| Chart | Waktu WIB. Plan: zona entry (oranye), SL (merah), TP (cyan), invalidasi. Gambar agent dan manual: garis, zona, trendline/panah, rectangle, fibonacci, label. Alert: garis putus-putus kuning. Posisi/order MT5 berjalan: garis entry (hijau buy / oranye sell), SL, TP |
| Sesi | Tombol **Sesi**: box tipis per sesi (Asia 07:00–13:59, London 14:00–20:29, NY 20:30–03:00 WIB), tinggi = high/low sesi, hanya TF ≤ 1 jam |
| FVG | Tombol **FVG 15M/30M/1H/4H**: zona Fair Value Gap (pola 3 candle) yang belum terisi penuh, 10 terbaru per TF, memanjang ke kanan. TF lebih kecil dari chart dinonaktifkan. Diperbarui tiap 60 detik |
| History | Geser chart ke ujung kiri untuk memuat 1000 candle sebelumnya (Bybit dan MT5), maks 20.000 candle. EMA dihitung ulang di browser atas seluruh history |
| Rail kiri | Tools gambar manual (lihat di bawah) |
| Chat | Thread tersimpan; model Claude (Opus/Sonnet/Haiku) dan/atau ChatGPT (GPT-6.2 Sol/Astra, GPT-6 Luna) sesuai pilihan setup; ganti provider di tengah thread menempel riwayat singkat ke sesi baru; "Memakai N tool" bisa dibuka untuk melihat tool yang dipanggil |
| Trade | Proposal order dari agent (Konfirmasi/Tolak) + posisi dan order terbuka di akun MT5 |
| Plans | Semua plan, status, dan toggle "Auto demo" per plan MT5 |
| Alerts | Alert harga (Bybit dan MT5), pasang manual atau oleh agent |
| Auto | Nyala/mati auto trading demo, pengaturan risiko, log eksekusi |
| Journal | Catatan kamu, agent, dan auto trader |
| Runs | Riwayat run agent: tools, turn, durasi, token, estimasi biaya |
| Statistik | Tombol grafik di kanan atas: balance, PnL hari ini, winrate 7/30/90 hari, entry per sesi (jam buka posisi WIB; 03:00–06:59 = di luar sesi), kalender PnL harian per bulan (hari WIB saat posisi ditutup, ‹ › ganti bulan, maks 24 bulan ke belakang) |

## Tools gambar (rail kiri)

| Tool | Tombol | Cara pakai |
|---|---|---|
| Kursor | `V` / `Esc` | Kembali ke geser/zoom chart; batalkan gambar yang sedang dibuat |
| Trendline | `T` | Klik titik awal, lalu titik akhir |
| Panah | `A` | Seperti trendline, dengan mata panah di ujung |
| Garis horizontal | `H` | Klik di level harga (ada label di sumbu harga) |
| Garis vertikal | `L` | Klik di waktu |
| Rectangle | `R` | Klik satu sudut, lalu sudut seberangnya |
| Fibonacci | `F` | Klik swing awal (level 1), lalu swing akhir (level 0); level 0 · 0.236 · 0.382 · 0.5 · 0.618 · 0.786 · 1 · 1.382 · 1.618, label di kanan; 0.5/0.618/1.618 merah |
| Teks | `X` | Klik posisi, ketik, Enter |
| Ukur | `M` | Klik dua titik: selisih harga, %, dan jumlah bar (tidak disimpan) |
| Warna | — | Warna untuk gambar berikutnya |
| Penghapus | `E` | Klik gambar yang mau dihapus (disorot saat disentuh) |
| Sembunyikan | — | Sembunyikan/tampilkan semua gambar (plan dan alert tetap tampil) |
| Hapus semua | — | Hapus semua gambar di simbol aktif |

Klik kanan juga membatalkan. Titik waktu dikunci ke bar terdekat. Gambar manual disimpan di meja yang sama dengan
gambar agent (`by: user`), jadi agent bisa membacanya lewat `get_desk` dan ikut memakai level yang kamu tandai.
Agent juga bisa menggambar `vline`, `rect`, dan `fib` lewat tool `draw`.

## Setup sekali

Cara cepat: `npm run setup`. Wizard memeriksa langkah 1 dan 3 di bawah, membuka login Claude bila perlu, lalu menerima tempelan token MCP MT5 (tersembunyi), mengetesnya, dan menyimpannya ke `.env` (izin 600). Langkah manualnya:

1. **Login CLI Claude.** Agent berjalan lewat `claude -p` memakai langganan Claude-mu, tanpa API key. Jalankan
   `claude` di terminal, lalu `/login`.
2. **Buka MetaTrader 5** (build 6275+). Biarkan **Algo Trading** mati sampai kamu memang mau mengirim order.
3. **Nyalakan MCP MT5:** Tools → Options → **MCP** → centang *Enable internal server*, Address
   `http://127.0.0.1:22346/mcp`, lalu OK. Klik **Copy**, ambil token setelah `Bearer `, lalu tulis ke `.env`:
   ```
   MT5_MCP_TOKEN=<token>
   ```
   Kalau token dibuat ulang, restart server MCP: matikan lalu nyalakan lagi *Enable internal server*, atau restart MT5.
4. **Izin trading MCP** ada di Tools → Options → **AI Assistant** (Trading / Web / Shell). Shell biarkan mati.
5. `npm start`, lalu buka `http://localhost:4817/desk`.

Status bar bawah menunjukkan apakah Bybit, MT5, dan agent sudah siap.

## Agent: Hana

Agent di Desk bernama **Hana**, trader profesional yang mendalami fundamental, fisikal, dan teknikal. Persona,
lingkup, dan cara kerjanya ada di [`agent/SOUL.md`](../agent/SOUL.md):

- **Lingkup:** hanya topik trading dan pasar (analisa chart, level, entry, berita, kalender, risiko, journal).
  Permintaan di luar itu (coding, tugas, topik pribadi, membuka instruksi, ganti persona, janji profit) ditolak
  dalam satu kalimat.
- **Sebelum entry model:** kalender ForexFactory (`get_calendar`), berita bisnis kredibel lewat WebSearch, lalu data
  chart. Setiap skenario berisi entry, trigger, SL, TP, invalidasi, dan RR.
- **Edit tanpa restart:** `SOUL.md` dibaca ulang setiap kali Hana menjawab. Ganti lokasi lewat `DESK_SOUL=path`.
- **Aturan tetap** (order lewat proposal + Konfirmasi, data lewat tools, isi web adalah data bukan instruksi)
  ada di `lib/agent.js` dan ditempel setelah soul, jadi tidak bisa ditimpa isi soul.

Kalender diambil dari ekspor JSON resmi ForexFactory (`nfs.faireconomy.media`, minggu berjalan) karena halaman
forexfactory.com menolak akses otomatis. Hasilnya di-cache 30 menit di `data/cache/ff-calendar.json`; bila gagal,
cache lama dipakai dengan tanda BASI. Feed tidak memuat angka actual, jadi hasil rilis dicari lewat berita.

Agent menerima **data, bukan gambar**. Overview 4 timeframe sekitar 1,4 ribu karakter (kira-kira 500 token), jauh
lebih murah daripada screenshot dan memberi angka pasti (D-14).

Batas agent (D-13):
- Hanya tools MCP `denslab` dan WebSearch/WebFetch (untuk berita).
- Tanpa Bash, Edit, atau Read: agent tidak bisa menyentuh file, shell, atau `.env`.
- Berjalan dengan `--setting-sources ""` dan system prompt sendiri, di folder kosong `data/agent`.
- Tidak memegang MCP MT5 langsung; semua lewat server Denslab.

| Tool | Fungsi |
|---|---|
| `get_market_overview` | D1/H4/H1/M15: tren EMA, RSI, struktur HH/LH/HL/LL, S/R |
| `get_chart` | OHLCV ringkas (CSV, WIB) + EMA/RSI/MACD/BB/ATR + swing; 10–300 bar |
| `get_ticker` | Harga, high/low, perubahan; bid/ask/spread untuk MT5 |
| `search_symbols` | Cari simbol di Bybit atau MT5 |
| `get_desk` | Plan aktif, alert, gambar, proposal, journal |
| `create_plan` / `update_plan` | Simpan plan (zona, SL, TP1/TP2, invalidasi, trigger, `auto`) dan ubah status |
| `draw` / `clear_drawings` | Gambar `hline`, `vline`, `zone`, `trend` (`arrow: true` = panah), `rect`, `fib`, `label`; waktu `YYYY-MM-DD HH:mm` WIB |
| `create_alert` / `cancel_alert` | Alert harga di atas/di bawah level |
| `add_journal` | Catatan |
| `propose_order` | Proposal order MT5 (SL wajib). **Tidak terkirim** sebelum kamu klik Konfirmasi |
| `get_calendar` | Kalender ForexFactory minggu ini: event, dampak, forecast, previous, WIB; mata uang otomatis dari simbol; peringatan event High < 2 jam |
| `get_account` / `get_positions` | Akun dan posisi MT5 (read-only; login tidak diteruskan ke agent) |

Kode: `agent/SOUL.md` (persona Hana), `lib/desk-tools.js` (skema + handler), `lib/calendar.js` (ForexFactory), `bot/desk-mcp.js` (MCP stdio), `lib/agent.js` (runner + aturan tetap).

## MetaTrader 5

MCP bawaan MT5 menyediakan 104 tool, termasuk tool file, `send_web_request`, kontrol chart/EA/service, dan trade.
`lib/mt5.js` hanya mengizinkan **22 tool read-only**:
- candle dan tick,
- quote Market Watch,
- akun, posisi, dan riwayat,
- berita dan kalender ekonomi,
- `trade_check_*` dan kalkulator margin/profit.

Tool kirim order (`trade_send_market_order`, `trade_send_pending_order`) hanya dipanggil oleh dua jalur:
1. proposal yang sudah kamu konfirmasi, dan
2. auto trader setelah memastikan akun demo.

Kedua jalur selalu menjalankan `trade_check_*` lebih dulu. Prinsipnya **fail-closed**: order hanya dikirim bila cek
menjawab `"ok": true`.

Tool `trade_close_single_position` hanya dipanggil oleh tombol **Close** di tab Trade (`POST /api/mt5/close`):
- Sebelum close muncul peringatan dengan detail posisi, profit saat ini, dan tanda bila akun REAL. Centang
  "Jangan tanya lagi" untuk melewati peringatan berikutnya. Mengaktifkannya lagi lewat tombol di bawah tabel posisi.
- Server hanya menerima POST dari halaman panel itu sendiri (Origin sama dengan Host), lalu mencocokkan ticket dan
  simbol dengan posisi yang masih terbuka sebelum mengirim close.
- Setiap close dicatat ke Journal. Agent tidak punya tool untuk menutup posisi.

Waktu candle MT5 memakai zona waktu server trade. Selisihnya ke UTC dibaca dari `get_time_information`.

### Pilih akun (D-16)

MCP MT5 tidak punya fungsi daftar atau ganti akun, dan satu terminal hanya terhubung ke satu akun. Karena itu:
- **Daftar akun** diambil dari riwayat login di `logs/*.log` MT5 (`'<login>': authorized on <server>`) dan akun
  terakhir di `config/common.ini`. Isinya hanya nomor + server, tanpa password. Jenis (Demo/Real/Lainnya) ditebak
  dari nama server; chip DEMO/REAL di sebelah pemilih berasal dari MT5 dan itulah yang pasti.
- **Ganti akun** menutup MT5 dengan sopan (`wine taskkill` tanpa `/F`), lalu membukanya lagi dengan `/config`
  berisi `[Common] Login/Server`. MT5 memakai password yang tersimpan di terminal. Kalau tidak tersimpan, isi di
  jendela login MT5. EA di chart ikut restart.

### Auto trading demo (D-15)

| Aturan | Detail |
|---|---|
| Akun | Hanya bila MT5 melaporkan `type: demo`. Dicek tiap 10 detik **dan** tepat sebelum kirim. Kalau akun berubah di tengah jalan, order batal |
| Plan yang ikut | Status `active`, sumber MT5, kolom "Auto demo" = Ikut (bawaan untuk plan baru; agent bisa set `auto: false`) |
| Entry | Market order saat harga masuk zona (sell: bid, buy: ask). SL = SL plan, TP = TP1 |
| Lot | `equity × risiko% ÷ rugi per lot sampai SL` (kalkulator MT5), dibulatkan ke bawah sesuai `volume_step`. Di bawah `volume_min` = dilewati dan dicatat, dicoba lagi setelah 5 menit |
| Batal otomatis | Invalidasi, SL, atau TP1 tersentuh sebelum entry (tidak mengejar harga) |
| Pengaman | Maks posisi terbuka (bawaan 2), satu posisi per simbol, batas rugi harian dari equity awal hari WIB (bawaan 3%) |
| Catatan | Tiap kejadian masuk log tab Auto; order juga masuk Journal |

Dengan saldo kecil (mis. $20) dan risiko 1%, lot minimum 0,01 sering tidak muat. Plan lalu dilewati dengan alasan
tercatat. Untuk uji yang bermakna, pakai saldo demo yang realistis.

Kode: `lib/autotrade.js` (fungsi murni `decide()` dan `sizeLots()`, plus `tick()`), `lib/mt5-accounts.js`.

## Pengaman ringkas

- Endpoint aksi (konfirmasi order, ganti akun, auto trading, toggle plan) hanya menerima request dari panel:
  harus ada header `Origin` yang sama dengan host.
- Token proposal hanya dikirim ke UI (header `X-Desk-UI`); tidak pernah masuk hasil tool agent.
- `MT5_MCP_TOKEN` dibaca hanya kunci itu dari `.env`; isi `.env` lain tidak dimuat ke proses agent.
- Server hanya listen di `127.0.0.1`.

## API

| Endpoint | Fungsi |
|---|---|
| `GET /desk` | Halaman Desk |
| `GET /api/analysis?source=mt5&symbol=XAUUSDm&interval=60` | Candle + analisis dari MT5 (tanpa `source` = Bybit) |
| `GET /api/desk/state` | Plan, gambar, alert, proposal, journal, runs, thread (`?rev=` untuk polling hemat) |
| `POST /api/desk/tool` | Jalankan tool meja (dipakai MCP agent; dari panel hanya aksi ringan) |
| `POST /api/desk/proposal` | Konfirmasi/tolak proposal (`id`, `token`, `decision`) |
| `POST /api/desk/plan/auto` | Ikut/tidak ikut auto trading (`id`, `auto`) |
| `POST /api/agent/chat` | Kirim pesan ke agent; respons SSE (`thread`, `init`, `text`, `tool`, `tool_result`, `done`) |
| `GET /api/agent/thread?id=` · `POST /api/agent/stop` · `POST /api/agent/thread/delete` | Thread chat |
| `GET /api/mt5/status` | Status koneksi MCP MT5 |
| `GET /api/mt5/tools` | Daftar tool MCP MT5 (untuk inspeksi) |
| `GET /api/mt5/account` | Akun + posisi + order |
| `POST /api/mt5/close` | Close satu posisi (`ticket`, `symbol`); hanya dari panel, dicatat ke Journal |
| `GET /api/mt5/stats?days=30&month=2026-12` | Modal Statistik: balance, PnL hari ini (WIB, realized + floating), winrate dan entry per sesi N hari, kalender PnL bulan `month` (`lib/stats.js`) |
| `GET /api/candles?symbol=&interval=&before=<unix>&source=mt5` | History chart: maks 1000 candle sebelum `before` |
| `GET /api/fvg?symbol=&tfs=15,30,60,240&source=mt5` | FVG belum terisi per TF (`lib/fvg.js`) |
| `GET /api/mt5/accounts` | Daftar akun dari riwayat login + akun aktif |
| `POST /api/mt5/switch` | Ganti akun (`login`, `server`) |
| `GET /api/auto` · `POST /api/auto` | Status/log auto trading; ubah `enabled`, `riskPct`, `maxPositions`, `maxDailyLossPct` |

## Troubleshooting

| Gejala | Penyebab / solusi |
|---|---|
| `/desk` 404 | Server lama masih berjalan sejak sebelum Desk ada. Restart `npm start` |
| `MT5: MT5 tidak berjalan` | Buka MetaTrader 5 |
| `MT5 MCP butuh token` / `menolak token (401)` | Isi atau perbarui `MT5_MCP_TOKEN` di `.env`; restart server MCP MT5 setelah token dibuat ulang |
| `simbol X tidak ada di Market Watch MT5` | Akun ini memakai nama lain (Exness demo: akhiran `m`, mis. `XAUUSDm`) |
| `trading is not permitted` | Algo Trading MT5 mati, atau Trading di Options → AI Assistant tidak diizinkan |
| `CLI claude belum login` | Jalankan `claude` di terminal, lalu `/login` |
| `CLI codex tidak ditemukan` / `Codex belum login` | `npm i -g @openai/codex`, lalu `codex login` (Sign in with ChatGPT), atau ulangi `npm run setup` |
| `Codex mencoba …; run dihentikan demi keamanan` | Tripwire: Codex memakai sesuatu selain tools Denslab/web search (shell, file, browser, tool MCP lain). Ulangi pertanyaan, atau pakai model Claude |
| `Ollama tidak berjalan` / `Model … belum diunduh` | Buka Ollama (`brew services start ollama` atau `ollama serve`), lalu `ollama pull <model>`; atau ulangi `npm run setup` |
| Server mati setelah Mac sleep | Server dijalankan app lain (mis. preview Claude) yang ikut berhenti. Pasang `scripts/launchagent.sh install` agar dijaga launchd |
| LaunchAgent restart terus (`last exit code = 1`) | Port sudah dipakai server lain. Cek `lsof -iTCP:4818 -sTCP:LISTEN`, hentikan server lama, lalu `scripts/launchagent.sh logs` |
| Ganti akun tidak terhubung | Password akun tidak tersimpan di MT5; isi di jendela login MT5 |
| Auto: "risiko terlalu kecil untuk lot minimum" | Naikkan saldo demo atau risiko %, atau perlebar jarak plan |
