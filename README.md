# JSON 포맷터 · 검증기 (`json-formatter`)

JSON을 보기 좋게 **정렬**(들여쓰기 2칸–4칸–탭)하고 **압축(minify)**하며, 자체 단일 패스 스캐너로 **문법 오류의 줄·열**, **같은 객체 안의 중복 키**, **안전한 정수 범위를 넘는 큰 정수**를 경고하는 100% 브라우저 로컬 처리 웹 도구입니다.
서버·백엔드·외부 라이브러리·CDN·분석 도구가 없습니다.

- 라이브: https://k5w97d6dgb-dot.github.io/json-formatter/
- 제작: 디지털 꿀팁 연구소 (Digital Tips Lab)

> 상태: 공개 배포 완료 — GitHub Pages(https://k5w97d6dgb-dot.github.io/json-formatter/), 허브 13번째 도구로 등록.

## 하는 일

- **정렬(Format)** – 들여쓰기 2칸 · 4칸 · 탭. 공백·줄바꿈만 정리하고 문자열은 표준 JSON 이스케이프 규칙으로 다시 씁니다.
- **압축(Minify)** — 공백과 줄바꿈을 모두 제거한 한 줄 JSON.
- **숫자 원본 토큰 보존** — 정렬·압축 결과는 스캐너가 만든 구문 트리를 직렬화하므로, `9007199254740993` 같은 큰 정수의 숫자 토큰을 반올림하지 않고 글자 그대로 유지합니다.
- **문법 검증** — 문법 오류가 있으면 1부터 시작하는 **줄·열**, 오류 코드 이름, 안내 문구, 오류 주변 코드 조각과 캐럿(`^`)을 보여 줍니다.
- **중복 키 경고** — 같은 객체 안에서 키가 두 번 이상 나오면 경로(예: `$.user.name`), 줄·열, 첫 번째 위치, 몇 번째 중복인지 경고합니다. JSON 문법은 올바르므로 결과는 그대로 나오지만 경고를 따로 표시합니다.
- **큰 정수 정밀도 경고** — 따옴표 없는 정수가 `±9,007,199,254,740,991`(JavaScript `Number.MAX_SAFE_INTEGER`)을 벗어나면 경로·줄·열·원본 토큰과 함께 경고하고, **“원본 숫자를 문자열로 유지하세요”** 안내와 문자열 예(`"9007199254740992"`)를 보여 줍니다.
- **긴 소수 경고** — 유효 숫자가 15자리를 넘고 JavaScript 숫자로 왕복했을 때 값이 달라지는 소수, `Infinity`가 되는 수, `0`으로 반올림되는 아주 작은 수를 조용히 경고합니다. `0.1`, `3.141592653589793`처럼 그대로 유지되는 수는 경고하지 않습니다.
- **트리 보기** — 접고 펼칠 수 있는 트리, 모두 펼치기·모두 접기. 큰 입력은 표시 노드 수를 제한하고 생략 개수를 안내합니다.
- **복사 · .json 저장** — 현재 결과(정렬 또는 압축)를 클립보드로 복사하거나 `.json` 파일로 내려받습니다.
- **통계** — 문자 수(유니코드 코드 포인트), UTF-8 바이트, 줄 수, 키 개수, 최대 깊이, 객체·배열·문자열·숫자·불리언·null 개수.
- **샘플** — 깨끗한 예시 JSON과, 중복 키·큰 정수·긴 소수 경고를 한 번에 보여 주는 경고 예시 JSON.
- 라이트/다크 자동(`prefers-color-scheme`) + 수동 전환, 반응형(390px 포함 가로 넘침 없음), 키보드 접근.

## 단일 패스 자체 스캐너 — 함정 세 가지를 한 번에

`calc.js`의 `JsonCore`는 `JSON.parse`의 오류 문구를 해석하지 않는 **단일 패스 결정적 스캐너**입니다.

1. **오류 줄·열** — 브라우저마다 `JSON.parse` 오류 문구가 달라도 결과가 같도록, 스캐너가 오프셋에서 줄·열을 직접 계산합니다. 줄바꿈은 `\r\n`(CRLF) · `\n`(LF) · `\r`(CR)을 모두 같은 규칙으로 셉니다. 열은 유니코드 코드 포인트 기준이고 1부터 시작합니다. 문자열이 끝까지 닫히지 않은 오류(`UNTERMINATED_STRING`)는 그 문자열이 시작한 큰따옴표 위치를 가리킵니다. 맨 앞의 UTF-8 BOM(`U+FEFF`)은 무시합니다.
2. **중복 키** — 객체 스코프마다 키 집합(`Object.create(null)` 기반)을 두고 같은 패스에서 기록합니다. `"\u0061"`과 `"a"`처럼 이스케이프만 다른 키도 같은 키로 인식하고, 서로 다른 형제 객체의 같은 이름은 경고하지 않습니다. `__proto__` 같은 이름도 안전하게 다룹니다. (`JSON.parse`의 reviver로는 중복 키를 잡을 수 없습니다.)
3. **큰 정수** — 정수 토큰은 `BigInt`로 `±9007199254740991` 범위를 확인합니다(BigInt가 없는 환경에서는 같은 자릿수 문자열 비교로 폴백). 경고 문구에는 정확히 `원본 숫자를 문자열로 유지하세요`가 들어갑니다. 경계값은 `9007199254740991` 정상, `9007199254740992` 경고, `-9007199254740991` 정상, `-9007199254740992` 경고, 따옴표가 있는 `"9007199254740992"`는 문자열이므로 정상입니다.

검증 결과의 성공/실패는 내장 `JSON.parse`로 교차 확인합니다(테스트에서 70여 개 입력에 대해 `scan().ok`와 `JSON.parse` 성공 여부가 100% 일치함을 확인). 값 비교·값 추출은 `JSON.parse`를 쓰고, 정렬·압축 결과 생성은 원본 숫자 토큰을 지키기 위해 스캐너 구문 트리를 직렬화합니다.

### 오류 코드 목록

| 코드 | 뜻 |
| --- | --- |
| `EMPTY_INPUT` | 입력이 비어 있음(공백만 있는 경우 포함) |
| `UNEXPECTED_EOF` | 입력이 중간에 끝남(닫는 `}`·`]`·값·쉼표 뒤 누락 등) |
| `UNEXPECTED_TOKEN` | 값이 와야 할 자리에 예상하지 못한 문자(`NaN`·`Infinity`·`undefined` 포함) |
| `TRAILING_COMMA` | 마지막 쉼표(객체·배열) |
| `UNTERMINATED_STRING` | 문자열 닫힘 없음(시작 따옴표 위치를 가리킴) |
| `CONTROL_CHAR_IN_STRING` | 문자열 안에 이스케이프되지 않은 제어 문자(줄바꿈·탭 등) |
| `SINGLE_QUOTE` | 작은따옴표 사용 |
| `INVALID_ESCAPE` | 허용되지 않은 이스케이프 시퀀스 |
| `INVALID_UNICODE_ESCAPE` | `\u` 뒤 16진수 4자리 누락·오류 |
| `LEADING_ZERO` | 숫자 앞 불필요한 0(`01`, `-01`) |
| `INVALID_NUMBER` | 숫자 형식 오류(`1.`, `1e+`, `-`, `-x`, `0x10`) |
| `UNQUOTED_KEY` | 객체 키에 큰따옴표가 없음 |
| `MISSING_COLON` | 키 뒤 콜론(:) 누락 |
| `MISSING_COMMA` | 값 사이 쉼표(,) 누락 |
| `TRAILING_CHARACTERS` | JSON 값 뒤에 남은 문자 |
| `COMMENT_NOT_ALLOWED` | 주석(`//`, `/* */`) |
| `MAX_DEPTH` | 중첩 깊이 512단계 초과 |

## 파일

| 파일 | 설명 |
| --- | --- |
| `index.html` | 페이지 본문·SEO 메타·JSON-LD(WebApplication 1블록, 화면 FAQ 10문) |
| `style.css` | 디자인 시스템, 라이트/다크 자동, 반응형 |
| `calc.js` | `JsonCore` — 단일 패스 JSON 스캐너·정렬·압축 로직 (DOM 의존 0) |
| `app.js` | 화면(DOM) 코드 — `calc.js`를 불러 씀, 키·값은 `textContent`로만 출력 |
| `tests/json-formatter.test.mjs` | `node --test` 단위·정적 불변식 테스트 |
| `tools/make_og.py` | 공유 이미지(1200×630) 생성 |
| `tools/measure_body.py` | 도구 UI 패널을 제외한 본문 글자수 실측 |
| `tools/static_check.py` | 정적 검사(태그 균형·id·JSON-LD·외부 리소스·개인정보 0건 등) |
| `og-image.png` | 공유 미리보기 이미지 (1200×630) |
| `robots.txt` / `sitemap.xml` | 검색 엔진용 (lastmod 2026-12-25) |
| `README.md` | 이 문서 |

## 테스트

외부 의존성 없이 Node 22 내장 테스트 러너로 순수 로직과 정적 불변식을 검증합니다.

```bash
cd projects/json-formatter
node --test tests/json-formatter.test.mjs
python3 tools/measure_body.py
python3 tools/static_check.py
```

- 단위: 유효 JSON(객체·배열·유니코드·이스케이프·CRLF/LF/CR), 정렬 2칸·4칸·탭과 압축의 왕복·멱등성, 문법 오류 16종 이상의 정확한 줄·열과 오류 코드, 오류 코드 조각·캐럿(긴 한 줄 잘라내기 포함), 중복 키(최상위·중첩·이스케이프 동치·형제 객체 비경고), 안전한 정수 경계, 긴 소수 경고, 트리 구조와 XSS 안전(`<script>` 키·값 원문 보존, `innerHTML` 미사용), 빈 입력·공백 입력, 통계(문자·UTF-8 바이트·줄·키·깊이·종류별 개수), 샘플, `JSON.parse` 성공 여부와의 일치.
- 정적 불변식: SEO 메타(`canonical`·`og:*`·`og:image:alt`·`twitter:image`·`twitter:image:alt`), 헤더 로고·푸터 링크(허브 2·블로그 1), 형제 도구 카드 12개, FAQ 10문과 JSON-LD 일치, id 중복 0건, `app.js` 참조 id 누락 0건, HTML 태그 균형, 외부 CDN·`fetch`·브라우저 저장소·iframe·분석 도구 0건, 개인정보 금지어 0건, `og-image.png` 1200×630, 본문 2,000자 이상.

### 트리 보기가 XSS에 안전한 이유

`app.js`는 트리의 키와 값을 `document.createElement` + `textContent`로만 화면에 넣습니다. `innerHTML`·`outerHTML`·`insertAdjacentHTML`·`document.write`를 쓰지 않으며, 테스트가 `app.js`·`calc.js`에 `innerHTML`이 없는지 확인합니다. 정렬 결과도 `<pre>`의 `textContent`로 들어가므로 입력에 `<script>` 같은 문자열이 있어도 코드가 실행되지 않고 글자 그대로 보입니다.

## 공유 이미지

```bash
python3 projects/json-formatter/tools/make_og.py
```

`projects/json-formatter/og-image.png` (1200×630)를 다시 만듭니다. 글꼴은 Noto Sans CJK KR을 사용합니다.

## 허브 연동 절차 (공개 배포 완료)

2026-12-25 13번째 도구로 공개 배포하며 아래 순서로 반영했습니다.

1. `projects/hub/tools_sync.py`의 `TOOLS`에 `json-formatter` 항목을 추가하고 `PROFILE_ORDER`에 `"json-formatter"`를 넣습니다.
   - `slug`: `json-formatter`, `mark`: `{}`, `name`: `JSON 포맷터`
   - `desc`: `JSON 정렬·압축·검증, 오류 줄·열, 트리 보기`
   - `hub`: `JSON 포맷터·검증기`
   - `pname`: `로컬 무료 JSON 포맷터·검증기`
   - `pdesc`: `JSON 정렬(2/4/탭)·압축·오류 줄·열·중복 키·큰 정수 경고·트리 보기, 100% 브라우저 처리`
2. `python3 projects/hub/tools_sync.py`를 실행하면 13개 도구 페이지의 `.more-tools` 카드가 자기 제외 형제 12개로 재생성되고, 허브·프로필 README 목록도 갱신됩니다.
   - 이때 `json-formatter/index.html`의 `.more-tools` 카드 12개는 `tools_sync.py`가 만드는 카드 형식과 같으므로 카드 순서만 TOOLS 순서에 맞게 정리됩니다.
3. 허브 `index.html`에 13번째 도구 카드를 추가하고, 허브 `sitemap.xml`에 `https://k5w97d6dgb-dot.github.io/json-formatter/`를 더해 URL 수를 13에서 14로 늘립니다.
4. `python3 projects/hub/check_invariants.py`를 실행해 동적 `N=13` 기준(페이지당 형제 카드 12개·허브 링크 2·블로그 링크 1·canonical, 허브 카드 13개, 사이트맵 14 URL, 개인정보 0건)으로 통과를 확인합니다.
5. `python3 -m unittest projects/hub/test_tools_sync.py`로 `tools_sync` 회귀 테스트를 확인합니다.
6. 공개 저장소(`k5w97d6dgb-dot/json-formatter`) 업로드·Pages 활성화, 허브 저장소 갱신, 구글 서치콘솔 사이트맵 제출은 별도 배포 단계에서 진행합니다.

## 개인정보

이 도구는 입력한 JSON과 결과를 서버로 보내지 않고, 쿠키·브라우저 저장소·분석 태그를 쓰지 않습니다.
저장소·페이지·커밋 어디에도 개인 식별 정보를 넣지 않았습니다. 브랜드 표기는 `디지털 꿀팁 연구소 (Digital Tips Lab)`만 사용합니다.
