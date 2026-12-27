'use strict';

const { galat, KODE } = require('./errors');

// Status aset DeliveryOrder dan Pangkalan (Subbab 4.4 laporan).
const STATUS_DO = Object.freeze({
    DIAJUKAN: 'DIAJUKAN',
    DITERBITKAN: 'DITERBITKAN',
    TERISI: 'TERISI',
    DITERIMA_AGEN: 'DITERIMA_AGEN',
    DIKIRIM: 'DIKIRIM',
    DITERIMA: 'DITERIMA',
    SELISIH: 'SELISIH',
    DIBATALKAN: 'DIBATALKAN'
});

const STATUS_PANGKALAN = Object.freeze({ AKTIF: 'AKTIF', DIBEKUKAN: 'DIBEKUKAN' });

// Peran pemanggil. Dipetakan dari MSP ID organisasi (lihat ROLE_BY_MSP di kontrak).
const PERAN = Object.freeze({
    SPBE: 'SPBE',
    AGEN: 'AGEN',
    PANGKALAN: 'PANGKALAN',
    DISPERINDAG: 'DISPERINDAG'
});

// Tabel transisi T1-T14, sesuai Lampiran B laporan.
// aset: 'DO' atau 'PGK'. dari: null berarti aset belum ada.
// implemented: true = fungsi pada kontrak sudah dibuat.
const TRANSISI = Object.freeze([
    { id: 'T1',  aset: 'DO',  dari: null,                       fungsi: 'AjukanPesananIsi',    peran: PERAN.AGEN,        ke: STATUS_DO.DIAJUKAN,      event: 'PesananDiajukan',    implemented: true },
    { id: 'T2',  aset: 'DO',  dari: STATUS_DO.DIAJUKAN,         fungsi: 'TerbitkanDO',         peran: PERAN.SPBE,        ke: STATUS_DO.DITERBITKAN,   event: 'DOTerbit',           implemented: true },
    { id: 'T3',  aset: 'DO',  dari: STATUS_DO.DITERBITKAN,      fungsi: 'CatatHasilIsi',       peran: PERAN.SPBE,        ke: STATUS_DO.TERISI,        event: 'IsiSelesai',         implemented: true },
    { id: 'T4',  aset: 'DO',  dari: STATUS_DO.TERISI,           fungsi: 'TerimaDiAgen',        peran: PERAN.AGEN,        ke: STATUS_DO.DITERIMA_AGEN, event: 'TabungDiterimaAgen', implemented: true },
    { id: 'T5',  aset: 'DO',  dari: STATUS_DO.TERISI,           fungsi: 'TerimaDiAgen',        peran: PERAN.AGEN,        ke: STATUS_DO.SELISIH,       event: 'SelisihTerdeteksi',  implemented: true },
    { id: 'T6',  aset: 'DO',  dari: STATUS_DO.DITERIMA_AGEN,    fungsi: 'KirimTabung',         peran: PERAN.AGEN,        ke: STATUS_DO.DIKIRIM,       event: 'TabungDikirim',      implemented: true },
    { id: 'T7',  aset: 'DO',  dari: STATUS_DO.DIKIRIM,          fungsi: 'TerimaDiPangkalan',   peran: PERAN.PANGKALAN,   ke: STATUS_DO.DITERIMA,      event: 'TabungDiterima',     implemented: true },
    { id: 'T8',  aset: 'DO',  dari: STATUS_DO.DIKIRIM,          fungsi: 'TerimaDiPangkalan',   peran: PERAN.PANGKALAN,   ke: STATUS_DO.SELISIH,       event: 'SelisihTerdeteksi',  implemented: true },
    { id: 'T9',  aset: 'DO',  dari: STATUS_DO.SELISIH,          fungsi: 'SelesaikanSelisih',   peran: PERAN.DISPERINDAG, ke: STATUS_DO.DITERIMA_AGEN, event: 'SelisihSelesai',     implemented: true },
    { id: 'T10', aset: 'DO',  dari: STATUS_DO.SELISIH,          fungsi: 'SelesaikanSelisih',   peran: PERAN.DISPERINDAG, ke: STATUS_DO.DITERIMA,      event: 'SelisihSelesai',     implemented: true },
    { id: 'T11', aset: 'DO',  dari: STATUS_DO.DIAJUKAN,         fungsi: 'BatalkanDO',          peran: PERAN.AGEN,        ke: STATUS_DO.DIBATALKAN,    event: 'DOBatal',            implemented: true },
    { id: 'T12', aset: 'DO',  dari: STATUS_DO.DITERBITKAN,      fungsi: 'BatalkanDO',          peran: PERAN.SPBE, peranTambahan: [PERAN.AGEN], ke: STATUS_DO.DIBATALKAN,    event: 'DOBatal',            implemented: true },
    { id: 'T13', aset: 'PGK', dari: STATUS_PANGKALAN.AKTIF,     fungsi: 'UbahStatusPangkalan', peran: PERAN.DISPERINDAG, ke: STATUS_PANGKALAN.DIBEKUKAN, event: null,              implemented: true },
    { id: 'T14', aset: 'PGK', dari: STATUS_PANGKALAN.DIBEKUKAN, fungsi: 'UbahStatusPangkalan', peran: PERAN.DISPERINDAG, ke: STATUS_PANGKALAN.AKTIF,    event: null,               implemented: true }
]);

// BR-02, bagian 1: apakah fungsi ini boleh dipanggil dari status asal tersebut?
function pastikanBolehDari(fungsi, dari) {
    const ada = TRANSISI.some(t => t.fungsi === fungsi && t.dari === dari);
    if (!ada) {
        throw galat(KODE.TRANSISI_TIDAK_SAH,
            `${fungsi} tidak boleh dipanggil dari status ${dari === null ? '(belum ada)' : dari}`);
    }
}

// BR-02, bagian 2: pastikan pasangan (fungsi, dari, ke) benar-benar ada di tabel.
// Mengembalikan baris transisinya supaya kontrak tahu nama event.
function ambilTransisi(fungsi, dari, ke) {
    const t = TRANSISI.find(x => x.fungsi === fungsi && x.dari === dari && x.ke === ke);
    if (!t) {
        throw galat(KODE.TRANSISI_TIDAK_SAH,
            `transisi ${dari === null ? '(belum ada)' : dari} -> ${ke} oleh ${fungsi} tidak ada pada tabel`);
    }
    return t;
}

module.exports = { STATUS_DO, STATUS_PANGKALAN, PERAN, TRANSISI, pastikanBolehDari, ambilTransisi };
