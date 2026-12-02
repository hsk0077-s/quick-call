// 검증 5·6: 화면 스크린샷 + 브라우저 속도 — 실행: node C:\quick-call\tests\screens.js
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('C:/quick-call/node_modules/playwright');

const ROOT = 'C:/quick-call/web';
const SHOTS = 'C:/quick-call/screenshots';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

function serve() {
  return new Promise((res) => {
    const srv = http.createServer((req, rsp) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const f = path.join(ROOT, p);
      if (!f.startsWith(path.normalize(ROOT))) { rsp.writeHead(403); rsp.end(); return; }
      fs.readFile(f, (err, buf) => {
        if (err) { rsp.writeHead(404); rsp.end(); return; }
        rsp.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
        rsp.end(buf);
      });
    });
    srv.listen(0, '127.0.0.1', () => res(srv));
  });
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const srv = await serve();
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const browser = await chromium.launch();
  const report = [];
  const log = (s) => { report.push(s); console.log(s); };

  for (const [w, h] of [[360, 640], [412, 915]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, locale: 'ko-KR', hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    await page.waitForFunction(() => window.QCApp && window.QCApp.ready, null, { timeout: 30000 });
    const tag = `${w}x${h}`;
    await page.screenshot({ path: `${SHOTS}/${tag}-1-first.png` });

    // 짐 실음: 한 번에 붙여넣기 문장 처리
    await page.evaluate(() => window.QCApp.applyPair('흥아창고 / 양주봉양동 → 서울송파구 / 송파동 / 모에자재창고'));
    await page.screenshot({ path: `${SHOTS}/${tag}-2-input.png` });
    await page.click('#addLoad');
    await page.waitForSelector('.kw span');
    await page.evaluate(() => window.scrollTo(0, document.querySelector('#kw').offsetTop - 70));
    await page.screenshot({ path: `${SHOTS}/${tag}-3-list.png` });
    await page.screenshot({ path: `${SHOTS}/${tag}-3-list-full.png`, fullPage: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

    // 찾기 카드
    await page.click('.tab[data-tab="find"]');
    await page.fill('[data-io="q"] .ioin', '냉잔성북');
    await page.waitForSelector('.find');
    await page.waitForTimeout(1500); // 지도 타일
    await page.screenshot({ path: `${SHOTS}/${tag}-4-find.png` });
    const card = await page.textContent('.find');
    const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    log(`- ${tag}: 가로 넘침 ${overflow}px / ${overflow2}px, 페이지 오류 ${errors.length}건${errors.length ? ' ' + errors.join('; ') : ''}`);
    log(`  찾기 카드 글자: ${card.replace(/\s+/g, ' ').slice(0, 160)}`);

    if (w === 412) {
      // 검증 6: 브라우저 속도
      const t = await page.evaluate(() => {
        const e = window.QCApp.engine, S = window.QC.DEFAULT_SETTINGS, P = (q) => e.search(q, {})[0];
        const cases = [['양주봉양동', '서울송파구송파동'], ['구리시', '봉담'], ['군포시', '서울성북구']];
        const out = cases.map(([a, b]) => {
          const A = P(a), B = P(b);
          const t0 = performance.now(); let r;
          for (let k = 0; k < 50; k++) r = e.corridor(A, [B], S);
          const first0 = performance.now(); e.corridor(A, [B, P('수원시')], S); const multi = performance.now() - first0;
          return { route: a + '→' + b, avgMs: +((performance.now() - t0 - multi) / 50).toFixed(2), n: r.items.length };
        });
        const q0 = performance.now();
        ['냉잔성북', '@군포로', '서울송파구 / 송파동 / 모에자재창고', '송산', '흥아창고 / 양주봉양동'].forEach((q) => e.search(q, {}));
        const searchMs = (performance.now() - q0) / 5;
        const j0 = performance.now();
        for (let k = 0; k < 50; k++) e.judge(P('양주봉양동'), [P('서울송파구송파동'), P('구리시'), P('수원시')], P('의정부동'), P('서울강남구'), S);
        const judgeMs = (performance.now() - j0) / 50;
        return { out, searchMs: +searchMs.toFixed(2), judgeMs: +judgeMs.toFixed(2), timings: window.QCApp.timings };
      });
      log(`- 브라우저(Chromium 데스크톱) 속도: 자료 받기 ${t.timings.fetch}ms, 색인 ${t.timings.index}ms`);
      t.out.forEach((o) => log(`  - 합짐 목록 ${o.route}: ${o.avgMs}ms (후보 ${o.n}곳, 50회 평균)`));
      log(`  - 입력 해석 평균 ${t.searchMs}ms, 판정(짐 3건+새 짐 싣기·내리기, 120가지 순서) 평균 ${t.judgeMs}ms`);
    }
    await ctx.close();
  }

  // 지도 없이도 글자 결과가 나오는지: Leaflet과 타일을 막고 확인
  {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 640 } });
    await ctx.route(/leaflet\.js|tile\.openstreetmap/, (r) => r.abort());
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    await page.waitForFunction(() => window.QCApp && window.QCApp.ready, null, { timeout: 30000 });
    await page.evaluate(() => window.QCApp.applyPair('구리 → 봉담'));
    await page.click('#addLoad');
    await page.waitForSelector('.kw span');
    const kw = await page.$$eval('.kw span', (s) => s.map((x) => x.textContent));
    const rows = await page.$$eval('.it', (s) => s.length);
    await page.screenshot({ path: `${SHOTS}/360x640-5-no-map.png` });
    log(`- 지도 차단(Leaflet·타일 막음): 키워드 ${kw.length}개 (${kw.join(' ')}), 목록 ${rows}줄, 페이지 오류 ${errors.length}건`);
    await ctx.close();
  }

  await browser.close();
  srv.close();
  fs.writeFileSync('C:/quick-call/tests/report-browser.md', report.join('\n'), 'utf8');
})().catch((e) => { console.error(e); process.exit(1); });
