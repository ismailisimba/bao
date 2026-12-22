# Google Play Console Release Kit — Bao (`com.mnembo.bao`)

## 1. App Identity & Technical Details

| Field | Value |
|---|---|
| **Application ID (Package Name)** | `com.mnembo.bao` |
| **App Name** | `Bao – East African Board Game` |
| **Category** | Games → Board |
| **Price** | Free (No ads, no in-app purchases in v1) |
| **Min SDK / Target SDK** | Android 7.0 (API 24) / Android 16 (API 36) |
| **Release Artifact** | `android/app/build/outputs/bundle/release/app-release.aab` |
| **Privacy Policy URL** | `https://bao.mnembo.com/privacy` |
| **Account Deletion URL** | `https://bao.mnembo.com/account-deletion` |
| **App Links Verification URL** | `https://bao.mnembo.com/.well-known/assetlinks.json` |
| **Developer Support Email** | `support@mnembo.com` |

---

## 2. Store Listing Copy

### English (Default — `en-US` / `en-GB`)

- **App Name (≤30 chars):** `Bao – East African Board Game`
- **Short Description (≤80 chars):**
  `Play authentic Bao la Kiswahili & Classic Bao offline vs AI or online PvP.`
- **Full Description:**
  Experience **Bao**, the iconic East African mancala strategy game played for centuries across Zanzibar, Tanzania, Kenya, and the Swahili Coast — reimagined in rich 3D and battery-friendly 2D.

  **Two Complete Rulesets**
  - **Bao la Kiswahili (Authentic):** Full *Namua* and *Mtaji* phases, *Nyumba* (House) protection and taxation, *Kichwa* & *Kimbi* capture entry rules, clockwise and counter-clockwise sowing, and mandatory captures.
  - **Bao Classic (Quick Mode):** Fast-flowing 64-seed play starting right on the board — ideal for quick matches and learning sowing chains.

  **Play 100% Offline — Zero Account Needed**
  - **4 Adaptive AI Levels:** Beginner (*Mwanafunzi*), Club (*Mchezaji*), Champion (*Bingwa*), and Master (*Mwalimu*) powered by an on-device lookahead engine.
  - **Pass & Play (2 Players):** Share one phone or tablet with optional board auto-flip between turns.
  - **Learn as You Play:** Built-in rules guide, legal-pit highlights, Undo, and Coach Hints.

  **Online Multiplayer & Ranked ELO**
  - **Quick Match:** Automatic pairing by ruleset, turn clock (Blitz 30s, Rapid 60s, or Untimed), and ELO rating.
  - **Play with Friends:** Create a private room and share your 6-letter code or direct invite link via WhatsApp.
  - **Smooth Online Play:** Live turn clocks, 60-second reconnect grace if your signal drops, 1-tap Rematch, Draw offers, preset Swahili reactions, and a global ELO leaderboard.

  **Crafted for Mobile**
  - Switch anytime between the **3D Carved Board** (Zanzibar Coast, Serengeti Plains, and Kilwa Ruins scenes) and the **2D Tactile Board** (Battery Saver).
  - Realistic wooden seed (*kete*) sound effects and haptic feedback.
  - Free to play with no intrusive ads.

### Swahili Localization (`sw`)

- **App Name:** `Bao – Mchezo wa Afrika Mashariki`
- **Short Description (≤80 chars):**
  `Cheza Bao la Kiswahili na Bao la Kawaida bila mtandao au mtandaoni na marafiki.`
- **Full Description:**
  Furahia **Bao**, mchezo maarufu wa kimkakati wa Afrika Mashariki — sasa katika muonekano wa 3D na 2D kwenye simu yako.

  - **Aina Mbili za Mchezo:** Bao la Kiswahili halisi (Namua, Mtaji, Nyumba, Kichwa, Kimbi) na Bao la Kawaida la haraka.
  - **Cheza Bila Mtandao (Offline):** Shindana na kompyuta katika viwango 4 (Mwanafunzi hadi Mwalimu) au cheza na rafiki kwenye simu moja (Pass & Play).
  - **Cheza Mtandaoni (Online):** Mechi za haraka (Quick Match), vyumba vya faragha kwa namba ya mwaliko ya WhatsApp, saa ya zamu, na jedwali la alama za ELO duniani.
  - **Bure Kabisa:** Hakuna matangazo yanayokera, na maelekezo ya sheria yapo ndani ya programu.

---

## 3. Visual Assets Checklist (`store-assets/`)

- **App Icon (512×512 PNG):** `store-assets/play-icon-512.png`
- **Feature Graphic (1024×500 PNG):** `store-assets/feature-graphic-1024x500.png`
- **Phone Screenshots (minimum 2, recommended 4–6):**
  - Capture from Android Emulator / phone in Portrait (`1080×1920` or `1080×2400`) & Landscape:
    1. Home Hub showing Classic + Bao la Kiswahili & Offline AI
    2. 3D Bao la Kiswahili board (Zanzibar / Kilwa scene with golden pit highlights)
    3. 2D Tactile Board with Direction Picker open
    4. Online Lobby (Quick Match + Private Room Code + Active Matches)
    5. Global ELO Leaderboard

---

## 4. Google Play Data Safety Form Answers

| Question | Answer |
|---|---|
| Does your app collect or share any of the required user data types? | **Yes** (only if user chooses Online Multiplayer; Offline play collects zero data) |
| Is all of the user data collected by your app encrypted in transit? | **Yes** (HTTPS / WSS exclusively; `cleartext: false`) |
| Do you provide a way for users to request that their data is deleted? | **Yes** — In-app (**Settings → Delete account**) AND web URL `https://bao.mnembo.com/account-deletion` |
| **Personal info → Name / User IDs** | Collected (Optional — Online accounts only). Purpose: App functionality, Account management. Not shared with third parties. |
| **Personal info → Email address** | Collected (Optional — only if user chooses Sign in with Google). Purpose: Account management. Not shared with third parties. |
| **App activity → In-app gameplay stats / ELO** | Collected (Optional — Online matches only). Purpose: App functionality (leaderboards & matchmaking). |
| **Ads / Third-party tracking SDKs** | **None** |

---

## 5. Content Rating (IARC) & Target Audience

- **Target age group:** 13+ (or Everyone — note: if selecting under-13, Google Play Families Policy applies; selecting **13+** or **General Audience without child-directed appeal** avoids extra Families review delays while remaining rated **Everyone / PEGI 3**).
- **Violence / Sexual / Profanity / Gambling / User-generated free text:** **No** (online reactions are strictly 8 allowlisted Swahili/emoji presets — zero free-text chat).

---

## 6. Play Console Upload & App Links Runbook

1. **Deploy `bao.mnembo.com` to Cloud Run** (so Privacy Policy, Account Deletion, and online API are live before Google Play's crawler verifies them!).
2. In **Google Play Console → Create app** → **Testing → Internal testing → Create new release**:
   - Let Google manage **Play App Signing** (recommended default).
   - Upload `android/app/build/outputs/bundle/release/app-release.aab`.
   - Add your own Gmail address to the Internal Testers list, publish to Internal Testing, and install via the Play opt-in link on your phone!
3. **Wire Verified Android App Links (`/invite/:code` opens app directly):**
   - In Play Console → **Setup → App signing**, copy the **App signing key certificate → SHA-256 certificate fingerprint**.
   - Re-deploy Cloud Run with `-AndroidCertSha256 "<SHA256_FROM_PLAY_CONSOLE>"` (or update `ANDROID_CERT_SHA256` env var on Cloud Run).
   - Verify `https://bao.mnembo.com/.well-known/assetlinks.json` displays the fingerprint.
4. **Closed Testing (Personal Developer Accounts):**
   - Create a Closed Testing track, add at least 12 testers (friends/family/testers on Android), have them opt in and keep the app installed for 14 consecutive days, then click **Apply for Production**.
5. **Keystore Backup (CRITICAL):**
   - Back up `private/keystore/bao-upload.jks` and `android/keystore.properties` to an encrypted password manager / private backup immediately. Never commit either file to Git.
