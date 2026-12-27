'use strict';

// Kode penolakan chaincode. Pesan selalu berbentuk "KODE: uraian" supaya
// klien dan uji dapat mengenali jenis penolakan dari awal pesan.
class LpgError extends Error {
    constructor(code, message) {
        super(`${code}: ${message}`);
        this.name = 'LpgError';
        this.code = code;
    }
}

const KODE = Object.freeze({
    AKSES_DITOLAK: 'AKSES_DITOLAK',               // BR-01 pemanggil tidak berhak
    TRANSISI_TIDAK_SAH: 'TRANSISI_TIDAK_SAH',     // BR-02 status asal tidak sesuai tabel transisi
    KUOTA_TERLAMPAUI: 'KUOTA_TERLAMPAUI',         // BR-03
    PANGKALAN_DIBEKUKAN: 'PANGKALAN_DIBEKUKAN',   // BR-04
    JUMLAH_TIDAK_SAH: 'JUMLAH_TIDAK_SAH',         // BR-05
    GAGAL_UJI_BOCOR: 'GAGAL_UJI_BOCOR',           // BR-06
    KUOTA_PENERIMA_TERLAMPAUI: 'KUOTA_PENERIMA_TERLAMPAUI', // BR-07
    PENERIMA_TIDAK_SESUAI: 'PENERIMA_TIDAK_SESUAI',         // BR-07
    STOK_KURANG: 'STOK_KURANG',                   // BR-08
    INPUT_TIDAK_VALID: 'INPUT_TIDAK_VALID',       // BR-09
    DUPLIKAT: 'DUPLIKAT',                         // BR-09 (ID harus unik)
    TIDAK_DITEMUKAN: 'TIDAK_DITEMUKAN'
});

function galat(kode, pesan) {
    return new LpgError(kode, pesan);
}

module.exports = { LpgError, KODE, galat };
