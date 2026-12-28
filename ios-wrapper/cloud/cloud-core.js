/**
 * cloud-core.js — 「무제」 클라우드 자동 백업의 순수 헬퍼 (Firebase 의존 없음 · Node에서 단위 테스트 가능)
 *
 *  · encodePayload : UTF-8 바이트 ≤ 400,000 → 'json' 그대로 / 초과 ~ 700,000 → gzip+base64 / 더 크면 tooBig
 *  · decodePayload : 문서(meta)의 encoding·checksum 으로 원본 JSON 문자열 복원 + SHA-256 무결성 검증
 *  · sha256Hex     : index.html 의 sha256Hex(웹 crypto.subtle + JS 폴백) 우선 사용, 없으면 crypto.subtle
 *  · validateCloudPayload : notes/events/diaries/expenses 가 객체 배열인지 확인
 *  · randomNonce   : Apple 로그인용 32자 랜덤(A-Za-z0-9)
 */

export const PAYLOAD_JSON_LIMIT = 400000;
export const PAYLOAD_TOTAL_LIMIT = 700000;

export function utf8Bytes(s) {
  return new TextEncoder().encode(s);
}

export function b64FromBytes(u8) {
  var CH = 0x8000, out = '';
  for (var i = 0; i < u8.length; i += CH) out += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
  return btoa(out);
}

export function bytesFromB64(s) {
  var bin = atob(s), u8 = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

export async function gzipBytes(u8) {
  var cs = new CompressionStream('gzip'), w = cs.writable.getWriter();
  w.write(u8); w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}

export async function gunzipBytes(u8) {
  var ds = new DecompressionStream('gzip'), w = ds.writable.getWriter();
  w.write(u8); w.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}

export async function sha256Hex(str) {
  if (typeof window !== 'undefined' && window.__muje && typeof window.__muje.sha256Hex === 'function') {
    return window.__muje.sha256Hex(str);
  }
  if (globalThis.crypto && crypto.subtle && crypto.subtle.digest) {
    var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    var u = new Uint8Array(buf), hex = '';
    for (var i = 0; i < u.length; i++) hex += u[i].toString(16).padStart(2, '0');
    return hex;
  }
  throw new Error('sha256 unavailable');
}

export function randomNonce() {
  var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', s = '';
  var a = new Uint8Array(32);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(a);
  else for (var i = 0; i < 32; i++) a[i] = Math.floor(Math.random() * 256);
  for (var j = 0; j < 32; j++) s += A[a[j] % A.length];
  return s;
}

/**
 * 원본 JSON 문자열을 클라우드 문서에 저장할 encoding/payload/bytes 로 만든다.
 * @returns {{encoding:'json'|'gzip+base64', payload:string, bytes:number}|{error:'tooBig'}}
 */
export async function encodePayload(jsonStr) {
  var raw = utf8Bytes(jsonStr);
  if (raw.length <= PAYLOAD_JSON_LIMIT) {
    return { encoding: 'json', payload: jsonStr, bytes: raw.length };
  }
  if (typeof CompressionStream !== 'function' || typeof DecompressionStream !== 'function') {
    return { error: 'tooBig' };
  }
  var b64;
  try {
    b64 = b64FromBytes(await gzipBytes(raw));
  } catch (e) {
    return { error: 'tooBig' };
  }
  if (b64.length > PAYLOAD_TOTAL_LIMIT) return { error: 'tooBig' };
  return { encoding: 'gzip+base64', payload: b64, bytes: b64.length };
}

/**
 * 문서 meta(encoding, checksum, bytes)와 payload 문자열로 원본 JSON 문자열을 복원하고 무결성을 검증한다.
 * @returns {Promise<{ok:true, jsonStr:string}|{ok:false, code:'corrupt'|'unknown'}>}
 */
export async function decodePayload(meta, payloadStr) {
  try {
    if (!meta || typeof payloadStr !== 'string' || !payloadStr) return { ok: false, code: 'corrupt' };
    var jsonStr;
    if (meta.encoding === 'json') {
      jsonStr = payloadStr;
    } else if (meta.encoding === 'gzip+base64') {
      if (typeof DecompressionStream !== 'function') return { ok: false, code: 'corrupt' };
      var bytes = bytesFromB64(payloadStr);
      var raw = await gunzipBytes(bytes);
      jsonStr = new TextDecoder().decode(raw);
    } else {
      return { ok: false, code: 'corrupt' };
    }
    var calc = await sha256Hex(jsonStr);
    if (!meta.checksum || calc !== meta.checksum) return { ok: false, code: 'corrupt' };
    return { ok: true, jsonStr: jsonStr };
  } catch (e) {
    return { ok: false, code: 'corrupt' };
  }
}

export function validateCloudPayload(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
  var keys = ['notes', 'events', 'diaries', 'expenses'];
  for (var i = 0; i < keys.length; i++) {
    var arr = p[keys[i]];
    if (!Array.isArray(arr)) return false;
    for (var j = 0; j < arr.length; j++) {
      var it = arr[j];
      if (!it || typeof it !== 'object' || Array.isArray(it)) return false;
    }
  }
  if (p.autoLock != null && typeof p.autoLock !== 'string') return false;
  return true;
}
