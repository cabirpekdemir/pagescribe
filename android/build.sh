#!/bin/bash
# Builds the PageScribe Camera APK without Gradle, using only the Android command-line tools.
#
#   SERVER_URL=https://example.com/scribe ./build.sh
#
# Environment (all optional):
#   SERVER_URL      server address pre-filled on the pairing screen (the user can change it in the app)
#   JAVA_HOME       a JDK 17 (default: Homebrew openjdk@17 on macOS)
#   ANDROID_HOME    Android SDK with build-tools and a platform (default: Homebrew android-commandlinetools)
#   BUILD_TOOLS     build-tools version (default: newest installed)
#   PLATFORM        platform, e.g. android-34 (default: newest installed)
#   KEYSTORE        signing key (default: ./signing.keystore, created on first build)
#   KEYSTORE_PASS   file holding the key password (default: ./signing.pass, created on first build)
#   OUT             output APK (default: ../content/camera.apk, which the server offers for download)
#
# Keep signing.keystore and signing.pass safe and OUT of git: Android only installs an update
# if it is signed with the same key as the installed app.
set -euo pipefail
cd "$(dirname "$0")"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}"
export PATH="$JAVA_HOME/bin:$PATH"
SDK="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
BT="$SDK/build-tools/${BUILD_TOOLS:-$(ls "$SDK/build-tools" | sort -V | tail -1)}"
P="$SDK/platforms/${PLATFORM:-$(ls "$SDK/platforms" | sort -V | tail -1)}/android.jar"
KEYSTORE="${KEYSTORE:-signing.keystore}"; KEYSTORE_PASS="${KEYSTORE_PASS:-signing.pass}"
OUT="${OUT:-../content/camera.apk}"
[ -f "$KEYSTORE_PASS" ] || (umask 077; openssl rand -hex 20 > "$KEYSTORE_PASS")
[ -f "$KEYSTORE" ] || keytool -genkeypair -keystore "$KEYSTORE" -storepass:file "$KEYSTORE_PASS" -keypass:file "$KEYSTORE_PASS" \
  -alias app -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=PageScribe Camera"
rm -rf build && mkdir -p build/gen/com/example/pagescribe build/classes build/dex
# The server address is compiled in only as the default on the pairing screen.
URL_ESC=$(printf '%s' "${SERVER_URL:-}" | sed 's/[\\"]/\\&/g')
printf 'package com.example.pagescribe;\nfinal class Config { static final String SERVER_URL = "%s"; }\n' "$URL_ESC" > build/gen/com/example/pagescribe/Config.java
"$BT/aapt2" compile --dir res -o build/res.zip
"$BT/aapt2" link -o build/raw.apk -I "$P" --manifest AndroidManifest.xml build/res.zip
javac -encoding UTF-8 -nowarn --release 11 -classpath "$P" -d build/classes src/com/example/pagescribe/*.java build/gen/com/example/pagescribe/Config.java
"$BT/d8" --release --min-api 29 --lib "$P" --output build/dex $(find build/classes -name '*.class')
(cd build/dex && zip -q ../raw.apk classes.dex)
"$BT/zipalign" -f 4 build/raw.apk build/aligned.apk
mkdir -p "$(dirname "$OUT")"
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-pass "file:$KEYSTORE_PASS" --out "$OUT" build/aligned.apk
"$BT/apksigner" verify "$OUT" && echo "APK ready: $OUT"
