#!/usr/bin/env node
/**
 * scripts/sync-www.mjs — 「무제」 iOS 래퍼의 www/ 번들 만들기
 *
 * 저장소(jellyfish1004/muje) 루트의 웹 앱 파일(v2 index.html · 아이콘 · 개인정보처리방침 · 고객지원)을
 * ios/www/ 로 복사하고, iOS 앱에서만 동작하는 muje-native.js 를 index.html 끝에 붙인다.
 * (원격 URL 을 불러오는 방식이 아니라 웹 파일 전체가 앱 안에 로컬로 들어간다 → 오프라인 동작)
 *
 * 사용법 (ios/ 폴더 안에서):
 *   node scripts/sync-www.mjs                     # 기본: 부모 폴더(저장소 루트)에서 복사
 *   node scripts/sync-www.mjs --repo <저장소경로>   # 다른 체크아웃에서 복사 (테스트용)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WRAPPER = path.resolve(__dirname, '..');

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}
const REPO = path.resolve(argValue('--repo') || process.env.MUJE_REPO_ROOT || path.resolve(WRAPPER, '..'));
const WWW = path.join(WRAPPER, 'www');

const COPIES = ['index.html', 'icon-512.png', 'apple-touch-icon.png', 'privacy.html', 'support.html', 'terms.html'];
const BRIDGE = 'muje-native.js';
const BRIDGE_TAG = '<script src="muje-native.js" defer></script>';

const missing = COPIES.filter((f) => !fs.existsSync(path.join(REPO, f)));
if (missing.length) {
  console.error(`[sync-www] 저장소 루트(${REPO})에 필요한 파일이 없습니다: ${missing.join(', ')}`);
  console.error('[sync-www] repo 루트에 index.html(v2) / native.js 가 먼저 있어야 합니다.');
  process.exit(1);
}

fs.mkdirSync(WWW, { recursive: true });
for (const f of COPIES) {
  fs.copyFileSync(path.join(REPO, f), path.join(WWW, f));
}
fs.copyFileSync(path.join(WRAPPER, BRIDGE), path.join(WWW, BRIDGE));

// index.html 에 브리지 스크립트 1회 주입 (이미 있으면 건드리지 않음)
// 주의: 파일 이름 문자열은 본문 주석에도 나오므로 반드시 <script> 태그 자체(BRIDGE_TAG)로 확인한다.
const idxPath = path.join(WWW, 'index.html');
let html = fs.readFileSync(idxPath, 'utf8');
if (!html.includes(BRIDGE_TAG)) {
  const pos = html.lastIndexOf('</body>');
  if (pos < 0) {
    console.error('[sync-www] index.html 에 </body> 가 없어 브리지를 넣지 못했습니다.');
    process.exit(1);
  }
  html = html.slice(0, pos) + '  ' + BRIDGE_TAG + '\n' + html.slice(pos);
  fs.writeFileSync(idxPath, html, 'utf8');
  console.log(`[sync-www] ${BRIDGE} 주입 완료`);
} else {
  console.log(`[sync-www] ${BRIDGE} 는 이미 주입되어 있습니다`);
}

/* ---------- 클라우드 번들 (firebase/app + firebase/auth → IIFE, 전역 window.MujeCloud) ---------- */
const CLOUD_SRC = path.join(WRAPPER, 'cloud', 'muje-cloud.src.js');
const CLOUD_OUT = path.join(WWW, 'muje-cloud.js');
const CLOUD_TAG = '<script src="muje-cloud.js" defer></script>';
if (fs.existsSync(CLOUD_SRC)) {
  await build({
    entryPoints: [CLOUD_SRC],
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['safari16'],
    legalComments: 'none',
    outfile: CLOUD_OUT,
    logLevel: 'warning'
  });
  console.log(`[sync-www] muje-cloud.js 번들 완료 (${(fs.statSync(CLOUD_OUT).size / 1024).toFixed(1)} KB)`);
  let html2 = fs.readFileSync(idxPath, 'utf8');
  if (!html2.includes(CLOUD_TAG)) {
    const p2 = html2.lastIndexOf('</body>');
    if (p2 < 0) {
      console.error('[sync-www] index.html 에 </body> 가 없어 클라우드 번들을 넣지 못했습니다.');
      process.exit(1);
    }
    html2 = html2.slice(0, p2) + '  ' + CLOUD_TAG + '\n' + html2.slice(p2);
    fs.writeFileSync(idxPath, html2, 'utf8');
    console.log('[sync-www] muje-cloud.js 주입 완료');
  } else {
    console.log('[sync-www] muje-cloud.js 는 이미 주입되어 있습니다');
  }
} else {
  console.warn(`[sync-www] 경고: ${CLOUD_SRC} 이 없어 클라우드 번들을 만들지 않았습니다.`);
}

const total = fs.readdirSync(WWW).reduce((n, f) => n + fs.statSync(path.join(WWW, f)).size, 0);
console.log(`[sync-www] ${REPO} → ${WWW} (${fs.readdirSync(WWW).length}개 파일, ${(total / 1024).toFixed(0)} KB)`);
