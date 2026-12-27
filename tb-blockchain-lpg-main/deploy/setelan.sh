# Setelan bersama untuk skrip di folder deploy (dipanggil dengan "source").

FABRIC_VERSION="2.5.17"
CA_VERSION="1.5.17"
FABRIC_DIR="${FABRIC_DIR:-$HOME/fabric-lpg}"        # tempat Fabric diunduh, di luar repo
SAMPLES="$FABRIC_DIR/fabric-samples"
TN="$SAMPLES/test-network"
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CHANNEL="mychannel"
CC="lpg"
