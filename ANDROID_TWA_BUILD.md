# Android TWA (Trusted Web Activity) Build Guide — اعرف موقفك

This folder provides a minimal configuration to package **اعرف موقفك** as a standalone Android APK/AAB without the Chrome shortcut badge or browser URL bar.

## Key Configuration

| Setting | Value |
| --- | --- |
| **Package Name** | `com.omarhedaya.e3rafmawqefak` |
| **Host URL** | `https://e3raf-mawqefak.vercel.app` (replace with your custom domain if you add one) |
| **App Name** | `اعرف موقفك` |
| **Theme / Splash Color** | `#0f172a` |
| **Digital Asset Links** | `/.well-known/assetlinks.json` (stored at project root so Vercel serves it directly) |
| **TWA Config** | `android-twa/twa-manifest.json` |
| **Icon Source** | `android-twa/icon.svg` (matches the inline vector SVG emblem in `index.html`, with `192x192` and `512x512` `any maskable` icons in the runtime manifest) |

> **Note:** Because this repository serves static files directly from the project root on Vercel (no `public/` folder or `vercel.json`), `.well-known/assetlinks.json` is placed at the repo root so it resolves at `https://e3raf-mawqefak.vercel.app/.well-known/assetlinks.json`.
> If you test locally with `server.ts`, Express ignores dotfiles by default — use Vercel preview/production to verify `/.well-known/assetlinks.json` returns `200 OK` with `Content-Type: application/json`.

---

## 1. Generate a Release Signing Keystore

Run this once on a desktop machine (or CI secret setup) to create your keystore. **Never commit `android.keystore` or its passwords to Git.**

```bash
keytool -genkeypair \
  -v \
  -keystore android.keystore \
  -alias e3raf-mawqefak \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

## 2. Extract the SHA-256 Certificate Fingerprint

```bash
keytool -list -v -keystore android.keystore -alias e3raf-mawqefak
```

Copy the **`SHA256`** line (format: `AA:BB:CC:...`) and replace `"REPLACE_WITH_RELEASE_KEYSTORE_SHA256_FINGERPRINT"` inside `.well-known/assetlinks.json`:

```json
[
  {
    "relation": ["delegate_permission/common.handle_all_urls"],
    "target": {
      "namespace": "android_app",
      "package_name": "com.omarhedaya.e3rafmawqefak",
      "sha256_cert_fingerprints": [
        "AA:BB:CC:DD:..."
      ]
    }
  }
]
```

Commit and push so Vercel deploys the updated `.well-known/assetlinks.json`. Verify it is reachable in a browser or with:

```bash
curl -i https://e3raf-mawqefak.vercel.app/.well-known/assetlinks.json
```

> **Google Play App Signing:** If you publish via Google Play, also add the **App signing key certificate** SHA-256 from Play Console → *Test and release* → *Setup* → *App integrity* to the `sha256_cert_fingerprints` array.

---

## 3. Convert Icon SVG to PNG (if required by Bubblewrap/PWABuilder)

Some Android/Bubblewrap versions expect raster PNG URLs (`192x192` and `512x512`) instead of SVG. You can generate them from `android-twa/icon.svg`:

```bash
npx -y sharp-cli -i android-twa/icon.svg -o android-twa/icon-192.png resize 192 192
npx -y sharp-cli -i android-twa/icon.svg -o android-twa/icon-512.png resize 512 512
```

Then update `iconUrl` and `maskableIconUrl` in `android-twa/twa-manifest.json` if needed.

---

## 4. Build the APK / AAB with Bubblewrap

On a machine with **Node.js**, **JDK 17+**, and the **Android SDK**:

```bash
npm install -g @bubblewrap/cli
cd android-twa

# First time only (uses twa-manifest.json in this folder)
bubblewrap update

# Build signed app-release-signed.apk and app-release-bundle.aab
bubblewrap build
```

When you later want to use a custom domain or change the app name/version:
1. Update `host`, `fullScopeUrl`, `appVersionName`, and increment `appVersionCode` in `android-twa/twa-manifest.json`.
2. Run `bubblewrap update && bubblewrap build`.

---

## 5. Mobile / Termux vs. Desktop / CI Limitations

- **Building directly on Android (Termux):** Not recommended. Installing the full Android SDK build-tools, Gradle daemon, and JDK 17+ inside Termux requires several gigabytes of storage, heavy RAM, and frequently hits architecture (ARM64) binary incompatibilities with `aapt2`/`sdkmanager`.
- **Recommended options:**
  - **GitHub Actions CI:** Run `bubblewrap build` on an `ubuntu-latest` runner with your keystore stored in encrypted GitHub Secrets.
  - **PWABuilder (`https://www.pwabuilder.com`):** Enter your live Vercel URL to generate a signed Android TWA package directly in the cloud.
  - **Desktop (Windows/macOS/Linux):** Fastest for local iteration and testing on a connected phone via `adb install app-release-signed.apk`.
