#!/usr/bin/env bash
# Mengunduh Fabric (bila belum ada), menyalakan test-network fabric-samples dengan Fabric CA,
# lalu memasang chaincode. Dijalankan di Linux dengan Docker, misalnya GitHub Codespaces.
# Pemakaian: bash deploy/pasang-test-network.sh
# Perhatian: jaringan test-network yang sedang menyala dimatikan dan datanya dihapus.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/setelan.sh"

for alat in docker curl git jq tar node; do
    command -v "$alat" >/dev/null || { echo "Alat '$alat' belum ada. Pasang dulu, lalu ulangi."; exit 1; }
done
docker info >/dev/null 2>&1 || { echo "Docker belum berjalan."; exit 1; }

mkdir -p "$FABRIC_DIR"
cd "$FABRIC_DIR"
if [ ! -x "$SAMPLES/bin/peer" ] || ! docker image inspect hyperledger/fabric-peer:latest >/dev/null 2>&1; then
    curl -sSL https://raw.githubusercontent.com/hyperledger/fabric/main/scripts/install-fabric.sh -o install-fabric.sh
    bash install-fabric.sh --fabric-version "$FABRIC_VERSION" --ca-version "$CA_VERSION" docker samples binary
fi

# Paket chaincode hanya berisi yang dibutuhkan peer (tanpa uji, simulator, dan dokumen).
PAKET="$FABRIC_DIR/paket-lpg"
rm -rf "$PAKET"
mkdir -p "$PAKET"
cp -r "$REPO_DIR/chaincode" "$REPO_DIR/package.json" "$REPO_DIR/package-lock.json" "$PAKET/"

cd "$TN"
./network.sh down
./network.sh up createChannel -ca -c "$CHANNEL"
./network.sh deployCC -c "$CHANNEL" -ccn "$CC" -ccp "$PAKET" -ccl javascript -ccv 1.0 -ccs 1

echo
echo "Selesai: chaincode '$CC' terpasang di channel '$CHANNEL'."
echo "Lanjutkan dengan: bash deploy/uji-transaksi.sh"
