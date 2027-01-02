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

## Demo persisten di metrotech-dev-2117

Gunakan akun Linux biasa, kunci deploy SSH read-only khusus repo ini, branch `feature/secure-access-uat`, Docker Engine lokal dan Compose dengan dukungan `up --wait`. Buat checkout privat di `/opt/aryanet-preventix` dengan remote `git@github.com:tsaeeeee/AryaNet-Preventix.git`. Jalankan dari checkout yang bersih.

```sh
cd /opt/aryanet-preventix
git fetch origin
git pull --ff-only origin feature/secure-access-uat
bash deploy/dev2117.sh
```

Jalankan Compose melalui skrip ini. Skrip memeriksa hostname, port, checkout, dan kapasitas VM. Batas container adalah 0,5 CPU dan 384 MiB. Sebelum start, skrip mensyaratkan minimal 768 MiB pada `MemAvailable` untuk menyisakan ruang bagi layanan lain. Skrip tidak menjalankan npm atau Docker build di VM. Tunggu `PREVENTIX_DEV_2117_OK`. Jalankan `bash deploy/dev2117.sh status` untuk melihat status atau `bash deploy/dev2117.sh stop` untuk menghentikan demo.

Skrip mengambil aset UI dan dependensi Node dari branch privat `build/dev2117` memakai deploy key yang sama. Commit paket dan SHA-256 dipatok di `deploy/dev2117.bundle`. Skrip menolak paket jika input build berubah atau checksum tidak sesuai. Kode server berasal dari commit checkout. Image resmi `node:24-bookworm-slim` diambil jika belum tersedia dan digest lokal dicatat per rilis. Folder aplikasi dipasang read-only. Hanya direktori data demo dan tmpfs yang dapat ditulis oleh aplikasi.

Instalasi awal hanya mendengarkan di `127.0.0.1:18092` pada VM. Demo ini tanpa MFA dan khusus data sintetis. Jangan teruskan port HTTP ke jaringan, gunakan data asli, atau tambahkan kredensial provider. Untuk akses bersama, gunakan konfigurasi HTTPS dan MFA terpisah.

### Akses langsung dengan IP tanpa tunnel

Dari sesi SSH langsung ke 2117, jalankan `bash deploy/dev2117.sh direct` jika laptop dapat menjangkau IP privat VM. Skrip memakai IP lokal dan IP sumber yang terlihat pada `SSH_CONNECTION`. Pastikan IP sumber tersebut milik laptop uji, terutama jika ada NAT atau jump host. Untuk menentukan alamat sendiri, gunakan `bash deploy/dev2117.sh direct IP_BROWSER IP_SUMBER IP_PRIVAT_VM`. IP browser adalah alamat server yang diketik di browser. IP sumber adalah alamat klien yang terlihat oleh VM. Gunakan alamat IPv4 tunggal untuk masing-masing parameter.

Skrip menambahkan `compose.dev2117.direct.yaml` dan memublikasikan HTTPS di port TCP `18443` pada satu IP privat VM. Periksa baris `Browser`, `VM` dan `Allowed client` dari hasil deploy. Skrip tidak mengubah firewall atau NAT. Jika memakai gateway, batasi sumber pada gateway ke IP klien yang disetujui, pertahankan IP sumber dan teruskan port TCP publik yang dialokasikan ke port `18443` di VM. Hindari IP sumber bersama. Jangan buka akses umum. Header proxy tidak dapat menggantikan IP koneksi.

Jika port publik dari panel berbeda, gunakan alamat lengkap, misalnya `bash deploy/dev2117.sh direct 192.0.2.10:22991` untuk contoh pemetaan TCP `192.0.2.10:22991` ke `IP_PRIVAT_VM:18443`. Ganti alamat dan port dengan yang tertera di panel. Tanpa port, nilai awalnya `18443`. Kolom `Browser` hanya menampilkan konfigurasi yang diharapkan. Periksa dari laptop dengan sertifikat terverifikasi. Jika koneksi TCP gagal, cek pemetaan dan firewall. Jika HTTP 403, periksa IP sumber dan URL termasuk port.

Sertifikat HTTPS dibuat di VM untuk IP browser dan berlaku 180 hari. Salin **hanya** `~/.local/share/aryanet-preventix-2117/direct.crt` dari VM melalui SSH yang host key-nya sudah diverifikasi. Cocokkan hasil `openssl x509 -in direct.crt -noout -fingerprint -sha256` dengan sidik jari dari `bash deploy/dev2117.sh status` di VM. Di macOS, setelah cocok, impor sertifikat ke Keychain login dan izinkan untuk SSL. Jangan abaikan peringatan browser. Buka URL pada baris `Browser` dan periksa halaman masuk. Pemeriksaan otomatis di VM hanya menguji sisi server.

Deploy berikutnya mempertahankan pengaturan akses. Jalankan kembali `direct` jika IP sumber berubah. Sertifikat diperbarui saat IP browser berubah atau saat deploy dengan sisa masa berlaku di bawah satu hari. Verifikasi ulang sertifikat pengganti dan hapus kepercayaan pada sertifikat lama. Jalankan `bash deploy/dev2117.sh local` untuk kembali ke loopback saja. Tutup juga aturan penerusan terpisah pada gateway jika ada.

### Akun dan pembaruan demo

Login acak untuk enam akun disimpan di `~/.local/share/aryanet-preventix-2117/accounts.txt` dengan akses khusus pemilik. Baca hanya di terminal privat. Owner memakai `owner.txt` terpisah dan akses baca saja. Akun lama `checker@demo.test` dinonaktifkan pada pembaruan. Pemeriksaan kedua dilakukan petugas Finance lain dengan akun pribadi. Di demo, Admin dapat membuat akun Finance lewat User accounts dan memberi izin payroll jika petugas juga harus memeriksa slip atau mengimpor absensi. Jangan kirim file itu bersama log. Data dibuat satu kali dari 96 pelanggan sintetis. Tagihan contoh mengikuti tanggal inisialisasi tanpa siklus otomatis berikutnya.

Saat upgrade, skrip menyiapkan paket lebih dulu, menghentikan hanya Preventix, dan menjalankan versi baru dengan salinan database. Jika pemeriksaan awal gagal, skrip mencoba menjalankan kembali versi lama beserta datanya. `active.env` menunjuk direktori aplikasi dan data aktif. Salinan lama tetap di VM untuk pemulihan. Pantau ruang disk secara berkala. Backup tersebut berada pada VM yang sama.

Untuk memperbarui paket, gunakan checkout bersih pada mesin build dengan Node 24 dan GNU tar. Jalankan `npm ci && npm test && npm run build && node deploy/package-dev2117.mjs /tmp/dev2117.tgz`. Uji hasil ekstraksi dengan kode server tanpa node_modules dari checkout. Simpan hasil sebagai `deploy/dev2117.tgz` pada branch `build/dev2117` dengan input build yang sama, pertahankan histori branch, lalu catat SHA commit paket dan checksum yang dicetak, dipisahkan satu spasi, di `deploy/dev2117.bundle` pada branch aplikasi. Jangan sertakan data, kata sandi, atau file konfigurasi VM.

## Hak akses dan skenario uji

Antarmuka menggunakan bahasa Inggris dengan mata uang rupiah dan zona waktu Asia/Jakarta. Label Technician tetap menggunakan nilai internal `Teknisi`. Nilai status API, data pengguna dan riwayat lama tidak diterjemahkan di database.

Server memilih data dan memeriksa setiap tindakan sesuai akun. Admin awal digunakan untuk menyiapkan akun uji lain. Gunakan satu identitas per orang dan dua petugas Finance yang berbeda.

| Peran | Akses uji |
|---|---|
| Owner | Baca seluruh area termasuk Sales, Finance, payroll, absensi, NOCC, tiket, Chat dan monitoring. Hanya Owner dapat melihat KPI. Tidak dapat mengubah data operasional. |
| Admin | Tinjau kelayakan pemasangan, buat tiket layanan, balas Chat, buat akun, tautkan Customer, cabut sesi, nonaktifkan akun, kelola katalog paket dan baca riwayat aktivitas. Untuk penautan, Admin melihat ID, nama dan area pelanggan. |
| Sales | Lihat pelanggan dan komisi sendiri. Pengajuan memerlukan pemeriksaan cakupan oleh Admin. Pengajuan yang ditolak tetap dihitung. Pantau tagihan terlambat dari pelanggan sendiri. |
| External sales | Ajukan pemasangan dan bagikan tautan referral. Akses dibatasi pada pengajuan dan fee sendiri. |
| Finance | Kelola pelanggan, tarif, tagihan, kas, tindak lanjut, komisi dan draf keuangan. Pemeriksa harus memakai ID berbeda dari pencatat. Hak payroll diperlukan untuk mengelola slip gaji dan impor absensi. |
| NOCC | Kelola tiket, Chat, sampel, laporan dan draf teknis di satu area. Router hanya tersedia jika site ditetapkan. Pilih teknisi aktif untuk penugasan. |
| Teknisi | Buka tugas aktif yang ditugaskan kepadanya dan kirim laporan. Grafik pelanggan mengikuti tugas aktif. Grafik router mengikuti area tugas dengan satu site NOCC yang jelas. Akses ke tiket berakhir saat ditutup atau dialihkan. |
| Customer | Lihat layanan, tagihan dan status tiket dari satu ID pelanggan yang ditautkan. Buat laporan gangguan dan gunakan Chat per tiket hingga 90 hari setelah penutupan. Tiket tertutup hanya dapat dibaca. Hanya untuk akun uji internal. |

1. Masuk sebagai Admin. Di **User accounts**, buat Sales, dua Finance, Teknisi dan NOCC dengan area `Area Uji`. Di **Plan catalog**, tambahkan paket atau gunakan salah satu dari empat paket demo. Ganti akun dengan tombol **Sign out**.
2. Sales mendaftarkan pemasangan di `Area Uji`. Admin meninjau jangkauan dan menyetujui jadwal pemasangan melalui **Coverage review**. Pastikan teknisi tanpa tugas belum melihat pelanggan.
3. NOCC membuka PSB di **Service tickets** dan memilih teknisi. Nama area dan site harus cocok persis. Teknisi melaporkan tindakan dengan status **Awaiting review**. NOCC meninjau laporan dan menyelesaikan tiket. Periksa satu aktivasi, satu tagihan awal dan satu laporan.
4. Finance mencatat pembayaran penuh dengan bukti unik. Pastikan akun yang sama tidak bisa menandai transaksi cocok. Finance kedua membandingkan bukti di **Cash flow** dan memilih **Mark as reconciled**. Periksa bahwa pencairan komisi baru terbuka setelah itu. Cocokkan kas bersih dengan penerimaan dikurangi komisi.
5. Admin memeriksa identitas dan ID layanan sebelum menautkan akun Customer uji. Masuk sebagai Customer, cek tagihan dan pilih **My tickets** untuk melaporkan gangguan. Pastikan tidak terlihat kontak pelanggan lain, catatan internal atau kendali kas.
6. Cabut sesi dari akun Admin dan periksa bahwa akun terkait harus masuk ulang. Jalankan `npm test` untuk pemeriksaan otomatis termasuk batas area, pengalihan tugas, pembayaran ganda, MFA, migrasi dan pratinjau.

## Aturan sementara untuk ditinjau AryaNet

| Bagian | Perilaku saat ini |
|---|---|
| Billing | Satu paket per pelanggan dan satu invoice per bulan, rupiah bulat, tarif penuh sejak aktivasi. Jatuh tempo mengikuti tanggal pelanggan, dibatasi akhir bulan dan paling awal tanggal aktivasi. |
| Jadwal | Zona Asia/Jakarta. Dalam demo lokal dan UAT persisten, proses memeriksa pergantian hari setiap menit serta saat startup. Hanya bulan berjalan diterbitkan otomatis. Jika server mati sebulan penuh, riwayat yang terlewat perlu direkonsiliasi. |
| Penagihan | Draf awal saat terbit, pengingat H−3, H, H+3 untuk tagihan terbuka pelanggan aktif. Janji bayar mengganti tanggal acuan pengingat. Carryover adalah label tindak lanjut pada tagihan asal. |
| Keuangan | Pembayaran manual penuh dengan bukti yang diperiksa petugas. Koreksi penuh melalui entri pembalik memerlukan persetujuan Finance lain. Belum ada cicilan, retur parsial, pajak otomatis atau prorata. Jangan masukkan pembayaran invoice lewat kas umum. Rekonsiliasi masih berupa pemeriksaan manual. |
| Spreadsheet | Kolom awal CSV kas mengikuti NAME, VIA, ACCOUNT HOLDER OR CASHIER, DATE, AMOUNT, AREA. Sesuaikan pemetaan yang memakai header lama A/N. Urutan kolom tetap sama. Pengeluaran bernilai negatif. Penyesuaian historis dan rumus khusus belum dimigrasikan. Impor kas memakai CSV dengan REFERENCE dan CATEGORY. Sinkronisasi satu arah opsional dijelaskan di OPERATIONS.md. |
| Fee bulanan | Rp25.000 untuk setiap bulan tagihan yang lunas dari bulan pertama setelah aktivasi sampai bulan ke-12. Lihat OPERATIONS.md untuk ketentuan akuisisi dan pembayaran terlambat. |
| Komisi lama | Nilai tetap, sekali per pelanggan, setelah pelunasan pertama. Default nol. Finance menetapkan nominal dan sales sebelum pelunasan pertama. Pencairan memerlukan rekonsiliasi penerimaan dengan ID pemeriksa. |
| Tiket | Satu tiket terbuka per jenis per pelanggan. PSB dari registrasi, GGN dari operator atau observasi, MTC untuk pemeliharaan. Status akhir perlu konfirmasi manusia. |
| Notifikasi | Draf tersimpan di database dan bisa disalin. Draf teknis membatasi data pelanggan. Belum ada permintaan kirim ke BalesOtomatis atau WhatsApp. |

## Menjalankan data persisten untuk pengujian internal

**Default persisten adalah `PREVENTIX_MODE=preview`.** Pratinjau memblokir perubahan data bisnis, pembuatan akun berikutnya, input kolektor dan penjadwal tagihan. Inisialisasi database, migrasi, pembuatan Admin pertama, login, logout, audit autentikasi dan pencatatan OTP tetap menulis ke disk. Zabbix tetap bisa membaca jika dikonfigurasi. Kosongkan konfigurasi integrasi untuk uji lokal terisolasi.

Untuk menjalankan skenario di atas pada database sintetis persisten, aktifkan `PREVENTIX_MODE=uat` secara eksplisit saat memulai aplikasi. Pilihan ini juga menyalakan siklus tagihan bulan ini. Kembali ke `preview` dengan memulai ulang. Semua sesi dicabut setiap restart. `npm run demo` tetap memakai database sementara terpisah.

Backend Express menggunakan SQLite dengan WAL. Jalankan satu instans dengan disk lokal persisten. Untuk uji lokal setelah build, isi akun admin pertama melalui variabel lingkungan. Contoh Bash berikut membaca kata sandi tanpa menampilkannya di layar.

```bash
read -r -p 'Email admin awal » ' ADMIN_EMAIL
read -r -s -p 'Kata sandi minimal 12 karakter » ' ADMIN_PASSWORD
echo
ADMIN_EMAIL="$ADMIN_EMAIL" ADMIN_PASSWORD="$ADMIN_PASSWORD" npm start
unset ADMIN_EMAIL ADMIN_PASSWORD
```

Pada startup berikutnya cukup jalankan `npm start`. Database berada di `data/preventix.sqlite`. Untuk opsi Docker Compose, salin `.env.example` ke `.env`, isi kredensial bootstrap, lalu jalankan `docker compose up -d --build`. Alamat lokal Compose adalah [127.0.0.1 port 18092](http://127.0.0.1:18092). Datanya berada di volume `preventix-data`, terpisah dari instalasi Node lokal. Hapus nilai bootstrap dari lingkungan setelah inisialisasi dan buat ulang container tanpa menghapus volume. Hindari `docker compose down -v` bila data dibutuhkan.

### Login staf dan akses bersama

Batasi HTTP ke loopback. Untuk uji bersama, gunakan reverse proxy HTTPS di jaringan internal terbatas, pertahankan port Compose di loopback, set `LOCAL_HTTP=0` dan sediakan `STAFF_TOTP_FILE`. Periksa cookie Secure dan pembatasan percobaan login di proxy. Jangan buka portal ini ke internet. Jangan meneruskan port HTTP lokal secara langsung.

Operator menyiapkan satu kunci acak unik 20 byte per akun staf melalui pengelola rahasia, termasuk Admin awal. Masukkan ke aplikasi autentikator melalui kanal privat sebagai TOTP SHA-1 enam digit dengan interval 30 detik. Sinkronkan jam server dan perangkat. Bentuk berkas JSON berikut menggunakan teks pengganti yang sengaja tidak valid.

```json
[{"email":"admin@example.test","secret":"<32 karakter Base32 dari A-Z dan 2-7>"}]
```

Simpan berkas di luar repositori pada path absolut dengan izin 0400 atau 0600. Pemilik harus dapat dibaca proses Node (UID 1000 pada image ini). Jangan masukkan isi rahasia ke Git, log, atau variabel Vite. Untuk Node langsung arahkan `STAFF_TOTP_FILE` ke berkas itu. Untuk Compose, isi `PREVENTIX_MFA_SOURCE` dengan path absolut di host dan gunakan kedua berkas saat membuat ulang container.

```sh
docker compose -f compose.yaml -f compose.mfa.yaml up -d --build
```

Saat menambah atau merotasi kunci, perbarui berkas dan buat ulang container dengan opsi `--force-recreate` sebelum menambahkan akun staf. Verifikasi setidaknya satu Admin aktif memiliki kunci. Staf tanpa kunci yang cocok tidak dapat masuk saat MFA aktif. Customer uji memakai kata sandi saja. Aktivasi dan pemulihan akun pelanggan mandiri belum tersedia.

### Upgrade dan pemulihan

Hentikan aplikasi secara tertib dan salin seluruh direktori data termasuk file pendamping SQLite ke penyimpanan terbatas. Validasi pemulihan salinan pada host terisolasi sebelum upgrade. Startup pertama memigrasikan tabel akun versi lama dan mempertahankan ID. Siapkan akun NOCC sesuai area, katalog aktif dan dua akun Finance. Transaksi lama tanpa ID pencatat tetap terkunci untuk rekonsiliasi. Tanggal rekonsiliasi lama tanpa ID pemeriksa juga tidak dapat membuka pencairan komisi. Jangan menebak identitas dari nama petugas.

Cocokkan jumlah pelanggan, tagihan, pembayaran, komisi dan saldo kas per periode. Jika ada selisih, hentikan pengujian dan pulihkan salinan lengkap ke lokasi terpisah dengan versi aplikasi sebelumnya. Jangan jalankan versi lama atas database yang sudah dimigrasikan.

**Transisi Beatcom belum aktif.** Jangan mendaftarkan pelanggan lama sebagai pelanggan aktif baru. Alur tersebut menerbitkan tagihan awal dan tidak mengenali pembayaran di Beatcom. Gunakan Beatcom sebagai acuan sampai impor riwayat dan pencocokan satu siklus selesai.

## Integrasi opsional

**Pembayaran.** Simulator lokal tersedia di demo. Jika ingin menguji [Snap Sandbox](https://docs.midtrans.com/docs/snap-snap-integration-guide), set `MIDTRANS_SANDBOX_KEY` di lingkungan proses `npm run demo` dengan server key merchant uji. Jangan masukkan key ke frontend. Buat tautan sandbox di detail invoice. Server mengecek status saat diminta dan setiap menit untuk pesanan terbuka. ID pesanan, IDR, nominal, status transaksi dan hasil pemeriksaan fraud divalidasi sebelum posting. Redirect browser tidak menetapkan pelunasan. Dukungan produksi, webhook, pemulihan transaksi setelah restart, dan rekonsiliasi settlement gateway belum diaktifkan.

**Monitoring multi-POP.** [Panduan inventaris dan validasi UAT](OPERATIONS.md#multi-site-monitoring) mencakup server, VM, router, switch, OLT, port PON dan ONU.

**Lab Zabbix.** [Panduan engine privat dan pemeriksaan item](OPERATIONS.md#private-zabbix-engine-lab) tersedia untuk uji terpisah tanpa akses router. Jalankan `bash deploy/zabbix.sh check` untuk memeriksa kapasitas. Demo 2117 tetap terisolasi.

**Router.** Pada server persisten, tiga variabel opsional mengaktifkan konektor baca [Zabbix item.get](https://www.zabbix.com/documentation/current/en/manual/api/reference/item/get). Gunakan URL HTTPS ke `api_jsonrpc.php` pada `ZABBIX_URL`, token baca terbatas di `ZABBIX_TOKEN`, dan `ZABBIX_ROUTERS` berupa JSON. Contoh di bawah memakai ID ilustratif. Pilih uptime perangkat dalam detik dan **laju** RX/TX dalam bit per detik untuk antarmuka yang disepakati, bukan counter oktet kumulatif.

```json
[{"name":"Gateway 01","site":"North POP","uptime":"101","rx":"102","tx":"103"}]
```

Konektor membaca hanya ID tersebut setiap 60 detik. Gunakan waktu terlama dari tiga item untuk menilai kesegaran. Data lebih dari 5 menit ditandai kedaluwarsa. Nilai yang hilang atau tidak didukung tidak diperlakukan sebagai nol.

**Pelanggan.** Form sampel dapat dipakai langsung untuk pengujian. Untuk menerima data dari kolektor tepercaya di UAT, set `MONITOR_TOKEN` acak minimal 32 karakter di server persisten. Kirim `POST /api/monitor` dengan `Authorization: Bearer <token>`, `X-Preventix: 1` dan `Content-Type: application/json`. Contoh kontrak ini memerlukan ID pelanggan terdaftar dan timestamp sampel aktual.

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

## Expanded UAT workflows

See [the operations walkthrough](OPERATIONS.md) for the 2117 Owner account, Sales review, monthly fees, payroll permissions, field work, OTP and acceptance checks.
