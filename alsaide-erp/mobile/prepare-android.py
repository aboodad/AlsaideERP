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
    f.write("""
# Capacitor bridge, plugins and our own classes are called by name from JavaScript.
-keep class com.getcapacitor.** { *; }
-keep class com.capacitorjs.plugins.** { *; }
-keep class com.alsaide.erp.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-dontwarn org.apache.cordova.**
""")

print("prepare-android: done (versionCode", run + ")")
