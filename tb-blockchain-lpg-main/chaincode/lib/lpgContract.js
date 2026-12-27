'use strict';

const { Contract } = require('fabric-contract-api');
const { galat, KODE } = require('./errors');
const {
    STATUS_DO, STATUS_PANGKALAN, PERAN, pastikanBolehDari, ambilTransisi
} = require('./transitions');

// Peta MSP ID -> peran pada rancangan empat organisasi.
const ROLE_BY_MSP = Object.freeze({
    SPBEMSP: PERAN.SPBE,
    AgenMSP: PERAN.AGEN,
    PangkalanMSP: PERAN.PANGKALAN,
    DisperindagMSP: PERAN.DISPERINDAG
});

// test-network fabric-samples hanya punya Org1MSP dan Org2MSP, sehingga satu organisasi
// memegang dua peran. Khusus dua MSP itu, peran dibaca dari atribut sertifikat lpg.peran
// yang diterbitkan Fabric CA, dan dibatasi pada peran yang dititipkan ke organisasinya.
const PERAN_TEST_NETWORK = Object.freeze({
    Org1MSP: Object.freeze([PERAN.SPBE, PERAN.DISPERINDAG]),
    Org2MSP: Object.freeze([PERAN.AGEN, PERAN.PANGKALAN])
});
const ATRIBUT_PERAN = 'lpg.peran';

const PREFIKS = Object.freeze({ PANGKALAN: 'PGK#', DO: 'DO#', PENERIMA: 'PNR#', TRX: 'TRX#' });

const KATEGORI_PENERIMA = Object.freeze(['RUMAH_TANGGA', 'USAHA_MIKRO']);

const POLA_ID = /^[A-Za-z0-9_-]{3,40}$/;
const POLA_BILANGAN = /^[0-9]+$/;

// Catatan Fabric: semua argumen transaksi tiba sebagai string, dan pembacaan
// (getState) tidak melihat penulisan dalam transaksi yang sama. Maka setiap
// fungsi membaca semua yang dibutuhkan lebih dulu, memvalidasi, baru menulis.
// Metode berawalan "_" adalah pembantu internal, bukan transaksi.
class LpgContract extends Contract {

    constructor() {
        super('LpgDistribusiContract');
    }

    // ------------------------------------------------------------------
    // Fungsi 1. Disperindag mendaftarkan pangkalan (membuat aset Pangkalan)
    // ------------------------------------------------------------------
    async DaftarkanPangkalan(ctx, pangkalanId, nama, agenId, kuotaBulanan) {
        this._wajibPeran(ctx, PERAN.DISPERINDAG);
        this._id('pangkalanId', pangkalanId);
        this._id('agenId', agenId);
        this._teks('nama', nama);
        const kuota = this._bilanganPositif('kuotaBulanan', kuotaBulanan);

        const kunci = PREFIKS.PANGKALAN + pangkalanId;
        if (await this._ada(ctx, kunci)) {
            throw galat(KODE.DUPLIKAT, `pangkalan ${pangkalanId} sudah terdaftar`);
        }

        const waktu = this._waktu(ctx);
        const pgk = {
            tipe: 'Pangkalan',
            pangkalanId, nama, agenId,
            kuotaBulanan: kuota,
            kuotaTerpakai: 0,
            stokIsi: 0,
            periode: waktu.slice(0, 7),
            status: STATUS_PANGKALAN.AKTIF,
            dibuatPada: waktu
        };
        await this._tulis(ctx, kunci, pgk);
        return JSON.stringify(pgk);
    }

    // ------------------------------------------------------------------
    // Fungsi 4. Agen mengajukan pesanan isi (membuat aset DeliveryOrder)  T1
    // ------------------------------------------------------------------
    async AjukanPesananIsi(ctx, doId, pangkalanId, jumlah) {
        this._wajibPeran(ctx, PERAN.AGEN);
        this._id('doId', doId);
        this._id('pangkalanId', pangkalanId);
        const jml = this._bilanganPositif('jumlah', jumlah);

        pastikanBolehDari('AjukanPesananIsi', null);                       // BR-02
        if (await this._ada(ctx, PREFIKS.DO + doId)) {
            throw galat(KODE.DUPLIKAT, `DO ${doId} sudah ada`);
        }
        const pgk = await this._wajibAda(ctx, PREFIKS.PANGKALAN + pangkalanId, 'pangkalan');
        this._pemanggilAdalah(ctx, 'agenId', pgk.agenId, 'agen pemilik pangkalan');   // BR-01
        this._pangkalanAktif(pgk);                                         // BR-04
        const waktu = this._waktu(ctx);
        this._cekKuota(pgk, jml, waktu);                                   // BR-03

        const t = ambilTransisi('AjukanPesananIsi', null, STATUS_DO.DIAJUKAN);
        const dO = {
            tipe: 'DeliveryOrder',
            doId, pangkalanId, agenId: pgk.agenId,
            jumlahDO: jml,
            jumlahTerisi: 0, jumlahDiterimaAgen: 0, jumlahDimuat: 0, jumlahDiterimaPangkalan: 0,
            sopirId: null, titikSelisih: null, catatan: null,
            status: STATUS_DO.DIAJUKAN,
            tahap: [this._tahap(ctx, STATUS_DO.DIAJUKAN, waktu)]
        };
        await this._tulis(ctx, PREFIKS.DO + doId, dO);
        this._event(ctx, t.event, { doId, pangkalanId, jumlah: jml });
        return JSON.stringify(dO);
    }

    // ------------------------------------------------------------------
    // Fungsi 5. SPBE menerbitkan DO dan mereservasi kuota                 T2
    // ------------------------------------------------------------------
    async TerbitkanDO(ctx, doId) {
        this._wajibPeran(ctx, PERAN.SPBE);
        this._id('doId', doId);

        const dO = await this._wajibAda(ctx, PREFIKS.DO + doId, 'DO');
        pastikanBolehDari('TerbitkanDO', dO.status);                       // BR-02
        const pgk = await this._wajibAda(ctx, PREFIKS.PANGKALAN + dO.pangkalanId, 'pangkalan');
        this._pangkalanAktif(pgk);                                         // BR-04
        const waktu = this._waktu(ctx);
        this._segarkanPeriode(pgk, waktu);
        this._cekKuota(pgk, dO.jumlahDO, waktu);                           // BR-03

        const t = ambilTransisi('TerbitkanDO', dO.status, STATUS_DO.DITERBITKAN);
        pgk.kuotaTerpakai += dO.jumlahDO;                                  // reservasi kuota
        this._ubahStatus(ctx, dO, STATUS_DO.DITERBITKAN, waktu);

        await this._tulis(ctx, PREFIKS.PANGKALAN + pgk.pangkalanId, pgk);
        await this._tulis(ctx, PREFIKS.DO + doId, dO);
        this._event(ctx, t.event, { doId, jumlahDO: dO.jumlahDO });
        return JSON.stringify(dO);
    }

    // ------------------------------------------------------------------
    // Fungsi 6. SPBE mencatat hasil pengisian dan uji kebocoran           T3
    // ------------------------------------------------------------------
    async CatatHasilIsi(ctx, doId, jumlahTerisi, lolosUjiBocor) {
        this._wajibPeran(ctx, PERAN.SPBE);
        this._id('doId', doId);

        const dO = await this._wajibAda(ctx, PREFIKS.DO + doId, 'DO');
        pastikanBolehDari('CatatHasilIsi', dO.status);                     // BR-02
        const jml = this._bilanganPositif('jumlahTerisi', jumlahTerisi);
        if (jml > dO.jumlahDO) {                                           // BR-05
            throw galat(KODE.JUMLAH_TIDAK_SAH, `jumlahTerisi ${jml} melebihi jumlahDO ${dO.jumlahDO}`);
        }
        if (!this._boolean('lolosUjiBocor', lolosUjiBocor)) {              // BR-06
            throw galat(KODE.GAGAL_UJI_BOCOR, 'hasil pengisian hanya dicatat bila lolos uji kebocoran');
        }

        const t = ambilTransisi('CatatHasilIsi', dO.status, STATUS_DO.TERISI);
        dO.jumlahTerisi = jml;
        this._ubahStatus(ctx, dO, STATUS_DO.TERISI, this._waktu(ctx));
        await this._tulis(ctx, PREFIKS.DO + doId, dO);
        this._event(ctx, t.event, { doId, jumlahTerisi: jml });
        return JSON.stringify(dO);
    }

    // ------------------------------------------------------------------
    // Fungsi 7. Agen menerima tabung dari SPBE                         T4, T5
    // ------------------------------------------------------------------
    async TerimaDiAgen(ctx, doId, jumlahDiterima) {
        this._wajibPeran(ctx, PERAN.AGEN);
        this._id('doId', doId);

        const dO = await this._wajibAda(ctx, PREFIKS.DO + doId, 'DO');
        this._pemanggilAdalah(ctx, 'agenId', dO.agenId, 'agen pemilik DO');  // BR-01
        pastikanBolehDari('TerimaDiAgen', dO.status);                      // BR-02
        const jml = this._bilanganPositif('jumlahDiterima', jumlahDiterima);
        if (jml > dO.jumlahTerisi) {                                       // BR-05
            throw galat(KODE.JUMLAH_TIDAK_SAH, `jumlahDiterima ${jml} melebihi jumlahTerisi ${dO.jumlahTerisi}`);
        }

        const waktu = this._waktu(ctx);
        dO.jumlahDiterimaAgen = jml;
        let ke, payload;
        if (jml === dO.jumlahTerisi) {
            ke = STATUS_DO.DITERIMA_AGEN;
            payload = { doId, jumlah: jml };
        } else {
            ke = STATUS_DO.SELISIH;
            dO.titikSelisih = 'AGEN';
            payload = { doId, titik: 'AGEN', selisih: dO.jumlahTerisi - jml };
        }
        const t = ambilTransisi('TerimaDiAgen', dO.status, ke);
        this._ubahStatus(ctx, dO, ke, waktu);
        await this._tulis(ctx, PREFIKS.DO + doId, dO);
        this._event(ctx, t.event, payload);
        return JSON.stringify(dO);
    }

    // ------------------------------------------------------------------
    // Fungsi 8. Agen memuat dan mengirim tabung ke pangkalan              T6
    // ------------------------------------------------------------------
    async KirimTabung(ctx, doId, sopirId, jumlahDimuat) {
        this._wajibPeran(ctx, PERAN.AGEN);
        this._id('doId', doId);

        const dO = await this._wajibAda(ctx, PREFIKS.DO + doId, 'DO');
        this._pemanggilAdalah(ctx, 'agenId', dO.agenId, 'agen pemilik DO');  // BR-01
        pastikanBolehDari('KirimTabung', dO.status);                       // BR-02
        this._id('sopirId', sopirId);
        const jml = this._bilanganPositif('jumlahDimuat', jumlahDimuat);
        if (jml > dO.jumlahDiterimaAgen) {                                 // BR-05
            throw galat(KODE.JUMLAH_TIDAK_SAH,
                `jumlahDimuat ${jml} melebihi jumlahDiterimaAgen ${dO.jumlahDiterimaAgen}`);
        }
        const pgk = await this._wajibAda(ctx, PREFIKS.PANGKALAN + dO.pangkalanId, 'pangkalan');
        this._pangkalanAktif(pgk);                                         // BR-04

        const t = ambilTransisi('KirimTabung', dO.status, STATUS_DO.DIKIRIM);
        dO.sopirId = sopirId;
        dO.jumlahDimuat = jml;
        this._ubahStatus(ctx, dO, STATUS_DO.DIKIRIM, this._waktu(ctx));
        await this._tulis(ctx, PREFIKS.DO + doId, dO);
        this._event(ctx, t.event, { doId, sopirId, jumlahDimuat: jml });
        return JSON.stringify(dO);
    }

    // ------------------------------------------------------------------
    // Fungsi 9. Pangkalan menerima tabung                              T7, T8
    // ------------------------------------------------------------------
    async TerimaDiPangkalan(ctx, doId, jumlahDiterima) {
        this._wajibPeran(ctx, PERAN.PANGKALAN);
        this._id('doId', doId);

        const dO = await this._wajibAda(ctx, PREFIKS.DO + doId, 'DO');
        this._pemanggilAdalah(ctx, 'pangkalanId', dO.pangkalanId, 'pangkalan tujuan DO');  // BR-01
        pastikanBolehDari('TerimaDiPangkalan', dO.status);                 // BR-02
        const pgk = await this._wajibAda(ctx, PREFIKS.PANGKALAN + dO.pangkalanId, 'pangkalan');
        this._pangkalanAktif(pgk);                                         // BR-04
        const jml = this._bilanganPositif('jumlahDiterima', jumlahDiterima);
        if (jml > dO.jumlahDimuat) {                                       // BR-05
            throw galat(KODE.JUMLAH_TIDAK_SAH, `jumlahDiterima ${jml} melebihi jumlahDimuat ${dO.jumlahDimuat}`);
        }

        const waktu = this._waktu(ctx);
        dO.jumlahDiterimaPangkalan = jml;
        let ke, payload;
        if (jml === dO.jumlahDimuat) {
            ke = STATUS_DO.DITERIMA;
            payload = { doId, jumlah: jml };
            // Stok bertambah dan kuota direalisasikan sesuai jumlah diterima.
            pgk.stokIsi += jml;
            this._sesuaikanKuota(pgk, dO, jml);
        } else {
            ke = STATUS_DO.SELISIH;
            dO.titikSelisih = 'PANGKALAN';
            payload = { doId, titik: 'PANGKALAN', selisih: dO.jumlahDimuat - jml };
        }
        const t = ambilTransisi('TerimaDiPangkalan', dO.status, ke);
        this._ubahStatus(ctx, dO, ke, waktu);
        await this._tulis(ctx, PREFIKS.DO + doId, dO);
        if (ke === STATUS_DO.DITERIMA) {
            await this._tulis(ctx, PREFIKS.PANGKALAN + pgk.pangkalanId, pgk);
        }
        this._event(ctx, t.event, payload);
        return JSON.stringify(dO);
    }

    // ------------------------------------------------------------------
    // Fungsi 2. Disperindag mendaftarkan penerima subsidi (ID samaran)
    // Data pribadi (NIK, nama, alamat) TIDAK masuk ledger: Subbab 4.7 laporan.
    // ------------------------------------------------------------------
    async DaftarkanPenerima(ctx, penerimaId, pangkalanId, kategori, kuotaBulanan) {
        this._wajibPeran(ctx, PERAN.DISPERINDAG);
        this._id('penerimaId', penerimaId);
        this._id('pangkalanId', pangkalanId);
        if (!KATEGORI_PENERIMA.includes(kategori)) {
            throw galat(KODE.INPUT_TIDAK_VALID, `kategori harus salah satu dari ${KATEGORI_PENERIMA.join(', ')}`);
        }
        const kuota = this._bilanganPositif('kuotaBulanan', kuotaBulanan);

        const kunci = PREFIKS.PENERIMA + penerimaId;
        if (await this._ada(ctx, kunci)) {
            throw galat(KODE.DUPLIKAT, `penerima ${penerimaId} sudah terdaftar`);
        }
        await this._wajibAda(ctx, PREFIKS.PANGKALAN + pangkalanId, 'pangkalan');

        const pnr = {
            tipe: 'Penerima',
            penerimaId, pangkalanId, kategori,
            kuotaBulanan: kuota,
            kuotaTerpakai: 0,
            periode: this._waktu(ctx).slice(0, 7)
        };
        await this._tulis(ctx, kunci, pnr);
        return JSON.stringify(pnr);
    }

    // ------------------------------------------------------------------
    // Fungsi 3. Disperindag membekukan atau mengaktifkan pangkalan   T13, T14
    // ------------------------------------------------------------------
    async UbahStatusPangkalan(ctx, pangkalanId, statusBaru, alasan) {
        this._wajibPeran(ctx, PERAN.DISPERINDAG);
        this._id('pangkalanId', pangkalanId);
        if (!Object.values(STATUS_PANGKALAN).includes(statusBaru)) {
            throw galat(KODE.INPUT_TIDAK_VALID, `statusBaru harus ${Object.values(STATUS_PANGKALAN).join(' atau ')}`);
        }
        this._teks('alasan', alasan);

        const pgk = await this._wajibAda(ctx, PREFIKS.PANGKALAN + pangkalanId, 'pangkalan');
        pastikanBolehDari('UbahStatusPangkalan', pgk.status);              // BR-02
        ambilTransisi('UbahStatusPangkalan', pgk.status, statusBaru);      // BR-02: tidak boleh ke status yang sama

        pgk.status = statusBaru;
        pgk.catatanStatus = alasan;
        pgk.diubahPada = this._waktu(ctx);
        await this._tulis(ctx, PREFIKS.PANGKALAN + pangkalanId, pgk);
        return JSON.stringify(pgk);   // T13/T14 tidak memancarkan event (Tabel 4.4)
    }

    // ------------------------------------------------------------------
    // Fungsi 10. Disperindag memutuskan penyelesaian selisih        T9, T10
    // ------------------------------------------------------------------
    async SelesaikanSelisih(ctx, doId, catatan) {
        this._wajibPeran(ctx, PERAN.DISPERINDAG);
        this._id('doId', doId);

        const dO = await this._wajibAda(ctx, PREFIKS.DO + doId, 'DO');
        pastikanBolehDari('SelesaikanSelisih', dO.status);                 // BR-02
        this._teks('catatan', catatan);                                    // catatan keputusan wajib

        const waktu = this._waktu(ctx);
        let ke, pgk = null;
        if (dO.titikSelisih === 'AGEN') {
            ke = STATUS_DO.DITERIMA_AGEN;       // T9: jalur berlanjut dengan jumlah yang benar-benar diterima agen
        } else {
            ke = STATUS_DO.DITERIMA;            // T10: stok dan kuota disesuaikan ke jumlah diterima pangkalan
            pgk = await this._wajibAda(ctx, PREFIKS.PANGKALAN + dO.pangkalanId, 'pangkalan');
            pgk.stokIsi += dO.jumlahDiterimaPangkalan;
            this._sesuaikanKuota(pgk, dO, dO.jumlahDiterimaPangkalan);
        }
        const t = ambilTransisi('SelesaikanSelisih', dO.status, ke);
        dO.catatan = catatan;
        this._ubahStatus(ctx, dO, ke, waktu);
        await this._tulis(ctx, PREFIKS.DO + doId, dO);
        if (pgk) await this._tulis(ctx, PREFIKS.PANGKALAN + pgk.pangkalanId, pgk);
        this._event(ctx, t.event, { doId, catatan });
        return JSON.stringify(dO);
    }

    // ------------------------------------------------------------------
    // Fungsi 11. Pembatalan DO                                      T11, T12
    // DIAJUKAN: agen pemilik. DITERBITKAN: agen pemilik atau SPBE.
    // ------------------------------------------------------------------
    async BatalkanDO(ctx, doId, alasan) {
        const peran = this._wajibPeran(ctx, PERAN.AGEN, PERAN.SPBE);
        this._id('doId', doId);

        const dO = await this._wajibAda(ctx, PREFIKS.DO + doId, 'DO');
        pastikanBolehDari('BatalkanDO', dO.status);                        // BR-02
        if (dO.status === STATUS_DO.DIAJUKAN && peran !== PERAN.AGEN) {    // BR-01: T11 hanya agen
            throw galat(KODE.AKSES_DITOLAK, 'DO berstatus DIAJUKAN hanya dapat dibatalkan agen pemilik');
        }
        if (peran === PERAN.AGEN) {
            this._pemanggilAdalah(ctx, 'agenId', dO.agenId, 'agen pemilik DO');
        }
        this._teks('alasan', alasan);

        const t = ambilTransisi('BatalkanDO', dO.status, STATUS_DO.DIBATALKAN);
        let pgk = null;
        if (dO.status === STATUS_DO.DITERBITKAN) {   // T12: kuota yang direservasi dikembalikan
            pgk = await this._wajibAda(ctx, PREFIKS.PANGKALAN + dO.pangkalanId, 'pangkalan');
            this._sesuaikanKuota(pgk, dO, 0);
        }
        dO.catatan = alasan;
        this._ubahStatus(ctx, dO, STATUS_DO.DIBATALKAN, this._waktu(ctx));
        await this._tulis(ctx, PREFIKS.DO + doId, dO);
        if (pgk) await this._tulis(ctx, PREFIKS.PANGKALAN + pgk.pangkalanId, pgk);
        this._event(ctx, t.event, { doId, alasan });
        return JSON.stringify(dO);
    }

    // ------------------------------------------------------------------
    // Fungsi 12. Pangkalan menjual ke penerima subsidi
    // ------------------------------------------------------------------
    async JualKePenerima(ctx, trxId, penerimaId, jumlah) {
        this._wajibPeran(ctx, PERAN.PANGKALAN);
        this._id('trxId', trxId);
        this._id('penerimaId', penerimaId);
        const jml = this._bilanganPositif('jumlah', jumlah);
        const penjual = ctx.clientIdentity.getAttributeValue('pangkalanId');
        if (!penjual) {
            throw galat(KODE.AKSES_DITOLAK, 'identitas pemanggil tidak memuat atribut pangkalanId');
        }

        if (await this._ada(ctx, PREFIKS.TRX + trxId)) {
            throw galat(KODE.DUPLIKAT, `transaksi ${trxId} sudah ada`);
        }
        const pnr = await this._wajibAda(ctx, PREFIKS.PENERIMA + penerimaId, 'penerima');
        if (pnr.pangkalanId !== penjual) {                                 // BR-07: penerima terdaftar di pangkalan penjual
            throw galat(KODE.PENERIMA_TIDAK_SESUAI, `penerima ${penerimaId} tidak terdaftar pada pangkalan ${penjual}`);
        }
        const pgk = await this._wajibAda(ctx, PREFIKS.PANGKALAN + penjual, 'pangkalan');
        this._pangkalanAktif(pgk);                                         // BR-04
        const waktu = this._waktu(ctx);
        const periode = waktu.slice(0, 7);
        const terpakai = pnr.periode === periode ? pnr.kuotaTerpakai : 0;
        if (terpakai + jml > pnr.kuotaBulanan) {                           // BR-07: kuota penerima
            throw galat(KODE.KUOTA_PENERIMA_TERLAMPAUI,
                `kuota terpakai ${terpakai} + ${jml} melebihi kuota bulanan penerima ${pnr.kuotaBulanan}`);
        }
        if (pgk.stokIsi < jml) {                                           // BR-08: stok cukup
            throw galat(KODE.STOK_KURANG, `stok pangkalan ${pgk.stokIsi} kurang dari ${jml}`);
        }

        pnr.periode = periode;
        pnr.kuotaTerpakai = terpakai + jml;
        pgk.stokIsi -= jml;
        const trx = { tipe: 'TransaksiPenjualan', trxId, penerimaId, pangkalanId: penjual, jumlah: jml, waktu };
        await this._tulis(ctx, PREFIKS.TRX + trxId, trx);
        await this._tulis(ctx, PREFIKS.PENERIMA + penerimaId, pnr);
        await this._tulis(ctx, PREFIKS.PANGKALAN + penjual, pgk);
        this._event(ctx, 'PenjualanTercatat', { trxId, pangkalanId: penjual, jumlah: jml });
        return JSON.stringify(trx);
    }

    // ------------------------------------------------------------------
    // Fungsi 15. Query DO menurut status (semua organisasi)
    // Memakai getStateByRange agar jalan di LevelDB maupun CouchDB, tanpa indeks.
    // Untuk data besar, ganti dengan rich query CouchDB (getQueryResult) dan indeks.
    // ------------------------------------------------------------------
    async DaftarDOPerStatus(ctx, status) {
        this._wajibPeran(ctx, ...Object.values(PERAN));
        if (!Object.values(STATUS_DO).includes(status)) {
            throw galat(KODE.INPUT_TIDAK_VALID, `status harus salah satu dari ${Object.values(STATUS_DO).join(', ')}`);
        }
        const semua = await this._pindai(ctx, PREFIKS.DO);
        return JSON.stringify(semua.filter(d => d.status === status));
    }

    // ------------------------------------------------------------------
    // Fungsi 16. Rekap bulanan satu pangkalan (pengganti laporan manual)
    // DO dihitung pada bulan pengajuannya, penjualan pada bulan transaksinya.
    // ------------------------------------------------------------------
    async LaporanBulanan(ctx, pangkalanId, periode) {
        this._wajibPeran(ctx, ...Object.values(PERAN));
        this._id('pangkalanId', pangkalanId);
        if (typeof periode !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(periode)) {
            throw galat(KODE.INPUT_TIDAK_VALID, 'periode harus berformat YYYY-MM');
        }
        const pgk = await this._wajibAda(ctx, PREFIKS.PANGKALAN + pangkalanId, 'pangkalan');

        const perStatus = {};
        let totalDipesan = 0, totalDiterima = 0;
        for (const d of await this._pindai(ctx, PREFIKS.DO)) {
            if (d.pangkalanId !== pangkalanId || d.tahap[0].waktu.slice(0, 7) !== periode) continue;
            perStatus[d.status] = (perStatus[d.status] || 0) + 1;
            totalDipesan += d.jumlahDO;
            if (d.status === STATUS_DO.DITERIMA) totalDiterima += d.jumlahDiterimaPangkalan;
        }
        let jumlahTransaksi = 0, totalTerjual = 0;
        for (const x of await this._pindai(ctx, PREFIKS.TRX)) {
            if (x.pangkalanId !== pangkalanId || x.waktu.slice(0, 7) !== periode) continue;
            jumlahTransaksi += 1;
            totalTerjual += x.jumlah;
        }
        return JSON.stringify({
            pangkalanId, periode,
            kuotaBulanan: pgk.kuotaBulanan,
            kuotaTerpakai: pgk.periode === periode ? pgk.kuotaTerpakai : null,   // hanya diketahui untuk periode berjalan
            stokSaatIni: pgk.stokIsi,
            deliveryOrder: { perStatus, totalDipesan, totalDiterima },
            penjualan: { jumlahTransaksi, totalTerjual }
        });
    }

    // ------------------------------------------------------------------
    // Fungsi 13. Query satu aset (semua organisasi)
    // ------------------------------------------------------------------
    async BacaAset(ctx, kunci) {
        this._wajibPeran(ctx, ...Object.values(PERAN));
        this._kunciAset(kunci);
        const aset = await this._wajibAda(ctx, kunci, 'aset');
        return JSON.stringify(aset);
    }

    // ------------------------------------------------------------------
    // Fungsi 14. Riwayat perubahan aset lewat getHistoryForKey (semua organisasi)
    // ------------------------------------------------------------------
    async RiwayatAset(ctx, kunci) {
        this._wajibPeran(ctx, ...Object.values(PERAN));
        this._kunciAset(kunci);
        const iterator = await ctx.stub.getHistoryForKey(kunci);
        const hasil = [];
        try {
            let res = await iterator.next();
            while (!res.done) {
                const v = res.value;
                hasil.push({
                    txId: v.txId !== undefined ? v.txId : v.tx_id,
                    waktu: this._detikKeIso(v.timestamp),
                    dihapus: !!(v.isDelete !== undefined ? v.isDelete : v.is_delete),
                    nilai: v.value && v.value.length ? JSON.parse(v.value.toString('utf8')) : null
                });
                res = await iterator.next();
            }
        } finally {
            await iterator.close();
        }
        if (hasil.length === 0) {
            throw galat(KODE.TIDAK_DITEMUKAN, `aset ${kunci} tidak ditemukan`);
        }
        return JSON.stringify(hasil);
    }

    // ==================================================================
    // Pembantu internal (bukan transaksi)
    // ==================================================================

    // BR-01: organisasi pemanggil diperiksa dari MSP ID identitas klien.
    _wajibPeran(ctx, ...peranBoleh) {
        const msp = ctx.clientIdentity.getMSPID();
        const peran = this._peranPemanggil(ctx, msp);
        if (!peran || !peranBoleh.includes(peran)) {
            throw galat(KODE.AKSES_DITOLAK, `organisasi ${msp} tidak berhak memanggil fungsi ini`);
        }
        return peran;
    }

    _peranPemanggil(ctx, msp) {
        const titipan = PERAN_TEST_NETWORK[msp];
        if (!titipan) return ROLE_BY_MSP[msp];
        const peran = ctx.clientIdentity.getAttributeValue(ATRIBUT_PERAN);
        return titipan.includes(peran) ? peran : undefined;
    }

    // BR-01: agen dan pangkalan hanya boleh bertindak atas aset miliknya
    // (atribut identitas agenId / pangkalanId dibandingkan dengan isi aset).
    _pemanggilAdalah(ctx, namaAtribut, nilaiAset, deskripsi) {
        const nilai = ctx.clientIdentity.getAttributeValue(namaAtribut);
        if (!nilai || nilai !== nilaiAset) {
            throw galat(KODE.AKSES_DITOLAK, `pemanggil bukan ${deskripsi}`);
        }
    }

    _pangkalanAktif(pgk) {
        if (pgk.status !== STATUS_PANGKALAN.AKTIF) {
            throw galat(KODE.PANGKALAN_DIBEKUKAN, `pangkalan ${pgk.pangkalanId} berstatus ${pgk.status}`);
        }
    }

    // BR-03: kuotaTerpakai + jumlah <= kuotaBulanan. Bila periode (bulan) sudah
    // berganti, kuota terpakai dihitung dari nol.
    _cekKuota(pgk, jumlah, waktu) {
        const terpakai = pgk.periode === waktu.slice(0, 7) ? pgk.kuotaTerpakai : 0;
        if (terpakai + jumlah > pgk.kuotaBulanan) {
            throw galat(KODE.KUOTA_TERLAMPAUI,
                `kuota terpakai ${terpakai} + ${jumlah} melebihi kuota bulanan ${pgk.kuotaBulanan}`);
        }
    }

    // Kuota yang direservasi DO tercatat pada periode (bulan) saat DO diterbitkan.
    // Koreksi (realisasi atau pengembalian) hanya berlaku bila hitungan kuota pangkalan
    // masih berada pada periode itu; reservasi bulan lama sudah hangus saat periode berganti.
    // kuotaBaru = jumlah yang direalisasikan (0 bila DO dibatalkan).
    _sesuaikanKuota(pgk, dO, kuotaBaru) {
        const terbit = dO.tahap.find(t => t.status === STATUS_DO.DITERBITKAN);
        if (terbit && pgk.periode === terbit.waktu.slice(0, 7)) {
            pgk.kuotaTerpakai = Math.max(0, pgk.kuotaTerpakai - dO.jumlahDO + kuotaBaru);
        }
    }

    // Membaca semua aset berawalan tertentu. Kunci diurutkan leksikal oleh ledger.
    async _pindai(ctx, prefiks) {
        const iterator = await ctx.stub.getStateByRange(prefiks, prefiks + '\u{10FFFF}');
        const hasil = [];
        try {
            let res = await iterator.next();
            while (!res.done) {
                hasil.push(JSON.parse(Buffer.from(res.value.value).toString('utf8')));
                res = await iterator.next();
            }
        } finally {
            await iterator.close();
        }
        return hasil;
    }

    _segarkanPeriode(pgk, waktu) {
        const periode = waktu.slice(0, 7);
        if (pgk.periode !== periode) {
            pgk.periode = periode;
            pgk.kuotaTerpakai = 0;
        }
    }

    _ubahStatus(ctx, dO, statusBaru, waktu) {
        dO.status = statusBaru;
        dO.tahap.push(this._tahap(ctx, statusBaru, waktu));
    }

    _tahap(ctx, status, waktu) {
        return { status, waktu, oleh: ctx.clientIdentity.getMSPID() };
    }

    // Stempel waktu transaksi (sama di semua peer endorser), bukan jam lokal.
    _waktu(ctx) {
        const stub = ctx.stub;
        if (typeof stub.getDateTimestamp === 'function') {
            return stub.getDateTimestamp().toISOString();
        }
        return this._detikKeIso(stub.getTxTimestamp());
    }

    _detikKeIso(ts) {
        const s = ts.seconds;
        const detik = (s && typeof s.toNumber === 'function') ? s.toNumber() : Number(s);
        const nanos = Number(ts.nanos || 0);
        return new Date(detik * 1000 + Math.floor(nanos / 1e6)).toISOString();
    }

    _event(ctx, nama, muatan) {
        ctx.stub.setEvent(nama, Buffer.from(JSON.stringify(muatan)));
    }

    async _baca(ctx, kunci) {
        const data = await ctx.stub.getState(kunci);
        if (!data || data.length === 0) return null;
        return JSON.parse(data.toString('utf8'));
    }

    async _ada(ctx, kunci) {
        const data = await ctx.stub.getState(kunci);
        return !!(data && data.length > 0);
    }

    async _wajibAda(ctx, kunci, jenis) {
        const aset = await this._baca(ctx, kunci);
        if (!aset) throw galat(KODE.TIDAK_DITEMUKAN, `${jenis} ${kunci} tidak ditemukan`);
        return aset;
    }

    async _tulis(ctx, kunci, aset) {
        await ctx.stub.putState(kunci, Buffer.from(JSON.stringify(aset)));
    }

    // BR-09: validasi input.
    _id(nama, nilai) {
        if (typeof nilai !== 'string' || !POLA_ID.test(nilai)) {
            throw galat(KODE.INPUT_TIDAK_VALID, `${nama} harus 3-40 karakter (huruf, angka, _ atau -)`);
        }
    }

    _teks(nama, nilai) {
        if (typeof nilai !== 'string' || nilai.trim().length === 0 || nilai.length > 100) {
            throw galat(KODE.INPUT_TIDAK_VALID, `${nama} tidak boleh kosong dan maksimal 100 karakter`);
        }
    }

    _bilanganPositif(nama, nilai) {
        const teks = String(nilai);
        if (!POLA_BILANGAN.test(teks) || Number(teks) <= 0 || !Number.isSafeInteger(Number(teks))) {
            throw galat(KODE.INPUT_TIDAK_VALID, `${nama} harus bilangan bulat positif`);
        }
        return Number(teks);
    }

    _boolean(nama, nilai) {
        if (nilai === true || nilai === 'true') return true;
        if (nilai === false || nilai === 'false') return false;
        throw galat(KODE.INPUT_TIDAK_VALID, `${nama} harus true atau false`);
    }

    _kunciAset(kunci) {
        if (typeof kunci !== 'string' || !Object.values(PREFIKS).some(p => kunci.startsWith(p))) {
            throw galat(KODE.INPUT_TIDAK_VALID, 'kunci harus berawalan PGK#, DO#, PNR#, atau TRX#');
        }
    }
}

module.exports = { LpgContract, ROLE_BY_MSP };
