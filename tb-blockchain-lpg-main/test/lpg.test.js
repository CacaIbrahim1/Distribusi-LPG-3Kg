'use strict';

const assert = require('assert');
const { LpgContract } = require('../chaincode');
const { TRANSISI } = require('../chaincode/lib/transitions');
const { MockLedger, PEMANGGIL: P } = require('../sim/mockLedger');

const AGEN = P.agen('AGN01');
const PGK1 = P.pangkalan('PGK001');
const PGK_LAIN = P.pangkalan('PGK999');

let kontrak, L;

const jalankan = (pemanggil, fungsi, ...args) => L.invoke(kontrak, fungsi, args, pemanggil);

async function harusOk(pemanggil, fungsi, ...args) {
    const r = await jalankan(pemanggil, fungsi, ...args);
    assert.ok(r.ok, `${fungsi} seharusnya berhasil, galat: ${r.galat}`);
    return r;
}

async function harusDitolak(kode, pemanggil, fungsi, ...args) {
    const r = await jalankan(pemanggil, fungsi, ...args);
    assert.strictEqual(r.ok, false, `${fungsi} seharusnya ditolak`);
    assert.ok(r.galat.startsWith(kode + ':'), `diharapkan ${kode}, didapat: ${r.galat}`);
    return r;
}

// Menyiapkan pangkalan PGK001 (milik AGN01, kuota 100) dan DO001 sampai status tertentu.
async function siapkanPangkalan(kuota = 100) {
    await harusOk(P.disperindag, 'DaftarkanPangkalan', 'PGK001', 'Pangkalan Maju', 'AGN01', String(kuota));
}
async function sampai(status, doId = 'DO001', jumlah = 50) {
    await harusOk(AGEN, 'AjukanPesananIsi', doId, 'PGK001', String(jumlah));
    if (status === 'DIAJUKAN') return;
    await harusOk(P.spbe, 'TerbitkanDO', doId);
    if (status === 'DITERBITKAN') return;
    await harusOk(P.spbe, 'CatatHasilIsi', doId, String(jumlah), 'true');
    if (status === 'TERISI') return;
    await harusOk(AGEN, 'TerimaDiAgen', doId, String(jumlah));
    if (status === 'DITERIMA_AGEN') return;
    await harusOk(AGEN, 'KirimTabung', doId, 'SOPIR01', String(jumlah));
}

beforeEach(() => {
    kontrak = new LpgContract();
    L = new MockLedger();
});

describe('Tabel transisi (Lampiran B)', () => {
    it('memuat T1-T14 dan seluruhnya sudah diimplementasikan', () => {
        assert.strictEqual(TRANSISI.length, 14);
        assert.strictEqual(TRANSISI.filter(t => t.implemented).length, 14);
    });
});

describe('Jalur normal', () => {
    beforeEach(siapkanPangkalan);

    it('N1: DaftarkanPangkalan membuat aset Pangkalan AKTIF', async () => {
        const pgk = L.ambil('PGK#PGK001');
        assert.strictEqual(pgk.status, 'AKTIF');
        assert.strictEqual(pgk.kuotaBulanan, 100);
        assert.strictEqual(pgk.kuotaTerpakai, 0);
    });

    it('N2: AjukanPesananIsi membuat DO berstatus DIAJUKAN dan memancarkan PesananDiajukan', async () => {
        const r = await harusOk(AGEN, 'AjukanPesananIsi', 'DO001', 'PGK001', '50');
        assert.strictEqual(L.ambil('DO#DO001').status, 'DIAJUKAN');
        assert.strictEqual(r.event.nama, 'PesananDiajukan');
        assert.deepStrictEqual(r.event.payload, { doId: 'DO001', pangkalanId: 'PGK001', jumlah: 50 });
    });

    it('N3: TerbitkanDO mengubah status ke DITERBITKAN dan mereservasi kuota', async () => {
        await sampai('DIAJUKAN');
        const r = await harusOk(P.spbe, 'TerbitkanDO', 'DO001');
        assert.strictEqual(L.ambil('DO#DO001').status, 'DITERBITKAN');
        assert.strictEqual(L.ambil('PGK#PGK001').kuotaTerpakai, 50);
        assert.strictEqual(r.event.nama, 'DOTerbit');
    });

    it('N4: jalur penuh sampai DITERIMA menambah stok dan merealisasikan kuota', async () => {
        await sampai('DIKIRIM');
        const r = await harusOk(P.pangkalan('PGK001'), 'TerimaDiPangkalan', 'DO001', '50');
        const dO = L.ambil('DO#DO001');
        assert.strictEqual(dO.status, 'DITERIMA');
        assert.strictEqual(r.event.nama, 'TabungDiterima');
        assert.strictEqual(L.ambil('PGK#PGK001').stokIsi, 50);
        assert.strictEqual(L.ambil('PGK#PGK001').kuotaTerpakai, 50);
        assert.deepStrictEqual(dO.tahap.map(t => t.status),
            ['DIAJUKAN', 'DITERBITKAN', 'TERISI', 'DITERIMA_AGEN', 'DIKIRIM', 'DITERIMA']);
    });

    it('N5: jumlah diterima agen lebih kecil menjadi SELISIH (titik AGEN) dengan event SelisihTerdeteksi', async () => {
        await sampai('TERISI');
        const r = await harusOk(AGEN, 'TerimaDiAgen', 'DO001', '45');
        const dO = L.ambil('DO#DO001');
        assert.strictEqual(dO.status, 'SELISIH');
        assert.strictEqual(dO.titikSelisih, 'AGEN');
        assert.strictEqual(r.event.nama, 'SelisihTerdeteksi');
        assert.strictEqual(r.event.payload.selisih, 5);
    });

    it('N6: jumlah diterima pangkalan lebih kecil menjadi SELISIH (titik PANGKALAN), stok tidak berubah', async () => {
        await sampai('DIKIRIM');
        await harusOk(P.pangkalan('PGK001'), 'TerimaDiPangkalan', 'DO001', '48');
        const dO = L.ambil('DO#DO001');
        assert.strictEqual(dO.status, 'SELISIH');
        assert.strictEqual(dO.titikSelisih, 'PANGKALAN');
        assert.strictEqual(L.ambil('PGK#PGK001').stokIsi, 0);
    });

    it('N7: RiwayatAset memuat satu entri per perubahan, terbaru dulu', async () => {
        await sampai('DITERBITKAN');
        const r = await harusOk(P.disperindag, 'RiwayatAset', 'DO#DO001');
        assert.strictEqual(r.hasil.length, 2);
        assert.strictEqual(r.hasil[0].nilai.status, 'DITERBITKAN');
        assert.strictEqual(r.hasil[1].nilai.status, 'DIAJUKAN');
        assert.ok(r.hasil[0].waktu > r.hasil[1].waktu);
    });

    it('N8: BacaAset dapat dipanggil semua organisasi', async () => {
        await sampai('DIAJUKAN');
        for (const p of [P.spbe, AGEN, PGK1, P.disperindag]) {
            const r = await harusOk(p, 'BacaAset', 'DO#DO001');
            assert.strictEqual(r.hasil.doId, 'DO001');
        }
    });

    it('N9: stempel waktu aset mengikuti stempel waktu transaksi, bukan jam lokal', async () => {
        L.atur('2026-03-10T01:02:03.000Z');
        await sampai('DIAJUKAN');
        assert.strictEqual(L.ambil('DO#DO001').tahap[0].waktu, '2026-03-10T01:02:03.000Z');
    });

    it('N10: pergantian bulan mengatur ulang kuota terpakai', async () => {
        await sampai('DITERBITKAN', 'DO001', 100);                  // kuota Januari habis
        L.atur('2026-02-02T08:00:00.000Z');
        await harusOk(AGEN, 'AjukanPesananIsi', 'DO002', 'PGK001', '100');   // Februari: kuota baru
        await harusOk(P.spbe, 'TerbitkanDO', 'DO002');
        const pgk = L.ambil('PGK#PGK001');
        assert.strictEqual(pgk.periode, '2026-02');
        assert.strictEqual(pgk.kuotaTerpakai, 100);
    });
});

describe('Penolakan (skenario U12-U20, Lampiran C laporan)', () => {
    beforeEach(siapkanPangkalan);

    it('U12: PangkalanMSP memanggil AjukanPesananIsi ditolak (BR-01)', async () => {
        await harusDitolak('AKSES_DITOLAK', PGK1, 'AjukanPesananIsi', 'DO001', 'PGK001', '50');
        assert.strictEqual(L.ambil('DO#DO001'), null);
    });

    it('U13: TerbitkanDO melebihi kuota bulanan ditolak (BR-03), kuota tidak berubah', async () => {
        await harusOk(AGEN, 'AjukanPesananIsi', 'DO001', 'PGK001', '80');
        await harusOk(AGEN, 'AjukanPesananIsi', 'DO002', 'PGK001', '30');   // lolos: belum ada reservasi
        await harusOk(P.spbe, 'TerbitkanDO', 'DO001');
        await harusDitolak('KUOTA_TERLAMPAUI', P.spbe, 'TerbitkanDO', 'DO002');
        assert.strictEqual(L.ambil('PGK#PGK001').kuotaTerpakai, 80);
        assert.strictEqual(L.ambil('DO#DO002').status, 'DIAJUKAN');
    });

    it('U14: CatatHasilIsi pada DO berstatus DIAJUKAN ditolak (BR-02)', async () => {
        await sampai('DIAJUKAN');
        await harusDitolak('TRANSISI_TIDAK_SAH', P.spbe, 'CatatHasilIsi', 'DO001', '50', 'true');
    });

    it('U15: CatatHasilIsi dengan lolosUjiBocor=false ditolak (BR-06)', async () => {
        await sampai('DITERBITKAN');
        await harusDitolak('GAGAL_UJI_BOCOR', P.spbe, 'CatatHasilIsi', 'DO001', '50', 'false');
        assert.strictEqual(L.ambil('DO#DO001').status, 'DITERBITKAN');
    });

    it('U16: KirimTabung dengan jumlahDimuat > jumlahDiterimaAgen ditolak (BR-05)', async () => {
        await sampai('DITERIMA_AGEN');
        await harusDitolak('JUMLAH_TIDAK_SAH', AGEN, 'KirimTabung', 'DO001', 'SOPIR01', '51');
    });

    it('U17: TerimaDiPangkalan oleh pangkalan yang bukan tujuan DO ditolak (BR-01)', async () => {
        await sampai('DIKIRIM');
        await harusDitolak('AKSES_DITOLAK', PGK_LAIN, 'TerimaDiPangkalan', 'DO001', '50');
        assert.strictEqual(L.ambil('DO#DO001').status, 'DIKIRIM');
    });


    it('U19: AjukanPesananIsi untuk pangkalan DIBEKUKAN ditolak (BR-04)', async () => {
        L.seed('PGK#PGK002', { tipe: 'Pangkalan', pangkalanId: 'PGK002', nama: 'Beku', agenId: 'AGN01',
            kuotaBulanan: 100, kuotaTerpakai: 0, stokIsi: 0, periode: '2026-01', status: 'DIBEKUKAN' });
        await harusDitolak('PANGKALAN_DIBEKUKAN', AGEN, 'AjukanPesananIsi', 'DO001', 'PGK002', '10');
    });

    it('U20: AjukanPesananIsi dengan jumlah 0, negatif, atau bukan angka ditolak (BR-09)', async () => {
        for (const j of ['0', '-5', 'abc', '1.5', '']) {
            await harusDitolak('INPUT_TIDAK_VALID', AGEN, 'AjukanPesananIsi', 'DO001', 'PGK001', j);
        }
    });

    it('T-1: DO tidak bisa diterbitkan dua kali (BR-02)', async () => {
        await sampai('DITERBITKAN');
        await harusDitolak('TRANSISI_TIDAK_SAH', P.spbe, 'TerbitkanDO', 'DO001');
        assert.strictEqual(L.ambil('PGK#PGK001').kuotaTerpakai, 50);   // tidak terreservasi dua kali
    });

    it('T-2: ID DO yang sama ditolak (BR-09 unik)', async () => {
        await sampai('DIAJUKAN');
        await harusDitolak('DUPLIKAT', AGEN, 'AjukanPesananIsi', 'DO001', 'PGK001', '10');
    });

    it('T-3: agen lain tidak boleh bertindak atas pangkalan atau DO milik agen berbeda (BR-01)', async () => {
        const agenLain = P.agen('AGN999');
        await harusDitolak('AKSES_DITOLAK', agenLain, 'AjukanPesananIsi', 'DO001', 'PGK001', '10');
        await sampai('TERISI');
        await harusDitolak('AKSES_DITOLAK', agenLain, 'TerimaDiAgen', 'DO001', '50');
    });

    it('T-4: organisasi tidak dikenal dan identitas tanpa atribut ditolak (BR-01)', async () => {
        await harusDitolak('AKSES_DITOLAK', { msp: 'LainMSP', attrs: {} }, 'BacaAset', 'PGK#PGK001');
        await harusDitolak('AKSES_DITOLAK', { msp: 'AgenMSP', attrs: {} }, 'AjukanPesananIsi', 'DO001', 'PGK001', '10');
    });

    it('T-5: hanya Disperindag boleh mendaftarkan pangkalan; ID ganda ditolak', async () => {
        await harusDitolak('AKSES_DITOLAK', AGEN, 'DaftarkanPangkalan', 'PGK003', 'X Y Z', 'AGN01', '10');
        await harusDitolak('DUPLIKAT', P.disperindag, 'DaftarkanPangkalan', 'PGK001', 'Lagi', 'AGN01', '10');
    });

    it('T-6: BacaAset aset tidak ada, kunci salah awalan, dan fungsi internal ditolak', async () => {
        await harusDitolak('TIDAK_DITEMUKAN', AGEN, 'BacaAset', 'DO#TIDAKADA');
        await harusDitolak('INPUT_TIDAK_VALID', AGEN, 'BacaAset', 'XYZ#1');
        const r = await jalankan(AGEN, '_baca', 'DO#DO001');
        assert.strictEqual(r.ok, false);
    });

    it('T-7: penolakan tidak menulis apa pun ke ledger', async () => {
        await sampai('DIAJUKAN');
        const sebelum = JSON.stringify([...L.state.entries()]);
        await jalankan(P.spbe, 'CatatHasilIsi', 'DO001', '50', 'true');
        assert.strictEqual(JSON.stringify([...L.state.entries()]), sebelum);
        assert.strictEqual(L.history.get('DO#DO001').length, 1);
    });
});
