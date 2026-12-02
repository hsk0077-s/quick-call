// 자동 검증 1·2·3·6(Node 기준) — 실행: node C:\quick-call\tests\run_tests.js
'use strict';
const fs = require('fs');
const path = require('path');
const QC = require('C:/quick-call/web/js/engine.js');
const D = 'C:/quick-call/web/data/';
const rd = (f) => JSON.parse(fs.readFileSync(path.join(D, f), 'utf8'));

const t0 = Date.now();
const eng = new QC.Engine(rd('places.json'), rd('roads.json'), rd('pois.json'));
const indexMs = Date.now() - t0;
const out = [];
const log = (s = '') => { out.push(s); console.log(s); };
let fails = 0;

// ---------- 1. 입력 해석 ----------
const cases = [
  ['냉잔성북', (c) => c.sgg === '성북구' && (c.kind === 'sgg' || c.name.startsWith('성북'))],
  ['@군포로', (c) => c.kind === 'road' && c.name === '군포로' && c.sgg.startsWith('군포')],
  ['양주봉양동', (c) => c.sgg === '양주시' && c.name.startsWith('봉양')],
  ['서울송파구 / 송파동 / 모에자재창고', (c) => c.sgg === '송파구' && c.name.startsWith('송파') && c.kind !== 'sgg'],
  ['흥아창고 / 양주봉양동', (c) => c.sgg === '양주시' && c.name.startsWith('봉양')],
  ['오남', (c) => c.sgg === '남양주시'],
  ['진접', (c) => c.sgg === '남양주시'],
  ['별내', (c) => c.sgg === '남양주시'],
  ['봉담', (c) => c.sgg.startsWith('화성시')],
  ['향남', (c) => c.sgg.startsWith('화성시')],
  ['백암', (c) => c.sgg === '용인시 처인구'],
  ['곤지암', (c) => c.sgg === '광주시' && c.sido === '경기'],
  ['현리', (c) => c.sgg === '가평군'],
  ['광탄', (c) => c.sgg === '파주시'],
  ['포승', (c) => c.sgg === '평택시'],
  ['모현', (c) => c.sgg === '용인시 처인구'],
  ['청평', (c) => c.sgg === '가평군'],
  ['퇴계원', (c) => c.sgg === '남양주시'],
  ['송산', (c) => c.sgg.startsWith('화성시')],
  ['초월', (c) => c.sgg === '광주시' && c.sido === '경기'],
];
log('## 1. 입력 해석 (위치 없음 → 서울시청 기준 정렬)');
log('');
log('| 입력 | 1순위 결과 | 종류 | 판정 | 소요 ms |');
log('|---|---|---|---|---|');
for (const [q, ok] of cases) {
  const s = process.hrtime.bigint();
  const r = eng.search(q, {});
  const ms = Number(process.hrtime.bigint() - s) / 1e6;
  const c = r[0];
  const pass = !!c && ok(c);
  if (!pass) fails++;
  log(`| ${q} | ${c ? c.label : '(없음)'} | ${c ? c.kind : '-'} | ${pass ? '통과' : '**실패**'} | ${ms.toFixed(1)} |`);
}
log('');

// ---------- 2. 합짐 목록 ----------
const pick = (q) => eng.search(q, {})[0];
const routes = [
  ['(a) 양주 봉양동 → 서울 송파동', '양주봉양동', '서울송파구송파동'],
  ['(b) 구리 → 화성 봉담', '구리시', '봉담'],
  ['(c) 군포 → 서울 성북', '군포시', '서울성북구'],
];
log('## 2. 합짐 목록 (폭 5km, 보정 1.3, 출발=첫 짐 출발지)');
const S = QC.DEFAULT_SETTINGS;
for (const [title, a, b] of routes) {
  const A = pick(a), B = pick(b);
  const s = process.hrtime.bigint();
  let r;
  for (let k = 0; k < 20; k++) r = eng.corridor(A, [B], S);
  const ms = Number(process.hrtime.bigint() - s) / 1e6 / 20;
  log('');
  log(`### ${title}`);
  log(`출발 ${A.label} (${A.lat},${A.lon}) → 도착 ${B.label} (${B.lat},${B.lon}), 직선 ${QC.km(A, B).toFixed(1)}km`);
  const shown = r.items.filter((x) => x.color !== 'gray');
  log(`목록 ${shown.length}곳 (초록 ${shown.filter((x) => x.color === 'green').length}, 노랑 ${shown.filter((x) => x.color === 'yellow').length}), 계산 ${ms.toFixed(2)}ms (Node, 20회 평균)`);
  log(`핵심 키워드: ${r.keywords.join(' · ')}`);
  log('');
  log('| # | 이름 | 시군구 | 추가 거리 | 색 | 출발→점 진행 비율 |');
  log('|---|---|---|---|---|---|');
  // 반대쪽 검사: 경로 진행 방향으로 투영했을 때 0 미만이거나 1.15 초과면 반대쪽
  const KX = 111.32 * Math.cos(37.2 * Math.PI / 180), KY = 110.57;
  const ax = A.lon * KX, ay = A.lat * KY, bx = B.lon * KX, by = B.lat * KY;
  const L2 = (bx - ax) ** 2 + (by - ay) ** 2;
  let bad = 0;
  shown.forEach((it) => {
    const t = ((it.lon * KX - ax) * (bx - ax) + (it.lat * KY - ay) * (by - ay)) / L2;
    if (t < -0.02 || t > 1.15) bad++;
  });
  shown.slice(0, 15).forEach((it, k) => {
    const t = ((it.lon * KX - ax) * (bx - ax) + (it.lat * KY - ay) * (by - ay)) / L2;
    log(`| ${k + 1} | ${it.short} (${it.names.join('·')}) | ${it.sgg} | +${it.det.toFixed(1)}km | ${it.color} | ${t.toFixed(2)} |`);
  });
  log('');
  log(`반대쪽(출발 뒤 또는 도착 훨씬 너머) 동네: ${bad}곳 ${bad === 0 ? '→ 섞이지 않음' : '→ **섞임**'}`);
  if (bad) fails++;
}
log('');

// ---------- 3. 판정 ----------
log('## 3. 합짐 판정 (기준: 초록 ≤5km, 노랑 ≤12km, 반대 방향 >120°)');
log('');
log('| # | 상황 | 새 짐 | 결과 | 추가 거리 | 각도 | 기대 | 판정 |');
log('|---|---|---|---|---|---|---|---|');
const P = (q) => pick(q);
const jcases = [
  ['양주봉양동에서 실음, 송파동으로', P('양주봉양동'), [P('서울송파구송파동')], P('의정부동'), null, 'green'],
  ['양주봉양동에서 실음, 송파동으로', P('양주봉양동'), [P('서울송파구송파동')], P('서울노원구상계동'), P('서울강동구천호동'), 'green'],
  ['군포에서 실음, 성북으로', P('군포시'), [P('서울성북구')], P('과천시'), P('서울종로구'), 'yellow'],
  ['구리에서 실음, 봉담으로', P('구리시'), [P('봉담')], P('남양주시진접읍'), null, 'red'],
  ['양주봉양동에서 실음, 송파동으로', P('양주봉양동'), [P('서울송파구송파동')], P('파주시문산읍'), P('서울송파구'), 'red'],
];
jcases.forEach(([sit, cur, drops, pk, dp, expect], k) => {
  const s = process.hrtime.bigint();
  const j = eng.judge(cur, drops, pk, dp, S);
  const ms = Number(process.hrtime.bigint() - s) / 1e6;
  const pass = j.grade === expect;
  if (!pass) fails++;
  log(`| ${k + 1} | ${sit} | ${pk.title}${dp ? ' → ' + dp.title : ' (도착 모름)'} | ${j.grade}${j.opposite ? '(반대 방향)' : ''} | +${j.extra}km | ${j.angle}° | ${expect} | ${pass ? '통과' : '**실패**'} (${ms.toFixed(2)}ms) |`);
});
log('');
log(`색인 만들기 ${indexMs}ms (Node), 실패 ${fails}건`);
fs.writeFileSync('C:/quick-call/tests/report-node.md', out.join('\n'), 'utf8');
process.exitCode = fails ? 1 : 0;
