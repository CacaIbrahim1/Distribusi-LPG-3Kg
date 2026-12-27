#!/usr/bin/env bash
# Mendaftarkan empat identitas beratribut pada Fabric CA, lalu menjalankan jalur normal,
# transaksi yang harus ditolak, dan query pada test-network. Keluaran disimpan di hasil-uji/.
# Pemakaian: bash deploy/uji-transaksi.sh   (sesudah deploy/pasang-test-network.sh)
# Skenario memakai ID tetap, jadi untuk mengulang jalankan lagi skrip pemasangan lebih dulu.
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/setelan.sh"

[ -d "$TN/organizations/peerOrganizations/org1.example.com" ] ||
    { echo "Jaringan belum menyala. Jalankan dulu: bash deploy/pasang-test-network.sh"; exit 1; }

mkdir -p "$REPO_DIR/hasil-uji"
LOG="$REPO_DIR/hasil-uji/uji-$(date -u +%Y%m%dT%H%M%SZ).txt"
exec > >(tee "$LOG") 2>&1

export PATH="$SAMPLES/bin:$PATH"
export FABRIC_CFG_PATH="$SAMPLES/config/"
export CORE_PEER_TLS_ENABLED=true
ORDERER_CA="$TN/organizations/ordererOrganizations/example.com/tlsca/tlsca.example.com-cert.pem"

rumah()    { echo "$TN/organizations/peerOrganizations/org$1.example.com"; }
sert_tls() { echo "$(rumah "$1")/tlsca/tlsca.org$1.example.com-cert.pem"; }
msp_user() { echo "$(rumah "$1")/users/$2@org$1.example.com/msp"; }
port_ca()   { if [ "$1" = 1 ]; then echo 7054; else echo 8054; fi; }
port_peer() { if [ "$1" = 1 ]; then echo 7051; else echo 9051; fi; }

# Org1 menampung Disperindag dan SPBE; Org2 menampung agen dan pangkalan.
org_dari() { case "$1" in disperindag|spbe|Admin) echo 1 ;; *) echo 2 ;; esac; }

pakai() {
    local org; org=$(org_dari "$1")
    export CORE_PEER_LOCALMSPID="Org${org}MSP"
    export CORE_PEER_MSPCONFIGPATH="$(msp_user "$org" "$1")"
    export CORE_PEER_ADDRESS="localhost:$(port_peer "$org")"
    export CORE_PEER_TLS_ROOTCERT_FILE="$(sert_tls "$org")"
}

daftarkan() {   # nama atribut
    local nama=$1 atribut=$2 org msp ca
    org=$(org_dari "$nama"); msp=$(msp_user "$org" "$nama")
    ca="$TN/organizations/fabric-ca/org$org/ca-cert.pem"
    if [ -f "$msp/signcerts/cert.pem" ]; then echo "Identitas $nama sudah ada."; return; fi
    echo "Mendaftarkan $nama pada Org$org: $atribut"
    FABRIC_CA_CLIENT_HOME="$(rumah "$org")/" fabric-ca-client register --caname "ca-org$org" \
        --id.name "$nama" --id.secret "${nama}pw" --id.type client --id.attrs "$atribut" \
        --tls.certfiles "$ca" >/dev/null || { echo "Pendaftaran $nama gagal."; exit 1; }
    fabric-ca-client enroll -u "https://$nama:${nama}pw@localhost:$(port_ca "$org")" \
        --caname "ca-org$org" -M "$msp" --tls.certfiles "$ca" || { echo "Enroll $nama gagal."; exit 1; }
    cp "$(rumah "$org")/msp/config.yaml" "$msp/config.yaml"
}

argumen() { node -e 'console.log(JSON.stringify({ Args: process.argv.slice(1) }))' "$@"; }

kirim() {   # identitas fungsi argumen...   (submit: ditandatangani peer Org1 dan Org2)
    pakai "$1"; shift
    peer chaincode invoke -o localhost:7050 --ordererTLSHostnameOverride orderer.example.com \
        --tls --cafile "$ORDERER_CA" -C "$CHANNEL" -n "$CC" \
        --peerAddresses localhost:7051 --tlsRootCertFiles "$(sert_tls 1)" \
        --peerAddresses localhost:9051 --tlsRootCertFiles "$(sert_tls 2)" \
        --waitForEvent -c "$(argumen "$@")" 2>&1
}

tanya() {   # identitas fungsi argumen...   (evaluate: hanya membaca)
    pakai "$1"; shift
    peer chaincode query -C "$CHANNEL" -n "$CC" -c "$(argumen "$@")"
}

LULUS=0
GAGAL=0
lulus() { LULUS=$((LULUS + 1)); echo "   => LULUS"; }
gagal() { GAGAL=$((GAGAL + 1)); echo "   => GAGAL"; }

harus_diterima() {   # label identitas fungsi argumen...
    local label=$1 keluaran; shift
    echo; echo "== $label"; echo "   $*"
    if keluaran=$(kirim "$@"); then echo "$keluaran" | tail -n 1; lulus
    else echo "$keluaran"; gagal; fi
}

harus_ditolak() {    # kode label identitas fungsi argumen...
    local kode=$1 label=$2 keluaran; shift 2
    echo; echo "== $label (harus ditolak: $kode)"; echo "   $*"
    if keluaran=$(kirim "$@"); then echo "$keluaran"; gagal
    elif grep -q "$kode:" <<<"$keluaran"; then echo "$keluaran" | grep "$kode:" | head -n 1; lulus
    else echo "$keluaran"; gagal; fi
}

harus_bernilai() {   # label kunci atribut nilai
    local label=$1 kunci=$2 atribut=$3 harap=$4 aset nyata
    echo; echo "== $label: $kunci.$atribut harus $harap"
    aset=$(tanya disperindag BacaAset "$kunci") || { gagal; return; }
    echo "   $aset"
    nyata=$(node -e 'process.stdout.write(String(JSON.parse(process.argv[1])[process.argv[2]]))' "$aset" "$atribut")
    if [ "$nyata" = "$harap" ]; then lulus; else echo "   terbaca: $nyata"; gagal; fi
}

echo "Uji chaincode '$CC' pada test-network, $(date -u +%Y-%m-%dT%H:%M:%SZ)"
pakai Admin
peer lifecycle chaincode querycommitted -C "$CHANNEL" -n "$CC" || { echo "Chaincode belum ter-commit."; exit 1; }
echo
daftarkan disperindag 'lpg.peran=DISPERINDAG:ecert'
daftarkan spbe        'lpg.peran=SPBE:ecert'
daftarkan agen1       'lpg.peran=AGEN:ecert,agenId=AGN01:ecert'
daftarkan pangkalan1  'lpg.peran=PANGKALAN:ecert,pangkalanId=PGK001:ecert'

# ---------------------------------------------------------------- jalur normal
harus_diterima "N1 Disperindag mendaftarkan pangkalan" disperindag DaftarkanPangkalan PGK001 "Pangkalan Maju" AGN01 500
harus_diterima "N2 Disperindag mendaftarkan penerima"  disperindag DaftarkanPenerima PNR001 PGK001 RUMAH_TANGGA 3
harus_diterima "N3 Agen mengajukan pesanan isi"        agen1 AjukanPesananIsi DO001 PGK001 100
harus_diterima "N4 SPBE menerbitkan DO"                spbe TerbitkanDO DO001
harus_diterima "N5 SPBE mencatat hasil isi"            spbe CatatHasilIsi DO001 100 true
harus_diterima "N6 Agen menerima tabung"               agen1 TerimaDiAgen DO001 100
harus_diterima "N7 Agen mengirim tabung"               agen1 KirimTabung DO001 SOPIR01 100
harus_diterima "N8 Pangkalan menerima tabung"          pangkalan1 TerimaDiPangkalan DO001 100
harus_diterima "N9 Pangkalan menjual ke penerima"      pangkalan1 JualKePenerima TRX001 PNR001 2
harus_bernilai "Keadaan DO"        DO#DO001   status        DITERIMA
harus_bernilai "Keadaan stok"      PGK#PGK001 stokIsi       98
harus_bernilai "Keadaan kuota"     PGK#PGK001 kuotaTerpakai 100

# ---------------------------------------------------------------- penolakan
harus_ditolak AKSES_DITOLAK            "T1 Pangkalan mencoba mengajukan pesanan" pangkalan1 AjukanPesananIsi DO002 PGK001 10
harus_ditolak KUOTA_TERLAMPAUI         "T2 Pesanan melebihi kuota pangkalan"     agen1 AjukanPesananIsi DO003 PGK001 500
harus_ditolak TRANSISI_TIDAK_SAH       "T3 DO yang sudah diterima diterbitkan lagi" spbe TerbitkanDO DO001
harus_ditolak KUOTA_PENERIMA_TERLAMPAUI "T4 Penjualan melebihi kuota penerima"   pangkalan1 JualKePenerima TRX002 PNR001 2
harus_bernilai "Stok tidak berubah oleh penolakan"  PGK#PGK001 stokIsi       98
harus_bernilai "Kuota tidak berubah oleh penolakan" PGK#PGK001 kuotaTerpakai 100

# ---------------------------------------------------------------- query
echo; echo "== Q1 Riwayat DO001 (getHistoryForKey)"
if riwayat=$(tanya disperindag RiwayatAset DO#DO001); then
    node -e 'for (const r of JSON.parse(process.argv[1])) console.log("  ", r.waktu, r.txId.slice(0, 12), r.nilai.status)' "$riwayat"
    lulus
else gagal; fi

echo; echo "== Q2 Laporan bulanan PGK001"
if laporan=$(tanya disperindag LaporanBulanan PGK001 "$(date -u +%Y-%m)"); then echo "   $laporan"; lulus; else gagal; fi

echo
echo "Ringkasan: $LULUS lulus, $GAGAL gagal."
echo "Keluaran tersimpan di $LOG"
[ "$GAGAL" -eq 0 ]
