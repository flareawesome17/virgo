#!/usr/bin/env bash
# Signs the photo editor's ONNX Runtime (staged by stage-web.mjs) with the
# app's Developer ID, before `cargo tauri build` bundles it. macOS only.
#
# Tauri signs the executables it bundles but nothing under resources/, and
# the runtime is two Mach-O files there: libonnxruntime.1.dylib and the
# onnxruntime_binding.node addon that loads it. Microsoft publishes them with
# only the linker's ad-hoc signature, which fails twice over:
# - notarisation rejects the whole app for any Mach-O inside it that is not
#   signed with a Developer ID, with a secure timestamp;
# - the Node sidecar runs under the hardened runtime without the
#   disable-library-validation entitlement (src-tauri/Entitlements.plist), so
#   it refuses to load code signed by anyone but the app's own team.
# Signing them with the app's own identity answers both.
#
# The identity comes from the same secrets Tauri uses (APPLE_CERTIFICATE,
# a base64 .p12, with APPLE_CERTIFICATE_PASSWORD and APPLE_SIGNING_IDENTITY).
# It goes into a keychain of its own, which is deleted again before this
# exits: Tauri imports the same certificate into a keychain of its own during
# the build, and two keychains holding one identity make codesign refuse it as
# ambiguous.
#
# Usage (from desktop/): bash scripts/sign-editor-runtime.sh
set -euo pipefail

runtime="src-tauri/resources/web/node_modules/onnxruntime-node/bin"
files=()
if [ -d "$runtime" ]; then
  while IFS= read -r -d '' file; do files+=("$file"); done \
    < <(find "$runtime" -type f \( -name '*.dylib' -o -name '*.node' \) -print0)
fi
if [ "${#files[@]}" = 0 ]; then
  echo "No editor runtime staged; nothing to sign."
  exit 0
fi

: "${APPLE_CERTIFICATE:?APPLE_CERTIFICATE is not set}"
: "${APPLE_SIGNING_IDENTITY:?APPLE_SIGNING_IDENTITY is not set}"

temp="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
keychain="$temp/editor-runtime-signing.keychain-db"
certificate="$temp/editor-runtime-signing.p12"
password="$(openssl rand -hex 24)"

# The search list as it was, to put back. `security` prints one entry a line,
# indented and quoted; each is unwrapped whole, spaces and all.
original=()
while IFS= read -r line; do
  line="${line#"${line%%[![:space:]]*}"}"
  line="${line%\"}"
  original+=("${line#\"}")
done < <(security list-keychains -d user)

cleanup() {
  security list-keychains -d user -s "${original[@]}" || true
  security delete-keychain "$keychain" 2> /dev/null || true
  rm -f "$certificate"
}
trap cleanup EXIT

printf '%s' "$APPLE_CERTIFICATE" | base64 --decode > "$certificate"
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
security import "$certificate" -k "$keychain" -P "${APPLE_CERTIFICATE_PASSWORD:-}" -T /usr/bin/codesign > /dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" > /dev/null
security list-keychains -d user -s "$keychain" "${original[@]}"

for file in "${files[@]}"; do
  # --options runtime and --timestamp are what notarisation asks of every
  # Mach-O; --force replaces the ad-hoc signature the linker left.
  codesign --force --options runtime --timestamp \
    --keychain "$keychain" --sign "$APPLE_SIGNING_IDENTITY" "$file"
  codesign --verify --strict --verbose=2 "$file"
  echo "signed ${file#src-tauri/}"
done
