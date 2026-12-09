# mobile

전지적창업시점의 **모바일 앱**입니다. 화면은 `frontend/`(Next.js)가 그리고, 이 앱은 배포된 웹을 웹뷰로 띄우는 **껍데기**입니다. 웹으로 할 수 없는 네이티브 기능(카메라 스캔, 푸시 알림, 공유 등)만 이 폴더가 맡습니다.

- 화면을 고치면 앱 빌드 없이 웹 배포만으로 앱에 반영됩니다. 앱을 다시 빌드·심사하는 건 네이티브 부분이 바뀔 때뿐입니다.
- 앱은 스토어 심사 때문에 웹보다 늦게 배포되므로, 웹과 앱 사이 메시지(브리지)는 기존 요청을 바꾸지 않고 **새로 추가하는 방식**으로만 늘립니다.

## 앱이 하는 일

| 기능 | 설명 |
| --- | --- |
| 웹뷰 | 배포된 웹을 띄우고 뒤로 가기, 외부 링크, 오류 화면(웹을 못 불러올 때)을 처리합니다 |
| 계약서 스캐너 | 카메라로 계약서를 찍고 A4 안내 테두리 안만 잘라 웹에 넘깁니다 |
| 푸시 알림 | 알림 권한·토큰을 받고, 알림을 눌렀을 때 해당 화면으로 이동합니다 |
| 공유 · 외부 열기 | OS 공유 시트, 외부 브라우저·전화·메일 앱 열기, 소셜 로그인용 인증 브라우저 |
| 햅틱 · 스플래시 | 진동 피드백과 시작 화면 |

## 기술 스택

| 구분 | 기술 |
| --- | --- |
| 프레임워크 | Expo SDK 58 · React Native 0.88 · React 19 · TypeScript |
| 웹뷰 | react-native-webview |
| 네이티브 모듈 | expo-camera · expo-notifications · expo-haptics · expo-image-manipulator · expo-web-browser · react-native-safe-area-context |
| 웹 ↔ 앱 계약 | `@ax/bridge` (`packages/bridge`) |
| 빌드·배포 | EAS Build · EAS Submit · GitHub Actions(`mobile-build`) |
| 검사 | ESLint(eslint-config-expo) · Vitest · expo-doctor |

## 폴더 구조

```text
mobile/
├── src/
│   ├── App.tsx                  안전 영역(노치·홈 바) + 상태 바 + 웹뷰
│   ├── config.ts                띄울 웹 주소 (EXPO_PUBLIC_WEB_URL, 없으면 개발 서버)
│   ├── components/
│   │   ├── WebShell.tsx         웹뷰: 뒤로 가기, 외부 링크, 브리지 메시지, 오류 화면
│   │   ├── DocumentScanner.tsx  계약서 스캐너 화면 (expo-camera)
│   │   ├── AnimatedSplash.tsx   시작 화면
│   │   └── ErrorScreen.tsx      웹을 불러오지 못할 때의 화면
│   └── lib/
│       ├── bridge-handler.ts    웹이 요청할 수 있는 네이티브 기능
│       ├── url-policy.ts        웹뷰 안/밖에서 열 주소 판단 (순수 함수)
│       ├── push.ts · push-route.ts   푸시 등록, 알림 → 화면 이동
│       └── scan-*.ts · safe-area.ts · page-ready.ts …
├── tests/                       Vitest 단위 테스트
├── assets/                      아이콘·스플래시
├── app.json                     앱 이름·권한 문구·플러그인
└── eas.json                     EAS 빌드 프로필 (preview · production)
```

## 개발 방법

레포 루트에서 실행합니다.

```bash
pnpm install
pnpm dev            # 웹 개발 서버 (앱이 이걸 띄웁니다)  http://localhost:3000
pnpm dev:mobile     # Expo 개발 서버 → 휴대폰 Expo Go로 QR 스캔
```

휴대폰과 PC가 같은 네트워크에 있어야 합니다. `EXPO_PUBLIC_WEB_URL`이 없으면 Expo 개발 서버와 같은 PC의 `:3000`을 띄웁니다.
실제 소셜 로그인을 포함한 앱 빌드에는 `EXPO_PUBLIC_API_BASE_URL`도 필요합니다. 웹 빌드의 `NEXT_PUBLIC_API_BASE_URL`과 같은 HTTPS API 주소를 EAS `preview`·`production` 환경에 설정합니다. 값이 없거나 로그인 시작 URL의 출처와 다르면 앱은 인증 브라우저를 열지 않습니다.

```bash
pnpm --filter mobile lint
pnpm --filter mobile typecheck
pnpm --filter mobile test
pnpm --filter mobile run doctor      # 의존성을 바꿨다면
```

### 네이티브 기능을 추가할 때

세 곳을 **같은 PR**에서 고칩니다.

1. `packages/bridge`의 `BridgeRequests`에 요청 타입 추가
2. `mobile/src/lib/bridge-handler.ts`에 처리기 추가
3. 웹(`frontend/src/lib/bridge.ts`)에서 `callApp()`으로 호출하고, 브라우저에서 쓸 대체 동작도 함께 둡니다

현재 브리지 요청: `share` · `openExternal` · `openAuthSession` · `scanDocument` · `registerPush` · `getPushPermission` · `openAppSettings` · `haptic`. 웹은 `useAppInfo()?.bridgeVersion`으로 구버전 앱이 지원하는지 확인합니다.

### 규칙 요약

전체 규칙은 [AGENTS.md](./AGENTS.md)에 있습니다.

- **화면을 React Native로 만들지 않습니다.** 새 화면은 웹에 만듭니다. 웹 없이 떠야 하는 오류 화면 같은 경우만 예외입니다.
- 웹에서 온 메시지는 신뢰하지 않습니다. `parseWebToAppMessage`로 검증하고, 외부로 여는 주소는 `https` · `tel` · `mailto` · `sms`만 허용합니다.
- 브리지 요청은 없애거나 형식을 바꾸지 않고 추가합니다. 호환이 깨지면 `BRIDGE_VERSION`을 올리고 웹이 구버전 앱을 처리하게 합니다.
- `ios/`, `android/` 폴더는 만들거나 고치지 않습니다(빌드 때 생성). 네이티브 설정은 `app.json`과 config plugin으로 합니다.
- 패키지는 `pnpm --filter mobile exec expo install <패키지>`로 추가합니다(`pnpm add` 금지). Expo Go에 없는 네이티브 모듈은 개발 빌드가 필요하므로 AX 담당과 먼저 상의합니다.
- Expo는 SDK마다 API가 바뀌므로 코드를 쓰기 전에 `expo` 버전에 맞는 [공식 문서](https://docs.expo.dev)를 확인합니다.

## 빌드·출시

- 앱 빌드는 네이티브 부분이 바뀌었을 때만 합니다. GitHub Actions의 `mobile-build` 워크플로를 수동 실행(프로필 `preview` 또는 `production`, 플랫폼 선택)하거나, `mobile/`에서 `pnpm dlx eas-cli@latest build`를 실행합니다.
- 진행 상황은 expo.dev에서 확인합니다. 무료 플랜은 월 빌드 횟수 제한이 있어 꼭 필요할 때만 돌립니다.
- 앱 식별자는 iOS `com.axteam.service`, Android `com.axteam.service`입니다.
