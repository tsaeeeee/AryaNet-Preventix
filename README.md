# AryaNet Preventix

Aplikasi internal untuk administrasi pelanggan ISP, penagihan, kas, dan pekerjaan teknis. Versi ini untuk uji penerimaan dengan data sintetis. Pengiriman WhatsApp, perubahan jaringan, transaksi riil, dan impor data produksi belum aktif.

## Coba dalam mode demo

Pakai Node.js 24 LTS versi 24.14 atau lebih baru dalam seri 24, beserta npm. Jalankan dari direktori proyek.

```sh
npm ci
npm run build
npm run demo
```

Buka [Preventix lokal](http://127.0.0.1:8080). Masuk dengan `admin@demo.test` dan kata sandi acak yang dicetak di terminal. Gunakan data uji saja. Proses demo memakai database sementara dengan 96 pelanggan sintetis. Menghentikan proses akan menghapus perubahan demo. Jalankan `npm test` untuk uji otomatis tanpa kontak ke layanan eksternal.

Untuk mengembangkan UI, biarkan backend demo berjalan dan jalankan `npm run dev` pada terminal kedua. Vite meneruskan `/api` ke backend lokal pada port 8080. Build menggunakan Vue, Vuetify, ikon Lucide, dan font lokal Plus Jakarta Sans. Aplikasi tidak memuat aset dari CDN.

## Skenario uji cepat

1. Di **Pelanggan**, tambahkan pelanggan aktif. Periksa nomor ARY, nominal, paket, dan jatuh tempo di **Tagihan**. Jalankan penerbitan bulan ini lagi dan pastikan tidak ada duplikat.
2. Pada detail tagihan, pilih **Tindak lanjut** lalu **Janji**. Periksa bahwa arus kas tetap. Cetak tagihan, jalankan simulasi atau catat pembayaran penuh dengan nomor bukti unik. Pastikan satu penerimaan, satu status lunas, dan draf tanda terima muncul.
3. Di **Arus kas**, filter petugas atau metode. Periksa jumlah hasil filter, unduh CSV, dan tandai transaksi cocok setelah membandingkan dengan bukti. Tambahkan beban operasional dan cek perubahan kas bersih.
4. Tambahkan pelanggan berstatus **Pemasangan** dengan sales dan nominal komisi. Buka **Tiket teknis**, cari PSB-nya, pilih pelaksana dan selesaikan dengan laporan tindakan. Periksa aktivasi, tagihan awal, dan laporan. Setelah lunas, buka **Sales & komisi** dan catat pembayaran komisi. Satu pencairan menghasilkan satu kas keluar.
5. Di **Monitoring**, bandingkan status sesi, uptime perangkat, daya optik, dan waktu sampel. Di **Perangkat jaringan**, lihat data router sintetis. Pada tiket GGN, lengkapi penyebab dan tindakan sebelum ditutup. Periksa draf di **Notifikasi**.
6. Coba peran berbeda lewat **Akun tim**. Admin dapat membuat akun uji, menonaktifkannya dan memutus sesinya. Sales hanya melihat pelanggannya sendiri dan mendaftarkan pemasangan. Finance mengelola billing dan kas. Teknisi mengelola tiket, sampel, dan laporan. Admin dapat mengakses seluruh modul.

## Aturan sementara untuk ditinjau AryaNet

| Bagian | Perilaku saat ini |
|---|---|
| Billing | Satu paket per pelanggan dan satu invoice per bulan, rupiah bulat, tarif penuh sejak aktivasi. Jatuh tempo mengikuti tanggal pelanggan, dibatasi akhir bulan dan paling awal tanggal aktivasi. |
| Jadwal | Zona Asia/Jakarta. Proses memeriksa pergantian hari setiap menit serta saat startup. Hanya bulan berjalan diterbitkan otomatis. Jika server mati sebulan penuh, riwayat yang terlewat perlu direkonsiliasi. |
| Penagihan | Draf awal saat terbit, pengingat H−3, H, H+3 untuk tagihan terbuka pelanggan aktif. Janji bayar mengganti tanggal acuan pengingat. Carryover adalah label tindak lanjut pada tagihan asal. |
| Keuangan | Pembayaran manual penuh dengan bukti yang diperiksa petugas. Belum ada cicilan, pembatalan, retur, pajak, atau prorata. Jangan masukkan pembayaran invoice lewat kas umum. Rekonsiliasi masih berupa pemeriksaan manual. |
| Spreadsheet | Kolom awal CSV kas mengikuti NAME, VIA, A/N, DATE, AMOUNT, AREA. Petugas tunai ada di A/N. Pengeluaran bernilai negatif. Penyesuaian historis dan rumus khusus belum dimigrasikan. Tidak ada sinkronisasi dua arah. |
| Komisi | Nilai tetap, sekali per pelanggan, setelah pelunasan pertama. Default nol. Finance atau Admin menetapkan nominal dan sales sebelum pelunasan pertama. |
| Tiket | Satu tiket terbuka per jenis per pelanggan. PSB dari registrasi, GGN dari operator atau observasi, MTC untuk pemeliharaan. Status akhir perlu konfirmasi manusia. |
| Notifikasi | Draf tersimpan di database dan bisa disalin. Draf teknis membatasi data pelanggan. Belum ada permintaan kirim ke BalesOtomatis atau WhatsApp. |

## Menjalankan data persisten untuk pengujian internal

Backend Express menggunakan SQLite dengan WAL. Jalankan satu instans dengan disk lokal persisten. Untuk uji lokal setelah build, isi akun admin pertama melalui variabel lingkungan. Contoh Bash berikut membaca kata sandi tanpa menampilkannya di layar.

```bash
read -r -p 'Email admin awal » ' ADMIN_EMAIL
read -r -s -p 'Kata sandi minimal 12 karakter » ' ADMIN_PASSWORD
echo
ADMIN_EMAIL="$ADMIN_EMAIL" ADMIN_PASSWORD="$ADMIN_PASSWORD" npm start
unset ADMIN_EMAIL ADMIN_PASSWORD
```

Pada startup berikutnya cukup jalankan `npm start`. Database berada di `data/preventix.sqlite`. Untuk opsi Docker Compose, salin `.env.example` ke `.env`, isi kredensial bootstrap, lalu jalankan `docker compose up -d --build`. Alamat lokal Compose adalah [127.0.0.1 port 18092](http://127.0.0.1:18092). Datanya berada di volume `preventix-data`, terpisah dari instalasi Node lokal. Hapus nilai bootstrap dari lingkungan setelah inisialisasi dan buat ulang container tanpa menghapus volume. Hindari `docker compose down -v` bila data dibutuhkan.

Mode HTTP lokal hanya untuk loopback. Sebelum akses bersama, gunakan TLS pada reverse proxy, set `LOCAL_HTTP=0` pada Compose, batasi jaringan dan uji konfigurasi cookie. Simpan rahasia di luar Git. Untuk backup offline hentikan proses secara tertib, salin direktori data lengkap termasuk file pendamping SQLite, lalu uji restore pada host terisolasi. Backup berisi data pribadi dan sesi sehingga akses harus dibatasi.

## Integrasi opsional

**Pembayaran.** Simulator lokal tersedia di demo. Jika ingin menguji [Snap Sandbox](https://docs.midtrans.com/docs/snap-snap-integration-guide), set `MIDTRANS_SANDBOX_KEY` di lingkungan proses `npm run demo` dengan server key merchant uji. Jangan masukkan key ke frontend. Buat tautan sandbox di detail invoice. Server mengecek status saat diminta dan setiap menit untuk pesanan terbuka. ID pesanan, IDR, nominal, status transaksi dan hasil pemeriksaan fraud divalidasi sebelum posting. Redirect browser tidak menetapkan pelunasan. Dukungan produksi, webhook, pemulihan transaksi setelah restart, dan rekonsiliasi settlement gateway belum diaktifkan.

**Router.** Pada server persisten, tiga variabel opsional mengaktifkan konektor baca [Zabbix item.get](https://www.zabbix.com/documentation/current/en/manual/api/reference/item/get). Gunakan URL HTTPS ke `api_jsonrpc.php` pada `ZABBIX_URL`, token baca terbatas di `ZABBIX_TOKEN`, dan `ZABBIX_ROUTERS` berupa JSON. Contoh di bawah memakai ID ilustratif. Pilih uptime perangkat dalam detik dan **laju** RX/TX dalam bit per detik untuk antarmuka yang disepakati, bukan counter oktet kumulatif.

```json
[{"name":"Gateway 01","site":"POP Utara","uptime":"101","rx":"102","tx":"103"}]
```

Konektor membaca hanya ID tersebut setiap 60 detik. Gunakan waktu terlama dari tiga item untuk menilai kesegaran. Data lebih dari 5 menit ditandai kedaluwarsa. Nilai yang hilang atau tidak didukung tidak diperlakukan sebagai nol.

**Pelanggan.** Form sampel dapat dipakai langsung untuk pengujian. Untuk menerima data dari kolektor tepercaya, set `MONITOR_TOKEN` acak minimal 32 karakter di server persisten. Kirim `POST /api/monitor` dengan `Authorization: Bearer <token>`, `X-Preventix: 1` dan `Content-Type: application/json`. Contoh kontrak ini memerlukan ID pelanggan terdaftar dan timestamp sampel aktual.

```json
{
  "customer": "ARY-000001",
  "ppp": "Online",
  "optic": "Normal",
  "rx": -19.2,
  "temp": 42.5,
  "deviceUptime": 49012,
  "sessionUptime": 40123,
  "lastInform": "2026-12-20T08:45:00+07:00",
  "sampled": "2026-12-20T09:00:00+07:00",
  "maintenance": false
}
```

Gunakan `Online`, `Offline` atau `Unknown` untuk PPPoE dan `Normal`, `LOS` atau `Unknown` untuk optik. Gunakan null atau hilangkan metrik yang tidak tersedia. Satuan RX adalah dBm, suhu °C, dan uptime detik. Sistem menyimpan sampel terakhir serta mengabaikan duplikat dan urutan mundur. Pelanggan aktif di luar maintenance memerlukan PPPoE offline bersamaan dengan LOS selama setidaknya 5 menit, dengan jeda sampel maksimal 6 menit. Inform ACS terlambat hanya memicu penanda periksa. Gangguan area, korelasi OLT, SLA, dan pemulihan otomatis masih memerlukan pemetaan jaringan.

## Sebelum pilot

- Konfirmasi sumber data utama Beatcom, aturan siklus, tagihan awal, komisi, pengembalian dana, bukti kas, dan penanggung jawab rekonsiliasi. Bandingkan satu periode dengan pembukuan saat ini.
- Validasi provider pembayaran dan akses BalesOtomatis termasuk dukungan grup existing. Selesaikan proses kirim, status pengiriman dan pencegahan duplikat sebelum mengaktifkan notifikasi.
- Hubungkan sumber MikroTik, GenieACS dan OLT melalui akses baca yang disetujui. Validasi identitas pelanggan, umur data, satuan, pemeliharaan dan alarm palsu. Tidak ada akses langsung ke perangkat dari browser.
- Uji beban, hak akses, pencadangan, pemulihan dan pengamanan jaringan. Lakukan uji penerimaan terpisah sebelum memakai data pelanggan nyata.
