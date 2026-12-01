#!/usr/bin/env node
/**
 * Applies MF Nivesh Mitra's Android settings to the Capacitor project in ./android.
 * Run after `npx cap add android` / `npx cap sync android`. Safe to run repeatedly:
 * every step checks whether its change is already in place.
 *
 *  1. AndroidManifest.xml: INTERNET + ACCESS_NETWORK_STATE permissions and the HTTPS-only network security config
 *  2. Resources: launcher icons (legacy, round and adaptive), dark icon background, network_security_config.xml
 *  3. Splash: every splash.png in the res/drawable folders replaced with the plain white splash
 *  4. Theme: white status bar, navigation bar and Android 12+ splash background from the very first frame
 *  5. Signing: debug builds use android-assets/debug.keystore, so each new APK installs over the previous one
 *  6. Version: versionCode / versionName from the GitHub Actions run number, so each build installs as an update
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(root, 'android', 'app');
const mainDir = join(appDir, 'src', 'main');
const resDir = join(mainDir, 'res');
const assetsDir = join(root, 'android-assets');
const log = (msg) => console.log(`[patch-android] ${msg}`);

if (!existsSync(join(mainDir, 'AndroidManifest.xml'))) {
  console.error('[patch-android] android/app/src/main/AndroidManifest.xml not found. Run "npx cap add android" first.');
  process.exit(1);
}

/* 1. Manifest */
const manifestPath = join(mainDir, 'AndroidManifest.xml');
const before = readFileSync(manifestPath, 'utf8');
let manifest = before;
for (const permission of ['android.permission.INTERNET', 'android.permission.ACCESS_NETWORK_STATE']) {
  if (!manifest.includes(`android:name="${permission}"`)) {
    manifest = manifest.replace(/<\/manifest>\s*$/, `    <uses-permission android:name="${permission}" />\n</manifest>\n`);
    log(`added <uses-permission ${permission}>`);
  }
}
if (!manifest.includes('android:networkSecurityConfig=')) {
  manifest = manifest.replace(/<application\b/, '<application\n        android:networkSecurityConfig="@xml/network_security_config"');
  log('linked @xml/network_security_config on <application>');
}
if (/android:usesCleartextTraffic="true"/.test(manifest)) {
  manifest = manifest.replace(/android:usesCleartextTraffic="true"/, 'android:usesCleartextTraffic="false"');
  log('turned off cleartext traffic');
}
if (manifest !== before) writeFileSync(manifestPath, manifest);
else log('manifest already patched');

/* 2. Resources: copy android-assets/res over android/app/src/main/res */
function copyTree(from, to) {
  let count = 0;
  for (const entry of readdirSync(from)) {
    const src = join(from, entry);
    const dest = join(to, entry);
    if (statSync(src).isDirectory()) {
      mkdirSync(dest, { recursive: true });
      count += copyTree(src, dest);
    } else {
      copyFileSync(src, dest);
      count += 1;
    }
  }
  return count;
}
const copied = copyTree(join(assetsDir, 'res'), resDir);
log(`copied ${copied} resource files (icons, icon background, network security config)`);

/* 3. Splash screens */
const splash = join(assetsDir, 'splash.png');
let splashCount = 0;
for (const dir of readdirSync(resDir)) {
  if (!dir.startsWith('drawable')) continue;
  const target = join(resDir, dir, 'splash.png');
  if (existsSync(target)) {
    copyFileSync(splash, target);
    splashCount += 1;
  }
}
if (splashCount === 0) {
  mkdirSync(join(resDir, 'drawable'), { recursive: true });
  copyFileSync(splash, join(resDir, 'drawable', 'splash.png'));
  splashCount = 1;
}
log(`replaced ${splashCount} splash images`);

/* 4. Theme colours (the StatusBar plugin sets the same colour at runtime; this covers app launch) */
const stylesPath = join(resDir, 'values', 'styles.xml');
if (existsSync(stylesPath)) {
  const stylesBefore = readFileSync(stylesPath, 'utf8');
  let styles = stylesBefore;
  const addItems = (styleName, items) => {
    const pattern = new RegExp(`(<style\\s+name="${styleName.replace(/\./g, '\\.')}"([^>]*)>)([\\s\\S]*?)(</style>)`);
    styles = styles.replace(pattern, (whole, open, attrs, body, close) => {
      const wanted = items.filter(([name, , needsParent]) => !body.includes(`name="${name}"`) && (!needsParent || attrs.includes(needsParent)));
      if (!wanted.length) return whole;
      const lines = wanted.map(([name, value]) => `        <item name="${name}">${value}</item>`).join('\n');
      return `${open}${body.replace(/\s*$/, '')}\n${lines}\n    ${close}`;
    });
  };
  addItems('AppTheme.NoActionBar', [['android:statusBarColor', '#FFFFFF'], ['android:navigationBarColor', '#FFFFFF'], ['android:windowLightStatusBar', 'true'], ['android:windowLightNavigationBar', 'true'], ['android:forceDarkAllowed', 'false']]);
  // windowSplashScreenBackground only exists when the launch theme extends androidx Theme.SplashScreen
  addItems('AppTheme.NoActionBarLaunch', [['android:statusBarColor', '#FFFFFF'], ['android:navigationBarColor', '#FFFFFF'], ['android:windowLightStatusBar', 'true'], ['android:windowLightNavigationBar', 'true'], ['android:forceDarkAllowed', 'false'], ['windowSplashScreenBackground', '#FFFFFF', 'Theme.SplashScreen']]);
  if (styles !== stylesBefore) {
    writeFileSync(stylesPath, styles);
    log('set white status bar, navigation bar and launch background in styles.xml');
  }
}

/* 5. Debug signing with the project's fixed key (skipped by Gradle if the keystore file is missing) */
const gradlePath = join(appDir, 'build.gradle');
if (existsSync(gradlePath)) {
  const gradle = readFileSync(gradlePath, 'utf8');
  if (!gradle.includes('android-assets/debug.keystore')) {
    const signing = [
      'android {',
      '    signingConfigs {',
      '        debug {',
      '            // Fixed debug key from android-assets/ so every build installs over the previous one',
      "            def fixedKey = rootProject.file('../android-assets/debug.keystore')",
      '            if (fixedKey.exists()) {',
      '                storeFile fixedKey',
      "                storePassword 'android'",
      "                keyAlias 'androiddebugkey'",
      "                keyPassword 'android'",
      '            }',
      '        }',
      '    }',
      ''
    ].join('\n');
    const next = gradle.replace(/^android\s*\{[ \t]*\r?\n/m, signing);
    if (next !== gradle) {
      writeFileSync(gradlePath, next);
      log('debug builds signed with android-assets/debug.keystore');
    } else {
      log('android { block not found in app/build.gradle – Gradle will use its default debug key');
    }
  }
}

/* 6. Version from the CI run number */
const run = Number.parseInt(process.env.GITHUB_RUN_NUMBER || '', 10);
if (Number.isFinite(run) && run > 0 && existsSync(gradlePath)) {
  const gradle = readFileSync(gradlePath, 'utf8');
  const next = gradle
    .replace(/versionCode\s+\d+/, `versionCode ${run}`)
    .replace(/versionName\s+"[^"]*"/, `versionName "1.0.${run}"`);
  if (next !== gradle) {
    writeFileSync(gradlePath, next);
    log(`set versionCode ${run}, versionName 1.0.${run}`);
  }
}

log(`done – ${relative(root, mainDir)} is ready for ./gradlew assembleDebug`);
