#!/usr/bin/env bash
# NIYTRI Agent (native) — build niytri-agent.exe and NiytriAgent.msi on Linux (Go + msitools/wixl). Usage: bash build.sh 2.0.1
# Output: ../api-server/agent/NiytriAgent.msi (served by IT Hub in the installer zip). Sign both files here once the
# NIYTRI code-signing certificate is available (signtool / osslsigncode) before building the MSI and after.
set -euo pipefail
VER="${1:-2.0.1}"; cd "$(dirname "$0")"
mkdir -p ../third_party && cd ../third_party
[ -d sys ] || { git clone -q https://github.com/golang/sys.git sys && git -C sys checkout -q v0.30.0; }
[ -d wmi ] || { git clone -q https://github.com/yusufpapurcu/wmi.git wmi && git -C wmi checkout -q v1.2.4; }
[ -d go-ole ] || { git clone -q https://github.com/go-ole/go-ole.git go-ole && git -C go-ole checkout -q v1.3.0; }
cd ../agent-native
sed -i "s/^var Version = \".*\"/var Version = \"$VER\"/" model.go
go test ./...
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o niytri-agent.exe .
cp ../api-server/agent/niytri.ico .
wixl -a x64 -D Version="$VER" -o NiytriAgent.msi NiytriAgent.wxs
msibuild NiytriAgent.msi -q "UPDATE \`Property\` SET \`Value\` = 'WIX_DOWNGRADE_DETECTED;WIX_UPGRADE_DETECTED;SERVERURL;INSTALLKEY;REMOVEDBYAGENT' WHERE \`Property\` = 'SecureCustomProperties'"
cp NiytriAgent.msi ../api-server/agent/NiytriAgent.msi
rm -f niytri-agent.exe niytri.ico NiytriAgent.msi
echo "Built NiytriAgent.msi $VER"
