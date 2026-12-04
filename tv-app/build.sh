#!/usr/bin/env bash
# Builds MovieShare-TV.apk without Android Studio / Gradle.
# Needs: JDK 17+, curl, unzip, zip. Downloads ~200 MB of build tools once into .tools/
set -euo pipefail
cd "$(dirname "$0")"
T=.tools; mkdir -p $T build
dl() { [ -s "$2" ] || { echo "Downloading $2"; curl -fsSL -o "$2" "$1"; }; }
dl https://repo1.maven.org/maven2/org/robolectric/android-all/13-robolectric-9030017/android-all-13-robolectric-9030017.jar $T/android.jar   # platform classes + resources
dl https://storage.googleapis.com/r8-releases/raw/8.5.35/r8lib.jar $T/r8.jar                                                     # D8 dexer
dl https://repo1.maven.org/maven2/org/apktool/apktool-cli/3.0.3/apktool-cli-3.0.3.jar $T/apktool.jar                              # bundles aapt2
case "$(uname -s)" in Linux*) P=linux; X=aapt2;; Darwin*) P=macosx; X=aapt2;; *) P=windows; X=aapt2.exe;; esac
[ -x $T/$X ] || { unzip -p $T/apktool.jar prebuilt/$P/$X > $T/$X; chmod +x $T/$X; }
AAPT2=$T/$X; rm -rf build/*; mkdir -p build/classes build/dex

$AAPT2 compile --dir res -o build/res.zip
$AAPT2 link -o build/base.apk -I $T/android.jar --manifest AndroidManifest.xml -R build/res.zip \
  --min-sdk-version 21 --target-sdk-version 29 --version-code 1 --version-name 1.0 --auto-add-overlay
javac --release 8 -nowarn -cp $T/android.jar -d build/classes $(find src -name '*.java') 2>&1 | grep -v '^Note:\|warning' || true
java -cp $T/r8.jar com.android.tools.r8.D8 --release --min-api 21 --lib $T/android.jar --lib "$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")" --output build/dex $(find build/classes -name '*.class')
(cd build/dex && zip -q ../base.apk classes.dex)

[ -f $T/debug.keystore ] || keytool -genkeypair -keystore $T/debug.keystore -storepass android -keypass android \
  -alias movieshare -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Movie Share TV" >/dev/null 2>&1
jarsigner -keystore $T/debug.keystore -storepass android -sigalg SHA256withRSA -digestalg SHA-256 build/base.apk movieshare >/dev/null
cp build/base.apk ../src/assets/MovieShare-TV.apk
echo "Built ../src/assets/MovieShare-TV.apk"
