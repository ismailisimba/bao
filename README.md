# Bao – The East African Board Game

**Play online free:** [https://bao.mnembo.com](https://bao.mnembo.com) · [How to Play](https://bao.mnembo.com/how-to-play) · [Bao la Kiswahili](https://bao.mnembo.com/bao-la-kiswahili) · [Kiswahili](https://bao.mnembo.com/sw)

An offline-first, mobile-ready 3D & 2D implementation of **Bao** (supporting both **Bao Classic / Quick** and authentic **Bao la Kiswahili** with Namua, Nyumba, and Kichwa rules), built with plain JavaScript, Node.js, Socket.IO, Three.js, MongoDB, and Capacitor for Google Play Android.

## Features
- **Two complete Bao rulesets** – Bao Classic (Quick 64-seed play) and authentic **Bao la Kiswahili** (Namua + Mtaji phases, Nyumba, Kichwa, clockwise/counter-clockwise sowing, mandatory capture)
- **100% Offline Play (zero account required)** – Play vs adaptive AI (Beginner, Club, Champion, Master Alpha-Beta in a Web Worker) or local **Pass & Play** with auto-save, Undo, and Coach Hints
- **Online Multiplayer & Ranked ELO** – Real-time Socket.IO lobby, Quick Matchmaking, Private room codes & native WhatsApp share links, Blitz (30s) & Rapid (60s) turn clocks, 60s reconnect grace, Draw offers, 1-tap Rematch, Swahili reactions, and separate PvP ELO Leaderboard
- **3D & 2D Boards + Procedural Audio** – Three East African 3D environments (Zanzibar Coast, Serengeti Plains, Kilwa Ruins), tactile 2D Battery-Saver board, floating seed counts, Web Audio wood clacks, and native Android haptics
- **Google Play Android Ready** – Capacitor native Android build (`com.mnembo.bao`, target SDK 36), App Links (`/invite/:code`), Privacy Policy (`/privacy`), and self-service Account Deletion (`/account-deletion`)

## Local Development

```bash
# 1. Install root (vendor + Capacitor) and server dependencies
npm install
npm --prefix server install

# 2. Populate local offline vendor assets (Three.js, Draco WASM, GSAP, Socket.IO)
npm run sync:vendor

# 3. Configure environment variables
cp server/.env.example server/.env   # fill in MONGO_URI and JWT_SECRET

# 4. Run tests & syntax checks
npm run check
npm test

# 5. Start local server
npm run dev
```

## Android / Google Play Build

```bash
# Build offline dist-mobile/ bundle and sync into Capacitor android/
npm run cap:sync

# Compile Debug APK or Signed Release App Bundle (.aab)
cd android
./gradlew assembleDebug
./gradlew bundleRelease
```

See [store-assets/play-store-listing.md](store-assets/play-store-listing.md) for the Google Play Console release guide, Data Safety answers, and store listing copy.

## Cloud Run Production Deploy (`bao.mnembo.com`)

```powershell
.\scripts\create-secrets.ps1
.\scripts\deploy-cloudrun.ps1 -AndroidCertSha256 "<PLAY_SIGNING_SHA256>"
```
