#!/usr/bin/env node
'use strict';

// Server demo localhost: membungkus MockLedger dengan API JSON dan menyajikan sim/web/index.html.
// Hanya mendengarkan 127.0.0.1 dan tanpa dependensi tambahan (modul http bawaan Node).
//   npm run web            lalu buka http://localhost:3000
//   PORT=4000 npm run web  untuk port lain

const http = require('http');
const fs = require('fs');
const path = require('path');
const { LpgContract } = require('../chaincode');
const { MockLedger } = require('./mockLedger');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '127.0.0.1';
const HALAMAN = path.join(__dirname, 'web', 'index.html');
const MAKS_BODI = 64 * 1024;

const kontrak = new LpgContract();
let L = new MockLedger();

const MSP_BOLEH = ['SPBEMSP', 'AgenMSP', 'PangkalanMSP', 'DisperindagMSP'];
const FUNGSI_BOLEH = new Set([
    'DaftarkanPangkalan', 'DaftarkanPenerima', 'UbahStatusPangkalan', 'SelesaikanSelisih',
    'AjukanPesananIsi', 'TerimaDiAgen', 'KirimTabung', 'BatalkanDO',
    'TerbitkanDO', 'CatatHasilIsi', 'TerimaDiPangkalan', 'JualKePenerima',
    'BacaAset', 'RiwayatAset', 'DaftarDOPerStatus', 'LaporanBulanan'
]);
const FUNGSI_QUERY = new Set(['BacaAset', 'RiwayatAset', 'DaftarDOPerStatus', 'LaporanBulanan']);

function kirim(res, kode, objek) {
    const isi = JSON.stringify(objek);
    res.writeHead(kode, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(isi);
}

function bacaBodi(req) {
    return new Promise((resolve, reject) => {
        let total = 0; const bagian = [];
        req.on('data', (c) => {
            total += c.length;
            if (total > MAKS_BODI) { reject(new Error('bodi terlalu besar')); req.destroy(); return; }
            bagian.push(c);
        });
        req.on('end', () => {
            try { resolve(bagian.length ? JSON.parse(Buffer.concat(bagian).toString('utf8')) : {}); }
            catch (e) { reject(new Error('JSON tidak valid')); }
        });
        req.on('error', reject);
    });
}

function ringkasState() {
    const hasil = { pangkalan: [], penerima: [], deliveryOrder: [], transaksi: [], waktuSimulasi: new Date(L.waktuMs).toISOString() };
    const peta = { 'PGK#': 'pangkalan', 'PNR#': 'penerima', 'DO#': 'deliveryOrder', 'TRX#': 'transaksi' };
    for (const k of [...L.state.keys()].sort()) {
        for (const [awalan, kelompok] of Object.entries(peta)) {
            if (k.startsWith(awalan)) hasil[kelompok].push({ kunci: k, ...JSON.parse(L.state.get(k)) });
        }
    }
    hasil.log = L.log.slice(-200).reverse();
    return hasil;
}

async function tangani(req, res) {
    // Perlindungan untuk server localhost: tolak Host asing (DNS rebinding) dan POST tanpa
    // Content-Type JSON (permintaan lintas situs tanpa preflight tidak bisa mengirim JSON).
    const host = String(req.headers.host || '');
    if (host !== `localhost:${PORT}` && host !== `127.0.0.1:${PORT}`) return kirim(res, 403, { ok: false, galat: 'host ditolak' });
    if (req.method === 'POST' && !String(req.headers['content-type'] || '').startsWith('application/json')) {
        return kirim(res, 415, { ok: false, galat: 'Content-Type harus application/json' });
    }
    const url = new URL(req.url, `http://${HOST}`);

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(fs.readFileSync(HALAMAN));
    }
    if (req.method === 'GET' && url.pathname === '/api/state') return kirim(res, 200, ringkasState());

    if (req.method === 'POST' && url.pathname === '/api/invoke') {
        const b = await bacaBodi(req);
        if (!FUNGSI_BOLEH.has(b.fungsi)) return kirim(res, 400, { ok: false, galat: 'fungsi tidak dikenal' });
        if (!MSP_BOLEH.includes(b.msp)) return kirim(res, 400, { ok: false, galat: 'organisasi tidak dikenal' });
        if (!Array.isArray(b.args) || b.args.some(a => typeof a !== 'string')) {
            return kirim(res, 400, { ok: false, galat: 'args harus berupa daftar string' });
        }
        const attrs = {};
        if (b.id) {
            if (b.msp === 'AgenMSP') attrs.agenId = String(b.id);
            else if (b.msp === 'PangkalanMSP') attrs.pangkalanId = String(b.id);
        }
        const hasil = await L.invoke(kontrak, b.fungsi, b.args, { msp: b.msp, attrs }, { commit: !FUNGSI_QUERY.has(b.fungsi) });
        return kirim(res, 200, hasil);
    }
    if (req.method === 'POST' && url.pathname === '/api/waktu') {
        const b = await bacaBodi(req);
        const t = Date.parse(b.iso);
        if (!b.iso || Number.isNaN(t)) return kirim(res, 400, { ok: false, galat: 'waktu tidak valid (pakai format ISO)' });
        L.atur(b.iso);
        return kirim(res, 200, { ok: true, waktuSimulasi: new Date(L.waktuMs).toISOString() });
    }
    if (req.method === 'POST' && url.pathname === '/api/reset') {
        L = new MockLedger();
        return kirim(res, 200, { ok: true });
    }
    kirim(res, 404, { ok: false, galat: 'tidak ditemukan' });
}

http.createServer((req, res) => {
    tangani(req, res).catch(e => kirim(res, 400, { ok: false, galat: e.message }));
}).listen(PORT, HOST, () => {
    console.log(`Demo chaincode LPG: http://localhost:${PORT}  (ledger tiruan, data hilang saat server berhenti)`);
});
