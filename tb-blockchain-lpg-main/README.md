# Chaincode distribusi LPG 3 kg bersubsidi

Tugas Besar BCK4KBB3 Sistem Logistik Berbasis Blockchain. Chaincode Hyperledger Fabric (JavaScript, `fabric-contract-api`) untuk aliran SPBE → Agen → Pangkalan, diawasi Disperindag. Rancangan lengkap ada di laporan tugas besar (Bab 3 dan 4, Lampiran A dan B).

## Status

Chaincode diuji di dua tempat:

- **Ledger tiruan lokal** (`sim/mockLedger.js`): uji unit, 20 skenario, dan halaman demo. Dosen mengizinkan penjelasan kode di localhost untuk sementara.
- **Test network `fabric-samples`** di GitHub Codespaces (26 Desember 2026): 20 pemeriksaan lulus, 0 gagal, lihat `hasil-uji/`. Skrip ada di `deploy/`, langkahnya di [PANDUAN_TEST_NETWORK.md](PANDUAN_TEST_NETWORK.md). Jaringan ini memakai dua organisasi, bukan empat seperti rancangan.

Seluruh 16 fungsi pada Tabel 4.2 laporan dan 14 transisi (T1–T14) sudah dibuat. Event mengikuti Tabel 4.4; T13 dan T14 tidak memancarkan event sesuai laporan.

| Kelompok | Fungsi |
|---|---|
| Disperindag | `DaftarkanPangkalan`, `DaftarkanPenerima`, `UbahStatusPangkalan`, `SelesaikanSelisih` |
| Agen | `AjukanPesananIsi`, `TerimaDiAgen`, `KirimTabung`, `BatalkanDO` |
| SPBE | `TerbitkanDO`, `CatatHasilIsi`, `BatalkanDO` (status DITERBITKAN) |
| Pangkalan | `TerimaDiPangkalan`, `JualKePenerima` |
| Query (semua organisasi) | `BacaAset`, `RiwayatAset`, `DaftarDOPerStatus`, `LaporanBulanan` |

## Menjalankan

Syarat: Node.js 18 atau lebih baru.

```powershell
npm install
npm test
npm run skenario
npm run demo
```

- `npm test`: 54 uji lulus. Mencakup jalur normal, skenario penolakan U12–U20 (Lampiran C), semua fungsi lanjutan, konsistensi kuota antarbulan, dan peran pada test network.
- `npm run skenario`: menjalankan 20 skenario Lampiran C dan mencetak hasil aktualnya.
- `npm run demo`: skenario berurutan yang mencetak tiap transaksi (pemanggil, fungsi, diterima atau ditolak, event, status sebelum dan sesudah) lalu riwayat aset.

Halaman web demo (tanpa dependensi tambahan, hanya mendengarkan `127.0.0.1`):

```powershell
npm run web
```

Buka `http://localhost:3000`. Pilih organisasi pemanggil dan fungsi (pemanggil lazim terisi otomatis, boleh diganti untuk mencoba penolakan), tekan Jalankan. Panel kanan menampilkan pangkalan (kuota dan stok), DO beserta alur statusnya, penerima, dan jejak transaksi; klik sebuah DO untuk melihat riwayatnya. Tombol "Isi data awal" mendaftarkan PGK001 dan PNR001, dan kolom waktu simulasi dapat diubah untuk mencoba pergantian bulan. Data hanya di memori dan hilang saat server dihentikan.

Memanggil fungsi satu per satu lewat terminal (state disimpan di `sim/state.json`):

```powershell
node sim/cli.js reset
node sim/cli.js invoke --as DisperindagMSP DaftarkanPangkalan PGK001 "Pangkalan Maju" AGN01 500
node sim/cli.js invoke --as AgenMSP --id AGN01 AjukanPesananIsi DO001 PGK001 50
node sim/cli.js invoke --as SPBEMSP TerbitkanDO DO001
node sim/cli.js query  --as AgenMSP --id AGN01 BacaAset DO#DO001
node sim/cli.js riwayat
```

`--id` mengisi atribut identitas (`agenId` untuk AgenMSP, `pangkalanId` untuk PangkalanMSP) yang dipakai aturan BR-01 agar agen dan pangkalan hanya bertindak atas aset miliknya.

## Struktur

```
chaincode/lib/lpgContract.js   kontrak: fungsi, aturan bisnis, event
chaincode/lib/transitions.js   tabel transisi T1-T14 (Lampiran B) sebagai data
chaincode/lib/errors.js        kode penolakan
sim/mockLedger.js              ledger tiruan (getState, putState, getHistoryForKey, setEvent, stempel waktu, identitas)
sim/cli.js                     demo dan CLI localhost
sim/server.js, sim/web/        server dan halaman web demo localhost
sim/skenario.js                20 skenario Lampiran C
test/lpg.test.js               uji unit jalur inti (mocha)
test/lanjutan.test.js          uji unit fungsi lanjutan (mocha)
test/jaringan.test.js          uji unit peran pada Org1MSP dan Org2MSP (mocha)
deploy/                        skrip pemasangan dan uji transaksi pada test network
PANDUAN_TEST_NETWORK.md        langkah menjalankan di GitHub Codespaces
```

## Keterkaitan dengan laporan

| Aturan | Kode penolakan | Di kode |
|---|---|---|
| BR-01 pemanggil berhak | `AKSES_DITOLAK` | `_wajibPeran`, `_pemanggilAdalah` |
| BR-02 transisi sah | `TRANSISI_TIDAK_SAH` | `pastikanBolehDari`, `ambilTransisi` |
| BR-03 kuota pangkalan | `KUOTA_TERLAMPAUI` | `_cekKuota` |
| BR-04 pangkalan dibekukan | `PANGKALAN_DIBEKUKAN` | `_pangkalanAktif` |
| BR-05 konsistensi jumlah | `JUMLAH_TIDAK_SAH` | tiap fungsi |
| BR-06 uji kebocoran | `GAGAL_UJI_BOCOR` | `CatatHasilIsi` |
| BR-07 kuota dan kepemilikan penerima | `KUOTA_PENERIMA_TERLAMPAUI`, `PENERIMA_TIDAK_SESUAI` | `JualKePenerima` |
| BR-08 stok pangkalan | `STOK_KURANG` | `JualKePenerima` |
| BR-09 input valid dan ID unik | `INPUT_TIDAK_VALID`, `DUPLIKAT` | `_id`, `_bilanganPositif`, `_ada` |
| BR-10 pembatalan hanya DIAJUKAN atau DITERBITKAN, kuota kembali | `TRANSISI_TIDAK_SAH` | `BatalkanDO`, `_sesuaikanKuota` |


## Peta organisasi

`ROLE_BY_MSP` di `chaincode/lib/lpgContract.js` memetakan MSP ID ke peran (SPBEMSP, AgenMSP, PangkalanMSP, DisperindagMSP). Bila dipasang ke jaringan dengan nama MSP lain, ubah peta ini.

Test network `fabric-samples` hanya punya `Org1MSP` dan `Org2MSP`. Khusus dua MSP itu, peran dibaca dari atribut sertifikat `lpg.peran` dan dibatasi per organisasi (`PERAN_TEST_NETWORK`): `Org1MSP` untuk SPBE dan Disperindag, `Org2MSP` untuk Agen dan Pangkalan.

## Batasan simulator

Simulator meniru perilaku yang dipakai kontrak: pembacaan tidak melihat penulisan dalam transaksi yang sama, galat membuang seluruh penulisan, satu event per transaksi, stempel waktu dari transaksi. Simulator tidak meniru endorsement policy, orderer, MVCC, CouchDB, dan multi-peer. Karena itu endorsement `OutOf(2, ...)` pada Subbab 3.6 laporan masih berupa desain dan belum teruji.

Keputusan rancangan tambahan (juga di Subbab 4.5 laporan):
- Reservasi kuota dicatat pada bulan DO diterbitkan. Bila bulan berganti, kuota pangkalan dihitung dari nol dan reservasi bulan lama hangus, sehingga realisasi atau pembatalan DO lama tidak mengubah kuota bulan baru (`_sesuaikanKuota`).
- T9: setelah selisih di agen diselesaikan, DO kembali ke DITERIMA_AGEN dengan jumlah yang benar-benar diterima agen; `KirimTabung` hanya boleh sebanyak itu. Kuota yang direservasi tetap sebesar jumlah DO sampai pangkalan menerima.
- `DaftarDOPerStatus` dan `LaporanBulanan` memindai rentang kunci (`getStateByRange`) dan menyaring di kode, bukan rich query CouchDB. Cukup untuk skala tugas; untuk data besar perlu indeks CouchDB.
- `LaporanBulanan` menghitung DO pada bulan pengajuannya dan penjualan pada bulan transaksinya; kuota terpakai hanya diisi untuk periode yang sedang berjalan.
- Kategori penerima: `RUMAH_TANGGA` atau `USAHA_MIKRO`.

## Rujukan dan penggunaan AI

- Pola kerangka chaincode: `hyperledger/fabric-samples` (`asset-transfer-basic`, `asset-transfer-events`, `asset-transfer-ledger-queries`, `asset-transfer-abac`), lisensi Apache-2.0. Logika bisnis LPG ditulis untuk tugas ini.
- Data dan aturan kuota: Inrianto dkk. (2025) dan Nugroho dkk. (2025), lihat Daftar Pustaka laporan.
- Penggunaan AI: kode chaincode, simulator, halaman demo, uji unit, skenario uji, skrip pemasangan, dan panduan test network ditulis dengan bantuan Claude (Anthropic) melalui Claude Code. Rinciannya ada di Lampiran D laporan.
