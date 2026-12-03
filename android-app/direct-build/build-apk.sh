#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
DIRECT_DIR="$PROJECT_DIR/android-app/direct-build"
BUILD_DIR="$DIRECT_DIR/build"
COMPILE_ONLY=false
if [[ "${1:-}" == "--compile-only" ]]; then
  COMPILE_ONLY=true
  BUILD_DIR="$(mktemp -d)"
  trap 'rm -rf "$BUILD_DIR"' EXIT
elif [[ $# -ne 0 ]]; then echo "Unknown argument"; exit 1; fi
ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-/workspace/scratch/android-sdk}"
BUILD_TOOLS="$ANDROID_SDK_ROOT/build-tools/36.0.0"
ANDROID_JAR="$ANDROID_SDK_ROOT/platforms/android-36/android.jar"
[[ -x "$BUILD_TOOLS/aapt2" && -x "$BUILD_TOOLS/d8" && -f "$ANDROID_JAR" ]] || { echo "Android SDK/build-tools missing"; exit 1; }
if ! $COMPILE_ONLY; then
KEYSTORE="${ANDROID_DEBUG_KEYSTORE:?Use the original APK signing keystore}"
EXPECTED_SIGNER="${WM_EXPECTED_SIGNER_SHA256:?Set verified original certificate SHA-256}"
[[ -f "$KEYSTORE" ]] || { echo "Original keystore missing; refusing new signing identity"; exit 1; }
[[ -x "$BUILD_TOOLS/apksigner" && -f "$ANDROID_JAR" ]] || { echo "Android SDK/build-tools missing"; exit 1; }
EXPECTED_SIGNER="$(printf '%s' "$EXPECTED_SIGNER" | tr -d ':' | tr '[:upper:]' '[:lower:]')"
[[ "$EXPECTED_SIGNER" =~ ^[0-9a-f]{64}$ ]] || { echo "Expected original certificate SHA-256 must be 64 hex characters"; exit 1; }
# Compare the certificate of an independently obtained installed/original APK
# before any new build. Never create or substitute a new signing identity.
ORIGINAL_APK="${WM_ORIGINAL_APK:?Path to verified existing signed APK}"
[[ -f "$ORIGINAL_APK" ]] || { echo "Original APK missing"; exit 1; }
ORIGINAL_SIGNER=$("$BUILD_TOOLS/apksigner" verify --print-certs "$ORIGINAL_APK" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p')
[[ "$(printf '%s' "$ORIGINAL_SIGNER" | tr '[:upper:]' '[:lower:]')" == "$EXPECTED_SIGNER" ]] || { echo "Original APK certificate mismatch"; exit 1; }
fi

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/compiled" "$BUILD_DIR/generated" "$BUILD_DIR/classes" "$BUILD_DIR/dex" "$BUILD_DIR/assets/www"
cp "$PROJECT_DIR/index.html" "$PROJECT_DIR/style.css" "$PROJECT_DIR"/app*.txt "$BUILD_DIR/assets/www/"

"$BUILD_TOOLS/aapt2" compile --dir "$DIRECT_DIR/res" -o "$BUILD_DIR/compiled/resources.zip"
"$BUILD_TOOLS/aapt2" link -I "$ANDROID_JAR" --manifest "$DIRECT_DIR/AndroidManifest.xml" \
  --min-sdk-version 24 --target-sdk-version 36 --version-code 10600 --version-name 10.6.0 \
  --java "$BUILD_DIR/generated" -A "$BUILD_DIR/assets" -o "$BUILD_DIR/app-unsigned.apk" \
  "$BUILD_DIR/compiled/resources.zip"

java -m jdk.compiler/com.sun.tools.javac.Main -source 8 -target 8 -bootclasspath "$ANDROID_JAR" -d "$BUILD_DIR/classes" \
  $(find "$DIRECT_DIR/src" "$BUILD_DIR/generated" -name '*.java' -print)
(cd "$BUILD_DIR/classes" && zip -q -r "$BUILD_DIR/classes.jar" .)
"$BUILD_TOOLS/d8" --lib "$ANDROID_JAR" --min-api 24 --output "$BUILD_DIR/dex" "$BUILD_DIR/classes.jar"
zip -q -j "$BUILD_DIR/app-unsigned.apk" "$BUILD_DIR/dex/classes.dex"
"$BUILD_TOOLS/zipalign" -f -p 4 "$BUILD_DIR/app-unsigned.apk" "$BUILD_DIR/app-aligned.apk"
if $COMPILE_ONLY; then
  if [[ -n "${WM_UNSIGNED_OUTPUT_DIR:-}" ]]; then
    # Export an unsigned, aligned candidate to a dedicated scratch directory.
    # No signing material is read, written or passed into CI.
    mkdir -p "$WM_UNSIGNED_OUTPUT_DIR"
    cp "$BUILD_DIR/app-aligned.apk" "$WM_UNSIGNED_OUTPUT_DIR/candidate-unsigned.apk"
    cp "$BUILD_TOOLS/lib/apksigner.jar" "$WM_UNSIGNED_OUTPUT_DIR/apksigner.jar"
    git -C "$PROJECT_DIR" rev-parse HEAD > "$WM_UNSIGNED_OUTPUT_DIR/source-commit.txt"
    (cd "$WM_UNSIGNED_OUTPUT_DIR" && sha256sum candidate-unsigned.apk apksigner.jar source-commit.txt > SHA256SUMS)
  fi
  echo "Native resources, Java and DEX compiled successfully (unsigned, not published)."
  exit 0
fi

"$BUILD_TOOLS/apksigner" sign --ks "$KEYSTORE" --ks-pass pass:android --key-pass pass:android \
  --ks-key-alias androiddebugkey --out "$BUILD_DIR/Weihnachtsmarkt-Backen-V10.6.0.apk" "$BUILD_DIR/app-aligned.apk"
ACTUAL_SIGNER=$("$BUILD_TOOLS/apksigner" verify --print-certs "$BUILD_DIR/Weihnachtsmarkt-Backen-V10.6.0.apk" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p')
[[ "$(printf '%s' "$ACTUAL_SIGNER" | tr '[:upper:]' '[:lower:]')" == "$(printf '%s' "$EXPECTED_SIGNER" | tr -d ':' | tr '[:upper:]' '[:lower:]')" ]] || { echo "Original signer mismatch; refusing publication"; exit 1; }
cp "$BUILD_DIR/Weihnachtsmarkt-Backen-V10.6.0.apk" "$PROJECT_DIR/Weihnachtsmarkt-Backen-V10.6.0.apk"
echo "$PROJECT_DIR/Weihnachtsmarkt-Backen-V10.6.0.apk"
