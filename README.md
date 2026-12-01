# MF Nivesh Mitra – Android app

(Repository and package id keep the earlier name *mf-pulse-india* / `com.personal.mfpulse`, so updates install over the existing app.)

Personal Indian mutual fund advisor packaged as an Android app with Vite, React, TypeScript, Tailwind CSS, Lucide icons, Recharts and Capacitor 6. GitHub Actions builds a debug APK on every push to `main`, so you don't need Android Studio.

## What the app does

- **Every AMC.** Each build bundles all open-ended Direct Growth schemes from every AMC on AMFI (about 1,800 schemes from 55 fund houses), with returns, Sharpe, Sortino, alpha, drawdown and technicals computed from 5 years of MFapi.in NAVs. The basket and the screener rank all of them.
- **Goal blueprint (3 steps: Purpose → Target & Timeline → Guardrails & Policy).**
  - 9 purposes: wealth creation, home down payment, child's education, retirement, car / travel, emergency fund, tax saving (ELSS), regular income (SWP) and short-term parking. Emergency, tax saving, SWP and parking get their own basket recipes.
  - Target, horizon, SIP, lumpsum and funds you already hold (search any AMC's scheme).
  - Guardrails: risk profile, **maximum drawdown** (10/20/30/40% or no limit), maximum expense ratio, preferred AMCs and your policy view. Everything is saved on the phone.
- **Dark and light themes** (sun / moon button in the header); dark by default.
- **Live NAV sync from [MFapi.in](https://www.mfapi.in/) (AMFI data).**
  - Syncs on launch and on resume when the data is more than 6 hours old, keeping 5 years of history.
  - Every metric is computed on the phone: CAGR, rolling returns, Sharpe, Sortino, alpha, beta, drawdown, 50/200-DMA and RSI(14).
  - Retries and timeouts protect each fund separately. When offline, the app falls back to the last good data, or to the built-in snapshot (NAVs to 27 Nov 2026).
- **100-point recommendation engine.** Fundamentals 35 + Policy fit 25 + Technical entry 20 + Low overlap 20. It builds a category basket for your risk profile, with the ₹ SIP and lumpsum split, entry signal, three reasons and runner-up.
- **All-AMC screener.**
  - Search plus filters by category, AMC, scheme type and riskometer, with a Direct/Regular switch, sorting and paging.
  - Compare up to 3 funds side by side.
  - **Other plan / new fund** searches MFapi.in for Regular plans or schemes launched after the build.
- **Domestic and foreign Policy Radar.**
  - Ten scenario toggles: RBI, Budget, SEBI, LTCG, US tariffs, Fed, Brent and USD/INR.
  - A sector radar from −10 to +10, a Policy Impact Score for every fund, and the most exposed stocks.
  - A sourced headline feed with one-tap "Apply".
- **Slide-over deep-dive drawer.**
  - NAV chart with 50/200-DMA (3M to 5Y), RSI gauge and trend.
  - Full metrics grid, top holdings and sector mix.
  - Overlap with your funds and stock-level policy exposure.
- **Monthly AMC holdings uploader (CSV/JSON).** Uses Android's native file picker. An uploaded portfolio replaces the built-in top-10 for overlap, sector and policy scoring.

## Build the APK (no Android Studio)

1. Create an empty **private** repository on GitHub (no README), then push this folder to its `main` branch:
   ```bash
   cd mf-pulse-india
   git init && git add . && git commit -m "MF Pulse India Android app"
   git branch -M main
   git remote add origin https://github.com/<your-username>/mf-pulse-india.git
   git push -u origin main
   ```
   If git asks who you are, run `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"` once, then commit again.
2. Open the repository's **Actions** tab. **Build Android APK** starts automatically; you can also run it with **Run workflow**. It takes about 6–10 minutes.
3. Open the finished run (green tick). Under **Artifacts**, download **MF-Pulse-India-APK** (a zip containing `app-debug.apk`).
4. On the phone, unzip it, tap `app-debug.apk`, allow "Install unknown apps" for your browser or Files app when asked, and tap **Install**.

Every later push to `main` produces a new APK that installs over the old one and keeps your data.

Each build is also published under the repository's **Releases** as `MF-Nivesh-Mitra.apk`, so you can skip the zip: bookmark `https://github.com/<your-username>/mf-pulse-india/releases/latest/download/MF-Nivesh-Mitra.apk` on your phone (on a private repository, sign in to GitHub in the browser first).

## How the Android packaging works

| Requirement | Where it is handled |
|---|---|
| App id `com.personal.mfpulse`, name, `webDir: dist` | `capacitor.config.ts` |
| `INTERNET` (+ `ACCESS_NETWORK_STATE`) permission | `scripts/patch-android.mjs` → `AndroidManifest.xml` |
| HTTPS-only traffic to `api.mfapi.in` | `android-assets/res/xml/network_security_config.xml`, linked by the patch script |
| No WebView CORS blocks on MFapi.in calls | `CapacitorHttp` enabled in `capacitor.config.ts` |
| Hardware back button | `@capacitor/app` `backButton` listener in `src/App.tsx`. Back closes the drawer or sheet, steps back through the wizard, returns to the previous tab, then asks for a second press before exiting |
| Dark `#090D16` status bar | `@capacitor/status-bar` (config + runtime) and the app theme (patch script) |
| Notch / gesture-bar safe areas | `viewport-fit=cover` in `index.html` and the `.pt-safe` / `.pb-safe` classes (`env(safe-area-inset-*)`) in `src/index.css` |
| Native file picker for CSV/JSON | `<input type="file" accept=".csv,.json,text/csv,application/json">` in the Holdings tab, plus a "Browse all files" fallback for files whose type the phone does not recognise |
| Launcher icon, round icon, adaptive icon, splash | `android-assets/res`, copied by the patch script |

- **Capacitor 6 is pinned on purpose.** Capacitor 7 and 8 need JDK 21, and this project builds with Java 17 (Temurin).
- **Fund universe.** `scripts/build-universe.mjs` runs during the build: it downloads AMFI's `NAVAll.txt`, fetches each scheme's NAV history from MFapi.in and computes its metrics with `src/engine.ts` (the same code the app uses), writing `public/universe.json`. It adds about 6 minutes and never fails the build: without network access the APK ships with the 18 built-in funds. The **Fund universe data** workflow runs the same step on its own.
- **`android/` is generated in CI** by `npx cap add android` when it is not committed. `scripts/patch-android.mjs` then applies the settings above; it is safe to run repeatedly.
- **Signing.** `android-assets/debug.keystore` is a debug-only key (password `android`). The patch script points debug builds at it, so every CI build is signed the same way and updates install in place. The repository is public, so this key is too: only install APKs from this repository's own Releases. Delete that file if you would rather have a fresh key on each build (then uninstall the old app once).
- **Lockfile.** The workflow runs `npm ci` once `package-lock.json` exists, and `npm install` until then. To pin exact versions, run `npm install` locally and commit `package-lock.json`.

## Live NAVs and weekly rankings

- **Live NAVs.** Every sync downloads AMFI's daily `NAVAll.txt`, so all ~1,800 funds show today's NAV; full histories for charts come from MFapi.in for your picks and the funds you open.
- **Weekly rankings.** The **Fund universe data** workflow runs every Saturday 06:00 IST, rebuilds the analysis of every scheme (7 years of NAVs, category benchmarks, expense ratio, AUM) and publishes `universe.json` to the public `mf-pulse-data` repository (needs the `DATA_REPO_TOKEN` secret: a fine-grained token with Contents read/write on that repo) and to this repository's `data` branch. The app downloads it on launch and keeps it for offline use, so rankings refresh without reinstalling. Run the workflow from the Actions tab to refresh it any time.

## Monthly holdings files

- **AMC portfolio CSV.** Export the scheme's sheet from the AMC's monthly portfolio Excel as CSV. The app needs columns like *Name of the Instrument*, *ISIN*, *Industry* and *% to Net Assets* (or *% to NAV*).
  - Title rows above the table are read for the scheme name and the "as on" date.
  - Sub-total and total rows are skipped.
- **Simple CSV:**
  ```csv
  scheme_code,stock,isin,sector,weight
  122639,HDFC Bank,INE040A01034,Banking,7.5
  ```
- **JSON:**
  ```json
  {"scheme_code": "122639", "month": "2026-10", "holdings": [{"stock": "HDFC Bank", "sector": "Banking", "weight": 7.5}]}
  ```
  A plain list of such rows, or `{"funds": [...]}` with several schemes, also works.

Sectors are mapped onto Banking, IT, Pharma, Infra, Auto, FMCG, Energy, Metals and Other. Cash and debt rows are kept out of equity overlap.

## Run on a computer (optional)

```bash
npm install
npm run dev          # http://localhost:5173 in a browser
npm run build        # production web build in dist/
npm run typecheck    # TypeScript check
```

To build in Android Studio instead of CI, use JDK 17:

```bash
npx cap add android
npm run android:sync   # build + cap sync + patch-android
npm run android:open
```

## Data sources

- **Live NAVs:** MFapi.in (AMFI).
- **All-AMC scheme list:** AMFI `NAVAll.txt` (portal.amfiindia.com), refreshed at every build.
- **Built-in snapshot:**
  - NAVs to 27 Nov 2026.
  - Factsheet fields (AUM, expense ratio, riskometer, holdings, sector and market-cap mix) from INDmoney and Groww fund pages, Nov 2026.
- **Policy feed:** RBI, PIB, SEBI, Union Budget and US Federal Reserve releases, linked in the app.

## Troubleshooting

- **"App not installed".** An older build signed with a different key is on the phone. Uninstall it once, then install the new APK.
- **The file is greyed out in the picker.** Use **File greyed out? Browse all files**.
- **The workflow failed.** Open the failed step in the Actions log. The Gradle step runs with `--stacktrace`, and the first error is the useful one.

For personal research only, not investment advice. Mutual fund investments are subject to market risks.
