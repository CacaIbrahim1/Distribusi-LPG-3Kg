'use strict';

// Peran pada test-network fabric-samples (Org1MSP dan Org2MSP) dibaca dari atribut lpg.peran.

const assert = require('assert');
const { LpgContract } = require('../chaincode');
const { MockLedger } = require('../sim/mockLedger');

const identitas = (msp, peran, tambahan = {}) => ({ msp, attrs: { 'lpg.peran': peran, ...tambahan } });
const DISPERINDAG = identitas('Org1MSP', 'DISPERINDAG');
const SPBE = identitas('Org1MSP', 'SPBE');
const AGEN = identitas('Org2MSP', 'AGEN', { agenId: 'AGN01' });
const PANGKALAN = identitas('Org2MSP', 'PANGKALAN', { pangkalanId: 'PGK001' });

describe('Peran pada test-network (Org1MSP dan Org2MSP)', () => {
    let kontrak, L;
    const jalankan = (pemanggil, fungsi, ...args) => L.invoke(kontrak, fungsi, args, pemanggil);
    const daftar = (pemanggil) => jalankan(pemanggil, 'DaftarkanPangkalan', 'PGK001', 'Pangkalan Maju', 'AGN01', '500');

    beforeEach(() => {
        kontrak = new LpgContract();
        L = new MockLedger();
    });

    it('J1: jalur normal berjalan sampai DITERIMA dengan peran dari atribut', async () => {
        const langkah = [
            [DISPERINDAG, 'DaftarkanPangkalan', 'PGK001', 'Pangkalan Maju', 'AGN01', '500'],
            [AGEN, 'AjukanPesananIsi', 'DO001', 'PGK001', '100'],
            [SPBE, 'TerbitkanDO', 'DO001'],
            [SPBE, 'CatatHasilIsi', 'DO001', '100', 'true'],
            [AGEN, 'TerimaDiAgen', 'DO001', '100'],
            [AGEN, 'KirimTabung', 'DO001', 'SOPIR01', '100'],
            [PANGKALAN, 'TerimaDiPangkalan', 'DO001', '100']
        ];
        for (const [pemanggil, fungsi, ...args] of langkah) {
            const r = await jalankan(pemanggil, fungsi, ...args);
            assert.ok(r.ok, `${fungsi}: ${r.galat}`);
        }
        assert.strictEqual(L.ambil('DO#DO001').status, 'DITERIMA');
    });

    it('J2: identitas Org1MSP tanpa atribut lpg.peran ditolak', async () => {
        const r = await daftar({ msp: 'Org1MSP', attrs: {} });
        assert.strictEqual(r.ok, false);
        assert.ok(r.galat.startsWith('AKSES_DITOLAK:'), r.galat);
    });

    it('J3: Org2MSP tidak boleh mengaku sebagai DISPERINDAG', async () => {
        const r = await daftar(identitas('Org2MSP', 'DISPERINDAG'));
        assert.strictEqual(r.ok, false);
        assert.ok(r.galat.startsWith('AKSES_DITOLAK:'), r.galat);
    });

    it('J4: pada peta empat organisasi, atribut lpg.peran diabaikan', async () => {
        const r = await daftar(identitas('AgenMSP', 'DISPERINDAG'));
        assert.strictEqual(r.ok, false);
        assert.ok(r.galat.startsWith('AKSES_DITOLAK:'), r.galat);
    });
});
