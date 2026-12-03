"""Applies the Alsaide ERP customisations to the Android project that `npx cap add android` generates.

Run from the repository root after `npx cap add android` and before `npx cap sync android`.
Each patch checks that the text it replaces exists, so a changed Capacitor template fails loudly.
"""
import os
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MOBILE = ROOT / "mobile" / "android"
APP = ROOT / "android" / "app"
RES = APP / "src" / "main" / "res"
JAVA = APP / "src" / "main" / "java" / "com" / "alsaide" / "erp"


def replace(path: Path, old: str, new: str) -> None:
    text = path.read_text(encoding="utf-8")
    if old not in text:
        sys.exit(f"prepare-android: '{old}' not found in {path}")
    path.write_text(text.replace(old, new, 1), encoding="utf-8")


# 1) Java: print plugin + activity that registers it
JAVA.mkdir(parents=True, exist_ok=True)
for name in ("MainActivity.java", "PrintPlugin.java"):
    shutil.copy(MOBILE / "java" / name, JAVA / name)

# 2) Resources: icons, splash, name. Remove the template's splash images first.
for png in RES.glob("drawable*/splash.png"):
    png.unlink()
for src in (MOBILE / "res").rglob("*"):
    if src.is_file():
        dst = RES / src.relative_to(MOBILE / "res")
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(src, dst)
# the template's background colour resource is no longer referenced by the adaptive icon
bg = RES / "values" / "ic_launcher_background.xml"
if bg.exists():
    bg.unlink()

# 3) Gradle: version, minify + shrink (small APK), Arabic/English resources only, signing
gradle = APP / "build.gradle"
run = os.environ.get("GITHUB_RUN_NUMBER", "1")
replace(gradle, "versionCode 1", f"versionCode {run}")
replace(gradle, 'versionName "1.0"', f'versionName "3.0.{run}"')
replace(gradle, "minifyEnabled false", "minifyEnabled true\n            shrinkResources true")
replace(gradle, "proguard-android.txt", "proguard-android-optimize.txt")
with gradle.open("a", encoding="utf-8") as f:
    f.write("""
// ---- Alsaide ERP ----
android {
    defaultConfig {
        resourceConfigurations += ["ar", "en"]
    }
    signingConfigs {
        release {
            storeFile file(System.getenv("ALSAIDE_KEYSTORE") ?: "release.jks")
            storePassword System.getenv("ALSAIDE_STORE_PASSWORD")
            keyAlias System.getenv("ALSAIDE_KEY_ALIAS")
            keyPassword System.getenv("ALSAIDE_KEY_PASSWORD")
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.release
        }
    }
    dependenciesInfo {
        includeInApk false
        includeInBundle false
    }
}
""")

with (APP / "proguard-rules.pro").open("a", encoding="utf-8") as f:
    f.write("\n" + (MOBILE / "proguard-extra.pro").read_text(encoding="utf-8"))

print("prepare-android: done (versionCode", run + ")")
