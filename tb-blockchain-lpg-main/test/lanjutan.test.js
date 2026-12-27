'use strict';

// Uji fungsi lanjutan: DaftarkanPenerima, UbahStatusPangkalan, SelesaikanSelisih,
// BatalkanDO, JualKePenerima, DaftarDOPerStatus, LaporanBulanan, serta skenario U18.

const assert = require('assert');
const { LpgContract } = require('../chaincode');
const { MockLedger, PEMANGGIL: P } = require('../sim/mockLedger');

const AGEN = P.agen('AGN01');
const PGK = P.pangkalan('PGK001');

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

async function siapkan(kuotaPangkalan = 500) {
    await harusOk(P.disperindag, 'DaftarkanPangkalan', 'PGK001', 'Pangkalan Maju', 'AGN01', String(kuotaPangkalan));
}
// Membawa DO ke status tertentu. jumlah = jumlah DO.
async function sampai(status, doId = 'DO001', jumlah = 100) {
    const j = String(jumlah);
    await harusOk(AGEN, 'AjukanPesananIsi', doId, 'PGK001', j);
    if (status === 'DIAJUKAN') return;
    await harusOk(P.spbe, 'TerbitkanDO', doId);
    if (status === 'DITERBITKAN') return;
    await harusOk(P.spbe, 'CatatHasilIsi', doId, j, 'true');
    await harusOk(AGEN, 'TerimaDiAgen', doId, status === 'SELISIH_AGEN' ? String(jumlah - 5) : j);
    if (status === 'SELISIH_AGEN') return;
    await harusOk(AGEN, 'KirimTabung', doId, 'SOPIR01', j);
    if (status === 'DIKIRIM') return;
    await harusOk(PGK, 'TerimaDiPangkalan', doId, status === 'SELISIH_PANGKALAN' ? String(jumlah - 4) : j);
}

beforeEach(async () => {
    kontrak = new LpgContract();
    L = new MockLedger();
    await siapkan();
});

describe('Fungsi 2. DaftarkanPenerima', () => {
    it('Disperindag membuat aset Penerima dengan ID samaran', async () => {
        await harusOk(P.disperindag, 'DaftarkanPenerima', 'PNR001', 'PGK001', 'RUMAH_TANGGA', '12');
        const pnr = L.ambil('PNR#PNR001');
        assert.deepStrictEqual([pnr.pangkalanId, pnr.kategori, pnr.kuotaBulanan, pnr.kuotaTerpakai], ['PGK001', 'RUMAH_TANGGA', 12, 0]);
    });
    it('menolak organisasi lain, pangkalan tak ada, kategori salah, ID ganda, kuota tidak valid', async () => {
        await harusDitolak('AKSES_DITOLAK', PGK, 'DaftarkanPenerima', 'PNR001', 'PGK001', 'RUMAH_TANGGA', '12');
        await harusDitolak('TIDAK_DITEMUKAN', P.disperindag, 'DaftarkanPenerima', 'PNR001', 'PGK404', 'RUMAH_TANGGA', '12');
        await harusDitolak('INPUT_TIDAK_VALID', P.disperindag, 'DaftarkanPenerima', 'PNR001', 'PGK001', 'PABRIK', '12');
        await harusDitolak('INPUT_TIDAK_VALID', P.disperindag, 'DaftarkanPenerima', 'PNR001', 'PGK001', 'RUMAH_TANGGA', '0');
        await harusOk(P.disperindag, 'DaftarkanPenerima', 'PNR001', 'PGK001', 'RUMAH_TANGGA', '12');
        await harusDitolak('DUPLIKAT', P.disperindag, 'DaftarkanPenerima', 'PNR001', 'PGK001', 'USAHA_MIKRO', '12');
    });
});

describe('Fungsi 3. UbahStatusPangkalan (T13, T14)', () => {
    it('T13 membekukan, T14 mengaktifkan kembali; riwayat mencatat keduanya', async () => {
        await harusOk(P.disperindag, 'UbahStatusPangkalan', 'PGK001', 'DIBEKUKAN', 'indikasi penyimpangan');
        assert.strictEqual(L.ambil('PGK#PGK001').status, 'DIBEKUKAN');
        await harusOk(P.disperindag, 'UbahStatusPangkalan', 'PGK001', 'AKTIF', 'pemeriksaan selesai');
        assert.strictEqual(L.ambil('PGK#PGK001').status, 'AKTIF');
        const r = await harusOk(P.disperindag, 'RiwayatAset', 'PGK#PGK001');
        assert.deepStrictEqual(r.hasil.map(h => h.nilai.status), ['AKTIF', 'DIBEKUKAN', 'AKTIF']);
    });
    it('menolak status sama, status tidak dikenal, alasan kosong, dan organisasi lain', async () => {
        await harusDitolak('TRANSISI_TIDAK_SAH', P.disperindag, 'UbahStatusPangkalan', 'PGK001', 'AKTIF', 'alasan');
        await harusDitolak('INPUT_TIDAK_VALID', P.disperindag, 'UbahStatusPangkalan', 'PGK001', 'MATI', 'alasan');
        await harusDitolak('INPUT_TIDAK_VALID', P.disperindag, 'UbahStatusPangkalan', 'PGK001', 'DIBEKUKAN', '  ');
        await harusDitolak('AKSES_DITOLAK', AGEN, 'UbahStatusPangkalan', 'PGK001', 'DIBEKUKAN', 'alasan');
    });
    it('pangkalan beku tidak boleh menerima kiriman, mengirim, maupun menjual (BR-04)', async () => {
        await sampai('DIKIRIM');
        await harusOk(P.disperindag, 'UbahStatusPangkalan', 'PGK001', 'DIBEKUKAN', 'bekukan');
        await harusDitolak('PANGKALAN_DIBEKUKAN', PGK, 'TerimaDiPangkalan', 'DO001', '100');
    });
});

describe('Fungsi 10. SelesaikanSelisih (T9, T10)', () => {
    it('T9: selisih di agen diselesaikan, DO kembali ke DITERIMA_AGEN dan bisa dikirim', async () => {
        await sampai('SELISIH_AGEN');
        assert.strictEqual(L.ambil('DO#DO001').status, 'SELISIH');
        const r = await harusOk(P.disperindag, 'SelesaikanSelisih', 'DO001', 'Disetujui, 5 tabung dikembalikan ke SPBE');
        assert.strictEqual(r.event.nama, 'SelisihSelesai');
        const dO = L.ambil('DO#DO001');
        assert.strictEqual(dO.status, 'DITERIMA_AGEN');
        assert.strictEqual(dO.catatan, 'Disetujui, 5 tabung dikembalikan ke SPBE');
        await harusDitolak('JUMLAH_TIDAK_SAH', AGEN, 'KirimTabung', 'DO001', 'SOPIR01', '100');   // hanya 95 yang diterima
        await harusOk(AGEN, 'KirimTabung', 'DO001', 'SOPIR01', '95');
    });
    it('T10: selisih di pangkalan diselesaikan; stok dan kuota disesuaikan ke jumlah diterima', async () => {
        await sampai('SELISIH_PANGKALAN');                       // dimuat 100, diterima 96
        assert.strictEqual(L.ambil('PGK#PGK001').kuotaTerpakai, 100);
        assert.strictEqual(L.ambil('PGK#PGK001').stokIsi, 0);
        await harusOk(P.disperindag, 'SelesaikanSelisih', 'DO001', 'Selisih susut di jalan, diterima 96');
        assert.strictEqual(L.ambil('DO#DO001').status, 'DITERIMA');
        assert.strictEqual(L.ambil('PGK#PGK001').stokIsi, 96);
        assert.strictEqual(L.ambil('PGK#PGK001').kuotaTerpakai, 96);
    });
    it('menolak catatan kosong, status bukan SELISIH, dan organisasi lain', async () => {
        await sampai('SELISIH_PANGKALAN');
        await harusDitolak('INPUT_TIDAK_VALID', P.disperindag, 'SelesaikanSelisih', 'DO001', '');
        await harusDitolak('AKSES_DITOLAK', AGEN, 'SelesaikanSelisih', 'DO001', 'catatan');
        await harusOk(P.disperindag, 'SelesaikanSelisih', 'DO001', 'catatan');
        await harusDitolak('TRANSISI_TIDAK_SAH', P.disperindag, 'SelesaikanSelisih', 'DO001', 'lagi');   // sudah DITERIMA
    });
});

describe('Fungsi 11. BatalkanDO (T11, T12)', () => {
    it('T11: agen pemilik membatalkan DO berstatus DIAJUKAN, kuota tidak berubah', async () => {
        await sampai('DIAJUKAN');
        const r = await harusOk(AGEN, 'BatalkanDO', 'DO001', 'pesanan salah pangkalan');
        assert.strictEqual(L.ambil('DO#DO001').status, 'DIBATALKAN');
        assert.strictEqual(r.event.nama, 'DOBatal');
        assert.strictEqual(L.ambil('PGK#PGK001').kuotaTerpakai, 0);
    });
    it('T12: pembatalan DITERBITKAN mengembalikan kuota (oleh SPBE maupun agen pemilik)', async () => {
        await sampai('DITERBITKAN');
        assert.strictEqual(L.ambil('PGK#PGK001').kuotaTerpakai, 100);
        await harusOk(P.spbe, 'BatalkanDO', 'DO001', 'tabung tidak tersedia');
        assert.strictEqual(L.ambil('PGK#PGK001').kuotaTerpakai, 0);

        await harusOk(AGEN, 'AjukanPesananIsi', 'DO002', 'PGK001', '40');
        await harusOk(P.spbe, 'TerbitkanDO', 'DO002');
        assert.strictEqual(L.ambil('PGK#PGK001').kuotaTerpakai, 40);
        await harusOk(AGEN, 'BatalkanDO', 'DO002', 'ditunda');
        assert.strictEqual(L.ambil('PGK#PGK001').kuotaTerpakai, 0);
    });
    it('SPBE tidak boleh membatalkan DO berstatus DIAJUKAN; agen lain dan organisasi lain ditolak (BR-01)', async () => {
        await sampai('DIAJUKAN');
        await harusDitolak('AKSES_DITOLAK', P.spbe, 'BatalkanDO', 'DO001', 'alasan');
        await harusDitolak('AKSES_DITOLAK', P.agen('AGN999'), 'BatalkanDO', 'DO001', 'alasan');
        await harusDitolak('AKSES_DITOLAK', PGK, 'BatalkanDO', 'DO001', 'alasan');
        await harusDitolak('AKSES_DITOLAK', P.disperindag, 'BatalkanDO', 'DO001', 'alasan');
    });
    it('menolak pembatalan setelah TERISI (BR-10), alasan kosong, dan pembatalan ganda', async () => {
        await sampai('DIKIRIM');
        await harusDitolak('TRANSISI_TIDAK_SAH', AGEN, 'BatalkanDO', 'DO001', 'alasan');
        await harusOk(AGEN, 'AjukanPesananIsi', 'DO002', 'PGK001', '10');
        await harusDitolak('INPUT_TIDAK_VALID', AGEN, 'BatalkanDO', 'DO002', '');
        await harusOk(AGEN, 'BatalkanDO', 'DO002', 'alasan');
        await harusDitolak('TRANSISI_TIDAK_SAH', AGEN, 'BatalkanDO', 'DO002', 'alasan');
    });
});

describe('Fungsi 12. JualKePenerima (BR-07, BR-08, U18)', () => {
    beforeEach(async () => {
        await sampai('DITERIMA');                                           // stok pangkalan 100
        await harusOk(P.disperindag, 'DaftarkanPenerima', 'PNR001', 'PGK001', 'RUMAH_TANGGA', '12');
    });
    it('mencatat penjualan, mengurangi stok dan kuota penerima, memancarkan PenjualanTercatat', async () => {
        const r = await harusOk(PGK, 'JualKePenerima', 'TRX001', 'PNR001', '3');
        assert.strictEqual(r.event.nama, 'PenjualanTercatat');
        assert.deepStrictEqual(r.event.payload, { trxId: 'TRX001', pangkalanId: 'PGK001', jumlah: 3 });
        assert.strictEqual(L.ambil('PGK#PGK001').stokIsi, 97);
        assert.strictEqual(L.ambil('PNR#PNR001').kuotaTerpakai, 3);
        assert.strictEqual(L.ambil('TRX#TRX001').jumlah, 3);
    });
    it('U18: penjualan melebihi kuota bulanan penerima ditolak, stok dan kuota tidak berubah', async () => {
        await harusOk(PGK, 'JualKePenerima', 'TRX001', 'PNR001', '10');
        await harusDitolak('KUOTA_PENERIMA_TERLAMPAUI', PGK, 'JualKePenerima', 'TRX002', 'PNR001', '3');
        assert.strictEqual(L.ambil('PGK#PGK001').stokIsi, 90);
        assert.strictEqual(L.ambil('PNR#PNR001').kuotaTerpakai, 10);
        assert.strictEqual(L.ambil('TRX#TRX002'), null);
        await harusOk(PGK, 'JualKePenerima', 'TRX003', 'PNR001', '2');     // tepat sampai batas masih boleh
    });
    it('kuota penerima diatur ulang saat bulan berganti', async () => {
        await harusOk(PGK, 'JualKePenerima', 'TRX001', 'PNR001', '12');
        L.atur('2026-02-03T08:00:00.000Z');
        await harusOk(PGK, 'JualKePenerima', 'TRX002', 'PNR001', '12');
        assert.strictEqual(L.ambil('PNR#PNR001').periode, '2026-02');
    });
    it('BR-08: stok tidak mencukupi ditolak', async () => {
        await harusOk(P.disperindag, 'DaftarkanPenerima', 'PNR002', 'PGK001', 'USAHA_MIKRO', '500');
        await harusDitolak('STOK_KURANG', PGK, 'JualKePenerima', 'TRX001', 'PNR002', '101');
    });
    it('BR-07: penerima milik pangkalan lain atau tidak terdaftar ditolak', async () => {
        await harusOk(P.disperindag, 'DaftarkanPangkalan', 'PGK002', 'Pangkalan Lain', 'AGN01', '100');
        await harusDitolak('PENERIMA_TIDAK_SESUAI', P.pangkalan('PGK002'), 'JualKePenerima', 'TRX001', 'PNR001', '1');
        await harusDitolak('TIDAK_DITEMUKAN', PGK, 'JualKePenerima', 'TRX001', 'PNR404', '1');
    });
    it('BR-04 dan BR-01: pangkalan beku, organisasi lain, identitas tanpa atribut, ID ganda, jumlah tidak valid', async () => {
        await harusDitolak('AKSES_DITOLAK', AGEN, 'JualKePenerima', 'TRX001', 'PNR001', '1');
        await harusDitolak('AKSES_DITOLAK', { msp: 'PangkalanMSP', attrs: {} }, 'JualKePenerima', 'TRX001', 'PNR001', '1');
        await harusDitolak('INPUT_TIDAK_VALID', PGK, 'JualKePenerima', 'TRX001', 'PNR001', '0');
        await harusOk(PGK, 'JualKePenerima', 'TRX001', 'PNR001', '1');
        await harusDitolak('DUPLIKAT', PGK, 'JualKePenerima', 'TRX001', 'PNR001', '1');
        await harusOk(P.disperindag, 'UbahStatusPangkalan', 'PGK001', 'DIBEKUKAN', 'bekukan');
        await harusDitolak('PANGKALAN_DIBEKUKAN', PGK, 'JualKePenerima', 'TRX002', 'PNR001', '1');
    });
});

describe('Fungsi 15 dan 16. Query', () => {
    it('DaftarDOPerStatus hanya mengembalikan DO berstatus yang diminta', async () => {
        await sampai('DIAJUKAN', 'DO001', 10);
        await sampai('DITERBITKAN', 'DO002', 10);
        await sampai('DITERBITKAN', 'DO003', 10);
        const r = await harusOk(P.disperindag, 'DaftarDOPerStatus', 'DITERBITKAN');
        assert.deepStrictEqual(r.hasil.map(d => d.doId).sort(), ['DO002', 'DO003']);
        const kosong = await harusOk(AGEN, 'DaftarDOPerStatus', 'SELISIH');
        assert.deepStrictEqual(kosong.hasil, []);
        await harusDitolak('INPUT_TIDAK_VALID', AGEN, 'DaftarDOPerStatus', 'ENTAH');
    });
    it('DaftarDOPerStatus tidak mencampur aset Pangkalan, Penerima, atau transaksi', async () => {
        await sampai('DIAJUKAN', 'DO001', 10);
        const r = await harusOk(AGEN, 'DaftarDOPerStatus', 'DIAJUKAN');
        assert.strictEqual(r.hasil.length, 1);
        assert.strictEqual(r.hasil[0].tipe, 'DeliveryOrder');
    });
    it('LaporanBulanan merekap DO dan penjualan hanya untuk pangkalan dan bulan yang diminta', async () => {
        await sampai('DITERIMA', 'DO001', 100);
        await sampai('DITERBITKAN', 'DO002', 30);
        await harusOk(P.disperindag, 'DaftarkanPenerima', 'PNR001', 'PGK001', 'RUMAH_TANGGA', '12');
        await harusOk(PGK, 'JualKePenerima', 'TRX001', 'PNR001', '5');
        await harusOk(PGK, 'JualKePenerima', 'TRX002', 'PNR001', '4');
        // Pangkalan lain dengan stok dan penjualan sendiri: tidak boleh ikut terhitung.
        L.seed('PGK#PGK002', { tipe: 'Pangkalan', pangkalanId: 'PGK002', nama: 'Lain', agenId: 'AGN01',
            kuotaBulanan: 100, kuotaTerpakai: 0, stokIsi: 50, periode: '2026-01', status: 'AKTIF' });
        await harusOk(P.disperindag, 'DaftarkanPenerima', 'PNR002', 'PGK002', 'USAHA_MIKRO', '20');
        await harusOk(P.pangkalan('PGK002'), 'JualKePenerima', 'TRX900', 'PNR002', '7');

        const r = await harusOk(P.disperindag, 'LaporanBulanan', 'PGK001', '2026-01');
        assert.deepStrictEqual(r.hasil.deliveryOrder, { perStatus: { DITERIMA: 1, DITERBITKAN: 1 }, totalDipesan: 130, totalDiterima: 100 });
        assert.deepStrictEqual(r.hasil.penjualan, { jumlahTransaksi: 2, totalTerjual: 9 });
        assert.strictEqual(r.hasil.kuotaBulanan, 500);
        assert.strictEqual(r.hasil.kuotaTerpakai, 130);
        assert.strictEqual(r.hasil.stokSaatIni, 91);

        const lain = await harusOk(AGEN, 'LaporanBulanan', 'PGK001', '2026-02');
        assert.deepStrictEqual(lain.hasil.deliveryOrder, { perStatus: {}, totalDipesan: 0, totalDiterima: 0 });
        assert.strictEqual(lain.hasil.kuotaTerpakai, null);
    });
    it('LaporanBulanan menolak periode salah format dan pangkalan tak ada', async () => {
        for (const p of ['2026-13', '26-01', 'Januari', '']) {
            await harusDitolak('INPUT_TIDAK_VALID', AGEN, 'LaporanBulanan', 'PGK001', p);
        }
        await harusDitolak('TIDAK_DITEMUKAN', AGEN, 'LaporanBulanan', 'PGK404', '2026-01');
    });
});

describe('Konsistensi kuota antarbulan', () => {
    it('DO yang diterbitkan Januari dan diterima Februari tidak merusak kuota Februari', async () => {
        await sampai('DIKIRIM', 'DO001', 100);                  // diterbitkan Januari
        L.atur('2026-02-02T08:00:00.000Z');
        await harusOk(AGEN, 'AjukanPesananIsi', 'DO002', 'PGK001', '200');
        await harusOk(P.spbe, 'TerbitkanDO', 'DO002');          // periode pangkalan -> Februari, terpakai 200
        await harusOk(PGK, 'TerimaDiPangkalan', 'DO001', '100'); // reservasi Januari sudah hangus
        const pgk = L.ambil('PGK#PGK001');
        assert.strictEqual(pgk.periode, '2026-02');
        assert.strictEqual(pgk.kuotaTerpakai, 200);
        assert.strictEqual(pgk.stokIsi, 100);
    });
    it('pembatalan DO bulan lama tidak mengurangi kuota bulan baru', async () => {
        await sampai('DITERBITKAN', 'DO001', 100);
        L.atur('2026-02-02T08:00:00.000Z');
        await harusOk(AGEN, 'AjukanPesananIsi', 'DO002', 'PGK001', '50');
        await harusOk(P.spbe, 'TerbitkanDO', 'DO002');
        await harusOk(P.spbe, 'BatalkanDO', 'DO001', 'kedaluwarsa');
        assert.strictEqual(L.ambil('PGK#PGK001').kuotaTerpakai, 50);
    });
});
