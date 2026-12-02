/* 합짐 동네 목록 — 계산 엔진 (브라우저와 Node 테스트가 같이 씀) */
(function (root) {
  'use strict';

  // '@' 같은 기호는 늘 지운다. 글자 표시는 설정에서 더하고 뺄 수 있다.
  var DEFAULT_MARKERS = ['@', '냉', '내', '착', '잔', '급', '익', '왕', '편', '혼', '다', '라', '오'];
  var DEFAULT_SETTINGS = {
    width: 5,          // 경로 폭 km
    factor: 1.3,       // 도로 보정 계수
    green: 5,          // 추천 기준 km
    yellow: 12,        // 애매 기준 km
    oppositeDeg: 120,  // 반대 방향 각도
    markers: DEFAULT_MARKERS.slice()
  };
  var DEFAULT_REF = { lat: 37.5663, lon: 126.9779 }; // 위치를 모를 때 기준 (서울시청)

  var SIDO_ALIASES = {
    '서울': ['서울특별시', '서울시', '서울'],
    '인천': ['인천광역시', '인천시', '인천'],
    '경기': ['경기도', '경기'],
    '강원': ['강원특별자치도', '강원도', '강원'],
    '충북': ['충청북도', '충북'],
    '충남': ['충청남도', '충남'],
    '세종': ['세종특별자치시', '세종시', '세종'],
    '대전': ['대전광역시', '대전시', '대전']
  };

  var KIND_PENALTY = { sido: 0, city: 0, sgg: 0, emd: 0, pl: 2, road: 3, poi: 3 };
  var LEAF_ORDER = { emd: 0, pl: 0, sgg: 1, city: 1, road: 2, poi: 3, sido: 4 };

  // ---------- 거리 ----------
  var DEG = Math.PI / 180;
  var KX = 111.32 * Math.cos(37.2 * DEG), KY = 110.57;

  function km(a, b) {
    var x = (b.lon - a.lon) * 111.32 * Math.cos((a.lat + b.lat) / 2 * DEG);
    var y = (b.lat - a.lat) * 110.57;
    return Math.sqrt(x * x + y * y);
  }
  function bearing(a, b) { // 0 = 북, 시계 방향
    var x = (b.lon - a.lon) * Math.cos((a.lat + b.lat) / 2 * DEG);
    var y = b.lat - a.lat;
    var d = Math.atan2(x, y) / DEG;
    return (d + 360) % 360;
  }
  var DIR8 = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
  function dir8(deg) { return DIR8[Math.round(deg / 45) % 8]; }
  function angleDiff(a, b) { var d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }

  // 점과 선분 사이 (평면 근사)
  function segInfo(px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    var t = L2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
    var tc = t < 0 ? 0 : (t > 1 ? 1 : t);
    var qx = ax + tc * dx - px, qy = ay + tc * dy - py;
    return { t: t, d: Math.sqrt(qx * qx + qy * qy) };
  }
  function distToRoute(p, pts) {
    if (!pts || !pts.length) return km(p, DEFAULT_REF);
    if (pts.length === 1) return km(p, pts[0]);
    var px = p.lon * KX, py = p.lat * KY, best = Infinity;
    for (var i = 0; i + 1 < pts.length; i++) {
      var s = segInfo(px, py, pts[i].lon * KX, pts[i].lat * KY, pts[i + 1].lon * KX, pts[i + 1].lat * KY);
      if (s.d < best) best = s.d;
    }
    return best;
  }

  // ---------- 글자 ----------
  function norm(s) { return String(s || '').replace(/[^가-힣0-9]/g, ''); }
  var SUFFIX = /(동|읍|면|리|구|시|군|가)$/;
  function stripSuffix(n) {
    var m = n.replace(SUFFIX, '');
    return m !== n && m.length >= 2 ? m : null;
  }
  function digitNorm(n) { // 송파1동 -> 송파동, 상계제1동 -> 상계동
    var m = n.replace(/제?\d+(?=동$)/, '');
    return m !== n && m.length >= 2 ? m : null;
  }
  function shortName(n) {
    var a = n.replace(/제?[\d·]+(?=가?동$)/, '');
    var b = a.replace(/(동|읍|면|리|가)$/, '');
    if (b.length >= 2) return b;
    if (a.length >= 2) return a;
    return n;
  }
  function editDist1(a, b) { // 편집 거리 1 이하?
    var la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    var i = 0, j = 0, diff = 0;
    while (i < la && j < lb) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++diff > 1) return false;
      if (la > lb) i++; else if (lb > la) j++; else { i++; j++; }
    }
    return diff + (la - i) + (lb - j) <= 1;
  }

  // ---------- 엔진 ----------
  function Engine(places, roads, pois) {
    var self = this;
    this.sidoNames = places.sido;
    this.sggRaw = places.sgg;
    this.emdRaw = places.emd;
    var E = this.ents = [];
    var keyMap = this.keyMap = new Map();
    this.idMap = new Map();

    function addKey(key, idx, tier) {
      if (!key) return;
      var arr = keyMap.get(key);
      if (!arr) { arr = []; keyMap.set(key, arr); }
      arr.push(idx, tier);
    }
    function add(e) {
      e.i = E.length;
      e.id = e.k + '|' + e.name + '|' + (e.sgg >= 0 ? self.sggRaw[e.sgg][1] : '') + '|' + (e.k === 'sido' ? e.name : self.sidoNames[e.sido]);
      if (self.idMap.has(e.id)) e.id += '|' + e.i;
      self.idMap.set(e.id, e.i);
      E.push(e);
      return e.i;
    }

    // 시도
    var sidoPts = this.sidoNames.map(function () { return { la: 0, lo: 0, n: 0 }; });
    this.sggRaw.forEach(function (g) { var s = sidoPts[g[0]]; s.la += g[3]; s.lo += g[4]; s.n++; });
    this.sidoEnt = [];
    this.sidoAliasList = [];
    this.sidoNames.forEach(function (nm, si) {
      var s = sidoPts[si];
      var idx = add({ k: 'sido', name: nm, sido: si, sgg: -1, lat: s.la / s.n, lon: s.lo / s.n });
      self.sidoEnt[si] = idx;
      (SIDO_ALIASES[nm] || [nm]).forEach(function (a) { addKey(a, idx, 0); self.sidoAliasList.push([a, si]); });
    });
    this.sidoAliasList.sort(function (a, b) { return b[0].length - a[0].length; });

    // 시(구가 있는 시) + 시군구
    this.areaAliasList = [];
    var cityMap = new Map();
    this.sggEnt = [];
    this.sggRaw.forEach(function (g, gi) {
      var full = g[1], parts = full.split(' '), gu = parts[parts.length - 1], city = g[2];
      var cityIdx = -1;
      if (city) {
        var ck = g[0] + '|' + city;
        if (!cityMap.has(ck)) {
          cityIdx = add({ k: 'city', name: city, sido: g[0], sgg: -1, lat: 0, lon: 0, sggs: [] });
          cityMap.set(ck, cityIdx);
        }
        cityIdx = cityMap.get(ck);
        E[cityIdx].sggs.push(gi);
      }
      var idx = add({ k: 'sgg', name: gu, full: full, sido: g[0], sgg: gi, city: cityIdx, lat: g[3], lon: g[4] });
      self.sggEnt[gi] = idx;
      addKey(gu, idx, 0);
      if (city) addKey(norm(full), idx, 0);
      addKey(stripSuffix(gu), idx, 1);
      self.areaAliasList.push([gu, idx]);
      if (stripSuffix(gu)) self.areaAliasList.push([stripSuffix(gu), idx]);
    });
    cityMap.forEach(function (ci) {
      var c = E[ci], la = 0, lo = 0;
      c.sggs.forEach(function (gi) { la += self.sggRaw[gi][3]; lo += self.sggRaw[gi][4]; });
      c.lat = la / c.sggs.length; c.lon = lo / c.sggs.length;
      addKey(c.name, ci, 0);
      addKey(stripSuffix(c.name), ci, 1);
      self.areaAliasList.push([c.name, ci]);
      if (stripSuffix(c.name)) self.areaAliasList.push([stripSuffix(c.name), ci]);
    });
    this.areaAliasList.sort(function (a, b) { return b[0].length - a[0].length; });

    // 행정 읍면동
    this.corr = []; // 합짐 목록 후보 (행정동 + 법정동·리)
    this.emdRaw.forEach(function (r, ei) {
      var nm = norm(r[1]) || r[1];
      var idx = add({ k: 'emd', name: r[1], sido: self.sggRaw[r[0]][0], sgg: r[0], emd: ei, lat: r[2], lon: r[3] });
      addKey(nm, idx, 0);
      var dn = digitNorm(nm);
      addKey(dn, idx, 0.5);
      addKey(stripSuffix(nm), idx, 1);
      if (dn) addKey(stripSuffix(dn), idx, 1.5);
      self.corr.push(idx);
    });
    // 법정동·리·마을
    (places.pl || []).forEach(function (r) {
      var em = self.emdRaw[r[0]];
      var nm = norm(r[1]);
      if (!nm) return;
      var idx = add({ k: 'pl', name: r[1], sido: self.sggRaw[em[0]][0], sgg: em[0], emd: r[0], lat: r[2], lon: r[3], pt: r[4] });
      addKey(nm, idx, 0);
      addKey(stripSuffix(nm), idx, 1);
      self.corr.push(idx);
    });
    // 도로명 (시군구 조각마다 하나)
    ((roads && roads.roads) || []).forEach(function (r) {
      var nm = norm(r[0]);
      for (var j = 1; j < r.length; j++) {
        var p = r[j];
        var idx = add({ k: 'road', name: r[0], sido: self.sggRaw[p[0]][0], sgg: p[0], lat: p[1], lon: p[2] });
        addKey(nm, idx, 2);
      }
    });
    // 지점
    ((pois && pois.pois) || []).forEach(function (r) {
      var em = self.emdRaw[r[1]];
      var idx = add({ k: 'poi', name: r[0], sido: self.sggRaw[em[0]][0], sgg: em[0], emd: r[1], lat: r[2], lon: r[3] });
      addKey(norm(r[0]), idx, 3);
    });

    // 오타 허용용 열쇠 (동네 이름만)
    this.typoKeys = new Map();
    keyMap.forEach(function (arr, key) {
      for (var i = 0; i < arr.length; i += 2) {
        if (arr[i + 1] <= 1.5) {
          var L = key.length, list = self.typoKeys.get(L);
          if (!list) { list = []; self.typoKeys.set(L, list); }
          list.push(key);
          return;
        }
      }
    });

    // 합짐 후보 평면 좌표
    var n = this.corr.length;
    this.cx = new Float64Array(n); this.cy = new Float64Array(n);
    for (var c = 0; c < n; c++) { var e = E[this.corr[c]]; this.cx[c] = e.lon * KX; this.cy[c] = e.lat * KY; }
  }

  // ----- 이름 찾기 -----
  Engine.prototype.lookupKey = function (s) {
    var arr = this.keyMap.get(s), out = new Map();
    if (!arr) return [];
    for (var i = 0; i < arr.length; i += 2) {
      var prev = out.get(arr[i]);
      if (prev === undefined || arr[i + 1] < prev) out.set(arr[i], arr[i + 1]);
    }
    var res = [];
    out.forEach(function (t, i) { res.push({ i: i, tier: t }); });
    return res;
  };
  Engine.prototype.lookupTypo = function (s) {
    var L = s.length, self = this, res = new Map();
    if (L < 2) return [];
    for (var l = L - 1; l <= L + 1; l++) {
      if (L === 2 && l !== 2) continue;
      var list = this.typoKeys.get(l);
      if (!list) continue;
      for (var k = 0; k < list.length; k++) {
        var key = list[k];
        if (key !== s && editDist1(s, key)) {
          self.lookupKey(key).forEach(function (h) {
            if (h.tier <= 1.5 && !res.has(h.i)) res.set(h.i, 4 + h.tier / 10);
          });
        }
      }
    }
    var out = [];
    res.forEach(function (t, i) { out.push({ i: i, tier: t, typo: true }); });
    return out;
  };

  Engine.prototype.inCtx = function (e, ctx) {
    if (ctx.sgg != null) return e.sgg === ctx.sgg || (e.k === 'city' && e.sggs.indexOf(ctx.sgg) >= 0);
    if (ctx.city != null) {
      var c = this.ents[ctx.city];
      return e.i === ctx.city || c.sggs.indexOf(e.sgg) >= 0;
    }
    if (ctx.sido != null) return e.sido === ctx.sido;
    return true;
  };
  function hasCtx(ctx) { return ctx.sgg != null || ctx.city != null || ctx.sido != null; }
  Engine.prototype.ctxEnt = function (ctx) {
    if (ctx.sgg != null) return this.sggEnt[ctx.sgg];
    if (ctx.city != null) return ctx.city;
    if (ctx.sido != null) return this.sidoEnt[ctx.sido];
    return -1;
  };

  // 한 조각 해석: 시도 → 시군구 → 동네 순으로 앞에서부터 떼어 냄
  Engine.prototype.resolveSeg = function (s, ctx, depth) {
    depth = depth || 0;
    var self = this;
    if (!s) {
      var ce = this.ctxEnt(ctx);
      return ce >= 0 ? { ctx: ctx, cands: [{ i: ce, tier: 0 }], ctxOnly: true, hasCtx: true } : null;
    }
    if (depth < 4) {
      if (ctx.sido == null) {
        for (var a = 0; a < this.sidoAliasList.length; a++) {
          var sa = this.sidoAliasList[a];
          if (sa[0].length < s.length && s.indexOf(sa[0]) === 0) {
            var r1 = this.resolveSeg(s.slice(sa[0].length), { sido: sa[1], city: ctx.city, sgg: ctx.sgg }, depth + 1);
            if (r1) return r1;
          }
        }
      }
      if (ctx.sgg == null) {
        for (var b = 0; b < this.areaAliasList.length; b++) {
          var al = this.areaAliasList[b];
          if (al[0].length >= s.length || s.indexOf(al[0]) !== 0) continue;
          var e = this.ents[al[1]];
          if (!this.inCtx(e, ctx)) continue;
          if (e.k === 'city' && ctx.city != null) continue;
          var nctx = e.k === 'city'
            ? { sido: e.sido, city: e.i, sgg: null }
            : { sido: e.sido, city: e.city >= 0 ? e.city : null, sgg: e.sgg };
          var r2 = this.resolveSeg(s.slice(al[0].length), nctx, depth + 1);
          if (r2) return r2;
        }
      }
    }
    var cands = this.lookupKey(s);
    var inside = cands.filter(function (c) { return self.inCtx(self.ents[c.i], ctx); });
    if (inside.length) return { ctx: ctx, cands: inside, hasCtx: hasCtx(ctx) };
    if (depth > 0) return null; // 앞에서 뗀 지역 안에 없으면 실패
    if (cands.length) return { ctx: {}, cands: cands, hasCtx: false };
    return null;
  };

  function bestTier(r) {
    var t = 99;
    r.cands.forEach(function (c) { if (c.tier < t) t = c.tier; });
    return r.ctxOnly ? 0 : t;
  }

  // 조건 표시 떼기: 앞/뒤에서 0개 이상 떼어 본 후보들
  Engine.prototype.variants = function (s, markers) {
    var out = [{ s: s, n: 0 }], seen = { };
    seen[s] = 1;
    var ms = (markers || DEFAULT_MARKERS).filter(Boolean).map(norm).filter(Boolean);
    var front = [{ s: s, n: 0 }];
    for (var step = 0; step < 4; step++) {
      var next = [];
      front.forEach(function (v) {
        ms.forEach(function (m) {
          [v.s.indexOf(m) === 0 ? v.s.slice(m.length) : null,
           v.s.length > m.length && v.s.lastIndexOf(m) === v.s.length - m.length ? v.s.slice(0, v.s.length - m.length) : null
          ].forEach(function (x) {
            if (x && x.length >= 2 && !seen[x]) { seen[x] = 1; var o = { s: x, n: v.n + m.length }; out.push(o); next.push(o); }
          });
        });
      });
      front = next;
    }
    return out;
  };

  Engine.prototype.resolveSegVariants = function (seg, ctx, markers) {
    var vs = this.variants(seg, markers), best = null, bt = 99, bn = 99;
    for (var k = 0; k < vs.length; k++) {
      var r = this.resolveSeg(vs[k].s, ctx, 0);
      if (!r) continue;
      var t = bestTier(r);
      if (t < bt || (t === bt && vs[k].n < bn)) { best = r; bt = t; bn = vs[k].n; best.used = vs[k].s; }
    }
    return best;
  };

  // 입력 글자 → 후보 목록 (1순위가 맨 앞)
  // opts: { ref: [{lat,lon}...] (현재 위치 또는 경로), markers, dict: {입력: entityId} }
  Engine.prototype.search = function (text, opts) {
    opts = opts || {};
    var self = this;
    var raw = String(text || '').trim();
    var segs = raw.split(/[\/|,\n\t;()\[\]→>~]+|\s+/).map(norm).filter(function (x) { return x.length >= 1; });
    var ctx = {}, results = [];
    segs.forEach(function (seg, si) {
      var r = self.resolveSegVariants(seg, ctx, opts.markers);
      if (!r) return;
      r.seg = si;
      if (hasCtx(r.ctx)) ctx = r.ctx;
      results.push(r);
    });
    // 아무것도 없으면 한 글자 오타 허용
    if (!results.length) {
      segs.forEach(function (seg, si) {
        self.variants(seg, opts.markers).forEach(function (v) {
          var c = self.lookupTypo(v.s);
          if (c.length) results.push({ ctx: {}, cands: c, hasCtx: false, seg: si, typo: true });
        });
      });
    }
    // 가장 구체적인 조각 고르기
    results.sort(function (a, b) {
      var la = a.ctxOnly ? 1 : 0, lb = b.ctxOnly ? 1 : 0;
      if (la !== lb) return la - lb;
      if (a.hasCtx !== b.hasCtx) return a.hasCtx ? -1 : 1;
      var ka = LEAF_ORDER[self.ents[a.cands[0].i].k], kb = LEAF_ORDER[self.ents[b.cands[0].i].k];
      var ta = bestTier(a), tb = bestTier(b);
      if (ta !== tb) return ta - tb;
      if (ka !== kb) return ka - kb;
      return a.seg - b.seg;
    });
    var ref = opts.ref && opts.ref.length ? opts.ref : [DEFAULT_REF];
    var out = [], seen = new Set();
    results.forEach(function (r, ri) {
      var list = r.cands.map(function (c) {
        var e = self.ents[c.i];
        var d = distToRoute(e, ref);
        return { i: c.i, tier: c.tier, d: d, score: c.tier * 1000 + d + KIND_PENALTY[e.k] * 2 + ri * 10000, typo: !!c.typo || !!r.typo };
      });
      list.sort(function (a, b) { return a.score - b.score; });
      list.forEach(function (c) { if (!seen.has(c.i)) { seen.add(c.i); out.push(c); } });
    });
    // 같은 곳 겹침 정리 (행정동과 법정동이 같은 이름·같은 시군구·3km 안)
    var final = [], keep = [];
    out.forEach(function (c) {
      var e = self.ents[c.i], sn = shortName(e.name);
      for (var q = 0; q < keep.length; q++) {
        var k = keep[q];
        if (k.sgg === e.sgg && k.sn === sn && k.k !== 'road' && e.k !== 'road' && km(k, e) < 3) return;
      }
      keep.push({ sgg: e.sgg, sn: sn, k: e.k, lat: e.lat, lon: e.lon });
      final.push(c);
    });
    // 사용자 줄임말 사전이 1순위
    var dkey = norm(raw);
    if (opts.dict && opts.dict[dkey] && this.idMap.has(opts.dict[dkey])) {
      var di = this.idMap.get(opts.dict[dkey]);
      final = final.filter(function (c) { return c.i !== di; });
      var de = this.ents[di];
      final.unshift({ i: di, tier: -1, d: distToRoute(de, ref), dict: true });
    }
    return final.map(function (c) { return self.describe(c); });
  };

  Engine.prototype.describe = function (c) {
    var e = this.ents[c.i];
    var sido = this.sidoNames[e.sido];
    var sggFull = e.sgg >= 0 ? this.sggRaw[e.sgg][1] : '';
    var label;
    if (e.k === 'sido') label = sido;
    else if (e.k === 'city') label = sido + ' ' + e.name;
    else if (e.k === 'sgg') label = sido + ' ' + e.full;
    else label = sido + ' ' + sggFull + ' ' + e.name;
    var title;
    if (e.k === 'sgg' || e.k === 'city' || e.k === 'sido') title = e.k === 'sgg' ? e.full : e.name;
    else title = (sggFull ? sggFull.split(' ').pop() + ' ' : '') + e.name;
    var se = this.ents[this.sidoEnt[e.sido]];
    var region = sido + ' ' + (km(se, e) < 6 ? '중심' : dir8(bearing(se, e)) + '부');
    return {
      id: e.id, kind: e.k, name: e.name, title: title, label: label, region: region,
      sgg: sggFull, sido: sido, lat: e.lat, lon: e.lon, tier: c.tier, d: c.d,
      typo: !!c.typo, dict: !!c.dict, short: shortName(e.name)
    };
  };

  Engine.prototype.byId = function (id) {
    var i = this.idMap.get(id);
    return i == null ? null : this.describe({ i: i, tier: 0 });
  };

  // 출발·도착이 한꺼번에 든 문장 나누기
  function splitPair(text) {
    var t = String(text || '').trim();
    var m = t.split(/\s*(?:→|->|=>|⇒|~|>|에서)\s*/);
    if (m.length >= 2 && m[0] && m[1]) return [m[0], m.slice(1).join(' ')];
    var fm = t.match(/출발\s*[:：]?\s*(.+?)\s*도착\s*[:：]?\s*(.+)/);
    if (fm) return [fm[1], fm[2]];
    var lines = t.split(/\n+/).filter(function (x) { return x.trim(); });
    if (lines.length >= 2) return [lines[0], lines.slice(1).join(' ')];
    return null;
  }

  // ----- 경로 -----
  function nearestOrder(origin, stops) {
    var left = stops.slice(), cur = origin, out = [];
    while (left.length) {
      var bi = 0, bd = Infinity;
      for (var i = 0; i < left.length; i++) { var d = km(cur, left[i]); if (d < bd) { bd = d; bi = i; } }
      cur = left[bi]; out.push(cur); left.splice(bi, 1);
    }
    return out;
  }

  // 기능 A: 이번 경로 합짐 동네 목록
  Engine.prototype.corridor = function (origin, stops, settings) {
    var S = Object.assign({}, DEFAULT_SETTINGS, settings || {});
    var route = [origin].concat(nearestOrder(origin, stops));
    var n = route.length;
    if (n < 2) return { route: route, items: [], groups: [], keywords: [] };
    var rx = [], ry = [], segLen = [];
    for (var i = 0; i < n; i++) { rx.push(route[i].lon * KX); ry.push(route[i].lat * KY); }
    for (i = 0; i + 1 < n; i++) segLen.push(Math.hypot(rx[i + 1] - rx[i], ry[i + 1] - ry[i]));
    var W = S.width, best = new Map(), self = this, cum;
    var minx = Math.min.apply(null, rx) - W, maxx = Math.max.apply(null, rx) + W;
    var miny = Math.min.apply(null, ry) - W, maxy = Math.max.apply(null, ry) + W;
    for (var c = 0; c < this.corr.length; c++) {
      var px = this.cx[c], py = this.cy[c];
      if (px < minx || px > maxx || py < miny || py > maxy) continue;
      var dmin = Infinity, behind = false, prog = 0;
      for (i = 0, cum = 0; i + 1 < n; cum += segLen[i], i++) {
        var s = segInfo(px, py, rx[i], ry[i], rx[i + 1], ry[i + 1]);
        if (s.d < dmin) { dmin = s.d; behind = (i === 0 && s.t < 0); prog = cum + Math.max(0, Math.min(1, s.t)) * segLen[i]; }
      }
      if (dmin > W || behind) continue;
      // 끼워 넣었을 때 늘어나는 거리
      var det = Infinity;
      for (i = 0; i + 1 < n; i++) {
        var a = Math.hypot(px - rx[i], py - ry[i]), b = Math.hypot(px - rx[i + 1], py - ry[i + 1]);
        var v = a + b - segLen[i];
        if (v < det) det = v;
      }
      var tail = Math.hypot(px - rx[n - 1], py - ry[n - 1]);
      if (tail < det) det = tail;
      det *= S.factor;
      var e = this.ents[this.corr[c]];
      var key = e.sgg + '|' + shortName(e.name);
      var prev = best.get(key);
      if (!prev) best.set(key, { e: e, det: det, names: [e.name], prog: prog });
      else {
        if (prev.names.indexOf(e.name) < 0) prev.names.push(e.name);
        if (det < prev.det) { prev.det = det; prev.e = e; prev.prog = prog; }
      }
    }
    var items = [];
    best.forEach(function (v) {
      var e = v.e, sggFull = self.sggRaw[e.sgg][1];
      var color = v.det <= S.green ? 'green' : (v.det <= S.yellow ? 'yellow' : 'gray');
      items.push({
        short: shortName(e.name), names: v.names, sgg: sggFull, sggShort: shortName(sggFull.split(' ').pop().replace(/(구|시|군)$/, '') || sggFull),
        sido: self.sidoNames[e.sido], det: Math.round(v.det * 10) / 10, color: color, lat: e.lat, lon: e.lon, kind: e.k,
        prog: Math.round(v.prog * 10) / 10
      });
    });
    // 추가 거리 1km 단위로 먼저, 같은 단위 안에서는 경로 앞쪽(가까운 곳)부터
    items.sort(function (a, b) { return Math.floor(a.det) - Math.floor(b.det) || a.prog - b.prog; });
    // 시군구별 묶음
    var gmap = new Map(), groups = [];
    items.forEach(function (it) {
      var g = gmap.get(it.sgg);
      if (!g) { g = { sgg: it.sgg, sido: it.sido, min: it.det, items: [] }; gmap.set(it.sgg, g); groups.push(g); }
      g.items.push(it);
    });
    // 핵심 키워드 10개
    // 시군구 이름(경로 순서, 초록이 있는 곳) 최대 5개 + 추가 거리 가장 적은 동네를 경로 전체에 고르게
    var kw = [], seenKw = new Set();
    function addKw(w) { if (w && w.length >= 2 && !seenKw.has(w) && kw.length < 10) { seenKw.add(w); kw.push(w); } }
    var greens = items.filter(function (x) { return x.color === 'green'; });
    var byProg = greens.slice().sort(function (a, b) { return a.prog - b.prog; });
    byProg.forEach(function (x) { if (kw.length < 5) addKw(x.sggShort); });
    var total = byProg.length ? byProg[byProg.length - 1].prog : 0;
    var slots = 10 - kw.length;
    for (var q = 0; q < slots; q++) {
      var lo = total * q / slots, hi = total * (q + 1) / slots, pickIt = null;
      byProg.forEach(function (x) {
        if (x.prog >= lo && x.prog <= hi && !seenKw.has(x.short) && (!pickIt || x.det < pickIt.det)) pickIt = x;
      });
      if (pickIt) addKw(pickIt.short);
    }
    for (var r2 = 0; r2 < items.length && kw.length < 10 && items[r2].color !== 'gray'; r2++) addKw(items[r2].short);
    return { route: route, items: items, groups: groups, keywords: kw };
  };

  // 기능 B: 합짐 판정
  // cur: 현재 위치, drops: 실은 짐 도착지들, pick: 새 짐 출발, drop: 새 짐 도착(없어도 됨)
  function bestOrder(cur, stops) { // stops: [{p, needs: index or -1}]
    var n = stops.length, used = new Array(n).fill(false), best = { d: Infinity, order: null }, order = [];
    function rec(pos, acc) {
      if (acc >= best.d) return;
      if (order.length === n) { best = { d: acc, order: order.slice() }; return; }
      for (var i = 0; i < n; i++) {
        if (used[i]) continue;
        if (stops[i].needs >= 0 && !used[stops[i].needs]) continue; // 싣기가 먼저
        used[i] = true; order.push(i);
        rec(stops[i].p, acc + km(pos, stops[i].p));
        used[i] = false; order.pop();
      }
    }
    rec(cur, 0);
    return best;
  }
  Engine.prototype.judge = function (cur, drops, pick, drop, settings) {
    var S = Object.assign({}, DEFAULT_SETTINGS, settings || {});
    var base = bestOrder(cur, drops.map(function (p) { return { p: p, needs: -1 }; }));
    var stops = drops.map(function (p) { return { p: p, needs: -1 }; });
    var pi = stops.length;
    stops.push({ p: pick, needs: -1 });
    if (drop) stops.push({ p: drop, needs: pi });
    var withNew = bestOrder(cur, stops);
    var extra = (withNew.d - base.d) * S.factor;
    var opposite = false, ang = null;
    if (drops.length) {
      var first = drops[base.order[0]];
      ang = angleDiff(bearing(cur, first), bearing(cur, pick));
      opposite = ang > S.oppositeDeg && km(cur, pick) > 1;
    }
    var grade;
    if (!drops.length) grade = 'none';
    else if (extra <= S.green) grade = 'green';
    else if (opposite || extra > S.yellow) grade = 'red';
    else grade = 'yellow';
    return {
      grade: grade, extra: Math.round(extra * 10) / 10, opposite: opposite, angle: ang == null ? null : Math.round(ang),
      baseKm: Math.round(base.d * S.factor * 10) / 10, newKm: Math.round(withNew.d * S.factor * 10) / 10,
      order: withNew.order.map(function (k) { return k < drops.length ? '내림' + (k + 1) : (k === pi ? '새 짐 싣기' : '새 짐 내림'); })
    };
  };

  var QC = {
    Engine: Engine, DEFAULT_SETTINGS: DEFAULT_SETTINGS, DEFAULT_MARKERS: DEFAULT_MARKERS, DEFAULT_REF: DEFAULT_REF,
    km: km, bearing: bearing, dir8: dir8, norm: norm, shortName: shortName, splitPair: splitPair, nearestOrder: nearestOrder
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = QC;
  root.QC = QC;
})(typeof globalThis !== 'undefined' ? globalThis : this);
