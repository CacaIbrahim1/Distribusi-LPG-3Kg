'use strict';

// Ledger tiruan di memori untuk menjalankan chaincode di localhost tanpa jaringan Fabric.
// Hanya meniru bagian ChaincodeStub dan ClientIdentity yang dipakai kontrak, dan
// mengikuti perilaku Fabric yang penting:
//  - getState membaca state yang sudah ter-commit, TIDAK melihat putState dalam transaksi yang sama;
//  - penulisan baru berlaku bila transaksi selesai tanpa galat (galat = seluruh penulisan dibuang);
//  - paling banyak satu event per transaksi (setEvent terakhir yang berlaku);
//  - stempel waktu berasal dari transaksi, bukan jam lokal.
// Yang TIDAK ditiru: endorsement, orderer, MVCC, CouchDB. Lihat README bagian batasan.

const fs = require('fs');

class MockLedger {
    constructor(opsi = {}) {
        this.state = new Map();        // kunci -> string JSON
        this.history = new Map();      // kunci -> [{txId, timestamp, isDelete, value}]
        this.log = [];                 // jejak semua transaksi
        this.txCounter = 0;
        this.waktuMs = Date.parse(opsi.waktuAwal || '2026-01-05T08:00:00.000Z');
        this.langkahDetik = opsi.langkahDetik === undefined ? 60 : opsi.langkahDetik;
    }

    atur(iso) { this.waktuMs = Date.parse(iso); }

    // Isi state langsung (untuk menyiapkan data uji, misalnya pangkalan DIBEKUKAN).
    seed(kunci, objek) {
        this.state.set(kunci, JSON.stringify(objek));
    }

    ambil(kunci) {
        const s = this.state.get(kunci);
        return s === undefined ? null : JSON.parse(s);
    }

    /**
     * Menjalankan satu transaksi chaincode.
     * @param kontrak  instance kontrak
     * @param fungsi   nama fungsi transaksi
     * @param args     argumen (diubah ke string seperti pada Fabric)
     * @param pemanggil {msp: 'AgenMSP', attrs: {agenId: 'AGN01'}}
     * @param opsi     {commit: false} untuk evaluasi tanpa menulis (query)
     */
    async invoke(kontrak, fungsi, args, pemanggil, opsi = {}) {
        const commit = opsi.commit !== false;
        const txId = 'tx' + String(++this.txCounter).padStart(6, '0');
        const waktuMs = this.waktuMs;
        const tulis = new Map();
        let event = null;
        const self = this;

        const stub = {
            getTxID: () => txId,
            getState: async (k) => {
                const s = self.state.get(k);
                return s === undefined ? Buffer.alloc(0) : Buffer.from(s, 'utf8');
            },
            putState: async (k, v) => { tulis.set(k, Buffer.from(v).toString('utf8')); },
            getStateByRange: async (awal, akhir) => {
                const kunci = [...self.state.keys()].filter(k => k >= awal && k < akhir).sort();
                let i = 0;
                return {
                    next: async () => (i < kunci.length
                        ? { value: { key: kunci[i], value: Buffer.from(self.state.get(kunci[i++]), 'utf8') }, done: false }
                        : { value: undefined, done: true }),
                    close: async () => {}
                };
            },
            getHistoryForKey: async (k) => {
                // Seperti peer Fabric: perubahan terbaru dikembalikan lebih dulu.
                const daftar = (self.history.get(k) || []).slice().reverse();
                let i = 0;
                return {
                    next: async () => (i < daftar.length ? { value: daftar[i++], done: false } : { value: undefined, done: true }),
                    close: async () => {}
                };
            },
            setEvent: (nama, payload) => { event = { nama, payload: JSON.parse(Buffer.from(payload).toString('utf8')) }; },
            getDateTimestamp: () => new Date(waktuMs),
            getTxTimestamp: () => ({ seconds: Math.floor(waktuMs / 1000), nanos: (waktuMs % 1000) * 1e6 })
        };
        const identitas = {
            getMSPID: () => pemanggil.msp,
            getAttributeValue: (nama) => (pemanggil.attrs && pemanggil.attrs[nama] !== undefined ? pemanggil.attrs[nama] : null),
            getID: () => `x509::/CN=${pemanggil.msp}`
        };
        const ctx = { stub, clientIdentity: identitas };

        const catat = { txId, waktu: new Date(waktuMs).toISOString(), fungsi, args: args.map(String), pemanggil, commit };
        try {
            if (typeof fungsi !== 'string' || fungsi.startsWith('_') || typeof kontrak[fungsi] !== 'function'
                || ['constructor', 'beforeTransaction', 'afterTransaction', 'unknownTransaction', 'createContext'].includes(fungsi)) {
                throw new Error(`fungsi ${fungsi} tidak ada pada chaincode`);
            }
            const hasil = await kontrak[fungsi](ctx, ...args.map(String));
            if (commit) {
                for (const [k, v] of tulis) {
                    this.state.set(k, v);
                    if (!this.history.has(k)) this.history.set(k, []);
                    this.history.get(k).push({
                        txId,
                        timestamp: { seconds: Math.floor(waktuMs / 1000), nanos: (waktuMs % 1000) * 1e6 },
                        isDelete: false,
                        value: Buffer.from(v, 'utf8')
                    });
                }
            }
            Object.assign(catat, { ok: true, event: commit ? event : null });
            this.log.push(catat);
            if (commit) this.waktuMs += this.langkahDetik * 1000;
            return { ok: true, txId, hasil: hasil === undefined || hasil === '' ? hasil : tryParse(hasil), event: commit ? event : null };
        } catch (e) {
            Object.assign(catat, { ok: false, galat: e.message });
            this.log.push(catat);
            if (commit) this.waktuMs += this.langkahDetik * 1000;
            return { ok: false, txId, galat: e.message, kode: e.code || null };
        }
    }

    simpan(berkas) {
        const data = {
            waktuMs: this.waktuMs, txCounter: this.txCounter,
            state: [...this.state.entries()],
            history: [...this.history.entries()].map(([k, arr]) => [k, arr.map(h => ({ ...h, value: h.value.toString('utf8') }))]),
            log: this.log
        };
        fs.writeFileSync(berkas, JSON.stringify(data, null, 2), 'utf8');
    }

    muat(berkas) {
        const d = JSON.parse(fs.readFileSync(berkas, 'utf8'));
        this.waktuMs = d.waktuMs; this.txCounter = d.txCounter; this.log = d.log;
        this.state = new Map(d.state);
        this.history = new Map(d.history.map(([k, arr]) => [k, arr.map(h => ({ ...h, value: Buffer.from(h.value, 'utf8') }))]));
    }
}

function tryParse(s) {
    try { return JSON.parse(s); } catch (e) { return s; }
}

// Pemanggil siap pakai untuk uji dan demo.
const PEMANGGIL = {
    disperindag: { msp: 'DisperindagMSP', attrs: {} },
    spbe: { msp: 'SPBEMSP', attrs: {} },
    agen: (id) => ({ msp: 'AgenMSP', attrs: { agenId: id } }),
    pangkalan: (id) => ({ msp: 'PangkalanMSP', attrs: { pangkalanId: id } })
};

module.exports = { MockLedger, PEMANGGIL };
