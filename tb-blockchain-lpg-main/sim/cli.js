#!/usr/bin/env node
'use strict';

// CLI simulator localhost.
//   node sim/cli.js demo                       jalankan skenario demo Cek Poin 2
//   node sim/cli.js reset                      hapus state tersimpan
//   node sim/cli.js invoke --as AgenMSP --id AGN01 AjukanPesananIsi DO001 PGK001 50
//   node sim/cli.js query  --as DisperindagMSP BacaAset DO#DO001
//   node sim/cli.js riwayat                    tampilkan jejak semua transaksi
// --id mengisi atribut identitas: agenId (AgenMSP) atau pangkalanId (PangkalanMSP).

const fs = require('fs');
const path = require('path');
const { LpgContract } = require('../chaincode');
const { MockLedger, PEMANGGIL: P } = require('./mockLedger');

const BERKAS = path.join(__dirname, 'state.json');

function parseArgs(argv) {
    const opsi = {}; const sisa = [];
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--as') opsi.as = argv[++i];
        else if (argv[i] === '--id') opsi.id = argv[++i];
        else sisa.push(argv[i]);
    }
    return { opsi, sisa };
}

function pemanggilDari(opsi) {
    if (!opsi.as) throw new Error('wajib --as <MSP>, misalnya --as AgenMSP --id AGN01');
    const attrs = {};
    if (opsi.id) {
        if (opsi.as === 'AgenMSP') attrs.agenId = opsi.id;
        else if (opsi.as === 'PangkalanMSP') attrs.pangkalanId = opsi.id;
        else throw new Error('--id hanya untuk AgenMSP atau PangkalanMSP');
    }
    return { msp: opsi.as, attrs };
}

function tampilkan(label, pemanggil, fungsi, args, r, ledger) {
    const siapa = pemanggil.msp + (Object.keys(pemanggil.attrs || {}).length ? ` (${Object.entries(pemanggil.attrs).map(([k, v]) => `${k}=${v}`).join(', ')})` : '');
    console.log(`${label}${siapa} -> ${fungsi}(${args.join(', ')})`);
    if (r.ok) {
        console.log(`   DITERIMA  ${r.txId}`);
        if (r.event) console.log(`   event     ${r.event.nama} ${JSON.stringify(r.event.payload)}`);
    } else {
        console.log(`   DITOLAK   ${r.galat}`);
    }
}

async function demo() {
    const kontrak = new LpgContract();
    const L = new MockLedger();
    const lihat = (k) => { const a = L.ambil(k); return a ? a.status : '(belum ada)'; };
    let n = 0;
    const langkah = async (judul, pemanggil, fungsi, ...args) => {
        console.log(`\n[${++n}] ${judul}`);
        const sebelum = fungsi === 'DaftarkanPangkalan' || fungsi === 'AjukanPesananIsi' ? null : lihat('DO#' + args[0]);
        const r = await L.invoke(kontrak, fungsi, args, pemanggil);
        tampilkan('', pemanggil, fungsi, args, r, L);
        if (r.ok && sebelum !== null && args[0] && String(args[0]).startsWith('DO')) {
            console.log(`   status    ${sebelum} -> ${lihat('DO#' + args[0])}`);
        }
        return r;
    };

    console.log('=== Demo chaincode LPG 3 kg (ledger tiruan localhost) ===');
    const AGEN = P.agen('AGN01');
    const PGK = P.pangkalan('PGK001');

    await langkah('Disperindag mendaftarkan pangkalan (kuota 500 tabung/bulan)', P.disperindag, 'DaftarkanPangkalan', 'PGK001', 'Pangkalan Maju', 'AGN01', '500');
    await langkah('Agen mengajukan pesanan isi 100 tabung -> aset DO terbentuk', AGEN, 'AjukanPesananIsi', 'DO001', 'PGK001', '100');
    await langkah('[U12] Pangkalan mencoba mengajukan pesanan (bukan haknya)', PGK, 'AjukanPesananIsi', 'DO002', 'PGK001', '10');
    await langkah('[U14] SPBE mencatat hasil isi sebelum DO diterbitkan (urutan salah)', P.spbe, 'CatatHasilIsi', 'DO001', '100', 'true');
    await langkah('SPBE menerbitkan DO, kuota direservasi', P.spbe, 'TerbitkanDO', 'DO001');
    await langkah('[U15] SPBE mencatat hasil isi, uji bocor GAGAL', P.spbe, 'CatatHasilIsi', 'DO001', '100', 'false');
    await langkah('SPBE mencatat hasil isi, uji bocor lolos', P.spbe, 'CatatHasilIsi', 'DO001', '100', 'true');
    await langkah('Agen menerima 100 tabung di gudang', AGEN, 'TerimaDiAgen', 'DO001', '100');
    await langkah('Agen mengirim 100 tabung dengan sopir SOPIR01', AGEN, 'KirimTabung', 'DO001', 'SOPIR01', '100');
    await langkah('Pangkalan menerima hanya 95 tabung -> SELISIH', PGK, 'TerimaDiPangkalan', 'DO001', '95');

    await langkah('Disperindag memutuskan selisih: diterima 95, stok dan kuota disesuaikan', P.disperindag, 'SelesaikanSelisih', 'DO001', 'Susut 5 tabung di perjalanan, diterima 95');
    await langkah('Disperindag mendaftarkan penerima subsidi (ID samaran, kuota 3 tabung/bulan)', P.disperindag, 'DaftarkanPenerima', 'PNR001', 'PGK001', 'RUMAH_TANGGA', '3');
    await langkah('Pangkalan menjual 2 tabung ke penerima', PGK, 'JualKePenerima', 'TRX001', 'PNR001', '2');
    await langkah('[U18] Pangkalan menjual 2 tabung lagi, melebihi kuota penerima', PGK, 'JualKePenerima', 'TRX002', 'PNR001', '2');
    await langkah('Agen mengajukan DO kedua (30 tabung)', AGEN, 'AjukanPesananIsi', 'DO002', 'PGK001', '30');
    await langkah('SPBE menerbitkan DO002, kuota direservasi', P.spbe, 'TerbitkanDO', 'DO002');
    await langkah('Agen membatalkan DO002, kuota dikembalikan', AGEN, 'BatalkanDO', 'DO002', 'Pesanan ditunda pangkalan');
    await langkah('Disperindag membekukan pangkalan', P.disperindag, 'UbahStatusPangkalan', 'PGK001', 'DIBEKUKAN', 'Pemeriksaan stok');
    await langkah('[U19] Agen mengajukan pesanan untuk pangkalan beku', AGEN, 'AjukanPesananIsi', 'DO003', 'PGK001', '10');

    console.log('\n--- Query ---');
    const perStatus = await L.invoke(kontrak, 'DaftarDOPerStatus', ['DIBATALKAN'], P.disperindag, { commit: false });
    console.log(`DaftarDOPerStatus(DIBATALKAN): ${perStatus.hasil.map(d => d.doId).join(', ')}`);
    const lap = await L.invoke(kontrak, 'LaporanBulanan', ['PGK001', '2026-01'], P.disperindag, { commit: false });
    console.log(`LaporanBulanan(PGK001, 2026-01): ${JSON.stringify(lap.hasil)}`);

    console.log('\n--- Hasil akhir ---');
    const dO = L.ambil('DO#DO001'); const pgk = L.ambil('PGK#PGK001');
    console.log(`DO001: status ${dO.status}, titik selisih ${dO.titikSelisih}, dimuat ${dO.jumlahDimuat}, diterima pangkalan ${dO.jumlahDiterimaPangkalan}`);
    console.log(`PGK001: kuota terpakai ${pgk.kuotaTerpakai}/${pgk.kuotaBulanan}, stok ${pgk.stokIsi}`);

    console.log('\n--- RiwayatAset DO#DO001 (getHistoryForKey) ---');
    const rw = await L.invoke(kontrak, 'RiwayatAset', ['DO#DO001'], P.disperindag, { commit: false });
    for (const h of rw.hasil) console.log(`${h.waktu}  ${h.txId}  ${h.nilai.status}`);

    const tx = L.log.filter(x => x.commit), query = L.log.length - tx.length, ditolak = tx.filter(x => !x.ok).length;
    console.log(`\nRingkasan: ${tx.length} transaksi (${tx.length - ditolak} diterima, ${ditolak} ditolak) dan ${query} query.`);
}

async function main() {
    const [cmd, ...rest] = process.argv.slice(2);
    if (cmd === 'demo') return demo();
    if (cmd === 'reset') { if (fs.existsSync(BERKAS)) fs.unlinkSync(BERKAS); console.log('state dihapus'); return; }

    const L = new MockLedger();
    if (fs.existsSync(BERKAS)) L.muat(BERKAS);
    const kontrak = new LpgContract();

    if (cmd === 'riwayat') {
        for (const x of L.log) console.log(`${x.waktu} ${x.txId} ${x.ok ? 'OK    ' : 'DITOLAK'} ${x.pemanggil.msp} ${x.fungsi}(${x.args.join(', ')})${x.ok ? '' : '  ' + x.galat}`);
        return;
    }
    if (cmd === 'invoke' || cmd === 'query') {
        const { opsi, sisa } = parseArgs(rest);
        const [fungsi, ...args] = sisa;
        const pemanggil = pemanggilDari(opsi);
        const r = await L.invoke(kontrak, fungsi, args, pemanggil, { commit: cmd === 'invoke' });
        if (cmd === 'query' && r.ok) console.log(JSON.stringify(r.hasil, null, 2));
        else tampilkan('', pemanggil, fungsi, args, r, L);
        if (cmd === 'invoke') L.simpan(BERKAS);
        process.exitCode = r.ok ? 0 : 1;
        return;
    }
    console.log('Perintah: demo | reset | invoke | query | riwayat (lihat komentar di sim/cli.js)');
}

main().catch(e => { console.error(e.message); process.exit(2); });
