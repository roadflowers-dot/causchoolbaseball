# CAU 베이스볼 ⚾ — 3D 야구 게임 (초안)

Three.js 기반 3D 야구 게임 웹사이트입니다. Firebase(Auth + Firestore)로 로그인과 팀 설정·경기 기록을 저장합니다.

## 화면 흐름

1. **로그인**: 이메일 로그인/회원가입 또는 **방문자로 시작**(Firebase 익명 로그인)
2. **홈**: 팀 선택 · 유니폼 색상(실시간 3D 미리보기) · 라인업(타순/포지션/벤치 교체) · 투수진(선발 지정) · 경기 설정(상대팀, 홈/원정/관전, 난이도, 낮/노을/야간)
3. **경기**: 1회초 ~ 9회말 (+연장), 끝나면 라인스코어 표시 후 Firestore에 결과·선수 기록 저장
4. **기록 탭**: 승패·승률·연승/연패, 최근 10경기, 타자(타율·홈런·타점)·투수(이닝·ERA·탈삼진) 누적 기록
5. **연습 모드**: 타격 연습(구종·코스 지정, 타구속도·발사각·비거리 분석) / 투구 연습 — 기록에 반영되지 않음

경기 연출: 효과음·관중 함성·야구장 오르간(WebAudio 합성), 중계 자막 + 한국어 음성(브라우저 TTS, 버튼으로 끄기 가능), 홈런·3루타·끝내기 슬로모션 리플레이(탭/Enter 로 건너뛰기)

## 실행

```bash
npm install
```

```bash
npm run dev
```

Firebase 설정 없이도 실행됩니다(브라우저 localStorage 로 동작하는 **로컬 모드**).

## Firebase 무료(Spark) 배포 — https://causchoolbaseball.web.app

Hosting · Authentication · Firestore 모두 Spark(무료) 요금제 범위에서 동작합니다. 결제 수단 등록이 필요 없습니다.

- Firebase 프로젝트 ID: **`causchoolbasebal`** (기본 주소 `causchoolbasebal.web.app`)
- 이 저장소는 같은 프로젝트 안의 추가 Hosting 사이트 **`causchoolbaseball`** 로 배포합니다 (`firebase.json` 의 `site`).

### 1. 콘솔에서 한 번만 설정

1. **Authentication → 로그인 방법**: `이메일/비밀번호`, `익명` 사용 설정
2. **Authentication → 설정 → 승인된 도메인**에 `causchoolbaseball.web.app` 추가
3. **Firestore Database → 데이터베이스 만들기** (프로덕션 모드, 위치 예: `asia-northeast3` 서울)

웹 앱 설정값은 `src/firebase.js` 에 들어 있습니다(공개 식별자이며 비밀이 아닙니다. 접근 제어는 `firestore.rules` 가 담당).

### 2. 터미널에서 배포

```bash
npm install -g firebase-tools
```

```bash
firebase login
```

추가 Hosting 사이트 생성 (처음 한 번만):

```bash
firebase hosting:sites:create causchoolbaseball
```

배포:

```bash
firebase deploy
```

- `firebase deploy` 가 자동으로 `npm run build` 를 먼저 실행합니다(`predeploy`).
- Hosting + Firestore 보안 규칙이 함께 배포됩니다. Firestore를 아직 만들지 않았다면 `firebase deploy --only hosting` 으로 먼저 올릴 수 있습니다.

### 데이터 구조

| 경로 | 내용 |
| --- | --- |
| `users/{uid}` | 팀 프리셋, 유니폼, 라인업/벤치/투수 순서, 포지션 변경, 상대팀·난이도·시간대 |
| `users/{uid}/games/{id}` | 경기 결과(점수, 안타, 실책, 라인스코어, 승자) |

선수 능력치는 팀 프리셋에서 결정적으로 생성되므로 문서에는 ID만 저장합니다. 규칙은 `firestore.rules` 참고(본인 문서만 읽기/쓰기).

## 조작

| 상황 | 화면 | 조작 |
| --- | --- | --- |
| 공격(타격) | 포수 뒤 시점 + 3×3 존(빨강=타자 핫존, 파랑=콜드존) | 마우스로 조준 원 이동 → **스윙**(스페이스/클릭) 또는 **번트**(B) |
| 수비(투구) | 투수 등 뒤에서 타자를 보는 시점 + 9분할 존과 바깥 유인구 칸 | 구종 버튼(**1~6**) → 코스 칸 클릭 → **투구**(스페이스) |
| 모바일 | | 화면을 드래그해 조준(손가락 이동량만큼 움직임), 버튼으로 스윙·번트·투구. 가로 모드 권장 |
| 공통 | | **A** 자동 진행 · **Enter**(누르고 있기) 빨리감기 · 투수 교체 버튼(수비 시) |

구종: 포심, 투심, 커터, 슬라이더, 스위퍼, 커브, 체인지업, 포크볼 (투수마다 4~6개 보유)

개발 중 Firebase 없이 테스트하려면 주소 뒤에 `?offline` 을 붙이세요.

## 구현된 야구 규칙 (`src/game/rules.js`)

- 볼카운트(4볼 볼넷, 3스트라이크 삼진, 2스트라이크 이후 파울 유지), 몸에 맞는 공
- 안타/2루타/3루타/홈런(만루 홈런), 주자 포스 진루·추가 진루
- 땅볼 아웃 진루타, 병살타, 야수선택, 플라이/라인드라이브/내야 플라이/파울 플라이 아웃
- 태그업 희생플라이(타수 제외, 타점 인정), 실책 출루(타점 없음)
- 번트: 희생번트(타수 제외), 2스트라이크 이후 번트 파울은 삼진, 번트 안타, AI 희생번트 작전
- 3아웃 공수교대, 3아웃 시 득점 무효, 9회초 종료 시 홈팀 리드면 9회말 생략(X), 끝내기
- 연장전 승부치기(직전 타자를 2루에 배치), 투수 투구수/피로, AI 투수 교체, 지명타자(DH)

아직 없는 것: 도루/견제, 폭투·패스트볼, 보크, 인필드 플라이 규칙, 대타/대주자(경기 중), 송구 실책 세분화.

## 구조

```
src/
  main.js              화면 라우팅 (로그인 → 홈 → 경기)
  firebase.js          Auth/Firestore (미설정 시 로컬 모드)
  data/teams.js        가상 팀·선수 생성, 구종
  game/rules.js        야구 규칙 엔진 (순수 로직)
  game/physics.js      필드 치수, 투구 궤적, 타구 비행(항력/양력/바운드/펜스), 수비 판정
  game/batting.js      타격 컨택 모델, AI 타자/투수
  game/engine.js       투구 단위 경기 진행 (헤드리스 시뮬레이션 가능)
  game/controller.js   엔진 ↔ 3D 연출 ↔ 입력/HUD
  engine/scene.js      렌더러, 하늘/IBL, 그림자, 후처리, 카메라
  engine/stadium.js    야구장(그라운드, 펜스, 관중석·관중 인스턴싱, 조명탑, 전광판)
  engine/textures.js   절차적 텍스처(잔디 예초 패턴, 흙, 라인, 공, 유니폼 번호)
  engine/player.js     절차적 선수 모델 + 관절 애니메이션 + 배트 IK
  ui/                  로그인, 홈, HUD
tests/rules.test.js    규칙 단위 테스트 + 200경기 AI 시뮬레이션
```

## 3D 품질

- ACES 톤매핑, Sky 셰이더 기반 IBL(PMREM), 4096 그림자맵, MSAA 렌더타깃, 야간/노을 블룸
- 4096² 절차적 필드 텍스처 + 근접 디테일 노이즈, 이방성 필터링
- 수천 명 관중 InstancedMesh, 전광판 실시간 라인스코어
- 저사양: URL에 `?q=low` (2048 텍스처/그림자, SMAA)

외부 모델/텍스처 에셋 없이 모두 코드로 생성합니다. 이후 glTF 선수 모델·모션캡처 애니메이션으로 교체하기 쉽도록 `PlayerModel` 인터페이스(`play(name)`, `update(dt)`)를 분리해 두었습니다.

## 테스트

```bash
npm test
```
