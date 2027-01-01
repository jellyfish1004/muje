#!/usr/bin/env node
/**
 * scripts/patch-ios.mjs — `npx cap add ios` 가 만든 기본 Xcode 프로젝트에 「무제」 설정을 입힌다.
 * (여러 번 실행해도 안전 · idempotent)
 *
 *   1) Info.plist
 *      - NSFaceIDUsageDescription (Face ID 잠금 해제 안내)
 *      - NSPhotoLibraryUsageDescription (기록에 사진 첨부)
 *      - ITSAppUsesNonExemptEncryption = false (HTTPS·SHA-256·AES-GCM 표준 암호화만 사용 → 수출 신고 질문 건너뜀)
 *      - UIUserInterfaceStyle = Dark (검정·흰색 화면 고정)
 *      - UIViewControllerBasedStatusBarAppearance = true (@capacitor/status-bar 요구 사항)
 *      - UISupportedInterfaceOrientations = 세로(Portrait)만
 *      - CFBundleDevelopmentRegion = ko · CFBundleLocalizations = ["ko", "en"] (한국어·English 이중언어 지원 — 2027-01-02 영문판)
 *      - CFBundleShortVersionString = 2.3.0 (고정 문자열 — 워크플로의 MARKETING_VERSION 값과 무관하게 2.3.0으로 표기)
 *   2) AppIcon.appiconset/AppIcon-512@2x.png ← assets/appicon-1024.png (1024×1024, 알파 없음)
 *   3) Splash.imageset/splash-2732x2732*.png ← assets/splash-2732x2732.png
 *   4) App.xcodeproj/project.pbxproj
 *      - TARGETED_DEVICE_FAMILY = 1 (iPhone 전용 — iPad 스크린샷·레이아웃 요구 제거)
 *      - MARKETING_VERSION = 2.3.0
 *      - CODE_SIGN_ENTITLEMENTS = App/App.entitlements · SystemCapabilities com.apple.SignInWithApple
 *   5) App/App.entitlements — Sign in with Apple entitlement (com.apple.developer.applesignin = [Default])
 *   6) @capacitor-community/apple-sign-in Plugin.swift 하드닝 (idempotent · MUJE_PATCHED)
 *      - identityToken!/authorizationCode! 강제 언랩 제거 (nil 이면 reject)
 *      - 사용자 취소(ASAuthorizationError.canceled)를 code="canceled" 로 구분
 *
 * 참고: In-App Purchase capability(Project Target → Signing & Capabilities → + Capability → In-App Purchase)와
 *       RevenueCat API 키는 PAID_IAP_SETUP.md 의 "제출 전 네이티브 연결" 단계에서 채운다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WRAPPER = path.resolve(__dirname, '..');
const APP = path.join(WRAPPER, 'ios', 'App');
const INFO = path.join(APP, 'App', 'Info.plist');
const PBX = path.join(APP, 'App.xcodeproj', 'project.pbxproj');
const ASSETS = path.join(APP, 'App', 'Assets.xcassets');
const ICON_DST = path.join(ASSETS, 'AppIcon.appiconset', 'AppIcon-512@2x.png');
const SPLASH_DIR = path.join(ASSETS, 'Splash.imageset');
const ENTITLEMENTS = path.join(APP, 'App', 'App.entitlements');
const APPLE_PLUGIN_SWIFT = path.join(WRAPPER, 'node_modules', '@capacitor-community', 'apple-sign-in', 'ios', 'Sources', 'SignInWithApple', 'Plugin.swift');

const ICON_SRC = path.join(WRAPPER, 'assets', 'appicon-1024.png');
const SPLASH_SRC = path.join(WRAPPER, 'assets', 'splash-2732x2732.png');

function fail(msg) { console.error('[patch-ios] ' + msg); process.exit(1); }
function pngInfo(file) {
  const b = fs.readFileSync(file);
  const sig = b.subarray(0, 8).toString('hex');
  if (sig !== '89504e470d0a1a0a') return null;
  const colorType = b[25]; // 2 = RGB (알파 없음), 6 = RGBA
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), colorType };
}

if (!fs.existsSync(INFO)) fail(`Xcode 프로젝트가 없습니다 (${APP}). 먼저 'npx cap add ios' 를 실행하세요.`);
if (!fs.existsSync(ICON_SRC)) fail(`아이콘 원본이 없습니다: ${ICON_SRC}`);
if (!fs.existsSync(SPLASH_SRC)) fail(`스플래시 원본이 없습니다: ${SPLASH_SRC}`);

const icon = pngInfo(ICON_SRC);
if (!icon || icon.w !== 1024 || icon.h !== 1024) fail(`아이콘은 1024×1024 PNG 여야 합니다: ${JSON.stringify(icon)}`);
if (icon.colorType !== 2) fail(`아이콘에 알파 채널이 있습니다(colorType=${icon.colorType}). RGB(알파 없음)로 저장하세요.`);

let changed = [];

/* ---------- 1) Info.plist ---------- */
let xml = fs.readFileSync(INFO, 'utf8');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ins = (x, block) => { const i = x.lastIndexOf('</dict>'); return x.slice(0, i) + block + x.slice(i); };

function setString(x, key, val) {
  const tag = `<key>${key}</key>`;
  if (!x.includes(tag)) return ins(x, `\t${tag}\n\t<string>${esc(val)}</string>\n`);
  const re = new RegExp(`(${tag}\\s*)<string>[\\s\\S]*?</string>`);
  if (!re.test(x)) return x; // 이미 bool 등 다른 타입이면 그대로 둠
  return x.replace(re, `$1<string>${esc(val)}</string>`);
}
function setBool(x, key, val) {
  const tag = `<key>${key}</key>`;
  const b = val ? '<true/>' : '<false/>';
  if (!x.includes(tag)) return ins(x, `\t${tag}\n\t${b}\n`);
  const re = new RegExp(`(${tag}\\s*)(<true/>|<false/>)`);
  return x.replace(re, `$1${b}`);
}
function setArray(x, key, values) {
  const tag = `<key>${key}</key>`;
  const body = '\t<array>\n' + values.map((v) => `\t\t<string>${esc(v)}</string>\n`).join('') + '\t</array>\n';
  if (!x.includes(tag)) return ins(x, `\t${tag}\n${body}`);
  const re = new RegExp(`(${tag}\\s*)<array>[\\s\\S]*?</array>`);
  if (!re.test(x)) return x; // 이미 다른 타입이면 그대로 둠
  return x.replace(re, `$1<array>\n` + values.map((v) => `\t\t<string>${esc(v)}</string>\n`).join('') + '\t</array>');
}

let next = xml;
next = setString(next, 'NSFaceIDUsageDescription', '무제 잠금을 Face ID로 풀 때 사용합니다. 얼굴 정보는 기기 안에서만 확인하며 앱은 저장하지 않습니다.');
next = setString(next, 'NSPhotoLibraryUsageDescription', '기록에 사진을 첨부하려고 사진 보관함에서 사진을 고를 때 사용합니다.');
next = setBool(next, 'ITSAppUsesNonExemptEncryption', false);
next = setString(next, 'UIUserInterfaceStyle', 'Dark');
next = setBool(next, 'UIViewControllerBasedStatusBarAppearance', true);
next = setString(next, 'CFBundleDevelopmentRegion', 'ko');
next = setArray(next, 'CFBundleLocalizations', ['ko', 'en']);
next = setString(next, 'CFBundleShortVersionString', '2.3.0');
const ORNT_ALL = /(<key>UISupportedInterfaceOrientations(?:~ipad)?<\/key>\s*<array>)([\s\S]*?)(<\/array>)/g;
next = next.replace(ORNT_ALL, '$1\n\t\t<string>UIInterfaceOrientationPortrait</string>\n\t$3');
if (next !== xml) { fs.writeFileSync(INFO, next, 'utf8'); changed.push('Info.plist'); }

/* ---------- 2) App icon ---------- */
if (!fs.existsSync(path.dirname(ICON_DST))) fail(`AppIcon.appiconset 이 없습니다: ${path.dirname(ICON_DST)}`);
const prevIcon = fs.existsSync(ICON_DST) ? fs.readFileSync(ICON_DST) : null;
const newIcon = fs.readFileSync(ICON_SRC);
if (!prevIcon || !prevIcon.equals(newIcon)) { fs.writeFileSync(ICON_DST, newIcon); changed.push('AppIcon (1024)'); }

/* ---------- 3) Splash ---------- */
if (fs.existsSync(SPLASH_DIR)) {
  const splash = fs.readFileSync(SPLASH_SRC);
  for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
    const dst = path.join(SPLASH_DIR, name);
    const prev = fs.existsSync(dst) ? fs.readFileSync(dst) : null;
    if (!prev || !prev.equals(splash)) { fs.writeFileSync(dst, splash); changed.push(name); }
  }
} else {
  console.warn('[patch-ios] Splash.imageset 이 없어 스플래시는 건너뜁니다(프로젝트 구조 확인 필요).');
}

/* ---------- 4) project.pbxproj ---------- */
/* ---------- 5) App.entitlements — Sign in with Apple ---------- */
const ENTITLEMENTS_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
  '<plist version="1.0">',
  '<dict>',
  '\t<key>com.apple.developer.applesignin</key>',
  '\t<array>',
  '\t\t<string>Default</string>',
  '\t</array>',
  '</dict>',
  '</plist>',
  ''
].join('\n');
if (!fs.existsSync(ENTITLEMENTS) || fs.readFileSync(ENTITLEMENTS, 'utf8') !== ENTITLEMENTS_XML) {
  fs.writeFileSync(ENTITLEMENTS, ENTITLEMENTS_XML, 'utf8');
  changed.push('App.entitlements');
}

/* ---------- 4) project.pbxproj ---------- */
function addEntitlementSettings(pbxText) {
  let out = pbxText;
  if (!/CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/.test(out)) {
    out = out.replace(/(\t\t\t\tINFOPLIST_FILE = App\/Info\.plist;\n)/g,
      '$1\t\t\t\tCODE_SIGN_ENTITLEMENTS = App/App.entitlements;\n'); // Debug·Release 2곳
  }
  if (!/com\.apple\.SignInWithApple = \{/.test(out)) {
    out = out.replace(/(ProvisioningStyle = Automatic;\n)(\t\t\t\t\t\};)/,
      '$1\t\t\t\t\t\tSystemCapabilities = {\n\t\t\t\t\t\t\tcom.apple.SignInWithApple = { enabled = 1; };\n\t\t\t\t\t\t};\n$2');
  }
  return out;
}

let pbx = fs.readFileSync(PBX, 'utf8');
let nextPbx = pbx
  .replace(/TARGETED_DEVICE_FAMILY = "1,2";/g, 'TARGETED_DEVICE_FAMILY = 1;')
  .replace(/MARKETING_VERSION = [^;]+;/g, 'MARKETING_VERSION = 2.3.0;');
nextPbx = addEntitlementSettings(nextPbx);
if (nextPbx !== pbx) { fs.writeFileSync(PBX, nextPbx, 'utf8'); changed.push('project.pbxproj'); }

/* ---------- 6) apple-sign-in 플러그인 Swift 하드닝 (idempotent) ---------- */
function hardenApplePlugin() {
  if (!fs.existsSync(APPLE_PLUGIN_SWIFT)) return;
  let sw = fs.readFileSync(APPLE_PLUGIN_SWIFT, 'utf8');
  if (sw.includes('MUJE_PATCHED')) return;
  let out = sw;
  const OLD_OK = [
    '        let result = [',
    '            "response": [',
    '                "user": appleIDCredential.user,',
    '                "email": appleIDCredential.email,',
    '                "givenName": appleIDCredential.fullName?.givenName,',
    '                "familyName": appleIDCredential.fullName?.familyName,',
    '                "identityToken": String(data: appleIDCredential.identityToken!, encoding: .utf8),',
    '                "authorizationCode": String(data: appleIDCredential.authorizationCode!, encoding: .utf8)',
    '            ]',
    '        ]'
  ].join('\n');
  const NEW_OK = [
    '        // MUJE_PATCHED — identityToken nil-safe (no force unwrap)',
    '        guard let identityTokenData = appleIDCredential.identityToken,',
    '              let identityToken = String(data: identityTokenData, encoding: .utf8) else {',
    '            call.reject("identity-token-missing", "error")',
    '            self.bridge?.releaseCall(call)',
    '            return',
    '        }',
    '        let authorizationCode = appleIDCredential.authorizationCode.flatMap { String(data: $0, encoding: .utf8) } ?? ""',
    '',
    '        let result = [',
    '            "response": [',
    '                "user": appleIDCredential.user,',
    '                "email": appleIDCredential.email,',
    '                "givenName": appleIDCredential.fullName?.givenName,',
    '                "familyName": appleIDCredential.fullName?.familyName,',
    '                "identityToken": identityToken,',
    '                "authorizationCode": authorizationCode',
    '            ]',
    '        ]'
  ].join('\n');
  if (out.includes(OLD_OK)) {
    out = out.replace(OLD_OK, NEW_OK);
  } else {
    console.warn('[patch-ios] apple-sign-in Plugin.swift: identityToken 블록을 찾지 못해 하드닝을 건너뜁니다.');
  }
  const OLD_ERR = [
    '        call.reject(error.localizedDescription)',
    '        self.bridge?.releaseCall(call)'
  ].join('\n');
  const NEW_ERR = [
    '        // MUJE_PATCHED — distinguish user cancel so JS can ignore it silently',
    '        let ns = error as NSError',
    '        if ns.domain == ASAuthorizationError.errorDomain && ns.code == ASAuthorizationError.canceled.rawValue {',
    '            call.reject("canceled", "canceled")',
    '        } else {',
    '            call.reject(error.localizedDescription, "error")',
    '        }',
    '        self.bridge?.releaseCall(call)'
  ].join('\n');
  if (out.includes(OLD_ERR)) {
    out = out.replace(OLD_ERR, NEW_ERR);
  } else {
    console.warn('[patch-ios] apple-sign-in Plugin.swift: 오류 핸들러 블록을 찾지 못해 취소 구분 패치를 건너뜁니다.');
  }
  if (out !== sw) {
    fs.writeFileSync(APPLE_PLUGIN_SWIFT, out, 'utf8');
    changed.push('apple-sign-in Plugin.swift');
  }
}
hardenApplePlugin();

console.log(changed.length ? `[patch-ios] 적용: ${changed.join(', ')}` : '[patch-ios] 이미 모두 적용되어 있습니다');
