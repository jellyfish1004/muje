/*!
 * muje-native.js — 「무제(MUJE)」 iOS(Capacitor) 네이티브 브리지 · v2.2.0
 *
 * · github.io 웹앱(브라우저)에서는 아무 일도 하지 않는다 (Capacitor.isNativePlatform() === false).
 * · iOS 앱(com.anna.muje)에서만 아래를 얹는다. 앱 본체(index.html)는 한 줄도 바꾸지 않고
 *   이 파일만 www/index.html 끝에 <script src="muje-native.js" defer></script> 로 붙는다.
 *
 *   1) 상태 표시줄: 검정 배경 위 흰 글자 (StatusBar Style.DARK = "light text for dark backgrounds")
 *   2) 햅틱: 탭·칩·날짜 선택에 가벼운 진동
 *   3) window.MujeBiometric = { isAvailable(), verify(reason) }
 *        ← @aparajita/capacitor-biometric-auth (Face ID / Touch ID)
 *        앱의 잠금 화면은 이 브리지가 있을 때만 "Face ID로 열기"를 보여 준다. (웹에서는 절대 흉내 내지 않음)
 *   4) window.MujeStore = { purchase(productId), restore(), entitlement() }
 *        ← @revenuecat/purchases-capacitor (StoreKit 2 · RevenueCat)
 *        RevenueCat 공개 SDK 키(RC_IOS_API_KEY)를 채우고 Offering 을 연결해야 활성화된다.
 *   4-b) window.MujeReminder = { schedule(trialEndsAt), cancel(), available }
 *        ← @capacitor/local-notifications (선택: @capacitor/browser 로 구독 관리 링크 열기)
 *        월·연 구독의 2주 무료 체험이 끝나기 2일 전(구입 + 12일)에 기기 로컬 알림을 예약한다.
 *        플러그인이 없으면 window.MujeReminder 가 정의되지 않고, 앱은 웹과 똑같이 안내만 보여 준다.
 *   5) 백업 JSON · 지출 CSV 내보내기 → iOS 공유 시트(파일 앱에 저장 / AirDrop)로 넘김
 *        ← @capacitor/filesystem(Cache) + @capacitor/share
 *
 * 모든 브리지는 플러그인이 없거나 실패하면 조용히 비활성 상태로 남는다(가짜 성공 없음).
 */
(function () {
  'use strict';

  var Cap = window.Capacitor;
  var isNative = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
  if (!isNative) return; // 일반 브라우저(github.io)에서는 no-op

  var P = Cap.Plugins || {};
  var Haptics = P.Haptics || null;
  var Share = P.Share || null;
  var StatusBar = P.StatusBar || null;
  var Filesystem = P.Filesystem || null;
  var LocalNotifications = P.LocalNotifications || null;
  var Browser = P.Browser || null;

  try { document.documentElement.setAttribute('data-muje-native', '1'); } catch (e) { /* ignore */ }

  /* ---------- 1) 상태 표시줄 ---------- */
  function applyStatusBar() {
    if (!StatusBar) return;
    try { StatusBar.setStyle({ style: 'DARK' }); } catch (e) { /* ignore */ }
    try { StatusBar.setOverlaysWebView({ overlay: true }); } catch (e) { /* ignore */ }
  }
  applyStatusBar();
  document.addEventListener('visibilitychange', function () { if (!document.hidden) applyStatusBar(); });
  window.addEventListener('statusTap', function () {
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { try { window.scrollTo(0, 0); } catch (e2) { /* ignore */ } }
  });

  /* ---------- 2) 햅틱 ---------- */
  function impact(style) { if (Haptics) { try { Haptics.impact({ style: style }); } catch (e) { /* ignore */ } } }
  function tick() { if (Haptics) { try { Haptics.selectionChanged(); } catch (e) { /* ignore */ } } }

  /* ---------- 3) 생체 인증 브리지 ---------- */
  var BA = P.BiometricAuth || null;
  if (BA && typeof BA.checkBiometry === 'function' && typeof BA.authenticate === 'function') {
    window.MujeBiometric = {
      isAvailable: function () {
        try {
          return BA.checkBiometry().then(function (r) { return !!(r && r.isAvailable); }).catch(function () { return false; });
        } catch (e) { return Promise.resolve(false); }
      },
      verify: function (reason) {
        try {
          return BA.authenticate({
            reason: reason || '무제 잠금 해제',
            cancelTitle: '암호 입력',
            allowDeviceCredential: false,
            iosFallbackTitle: '암호 입력',
            androidTitle: '무제',
            androidSubtitle: '본인 확인 후 잠금을 해제합니다',
            androidConfirmationRequired: false
          }).then(function () { return { ok: true }; })
            .catch(function (err) { return { ok: false, code: (err && err.code) || '', message: (err && err.message) || '' }; });
        } catch (e) {
          return Promise.resolve({ ok: false, code: 'error', message: String((e && e.message) || e) });
        }
      }
    };
  }

  /* ---------- 4) App Store 인앱 결제 브리지 (RevenueCat · StoreKit 2) ---------- */
  var RC_IOS_API_KEY = 'appl_iXgRWLhRSelrYANSRZunfRWOhEZ'; // RevenueCat iOS public SDK key (Project settings > API keys > app_.../appl_...)
  var PRO_ENTITLEMENT = 'pro';
  var Purchases = P.Purchases || P.PurchasesPlugin || null;

  if (Purchases && typeof Purchases.configure === 'function' && RC_IOS_API_KEY.indexOf('REPLACE_') !== 0) {
    var configured = false;

    function ensureConfigured() {
      if (configured) return Promise.resolve();
      configured = true;
      return Promise.resolve(Purchases.configure({ apiKey: RC_IOS_API_KEY })).catch(function (err) {
        configured = false;
        throw err;
      });
    }
    function hasPro(info) {
      try {
        return !!(info && info.entitlements && info.entitlements.active && info.entitlements.active[PRO_ENTITLEMENT]);
      } catch (e) { return false; }
    }
    function productIdOf(info) {
      try {
        var active = info.entitlements.active;
        var keys = Object.keys(active);
        return keys.length ? (active[keys[0]].productIdentifier || '') : '';
      } catch (e) { return ''; }
    }
    function findPackage(productId) {
      return Promise.resolve(Purchases.getOfferings()).then(function (off) {
        var cur = off && off.current;
        var lists = [];
        if (cur && Array.isArray(cur.availablePackages)) lists.push(cur.availablePackages);
        if (cur) lists.push([cur.monthly, cur.annual, cur.lifetime]);
        var all = (off && off.all) || {};
        Object.keys(all).forEach(function (k) { if (all[k] && Array.isArray(all[k].availablePackages)) lists.push(all[k].availablePackages); });
        for (var i = 0; i < lists.length; i++) {
          for (var j = 0; j < lists[i].length; j++) {
            var pkg = lists[i][j];
            if (pkg && pkg.product && pkg.product.identifier === productId) return pkg;
          }
        }
        return null;
      });
    }

    window.MujeStore = {
      purchase: function (productId) {
        return ensureConfigured()
          .then(function () { return findPackage(productId); })
          .then(function (pkg) {
            if (!pkg) return { ok: false, code: 'productNotConfigured' };
            return Promise.resolve(Purchases.purchasePackage({ aPackage: pkg })).then(function (res) {
              var info = res && res.customerInfo;
              var pro = hasPro(info);
              return { ok: pro, code: pro ? '' : 'noEntitlement' };
            });
          })
          .catch(function (err) {
            var cancelled = !!(err && (err.userCancelled || err.userCanceled || /cancel/i.test(String(err.code || ''))));
            return { ok: false, code: cancelled ? 'userCancel' : String((err && err.code) || 'error'), message: String((err && err.message) || err || '') };
          });
      },
      restore: function () {
        return ensureConfigured()
          .then(function () { return Purchases.restorePurchases(); })
          .then(function (res) {
            var info = res && res.customerInfo;
            return { ok: true, pro: hasPro(info), productId: productIdOf(info) };
          })
          .catch(function (err) { return { ok: false, code: 'error', message: String((err && err.message) || err || '') }; });
      },
      entitlement: function () {
        return ensureConfigured()
          .then(function () { return Purchases.getCustomerInfo(); })
          .then(function (res) {
            var info = res && res.customerInfo;
            return { ok: true, pro: hasPro(info), productId: productIdOf(info) };
          })
          .catch(function () { return { ok: false, pro: false, productId: '' }; });
      }
    };
  }

  /* ---------- 4-b) 무료 체험 종료 로컬 알림 브리지 (@capacitor/local-notifications) ---------- */
  var NOTIF_ID_TRIAL = 9001;
  var SUBS_URL = 'https://apps.apple.com/account/subscriptions';
  if (LocalNotifications && typeof LocalNotifications.schedule === 'function') {
    var ensureNotifPermission = function () {
      return Promise.resolve(LocalNotifications.checkPermissions())
        .then(function (st) {
          if (st && st.display === 'granted') return true;
          return Promise.resolve(LocalNotifications.requestPermissions())
            .then(function (st2) { return !!(st2 && st2.display === 'granted'); })
            .catch(function () { return false; });
        })
        .catch(function () { return false; });
    };
    var openSubsUrl = function (url) {
      if (Browser && typeof Browser.open === 'function') {
        try { Browser.open({ url: url }); return; } catch (e) { /* ignore */ }
      }
      try { window.open(url, '_system'); } catch (e2) { /* ignore */ }
    };
    window.MujeReminder = {
      available: true,
      SUBS_URL: SUBS_URL,
      // trialEndsAt: 무료 체험이 끝나는 시각(ms). 체험 종료 2일 전(구입 + 12일)에 로컬 알림을 예약한다.
      schedule: function (trialEndsAt) {
        var at = Number(trialEndsAt) - 2 * 24 * 60 * 60 * 1000;
        if (!at || at <= Date.now()) return Promise.resolve({ ok: false, code: 'tooLate' });
        return ensureNotifPermission().then(function (granted) {
          if (!granted) return { ok: false, code: 'permission' };
          return Promise.resolve(LocalNotifications.schedule({
            notifications: [{
              id: NOTIF_ID_TRIAL,
              title: '무제 PRO 무료 체험 종료 안내',
              body: '무제 PRO 무료 체험이 이틀 뒤 종료됩니다. 유료 결제를 원하지 않으시면 그 전에 iPhone 설정 → Apple ID → 구독에서 꼭 해지해 주세요. 기간 내 해지 시 0원.',
              sound: 'default',
              schedule: { at: new Date(at), allowWhileIdle: true },
              extra: { kind: 'trial-end', url: SUBS_URL }
            }]
          })).then(function () { return { ok: true, at: at }; });
        }).catch(function (err) {
          return { ok: false, code: String((err && err.message) || err || 'error') };
        });
      },
      cancel: function () {
        return Promise.resolve(LocalNotifications.cancel({ notifications: [{ id: NOTIF_ID_TRIAL }] }))
          .then(function () { return { ok: true }; })
          .catch(function () { return { ok: false, code: 'error' }; });
      }
    };
    // 알림을 누르면 App Store 구독 관리 화면을 연다.
    try {
      LocalNotifications.addListener('localNotificationActionPerformed', function (ev) {
        var extra = (ev && ev.notification && ev.notification.extra) || {};
        if (extra.kind === 'trial-end') openSubsUrl(extra.url || SUBS_URL);
      });
    } catch (e) { /* ignore */ }
  }

  /* ---------- 5) 내보내기(blob 다운로드) → iOS 공유 시트 ---------- */
  var bypassDownload = false;
  document.addEventListener('click', function (e) {
    if (bypassDownload) return;
    var a = e.target && e.target.closest ? e.target.closest('a[download]') : null;
    if (!a || !a.href || a.href.indexOf('blob:') !== 0) return;
    if (!Share || !Filesystem || typeof a.download !== 'string' || !a.download) return;
    e.preventDefault();
    e.stopPropagation();
    var name = a.download;
    var href = a.href;

    fetch(href)
      .then(function (r) { return r.blob(); })
      .then(function (blob) {
        return new Promise(function (res, rej) {
          var fr = new FileReader();
          fr.onload = function () { res(String(fr.result || '')); };
          fr.onerror = function () { rej(fr.error); };
          fr.readAsDataURL(blob);
        });
      })
      .then(function (dataUrl) {
        var base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
        return Filesystem.writeFile({ path: 'muje-export/' + name, data: base64, directory: 'CACHE', recursive: true });
      })
      .then(function (w) {
        try { tick(); } catch (e) { /* ignore */ }
        return Share.share({ title: name, dialogTitle: name, files: [w.uri] });
      })
      .catch(function () {
        // 공유 시트로 넘기지 못하면 원래 다운로드 경로로 되돌린다 (루프 방지용 플래그)
        bypassDownload = true;
        try { a.click(); } catch (e2) { /* ignore */ } finally { bypassDownload = false; }
      });
  }, true);

  /* ---------- 6) 탭 햅틱 (앱 동작은 그대로 진행) ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!t) return;
    var act = t.dataset ? t.dataset.act : '';
    if (act === 'tab' || act === 'cal-day' || act === 'cal-view' || act === 'gcat' ||
        act === 'quick-add' || act === 'open-search' || act === 'search-back' ||
        act === 'open-note' || act === 'open-event' || act === 'open-diary' || act === 'open-expense') {
      tick();
    } else if (act === 'lock') {
      impact('LIGHT');
    }
  }, false);

  /* ---------- 7) 디버그용 표시 ---------- */
  try {
    window.__mujeNative = {
      version: '2.2.0',
      plugins: Object.keys(P),
      biometric: !!window.MujeBiometric,
      store: !!window.MujeStore,
      reminder: !!window.MujeReminder
    };
  } catch (e) { /* ignore */ }
})();
