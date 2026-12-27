# Menjalankan chaincode pada test network Fabric di GitHub Codespaces

Seluruh langkah dikerjakan di browser. Tidak perlu memasang apa pun di laptop.

**Status:** sudah dijalankan pada 26 Desember 2026 di GitHub Codespaces dengan hasil 20 lulus, 0 gagal (`hasil-uji/uji-20261226T165321Z.txt`).

## 1. Sebelum mulai

- Akun GitHub. Kuota gratis Codespaces akun pribadi adalah 120 *core-hour* per bulan, setara 60 jam pada mesin 2 core. Periksa angka terbaru di halaman *Billing* akunmu.
- Akses ke repositori ini. Bila repositorinya privat dan bukan milikmu, minta pemiliknya menambahkan akunmu sebagai *collaborator*, lalu terima undangannya.
- Jangan meminjam atau membagikan kata sandi. Setiap orang memakai akunnya sendiri.

## 2. Membuat codespace

1. Buka halaman repositori di github.com.
2. Klik **Code**, tab **Codespaces**, lalu **Create codespace on main**. Pakai mesin 2 core.
3. Tunggu sampai editor dan terminal muncul.

## 3. Memasang jaringan dan chaincode

Di terminal codespace:

```bash
bash deploy/pasang-test-network.sh
```

Skrip ini mengunduh Fabric 2.5.17 dan Fabric CA 1.5.17 ke `~/fabric-lpg`, menyalakan `test-network` (Org1, Org2, satu orderer, Fabric CA) dengan channel `mychannel`, lalu memasang chaincode `lpg`. Pemasangan pertama memakan waktu beberapa menit.

Berhasil bila baris terakhirnya: `Selesai: chaincode 'lpg' terpasang di channel 'mychannel'.`

## 4. Menjalankan transaksi uji

```bash
bash deploy/uji-transaksi.sh
```

Skrip ini mendaftarkan empat identitas, lalu menjalankan:

| Bagian | Isi |
|---|---|
| N1–N9 | Jalur normal dari pendaftaran pangkalan sampai penjualan ke penerima |
| T1–T4 | Transaksi yang harus ditolak: pemanggil tidak berhak, kuota pangkalan, status asal salah, kuota penerima |
| Pemeriksaan keadaan | Status DO, stok, dan kuota, termasuk tidak berubah sesudah penolakan |
| Q1–Q2 | Riwayat DO dan laporan bulanan |

Berhasil bila ringkasan terakhir menunjukkan `0 gagal`. Seluruh keluaran tersimpan di `hasil-uji/`.

Skenario memakai ID tetap. Untuk mengulang, jalankan lagi langkah 3 lalu langkah 4.

## 5. Bukti yang perlu disimpan

1. Tangkapan layar baris akhir langkah 3.
2. Tangkapan layar `Committed chaincode definition` di awal langkah 4.
3. Tangkapan layar jalur normal (N1–N9) dan penolakan (T1–T4).
4. Tangkapan layar riwayat DO (Q1) dan ringkasan.
5. Berkas `hasil-uji/uji-....txt`: klik kanan di panel berkas, pilih **Download**.

## 6. Sesudah selesai

- Hentikan codespace agar kuota tidak terpakai: github.com/codespaces, menu **…**, **Stop codespace**.
- Bila bukti sudah diunduh dan codespace tidak diperlukan lagi, pilih **Delete**. Berkas di dalamnya yang belum diunduh atau di-push akan hilang.

## 7. Bila gagal

| Gejala | Yang dilakukan |
|---|---|
| `Alat 'jq' belum ada` | `sudo apt-get update && sudo apt-get install -y jq`, lalu ulangi |
| `Docker belum berjalan` | Tunggu satu menit, atau buat ulang codespace dengan konfigurasi bawaan |
| Pemasangan chaincode gagal | Salin 30 baris terakhir keluaran, lalu cek `docker ps -a` |
| `Chaincode belum ter-commit` | Ulangi langkah 3 |

Simpan pesan galat apa adanya. Kendala yang tidak teratasi ditulis di laporan.

## 8. Perbedaan dengan rancangan laporan

| Hal | Rancangan | Test network |
|---|---|---|
| Organisasi | SPBE, Agen, Pangkalan, Disperindag | `Org1MSP` (Disperindag, SPBE) dan `Org2MSP` (Agen, Pangkalan) |
| Peran pemanggil | Dari MSP ID | Dari atribut sertifikat `lpg.peran`, dibatasi per organisasi |
| Endorsement | `OutOf(2, ...)` atas empat organisasi | Kebijakan bawaan: mayoritas, yaitu kedua organisasi |
| Nama channel | `lpgchannel` | `mychannel` |

Pada test network, admin CA tiap organisasi dapat menerbitkan atribut peran sendiri dalam batas organisasinya, dan dua peran dalam satu organisasi tidak terpisah oleh MSP. Jaringan ini hanya untuk percobaan.

## 9. Sumber

`network.sh`, `install-fabric.sh`, dan susunan sertifikat berasal dari [fabric-samples](https://github.com/hyperledger/fabric-samples) dan [Hyperledger Fabric](https://github.com/hyperledger/fabric) (Apache-2.0). Sintaks atribut mengikuti [Fabric CA User's Guide](https://hyperledger-fabric-ca.readthedocs.io/en/latest/users-guide.html).
