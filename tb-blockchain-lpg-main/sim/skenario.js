#!/usr/bin/env node
'use strict';

// Skenario uji untuk Lampiran C laporan. Tiap skenario berjalan di ledger baru:
// langkah "siapkan" dijalankan tanpa dicatat, lalu satu panggilan "uji" dicatat
// beserta hasil aktualnya dan dibandingkan dengan hasil yang diharapkan.
//   node sim/skenario.js          tabel teks
//   node sim/skenario.js --json   keluaran JSON (dipakai untuk menyusun laporan)

const { LpgContract } = require('../chaincode');
const { MockLedger, PEMANGGIL: P } = require('./mockLedger');

const AGEN = P.agen('AGN01');
const PGK = P.pangkalan('PGK001');

const S = {
    pangkalan: (kuota = '500') => [P.disperindag, 'DaftarkanPangkalan', 'PGK001', 'Pangkalan Maju', 'AGN01', kuota],
    penerima: (kuota = '3') => [P.disperindag, 'DaftarkanPenerima', 'PNR001', 'PGK001', 'RUMAH_TANGGA', kuota],
    ajukan: (id = 'DO001', j = '100') => [AGEN, 'AjukanPesananIsi', id, 'PGK001', j],
    terbit: (id = 'DO001') => [P.spbe, 'TerbitkanDO', id],
    isi: (id = 'DO001', j = '100') => [P.spbe, 'CatatHasilIsi', id, j, 'true'],
    agen: (id = 'DO001', j = '100') => [AGEN, 'TerimaDiAgen', id, j],
    kirim: (id = 'DO001', j = '100') => [AGEN, 'KirimTabung', id, 'SOPIR01', j],
    terima: (id = 'DO001', j = '100') => [PGK, 'TerimaDiPangkalan', id, j]
};
const sampaiTerbit = [S.pangkalan(), S.ajukan(), S.terbit()];
const sampaiKirim = [...sampaiTerbit, S.isi(), S.agen(), S.kirim()];
const sampaiDiterima = [...sampaiKirim, S.terima()];

// jenis: Normal | Pemanggil tidak berhak | Transisi tidak sah | Aturan bisnis | Input tidak valid
const SKENARIO = [
    { id: 'U01', nama: 'Disperindag mendaftarkan pangkalan', jenis: 'Normal', siapkan: [], uji: S.pangkalan(),
      diharapkan: 'Diterima; pangkalan AKTIF, kuota bulanan 500',
      cek: (L) => L.ambil('PGK#PGK001').status === 'AKTIF' && L.ambil('PGK#PGK001').kuotaBulanan === 500 },
    { id: 'U02', nama: 'Agen mengajukan pesanan isi 100 tabung', jenis: 'Normal', siapkan: [S.pangkalan()], uji: S.ajukan(),
      diharapkan: 'Diterima; DO DIAJUKAN; event PesananDiajukan',
      cek: (L, r) => L.ambil('DO#DO001').status === 'DIAJUKAN' && r.event.nama === 'PesananDiajukan' },
    { id: 'U03', nama: 'SPBE menerbitkan DO', jenis: 'Normal', siapkan: [S.pangkalan(), S.ajukan()], uji: S.terbit(),
      diharapkan: 'Diterima; DITERBITKAN; kuota terpakai 100; event DOTerbit',
      cek: (L, r) => L.ambil('DO#DO001').status === 'DITERBITKAN' && L.ambil('PGK#PGK001').kuotaTerpakai === 100 && r.event.nama === 'DOTerbit' },
    { id: 'U04', nama: 'SPBE mencatat hasil isi, uji bocor lolos', jenis: 'Normal', siapkan: sampaiTerbit, uji: S.isi(),
      diharapkan: 'Diterima; TERISI; event IsiSelesai',
      cek: (L, r) => L.ambil('DO#DO001').status === 'TERISI' && r.event.nama === 'IsiSelesai' },
    { id: 'U05', nama: 'Agen menerima 100 tabung (sesuai)', jenis: 'Normal', siapkan: [...sampaiTerbit, S.isi()], uji: S.agen(),
      diharapkan: 'Diterima; DITERIMA_AGEN; event TabungDiterimaAgen',
      cek: (L, r) => L.ambil('DO#DO001').status === 'DITERIMA_AGEN' && r.event.nama === 'TabungDiterimaAgen' },
    { id: 'U06', nama: 'Agen mengirim 100 tabung dengan sopir', jenis: 'Normal', siapkan: [...sampaiTerbit, S.isi(), S.agen()], uji: S.kirim(),
      diharapkan: 'Diterima; DIKIRIM; event TabungDikirim',
      cek: (L, r) => L.ambil('DO#DO001').status === 'DIKIRIM' && r.event.nama === 'TabungDikirim' },
    { id: 'U07', nama: 'Pangkalan menerima 100 tabung (sesuai)', jenis: 'Normal', siapkan: sampaiKirim, uji: S.terima(),
      diharapkan: 'Diterima; DITERIMA; stok 100; event TabungDiterima',
      cek: (L, r) => L.ambil('DO#DO001').status === 'DITERIMA' && L.ambil('PGK#PGK001').stokIsi === 100 && r.event.nama === 'TabungDiterima' },
    { id: 'U08', nama: 'Pangkalan menerima hanya 95 dari 100 tabung', jenis: 'Normal', siapkan: sampaiKirim, uji: S.terima('DO001', '95'),
      diharapkan: 'Diterima; SELISIH (titik PANGKALAN); event SelisihTerdeteksi; stok tetap 0',
      cek: (L, r) => L.ambil('DO#DO001').status === 'SELISIH' && L.ambil('DO#DO001').titikSelisih === 'PANGKALAN' && L.ambil('PGK#PGK001').stokIsi === 0 && r.event.nama === 'SelisihTerdeteksi' },
    { id: 'U09', nama: 'Disperindag menyelesaikan selisih di pangkalan', jenis: 'Normal', siapkan: [...sampaiKirim, S.terima('DO001', '95')],
      uji: [P.disperindag, 'SelesaikanSelisih', 'DO001', 'Susut di perjalanan, disetujui'],
      diharapkan: 'Diterima; DITERIMA; stok dan kuota terpakai 95; event SelisihSelesai',
      cek: (L, r) => L.ambil('DO#DO001').status === 'DITERIMA' && L.ambil('PGK#PGK001').stokIsi === 95 && L.ambil('PGK#PGK001').kuotaTerpakai === 95 && r.event.nama === 'SelisihSelesai' },
    { id: 'U10', nama: 'Pangkalan menjual 2 tabung ke penerima', jenis: 'Normal', siapkan: [...sampaiDiterima, S.penerima()],
      uji: [PGK, 'JualKePenerima', 'TRX001', 'PNR001', '2'],
      diharapkan: 'Diterima; stok 98; kuota penerima 2/3; event PenjualanTercatat',
      cek: (L, r) => L.ambil('PGK#PGK001').stokIsi === 98 && L.ambil('PNR#PNR001').kuotaTerpakai === 2 && r.event.nama === 'PenjualanTercatat' },
    { id: 'U11', nama: 'Agen membatalkan DO yang sudah diterbitkan', jenis: 'Normal', siapkan: sampaiTerbit,
      uji: [AGEN, 'BatalkanDO', 'DO001', 'Pesanan ditunda'],
      diharapkan: 'Diterima; DIBATALKAN; kuota terpakai kembali 0; event DOBatal',
      cek: (L, r) => L.ambil('DO#DO001').status === 'DIBATALKAN' && L.ambil('PGK#PGK001').kuotaTerpakai === 0 && r.event.nama === 'DOBatal' },
    { id: 'U12', nama: 'PangkalanMSP memanggil AjukanPesananIsi', jenis: 'Pemanggil tidak berhak', siapkan: [S.pangkalan()],
      uji: [PGK, 'AjukanPesananIsi', 'DO001', 'PGK001', '50'], tolak: 'AKSES_DITOLAK',
      diharapkan: 'Ditolak AKSES_DITOLAK; DO tidak terbentuk',
      cek: (L) => L.ambil('DO#DO001') === null },
    { id: 'U13', nama: 'TerbitkanDO melebihi kuota bulanan', jenis: 'Aturan bisnis',
      siapkan: [S.pangkalan('100'), S.ajukan('DO001', '80'), S.ajukan('DO002', '30'), S.terbit('DO001')],
      uji: S.terbit('DO002'), tolak: 'KUOTA_TERLAMPAUI',
      diharapkan: 'Ditolak KUOTA_TERLAMPAUI; DO002 tetap DIAJUKAN; kuota terpakai tetap 80',
      cek: (L) => L.ambil('DO#DO002').status === 'DIAJUKAN' && L.ambil('PGK#PGK001').kuotaTerpakai === 80 },
    { id: 'U14', nama: 'CatatHasilIsi pada DO berstatus DIAJUKAN', jenis: 'Transisi tidak sah', siapkan: [S.pangkalan(), S.ajukan()],
      uji: S.isi(), tolak: 'TRANSISI_TIDAK_SAH',
      diharapkan: 'Ditolak TRANSISI_TIDAK_SAH; status tetap DIAJUKAN',
      cek: (L) => L.ambil('DO#DO001').status === 'DIAJUKAN' },
    { id: 'U15', nama: 'CatatHasilIsi dengan uji bocor gagal', jenis: 'Aturan bisnis', siapkan: sampaiTerbit,
      uji: [P.spbe, 'CatatHasilIsi', 'DO001', '100', 'false'], tolak: 'GAGAL_UJI_BOCOR',
      diharapkan: 'Ditolak GAGAL_UJI_BOCOR; status tetap DITERBITKAN',
      cek: (L) => L.ambil('DO#DO001').status === 'DITERBITKAN' },
    { id: 'U16', nama: 'KirimTabung 101 padahal diterima agen 100', jenis: 'Input tidak valid', siapkan: [...sampaiTerbit, S.isi(), S.agen()],
      uji: S.kirim('DO001', '101'), tolak: 'JUMLAH_TIDAK_SAH',
      diharapkan: 'Ditolak JUMLAH_TIDAK_SAH; status tetap DITERIMA_AGEN',
      cek: (L) => L.ambil('DO#DO001').status === 'DITERIMA_AGEN' },
    { id: 'U17', nama: 'Pangkalan lain menerima DO bukan miliknya', jenis: 'Pemanggil tidak berhak', siapkan: sampaiKirim,
      uji: [P.pangkalan('PGK999'), 'TerimaDiPangkalan', 'DO001', '100'], tolak: 'AKSES_DITOLAK',
      diharapkan: 'Ditolak AKSES_DITOLAK; status tetap DIKIRIM',
      cek: (L) => L.ambil('DO#DO001').status === 'DIKIRIM' },
    { id: 'U18', nama: 'Penjualan melebihi kuota bulanan penerima', jenis: 'Aturan bisnis',
      siapkan: [...sampaiDiterima, S.penerima(), [PGK, 'JualKePenerima', 'TRX001', 'PNR001', '2']],
      uji: [PGK, 'JualKePenerima', 'TRX002', 'PNR001', '2'], tolak: 'KUOTA_PENERIMA_TERLAMPAUI',
      diharapkan: 'Ditolak KUOTA_PENERIMA_TERLAMPAUI; stok tetap 98',
      cek: (L) => L.ambil('PGK#PGK001').stokIsi === 98 && L.ambil('TRX#TRX002') === null },
    { id: 'U19', nama: 'Pesanan untuk pangkalan yang dibekukan', jenis: 'Aturan bisnis',
      siapkan: [S.pangkalan(), [P.disperindag, 'UbahStatusPangkalan', 'PGK001', 'DIBEKUKAN', 'Pemeriksaan stok']],
      uji: S.ajukan('DO001', '10'), tolak: 'PANGKALAN_DIBEKUKAN',
      diharapkan: 'Ditolak PANGKALAN_DIBEKUKAN; DO tidak terbentuk',
      cek: (L) => L.ambil('DO#DO001') === null },
    { id: 'U20', nama: 'Pesanan dengan jumlah 0', jenis: 'Input tidak valid', siapkan: [S.pangkalan()],
      uji: S.ajukan('DO001', '0'), tolak: 'INPUT_TIDAK_VALID',
      diharapkan: 'Ditolak INPUT_TIDAK_VALID; DO tidak terbentuk',
      cek: (L) => L.ambil('DO#DO001') === null }
];

async function jalankanSemua() {
    const hasil = [];
    for (const s of SKENARIO) {
        const kontrak = new LpgContract();
        const L = new MockLedger();
        for (const [pem, fn, ...args] of s.siapkan) {
            const r = await L.invoke(kontrak, fn, args, pem);
            if (!r.ok) throw new Error(`${s.id}: langkah siapkan ${fn} gagal: ${r.galat}`);
        }
        const [pem, fn, ...args] = s.uji;
        const r = await L.invoke(kontrak, fn, args, pem);
        const sesuaiHasil = s.tolak ? (!r.ok && r.galat.startsWith(s.tolak + ':')) : r.ok;
        const sesuaiState = sesuaiHasil && s.cek(L, r);
        const aktual = r.ok
            ? 'Diterima' + (r.event ? `; event ${r.event.nama}` : '')
            : `Ditolak ${r.galat.split(':')[0]}`;
        hasil.push({
            id: s.id, nama: s.nama, jenis: s.jenis,
            pemanggil: pem.msp + (Object.values(pem.attrs || {}).length ? ` (${Object.values(pem.attrs).join(', ')})` : ''),
            panggilan: `${fn}(${args.join(', ')})`,
            diharapkan: s.diharapkan,
            aktual, pesan: r.ok ? null : r.galat,
            lulus: !!sesuaiState
        });
    }
    return hasil;
}

async function main() {
    const hasil = await jalankanSemua();
    if (process.argv.includes('--json')) {
        console.log(JSON.stringify(hasil, null, 2));
    } else {
        for (const h of hasil) {
            console.log(`${h.id} ${h.lulus ? 'LULUS ' : 'GAGAL '} [${h.jenis}] ${h.nama}`);
            console.log(`     ${h.pemanggil} -> ${h.panggilan}`);
            console.log(`     diharapkan: ${h.diharapkan}`);
            console.log(`     aktual    : ${h.aktual}${h.pesan ? ' (' + h.pesan + ')' : ''}`);
        }
        const lulus = hasil.filter(h => h.lulus).length;
        console.log(`\n${lulus}/${hasil.length} skenario lulus.`);
    }
    process.exitCode = hasil.every(h => h.lulus) ? 0 : 1;
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(2); });
module.exports = { SKENARIO, jalankanSemua };
