# 「무제」 무료 출시 초안 (2027-01-01 · 브랜치 `free-launch-ui`)

> ⚠️ **초안입니다. App Store Connect에는 아직 아무것도 올리지 않았습니다.**
> · 앱 판매 상태: **`0/175 CANNOT_SELL` 유지** (판매 재개 안 함)
> · 승인된 인앱 상품 3종(`com.anna.muje.pro.monthly` / `yearly` / `lifetime`)과 RevenueCat/StoreKit 코드: **삭제 안 함, 그대로 보존**
> · ASC 설명·프로모션 텍스트·What's New·스크린샷·심사 메모: **아직 덮어쓰지 않음** — 사용자 승인 후 반영
> · GitHub `main` / GitHub Pages: **아직 반영 안 됨** — 브랜치 `free-launch-ui`에만 커밋(푸시 안 함)

## 이 폴더의 파일 (ASC에 붙여넣을 초안)

| 파일 | ASC 항목 | 글자 수 |
|---|---|---|
| `description-ko.txt` | 앱 설명 (한국어) | 3,212 / 4,000 |
| `promo-text-ko.txt` | 프로모션 텍스트 | 134 / 170 |
| `whats-new-ko.txt` | 이번 버전의 새로운 기능 | 351 / 4,000 |
| `review-notes-ko.txt` | App Review Information → 메모 | — |

앱 이름(`무제`)·부제(`잠금 일기·캘린더·가계부`)·키워드·카테고리·연령 등급·개인정보 라벨은 바뀐 것이 없어 그대로 둡니다.

**금지 문구 점검**: `영원히 무료` · `평생 무료` · `free forever` · `always free` — 위 4개 초안과 앱·웹 페이지 어디에도 쓰지 않았습니다.
대신 “현재 버전은 인앱 결제 없이 …” 처럼 사실만 적었습니다.

## 함께 바뀐 저장소 파일 (브랜치 `free-launch-ui`)

- `index.html` (+ `ios-wrapper/www/index.html` 동기화) — 무료 출시 스위치
  - `var FREE_LAUNCH_MODE = true;` / `var PRO_UI_ENABLED = !FREE_LAUNCH_MODE;` (파일 상단, 스크립트 첫 부분)
  - 숨김: 설정의 「무제」 PRO 행 · 2주 무료 체험 안내 · 체험 종료 알림 행, 클라우드 카드/계정 시트의 `PRO 보기`, PRO 안내(구매) 화면, 체험 종료 알림 안내·읽기 전용 안내
  - 열림(모든 사용자): 새 글 작성(체험 만료 읽기 전용 잠금 해제) · 클라우드 자동 백업·복원 · Apple 로그인 · PIN/Face ID · 보조 암호 · 전체/텍스트 백업·복원 · CSV 내보내기 · 검색 · 월간 요약 · 사진 모아보기
  - 보존: `PRO_PLANS` 3종 · `Store`(구매/복원/엔타이틀먼트) · `buyPro`/`restorePro` · `syncStoreEntitlement` · `TrialReminder` · `openProSheet` · `ios-wrapper/muje-native.js`(RevenueCat/StoreKit) — 지우지 않고 플래그 뒤에 그대로 둠
- `support.html` — 결제·구독·PRO FAQ 2개를 무료 출시 내용으로 교체
- `privacy.html` — §8을 「결제 정보」로 교체(현재 버전은 인앱 결제 없음), 시행일 2027-01-01
- `terms.html` — v3: PRO 가격·2주 무료 체험·읽기 전용 조항 제거, 「이용 요금」·「클라우드 자동 백업」 중심으로 재구성

## 다시 유료(PRO)로 돌아갈 때

`index.html`의 `var FREE_LAUNCH_MODE = true;` → `false` 한 줄만 바꾸면 됩니다.
(그러면 `PRO_UI_ENABLED`가 자동으로 `true`가 되어 설정 PRO 메뉴 · PRO 안내 화면 · 체험 안내 · 읽기 전용 규칙이 그대로 되살아납니다.)

## 사용자 승인 후 남는 일 (아직 안 함)

1. `free-launch-ui` → `main` 병합·푸시 (GitHub Pages의 `support.html`·`privacy.html`·`terms.html` 갱신)
2. `iOS Build & Upload` 워크플로를 **workflow_dispatch**로 새 빌드 번호로 실행 (`upload=true` → 빌드 업로드, 자동 제출은 없음)
3. ASC에서 위 초안으로 설명·프로모션 텍스트·What's New·심사 메모 갱신 → 빌드 선택 → **심사 제출** (사용자가 화면 확인 후 지시할 때만)
4. 판매 재개(가격 0원 또는 무료 앱으로 전환)는 그때 별도로

## 스크린샷

- ASC에 올라가 있는 표시용 스크린샷 6장(`app-plans/muje/ios-launch/screenshots/6.9-inch-1320x2868/01-calendar.png` … `06-lock.png`)에는 구독·체험·PRO 문구가 없어 **그대로 써도 됩니다**.
- `iap-review-pro-sheet-*.png`는 인앱 결제 심사 첨부용이라 무료 버전 심사에는 필요 없습니다.
- 무료 버전 새 화면 캡처: `downloads/muje-free-preview/` 참고
