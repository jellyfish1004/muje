/**
 * muje-cloud.src.js — 「무제」 v2.3 클라우드 자동 백업 · Apple 로그인 · 클라우드 계정 삭제 (ESM 소스)
 *
 *  sync-www.mjs 가 esbuild 로 번들( firebase/app + firebase/auth 포함 · IIFE · 전역 window.MujeCloud )해서
 *  ios-wrapper/www/muje-cloud.js 로 만든다.
 *
 *  · Capacitor 네이티브(iOS 앱)에서만 window.MujeCloud 를 정의한다. 웹(github.io)에서는 아무것도 정의하지 않는다.
 *  · Firebase JS SDK 는 firebase/app + firebase/auth 만 번들하고, Cloud Firestore 는 REST(fetch)로 쓴다.
 *  · Apple 로그인: @capacitor-community/apple-sign-in (네이티브 ASAuthorization)
 *      Apple 에는 nonce = SHA-256(rawNonce) 해시를, Firebase 에는 rawNonce 원문을 넘긴다.
 *  · 저장소: Cloud Firestore (asia-northeast3 서울, Spark 무료)
 *      users/{uid}                  프로필/메타 (기록 내용 없음)
 *      users/{uid}/backups/latest   최신 자동 백업 (글 기록 JSON)
 *      users/{uid}/backups/prev     직전 백업
 *  · 글 기록만 백업한다(사진은 기기에만 · 전송하지 않음).
 *  · 모든 함수는 실패 시 가짜 성공 없이 { ok:false, code } 를 돌려준다.
 *      code: cancel · apple_error · offline · auth · differentAccount · tooBig · noBackup · corrupt · busy · unavailable · entitlement · unknown
 */
import { initializeApp } from 'firebase/app';
import {
  initializeAuth, getAuth, indexedDBLocalPersistence, OAuthProvider,
  signInWithCredential, signOut as fbSignOut, onAuthStateChanged, deleteUser
} from 'firebase/auth';
import {
  encodePayload, decodePayload, sha256Hex, randomNonce, validateCloudPayload
} from './cloud-core.js';

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAosRe5rdjMeQ0ak4HG8PyLdXz927CyubI',
  authDomain: 'muje-app.firebaseapp.com',
  projectId: 'muje-app',
  storageBucket: 'muje-app.firebasestorage.app',
  messagingSenderId: '552491051403',
  appId: '1:552491051403:web:2dc85af72307ef9b54278e'
};
const APP_VERSION = '2.3.0';
const APPLE_CLIENT_ID = 'com.anna.muje';
const APPLE_SCOPES = ''; // 이메일·이름 요청 안 함 (수집 최소화 · App Privacy 라벨과 일치)

(function () {
  'use strict';

  var Cap = window.Capacitor;
  var isNative = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
  if (!isNative) return; // 일반 브라우저(github.io)에서는 no-op
  if (!FIREBASE_CONFIG.projectId || FIREBASE_CONFIG.projectId.indexOf('REPLACE') === 0) return;

  /* ---------- Firebase 초기화 (auth only · IndexedDB 지속) ---------- */
  var app = initializeApp(FIREBASE_CONFIG);
  var auth;
  try {
    auth = initializeAuth(app, { persistence: indexedDBLocalPersistence });
  } catch (e) {
    try { auth = getAuth(app); } catch (e2) { return; }
  }

  var st = { ready: false, signedIn: false, uid: '' };
  var listeners = [];
  var signingIn = false;
  var busy = false;

  function snapshot() { return { signedIn: st.signedIn, uid: st.uid }; }
  function emit() {
    var s = snapshot();
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](s); } catch (e) { /* ignore */ }
    }
  }
  try {
    onAuthStateChanged(auth, function (u) {
      st.ready = true;
      st.signedIn = !!u;
      st.uid = u ? u.uid : '';
      emit();
    });
  } catch (e) { /* ignore */ }

  /* ---------- 오류 코드 ---------- */
  function mapAuthError(e) {
    var code = String((e && e.code) || '');
    var msg = String((e && e.message) || e || '');
    if (code === 'auth/network-request-failed') return { ok: false, code: 'offline', message: msg };
    if (/cancel/i.test(code) || /cancel/i.test(msg)) return { ok: false, code: 'cancel' };
    if (code === 'auth/requires-recent-login' || code === 'auth/user-token-expired' || code === 'auth/invalid-user-token') {
      return { ok: false, code: 'auth', message: msg };
    }
    return { ok: false, code: 'unknown', message: msg };
  }

  /* ---------- Apple 로그인 (네이티브 시트 → Firebase credential) ---------- */
  async function appleAuthorize() {
    var P = (window.Capacitor && window.Capacitor.Plugins) || {};
    var ASI = P.SignInWithApple;
    if (!ASI || typeof ASI.authorize !== 'function') return { ok: false, code: 'unavailable' };
    var rawNonce = randomNonce();
    var hashed = await sha256Hex(rawNonce);
    var res;
    try {
      res = await ASI.authorize({
        clientId: APPLE_CLIENT_ID,
        redirectURI: '',
        scopes: APPLE_SCOPES,
        state: rawNonce.slice(0, 16),
        nonce: hashed
      });
    } catch (e) {
      var c = String((e && e.code) || ''), msg = String((e && e.message) || e || '');
      // 사용자가 실제로 취소한 경우만 조용히 무시한다.
      // ASAuthorizationError.canceled = 1001 · Swift 패치(patch-ios.mjs)는 사용자 취소를 code 'canceled' 로 구분한다.
      // ASAuthorizationError.unknown = 1000 (entitlement 누락 등) 을 포함한 나머지 Apple 오류는
      // 취소로 삼키지 않고 실제 코드·메시지를 그대로 돌려준다.
      if (c === 'canceled' || c === 'cancel' || c === '1001' || /cancel/i.test(c) || /cancel/i.test(msg)) {
        return { ok: false, code: 'cancel' };
      }
      var appleCode = '';
      var am = c.match(/^apple-(\d+)$/) || c.match(/^(100\d)$/) || msg.match(/AuthorizationError[^0-9]{0,40}(\d{4})/i) || msg.match(/\berror\s+(100\d)\b/i);
      if (am) appleCode = am[1];
      return { ok: false, code: 'apple_error', errorCode: c || 'unknown', appleCode: appleCode, message: msg };
    }
    var idToken = res && res.response && res.response.identityToken;
    if (!idToken) return { ok: false, code: 'apple_error', errorCode: 'no_token', appleCode: '', message: 'Apple에서 identityToken을 받지 못했어요.' };
    return { ok: true, idToken: idToken, rawNonce: rawNonce };
  }

  async function signIn() {
    if (signingIn) return { ok: false, code: 'busy' };
    signingIn = true;
    try {
      var a = await appleAuthorize();
      if (!a.ok) return a;
      var provider = new OAuthProvider('apple.com');
      var cred = provider.credential({ idToken: a.idToken, rawNonce: a.rawNonce });
      var uc = await signInWithCredential(auth, cred);
      st.ready = true; st.signedIn = true; st.uid = uc.user.uid;
      return { ok: true, uid: uc.user.uid };
    } catch (e) {
      return mapAuthError(e);
    } finally { signingIn = false; }
  }

  /* ---------- Firestore REST 헬퍼 ---------- */
  var FS_BASE = 'https://firestore.googleapis.com/v1/projects/' + FIREBASE_CONFIG.projectId + '/databases/(default)/documents/';

  async function idToken(force) {
    var u = auth.currentUser;
    if (!u) throw Object.assign(new Error('signedOut'), { code: 'auth' });
    return u.getIdToken(!!force);
  }
  function fsUrl(path, query) {
    var base = FS_BASE + path.split('/').map(encodeURIComponent).join('/');
    var q = query ? (query + '&') : '';
    return base + '?' + q + 'key=' + encodeURIComponent(FIREBASE_CONFIG.apiKey);
  }
  async function fsFetch(path, init, query) {
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 15000);
    try {
      var headers = Object.assign({ Authorization: 'Bearer ' + await idToken(false) }, (init && init.headers) || {});
      try {
        return await fetch(fsUrl(path, query), Object.assign({ cache: 'no-store' }, init || {}, { headers: headers, signal: ctl.signal }));
      } catch (e) {
        throw Object.assign(new Error('network'), { code: 'offline' });
      }
    } finally { clearTimeout(t); }
  }

  /* 값 인코딩/디코딩 (Firestore REST Value 형식) */
  function V_s(v) { return { stringValue: String(v) }; }
  function V_i(v) { return { integerValue: String(Math.round(Number(v) || 0)) }; }
  function V_ts(ms) { return { timestampValue: new Date(ms).toISOString() }; }
  function V_map(obj) { var f = {}; Object.keys(obj).forEach(function (k) { f[k] = V_i(obj[k]); }); return { mapValue: { fields: f } }; }
  function D_s(f, k) { return f && f[k] && f[k].stringValue != null ? String(f[k].stringValue) : ''; }
  function D_i(f, k) { return f && f[k] ? Number(f[k].integerValue || 0) : 0; }
  function D_ts(f, k) { return f && f[k] && f[k].timestampValue ? new Date(f[k].timestampValue).getTime() : 0; }
  function D_map(f, k) { var out = {}; var m = f && f[k] && f[k].mapValue && f[k].mapValue.fields || {}; Object.keys(m).forEach(function (kk) { out[kk] = Number(m[kk].integerValue || 0); }); return out; }
  function D_tsVal(f, k, fallbackMs) {
    var raw = f && f[k] && f[k].timestampValue;
    return raw ? { timestampValue: raw } : V_ts(fallbackMs);
  }

  async function fsGetDoc(path) {
    var r = await fsFetch(path, { method: 'GET' });
    if (r.status === 404) return null;
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error('auth'), { code: 'auth' });
    if (!r.ok) throw Object.assign(new Error('fs-' + r.status), { code: 'unknown' });
    var j = await r.json();
    return j && j.fields ? j.fields : null;
  }
  async function fsPatchDoc(path, fields) {
    var mask = Object.keys(fields).map(function (k) { return 'updateMask.fieldPaths=' + encodeURIComponent(k); }).join('&');
    var r = await fsFetch(path, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: fields })
    }, mask);
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error('auth'), { code: 'auth' });
    if (!r.ok) throw Object.assign(new Error('fs-' + r.status), { code: 'unknown' });
    return await r.json();
  }
  async function fsDeleteDoc(path) {
    var r = await fsFetch(path, { method: 'DELETE' });
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error('auth'), { code: 'auth' });
    if (r.status === 404) return true;
    if (!r.ok) throw Object.assign(new Error('fs-' + r.status), { code: 'unknown' });
    return true;
  }

  /* ---------- 프로필 문서 users/{uid} ---------- */
  async function ensureProfile(now, touchBackup) {
    var uid = st.uid || (auth.currentUser && auth.currentUser.uid);
    if (!uid) return { ok: false, code: 'auth' };
    now = Number(now) || Date.now();
    try {
      var cur = await fsGetDoc('users/' + uid);
      if (cur) {
        await fsPatchDoc('users/' + uid, {
          schema: V_i(1),
          createdAt: D_tsVal(cur, 'createdAt', now),
          updatedAt: V_ts(now),
          lastBackupAt: touchBackup ? V_ts(now) : D_tsVal(cur, 'lastBackupAt', now),
          appVersion: V_s(APP_VERSION)
        });
      } else {
        await fsPatchDoc('users/' + uid, {
          schema: V_i(1),
          createdAt: V_ts(now),
          updatedAt: V_ts(now),
          lastBackupAt: V_ts(now),
          appVersion: V_s(APP_VERSION)
        });
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, code: (e && e.code) || 'unknown' };
    }
  }

  /* ---------- 백업 회전(prev) → latest 저장 ---------- */
  function backupFieldsFrom(uid, f) {
    return {
      schema: V_i(1),
      uid: V_s(uid),
      createdAt: D_tsVal(f, 'createdAt', Date.now()),
      updatedAt: D_tsVal(f, 'updatedAt', Date.now()),
      appVersion: V_s(D_s(f, 'appVersion') || APP_VERSION),
      encoding: V_s(D_s(f, 'encoding')),
      bytes: V_i(D_i(f, 'bytes')),
      checksum: V_s(D_s(f, 'checksum')),
      counts: { mapValue: { fields: (f.counts && f.counts.mapValue && f.counts.mapValue.fields) || {
        notes: V_i(0), events: V_i(0), diaries: V_i(0), expenses: V_i(0)
      } } },
      payload: V_s(D_s(f, 'payload'))
    };
  }

  async function saveBackup(arg) {
    var uid = st.uid; if (!uid) return { ok: false, code: 'auth' };
    if (busy) return { ok: false, code: 'busy' };
    if (!arg || typeof arg.jsonStr !== 'string' || typeof arg.checksum !== 'string') return { ok: false, code: 'unknown' };
    busy = true;
    try {
      var enc = await encodePayload(arg.jsonStr);
      if (enc.error) return { ok: false, code: enc.error };
      var latestPath = 'users/' + uid + '/backups/latest';
      var prevPath = 'users/' + uid + '/backups/prev';
      var old = await fsGetDoc(latestPath);
      if (old && D_s(old, 'checksum') === arg.checksum) {
        return { ok: true, skipped: true, at: D_ts(old, 'createdAt') || Date.now() };
      }
      var now = Date.now();
      if (old) {
        await fsPatchDoc(prevPath, backupFieldsFrom(uid, old)); // 직전 백업 = 예전 latest 를 그대로 복사
      }
      var counts = arg.counts || {};
      await fsPatchDoc(latestPath, {
        schema: V_i(1),
        uid: V_s(uid),
        createdAt: V_ts(now),
        updatedAt: V_ts(now),
        appVersion: V_s(APP_VERSION),
        encoding: V_s(enc.encoding),
        bytes: V_i(enc.bytes),
        checksum: V_s(arg.checksum),
        counts: V_map({
          notes: counts.notes || 0, events: counts.events || 0,
          diaries: counts.diaries || 0, expenses: counts.expenses || 0
        }),
        payload: V_s(enc.payload)
      });
      await ensureProfile(now, true).catch(function () {});
      return { ok: true, at: now, encoding: enc.encoding, bytes: enc.bytes };
    } catch (e) {
      return { ok: false, code: (e && e.code) || 'unknown' };
    } finally { busy = false; }
  }

  /* ---------- 백업 메타 / 복원 ---------- */
  function metaOf(slot, f) {
    if (!f) return null;
    return {
      slot: slot,
      createdAt: D_ts(f, 'createdAt'),
      updatedAt: D_ts(f, 'updatedAt'),
      counts: D_map(f, 'counts'),
      bytes: D_i(f, 'bytes'),
      encoding: D_s(f, 'encoding'),
      checksum: D_s(f, 'checksum'),
      appVersion: D_s(f, 'appVersion')
    };
  }

  async function loadBackups() {
    if (!st.uid) return { ok: false, code: 'auth' };
    try {
      var uid = st.uid;
      var both = await Promise.all([
        fsGetDoc('users/' + uid + '/backups/latest'),
        fsGetDoc('users/' + uid + '/backups/prev')
      ]);
      return { ok: true, latest: metaOf('latest', both[0]), prev: metaOf('prev', both[1]) };
    } catch (e) {
      return { ok: false, code: (e && e.code) || 'unknown' };
    }
  }

  async function loadBackupPayload(slot) {
    if (!st.uid) return { ok: false, code: 'auth' };
    if (slot !== 'latest' && slot !== 'prev') return { ok: false, code: 'noBackup' };
    try {
      var f = await fsGetDoc('users/' + st.uid + '/backups/' + slot);
      if (!f) return { ok: false, code: 'noBackup' };
      var meta = metaOf(slot, f);
      var dec = await decodePayload(meta, D_s(f, 'payload'));
      if (!dec.ok) return { ok: false, code: dec.code };
      var payload;
      try { payload = JSON.parse(dec.jsonStr); } catch (e) { return { ok: false, code: 'corrupt' }; }
      if (!validateCloudPayload(payload)) return { ok: false, code: 'corrupt' };
      return { ok: true, payload: payload, meta: meta };
    } catch (e) {
      return { ok: false, code: (e && e.code) || 'unknown' };
    }
  }

  /* ---------- 클라우드 계정 삭제 (Apple 재인증 → Firestore 3문서 → Firebase Auth deleteUser) ---------- */
  async function deleteAccount() {
    var uid = st.uid; if (!uid) return { ok: false, code: 'auth' };
    var before = uid;
    var fresh;
    try {
      fresh = await signIn(); // Apple 재인증(새 nonce) — 최근 로그인 요건 충족
    } catch (e) {
      fresh = mapAuthError(e);
    }
    if (!fresh || !fresh.ok) return fresh || { ok: false, code: 'unknown' };
    if (fresh.uid !== before) return { ok: false, code: 'differentAccount' };
    try {
      await idToken(true);
      await fsDeleteDoc('users/' + before + '/backups/latest');
      await fsDeleteDoc('users/' + before + '/backups/prev');
      await fsDeleteDoc('users/' + before);
    } catch (e) {
      return { ok: false, code: (e && e.code) || 'unknown' }; // Firestore 실패 → Auth 계정은 유지
    }
    try {
      var u = auth.currentUser;
      if (u) await deleteUser(u);
    } catch (e) {
      var mapped = mapAuthError(e);
      return { ok: false, code: mapped.code === 'auth' ? 'auth' : 'unknown' };
    }
    try { await fbSignOut(auth); } catch (e) { /* ignore */ }
    st.signedIn = false; st.uid = '';
    emit();
    return { ok: true };
  }

  /* ---------- 노출 ---------- */
  window.MujeCloud = {
    available: true,
    appVersion: APP_VERSION,
    onState: function (cb) { if (typeof cb === 'function' && listeners.indexOf(cb) === -1) listeners.push(cb); },
    offState: function (cb) { listeners = listeners.filter(function (x) { return x !== cb; }); },
    restoreSession: function () {
      var ready = (auth && typeof auth.authStateReady === 'function') ? auth.authStateReady() : Promise.resolve();
      return Promise.resolve(ready).then(snapshot).catch(snapshot);
    },
    signIn: signIn,
    signOut: async function () {
      try { await fbSignOut(auth); st.signedIn = false; st.uid = ''; emit(); return { ok: true }; }
      catch (e) { return { ok: false, code: 'unknown' }; }
    },
    ensureProfile: function (now) { return ensureProfile(now, false); },
    saveBackup: saveBackup,
    loadBackups: loadBackups,
    loadBackupPayload: loadBackupPayload,
    deleteAccount: deleteAccount
  };

  try {
    window.__mujeCloudInfo = {
      version: APP_VERSION,
      projectId: FIREBASE_CONFIG.projectId,
      appleClientId: APPLE_CLIENT_ID,
      region: 'asia-northeast3'
    };
  } catch (e) { /* ignore */ }
})();
