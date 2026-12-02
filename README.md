# 합짐 동네 목록 (quick-call)

퀵서비스 기사용 휴대폰 웹앱입니다. 짐을 싣는 순간 **이번 경로에서 합짐 되는 동네 이름 목록**을 미리 띄워 둡니다. 콜 목록에 그 이름이 보이면 바로 누를 수 있습니다.

- 인성·통합콜 같은 콜 앱과 **연결하지 않습니다.** 화면 읽기, 접근성 권한, 자동 입력, 자동 콜 잡기는 없습니다. 기사가 직접 입력하거나, 붙여넣거나, 말로 넣습니다.
- 돈이 들지 않습니다. 유료 API, API 키, 로그인, 결제가 없습니다.
- 위치, 짐, 콜 기록은 **휴대폰 브라우저(localStorage)에만** 저장합니다. 서버로 보내지 않습니다.
- 삼성 팝업 창(작은 창)으로 띄워 쓰는 것을 전제로 합니다. 폭 360px 이하에서도 쓸 수 있습니다.

## 기능

| 화면 | 하는 일 |
|---|---|
| 합짐 목록 (첫 화면) | 짐을 최대 3건까지 등록합니다(출발→도착). 경로는 현재 위치(허락한 경우만, 아니면 첫 짐 출발지)에서 출발해 도착지들을 가까운 순으로 잇습니다. 경로 폭 W km 안의 읍·면·동과 법정동·리를 추가 거리 순으로 보여 줍니다(초록 ≤5km, 노랑 ≤12km). 시군구별로 접고 펼 수 있습니다. 맨 위에는 핵심 키워드 10개가 뜹니다. 짐을 완료하면 바로 다시 계산합니다. |
| 찾기 | 아무 글자나 넣으면 어디인지 보여 줍니다(시군구·동, 권역, 8방위, 직선거리, 작은 지도). 짐이 있으면 합짐 판정(추천/애매/비추천, 반대 방향)도 같이 나옵니다. |
| 설정 | 경로 폭(3/5/8/10km), 도로 보정 계수(기본 1.3), 판정 기준, 조건 표시 목록, 내 줄임말 사전 |

모든 거리는 **직선 추정 × 보정 계수**입니다. 실제 도로 거리가 아닙니다.

### 입력 해석

- 붙여넣기, 마이크(Web Speech API, ko-KR), 직접 입력을 모두 받습니다.
- 앞뒤의 조건 표시를 떼어 냅니다: `@`, 냉·내(내일), 착·잔(착불), 급, 익, 왕, 편, 혼, 다·라·오(차종). 예: `냉잔성북` → 성북, `@군포로` → 군포로. 떼어 낸 결과가 원문보다 나을 때만 씁니다.
- 긴 문장은 띄어쓰기가 없어도 시도→시군구→동네 순으로 앞에서부터 떼어 읽습니다. 예: `서울송파구 / 송파동 / 모에자재창고`, `흥아창고 / 양주봉양동`.
- 찾는 순서는 정확히 일치 → 동·읍·면·리·구·시·군을 뺀 일치 → 도로명 → 지점 이름 → 한 글자 오타 허용입니다. 같은 이름이 여러 곳이면 모두 보여 주고, 현재 위치나 지금 경로에서 가까운 순으로 정렬합니다.
- 후보 옆 **이걸로 기억**을 누르면, 다음부터 그 입력에는 고른 곳이 1순위로 나옵니다.

## 폴더

```
web/            배포되는 앱 (순수 HTML/CSS/JS, 빌드 없음, PWA)
  data/         places.json(행정동·법정동·리·마을), roads.json(도로명), pois.json(물류·산단·시장 등)
  vendor/leaflet  Leaflet 1.9.4 (BSD-2-Clause)
tools/          자료 만드는 Python 스크립트
tests/          자동 검증(Node) + 화면 확인(Playwright)
screenshots/    360×640, 412×915 화면
```

## 자료 다시 만들기

입력 파일은 읽기만 합니다.

- 행정동 경계: `HangJeongDong_ver20261001.geojson` ([vuski/admdongkor](https://github.com/vuski/admdongkor), 통계청 원자료)
- OSM: `south-korea-latest.osm.pbf` ([Geofabrik](https://download.geofabrik.de/asia/south-korea.html))

```powershell
python -m venv C:\quick-call\.venv
C:\quick-call\.venv\Scripts\python.exe -m pip install osmium shapely numpy
C:\quick-call\.venv\Scripts\python.exe -I C:\quick-call\tools\build_data.py
C:\quick-call\.venv\Scripts\python.exe -I C:\quick-call\tools\make_icons.py
```

범위는 서울, 인천, 경기, 강원, 충북, 충남, 세종, 대전입니다. 좌표는 소수 4자리까지만 남깁니다. 도로명에서는 `○○로12번길`, `○○로7길`처럼 번호가 붙은 작은 길을 뺍니다.

## 검증

```powershell
cd C:\quick-call; npm install; npx playwright install chromium
node C:\quick-call\tests\run_tests.js     # 입력 해석, 합짐 목록, 판정 → tests\report-node.md
node C:\quick-call\tests\screens.js       # 스크린샷, 브라우저 속도 → tests\report-browser.md
```

## 출처와 라이선스

- 지도, 동네, 도로, 지점: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). `web/data/*.json`은 OSM에서 뽑은 자료라 ODbL을 따릅니다.
- 행정동 경계: [vuski/admdongkor](https://github.com/vuski/admdongkor) (통계청 원자료)
- 지도 타일: OpenStreetMap 표준 타일. 앱이 타일을 캐시하지 않습니다. 지도는 보조라서, 지도가 안 떠도 글자 결과는 나옵니다.
- Leaflet © Volodymyr Agafonkin (BSD-2-Clause, `web/vendor/leaflet/LICENSE`)
