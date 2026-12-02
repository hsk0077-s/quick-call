/* 합짐 동네 목록 — 화면 */
(function () {
  'use strict';
  var QC = window.QC;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  // ---------- 저장 (이 휴대폰 localStorage에만) ----------
  var LS = {
    get: function (k, d) { try { var v = localStorage.getItem('qc.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('qc.' + k, JSON.stringify(v)); } catch (e) { /* 꽉 참 */ } }
  };
  var settings = Object.assign({}, QC.DEFAULT_SETTINGS, LS.get('settings', {}));
  var loads = LS.get('loads', []);
  var dict = LS.get('dict', {});
  var gps = null, gpsWatch = null;
  var eng = null;
  var app = window.QCApp = { timings: {} };

  function saveSettings() { LS.set('settings', settings); }

  // ---------- 자료 ----------
  function loadData() {
    var t0 = performance.now();
    return Promise.all(['places', 'roads', 'pois'].map(function (n) {
      return fetch('data/' + n + '.json').then(function (r) { if (!r.ok) throw new Error(n); return r.json(); });
    })).then(function (d) {
      var t1 = performance.now();
      eng = app.engine = new QC.Engine(d[0], d[1], d[2]);
      app.timings.fetch = Math.round(t1 - t0);
      app.timings.index = Math.round(performance.now() - t1);
      var m = d[0].meta || {};
      $('#dataInfo').textContent = '자료: OSM ' + (m.osm_date || '') + ' · 만든 날 ' + (m.built || '') +
        ' · 색인 ' + app.timings.index + 'ms';
    });
  }

  function refPoints() {
    if (gps) return [gps];
    if (loads.length) return [loads[0].from].concat(loads.map(function (l) { return l.to; }));
    return null;
  }
  function originPoint() {
    if (gps) return { p: gps, label: '현재 위치' };
    if (loads.length) return { p: loads[0].from, label: '첫 짐 출발지(' + loads[0].from.name + ')' };
    return { p: QC.DEFAULT_REF, label: '서울시청 기준(위치 꺼짐)' };
  }

  // ---------- 입력칸 (붙여넣기 · 마이크 · 직접) ----------
  function makeIO(name, onPick) {
    var box = $('[data-io="' + name + '"]');
    box.appendChild($('#ioTpl').content.cloneNode(true));
    var input = $('.ioin', box), cands = $('.cands', box);
    var io = { el: box, input: input, list: [], sel: null, showAll: false };
    input.placeholder = name === 'q' ? '예: 냉잔성북, 봉담, 양주봉양동' : '예: 양주봉양동, @군포로';
    var timer = null;
    input.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { io.run(); }, 150); });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { input.blur(); io.run(); } });
    $('.paste', box).addEventListener('click', function () { pasteInto(input, function () { io.run(); }); });
    var mic = $('.mic', box);
    if (!(window.SpeechRecognition || window.webkitSpeechRecognition)) { mic.disabled = true; mic.title = '이 브라우저는 음성 입력을 지원하지 않음'; mic.style.opacity = .4; }
    mic.addEventListener('click', function () { listen(mic, function (t) { input.value = t; io.run(); }); });

    io.run = function () {
      var t = input.value.trim();
      io.showAll = false;
      if (!t || !eng) { io.list = []; io.sel = null; render(); onPick && onPick(null); return; }
      var t0 = performance.now();
      io.list = eng.search(t, { ref: refPoints(), markers: settings.markers, dict: dict });
      app.timings['search_' + name] = Math.round((performance.now() - t0) * 10) / 10;
      io.sel = io.list[0] || null;
      render();
      onPick && onPick(io.sel);
    };
    io.set = function (t) { input.value = t; io.run(); };
    io.clear = function () { input.value = ''; io.list = []; io.sel = null; render(); };
    function render() {
      var t = input.value.trim();
      if (!t) { cands.innerHTML = ''; return; }
      if (!io.list.length) { cands.innerHTML = '<div class="empty">못 찾음. 다르게 써 보거나 동 이름을 넣어 보세요.</div>'; return; }
      var n = io.showAll ? 15 : 4;
      cands.innerHTML = io.list.slice(0, n).map(function (c, k) {
        var tag = c.dict ? '<span class="tag">내 사전</span> ' : (c.typo ? '<span class="tag">오타?</span> ' : '');
        var kind = { road: '도로', poi: '지점', pl: '마을·법정동', emd: '읍면동', sgg: '시군구', city: '시', sido: '시도' }[c.kind];
        return '<div class="cand' + (io.sel && io.sel.id === c.id ? ' sel' : '') + '" data-k="' + k + '">' +
          '<div class="ct"><div class="cn">' + tag + esc(c.title) + '</div><div class="cl">' + esc(c.label) + ' · ' + kind +
          (c.d != null ? ' · ' + c.d.toFixed(0) + 'km' : '') + '</div></div>' +
          '<button class="btn mem" data-m="' + k + '">이걸로 기억</button></div>';
      }).join('') + (io.list.length > n ? '<button class="btn more">같은 이름 ' + (io.list.length - n) + '곳 더 보기</button>' : '');
    }
    cands.addEventListener('click', function (e) {
      var m = e.target.closest('[data-m]');
      if (m) {
        var c = io.list[+m.dataset.m], key = QC.norm(input.value);
        if (key) { dict[key] = c.id; LS.set('dict', dict); m.textContent = '기억함 ✓'; renderDict(); }
        io.sel = c; render(); onPick && onPick(c);
        return;
      }
      if (e.target.closest('.more')) { io.showAll = true; render(); return; }
      var row = e.target.closest('.cand');
      if (row) { io.sel = io.list[+row.dataset.k]; render(); onPick && onPick(io.sel); }
    });
    return io;
  }

  function pasteInto(input, done) {
    if (navigator.clipboard && navigator.clipboard.readText) {
      navigator.clipboard.readText().then(function (t) { input.value = t.trim(); done(t); }, function () {
        input.focus(); input.select(); flash('붙여넣기 권한이 없어요. 칸을 길게 눌러 붙여넣으세요.');
      });
    } else { input.focus(); flash('칸을 길게 눌러 붙여넣으세요.'); }
  }
  function listen(btn, cb) {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    var r = new SR();
    r.lang = 'ko-KR'; r.interimResults = false; r.maxAlternatives = 1;
    btn.classList.add('rec');
    r.onresult = function (e) { cb(e.results[0][0].transcript); };
    r.onend = function () { btn.classList.remove('rec'); };
    r.onerror = function () { btn.classList.remove('rec'); flash('음성 인식 실패'); };
    r.start();
  }
  function flash(t) { var m = $('#addMsg'); if (m) { m.textContent = t; setTimeout(function () { if (m.textContent === t) m.textContent = ''; }, 4000); } }

  // ---------- 위치 ----------
  function setGps(on) {
    var b = $('#gpsBtn');
    if (!on) {
      if (gpsWatch != null) navigator.geolocation.clearWatch(gpsWatch);
      gpsWatch = null; gps = null; b.textContent = '📍 위치 꺼짐'; b.classList.remove('on'); refreshAll(); return;
    }
    if (!navigator.geolocation) { flash('이 기기는 위치를 못 씁니다'); return; }
    b.textContent = '📍 찾는 중';
    var last = 0;
    gpsWatch = navigator.geolocation.watchPosition(function (p) {
      gps = { lat: p.coords.latitude, lon: p.coords.longitude };
      b.textContent = '📍 위치 켜짐'; b.classList.add('on');
      if (Date.now() - last > 30000) { last = Date.now(); refreshAll(); }
    }, function () { gps = null; b.textContent = '📍 위치 거부'; b.classList.remove('on'); }, { enableHighAccuracy: true, maximumAge: 15000 });
  }

  // ---------- 기능 A ----------
  var ioFrom, ioTo, ioQ, ioQ2;
  function slim(c) { return { id: c.id, name: c.title, label: c.label, lat: c.lat, lon: c.lon }; }

  function renderLoads() {
    var el = $('#loads');
    el.innerHTML = loads.map(function (l, k) {
      return '<div class="card load"><div class="lt">' + (k + 1) + '. ' + esc(l.from.name) + ' → ' + esc(l.to.name) +
        '<small>' + esc(l.to.label) + '</small></div><button class="btn done" data-done="' + k + '">완료</button></div>';
    }).join('');
    $('#addBox').open = loads.length < 3;
    $('#addLoad').disabled = loads.length >= 3;
  }
  $('#loads').addEventListener('click', function (e) {
    var b = e.target.closest('[data-done]');
    if (!b) return;
    loads.splice(+b.dataset.done, 1);
    LS.set('loads', loads);
    refreshAll();
  });

  var mapA = null, layerA = null;
  function renderCorridor() {
    var kwEl = $('#kw'), meta = $('#corrMeta'), out = $('#corr');
    if (!eng) return;
    if (!loads.length) {
      kwEl.innerHTML = ''; meta.textContent = '';
      out.innerHTML = '<div class="empty">짐을 실으면 이번 경로에서 합짐 되는 동네가 여기에 뜹니다.</div>';
      return;
    }
    var o = originPoint();
    var t0 = performance.now();
    var r = eng.corridor(o.p, loads.map(function (l) { return l.to; }), settings);
    app.timings.corridor = Math.round((performance.now() - t0) * 10) / 10;
    app.lastCorridor = r;
    kwEl.innerHTML = r.keywords.map(function (w, k) {
      var it = r.items.find(function (x) { return x.short === w || x.sggShort === w; });
      return '<span class="' + (it && it.color === 'yellow' ? 'y' : '') + '">' + esc(w) + '</span>';
    }).join('');
    var shown = r.items.filter(function (x) { return x.color !== 'gray'; });
    meta.innerHTML = '출발: ' + esc(o.label) + ' · 폭 ' + settings.width + 'km · ' + shown.length + '곳 · ' +
      app.timings.corridor + 'ms <span class="est">(거리는 직선 추정 ×' + settings.factor + ')</span>';
    var groups = [];
    r.groups.forEach(function (g) {
      var its = g.items.filter(function (x) { return x.color !== 'gray'; });
      if (its.length) groups.push({ g: g, its: its });
    });
    out.innerHTML = groups.length ? groups.map(function (x, gi) {
      return '<details class="grp"' + (gi < 6 ? ' open' : '') + '><summary><span>' + esc(x.g.sgg) +
        '</span><small>' + esc(x.g.sido) + ' · ' + x.its.length + '곳 · +' + x.g.min.toFixed(1) + 'km~</small></summary>' +
        x.its.map(function (it) {
          return '<div class="it ' + it.color + '"><span class="nm">' + esc(it.short) + '</span><span class="sub">' +
            esc(it.names.join('·')) + ' · ' + esc(it.sgg.split(' ').pop()) + '</span><span class="km">+' + it.det.toFixed(1) +
            'km</span></div>';
        }).join('') + '</details>';
    }).join('') : '<div class="empty">경로 폭 안에 합짐 동네가 없습니다. 설정에서 폭을 넓혀 보세요.</div>';
    drawMapA(r);
  }
  function drawMapA(r) {
    if (!window.L || !$('#mapA').offsetParent) return;
    try {
      if (!mapA) {
        mapA = L.map('mapA', { zoomControl: false, attributionControl: true });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap contributors' }).addTo(mapA);
      }
      if (layerA) layerA.remove();
      layerA = L.layerGroup().addTo(mapA);
      var ll = r.route.map(function (p) { return [p.lat, p.lon]; });
      L.polyline(ll, { color: '#388bfd', weight: 5 }).addTo(layerA);
      r.items.forEach(function (it) {
        if (it.color === 'gray') return;
        L.circleMarker([it.lat, it.lon], { radius: 5, color: it.color === 'green' ? '#2ea043' : '#d29922', fillOpacity: .9 })
          .bindTooltip(it.short).addTo(layerA);
      });
      mapA.fitBounds(L.latLngBounds(ll).pad(0.15));
      mapA.invalidateSize();
    } catch (e) { /* 지도는 보조 */ }
  }
  $('.mapbox').addEventListener('toggle', function () { if (app.lastCorridor) drawMapA(app.lastCorridor); });

  $('#pairPaste').addEventListener('click', function () {
    var tmp = document.createElement('input');
    pasteInto(ioFrom.input, function (t) { applyPair(t); });
    tmp = null;
  });
  function applyPair(t) {
    var pr = QC.splitPair(t);
    if (pr) { ioFrom.set(pr[0]); ioTo.set(pr[1]); flash('출발/도착을 나눠 넣었어요. 맞는지 확인하세요.'); }
    else { ioFrom.set(t); flash('한 곳만 찾았어요. 도착을 따로 넣어 주세요.'); }
  }
  app.applyPair = applyPair;

  $('#addLoad').addEventListener('click', function () {
    if (loads.length >= 3) { flash('짐은 최대 3건까지'); return; }
    var f = ioFrom.sel, t = ioTo.sel;
    if (!t) { flash('도착지를 골라 주세요'); return; }
    if (!f) {
      if (!gps && !loads.length) { flash('출발지를 골라 주세요 (위치가 꺼져 있음)'); return; }
      f = gps ? { id: 'gps', title: '현재 위치', label: '현재 위치', lat: gps.lat, lon: gps.lon } : loads[0].from;
      f = f.title ? slim(f) : f;
    } else f = slim(f);
    loads.push({ from: f, to: slim(t), at: Date.now() });
    LS.set('loads', loads);
    ioFrom.clear(); ioTo.clear();
    refreshAll();
    window.scrollTo(0, $('#kw').offsetTop - 70);
  });

  // ---------- 기능 B ----------
  var mapB = null, layerB = null;
  function renderFind() {
    var el = $('#findCard'), c = ioQ && ioQ.sel;
    if (!c) { el.innerHTML = ''; return; }
    var o = originPoint();
    var d = QC.km(o.p, c), dir = QC.dir8(QC.bearing(o.p, c));
    var h = '<div class="card find"><div class="big">' + esc(c.title) + '</div><div class="reg">(' + esc(c.region) + ') ' + esc(c.label) + '</div>' +
      '<div class="dist">' + dir + '쪽 ' + d.toFixed(1) + 'km <span class="est">직선 추정 · ' + esc(o.label) + '에서</span></div>';
    if (loads.length) {
      var t0 = performance.now();
      var j = eng.judge(o.p, loads.map(function (l) { return l.to; }), c, ioQ2.sel || null, settings);
      app.timings.judge = Math.round((performance.now() - t0) * 10) / 10;
      app.lastJudge = j;
      var label = { green: '합짐: 초록 추천', yellow: '합짐: 노랑 애매', red: '합짐: 비추천' }[j.grade];
      h += '<div class="verdict ' + j.grade + '">' + label + ' +' + j.extra.toFixed(1) + 'km' + (j.opposite ? ' (반대 방향)' : '') +
        '<small>직선 추정 ×' + settings.factor + ' · 순서: ' + esc(j.order.join(' → ')) + (ioQ2.sel ? '' : ' · 새 짐 도착 모름(출발만 계산)') + '</small></div>';
    } else h += '<div class="empty">짐이 없어서 합짐 판정은 생략. 합짐 목록 탭에서 짐을 넣으면 같이 보여 줍니다.</div>';
    h += '<div id="mapB" class="map"></div></div>';
    el.innerHTML = h;
    if (window.L) {
      try {
        if (mapB) { mapB.remove(); mapB = null; }
        mapB = L.map('mapB', { zoomControl: false });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap contributors' }).addTo(mapB);
        L.circleMarker([c.lat, c.lon], { radius: 9, color: '#f85149', fillOpacity: 1 }).addTo(mapB);
        L.circleMarker([o.p.lat, o.p.lon], { radius: 7, color: '#388bfd', fillOpacity: 1 }).addTo(mapB);
        mapB.fitBounds(L.latLngBounds([[c.lat, c.lon], [o.p.lat, o.p.lon]]).pad(0.3), { maxZoom: 13 });
      } catch (e) { /* 지도는 보조 */ }
    }
  }

  // ---------- 설정 ----------
  function renderSettings() {
    $('#setWidth').innerHTML = [3, 5, 8, 10].map(function (w) {
      return '<button class="btn' + (settings.width === w ? ' on' : '') + '" data-w="' + w + '">' + w + 'km</button>';
    }).join('');
    $('#setFactor').value = settings.factor;
    $('#setGreen').value = settings.green;
    $('#setYellow').value = settings.yellow;
    $('#setOpp').value = settings.oppositeDeg;
    $('#markers').innerHTML = settings.markers.map(function (m, k) {
      return '<button data-mk="' + k + '" title="누르면 삭제">' + esc(m) + ' ✕</button>';
    }).join('');
    renderDict();
  }
  function renderDict() {
    var keys = Object.keys(dict);
    $('#dictList').innerHTML = keys.length ? keys.map(function (k) {
      var e = eng && eng.byId(dict[k]);
      return '<div class="dict"><span><b>' + esc(k) + '</b> → ' + esc(e ? e.label : dict[k]) + '</span><button class="btn small" data-dk="' + esc(k) + '">삭제</button></div>';
    }).join('') : '<div class="empty">아직 없음. 후보 옆 "이걸로 기억"을 누르면 저장됩니다.</div>';
  }
  $('#setWidth').addEventListener('click', function (e) {
    var b = e.target.closest('[data-w]'); if (!b) return;
    settings.width = +b.dataset.w; saveSettings(); renderSettings(); renderCorridor();
  });
  [['#setFactor', 'factor'], ['#setGreen', 'green'], ['#setYellow', 'yellow'], ['#setOpp', 'oppositeDeg']].forEach(function (p) {
    $(p[0]).addEventListener('change', function () {
      var v = parseFloat(this.value);
      if (isFinite(v) && v > 0) { settings[p[1]] = v; saveSettings(); refreshAll(); }
    });
  });
  $('#markers').addEventListener('click', function (e) {
    var b = e.target.closest('[data-mk]'); if (!b) return;
    settings.markers.splice(+b.dataset.mk, 1); saveSettings(); renderSettings();
  });
  $('#markerAdd').addEventListener('click', function () {
    var v = $('#markerNew').value.trim();
    if (v && settings.markers.indexOf(v) < 0) { settings.markers.push(v); saveSettings(); renderSettings(); }
    $('#markerNew').value = '';
  });
  $('#markerReset').addEventListener('click', function () { settings.markers = QC.DEFAULT_MARKERS.slice(); saveSettings(); renderSettings(); });
  $('#dictList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-dk]'); if (!b) return;
    delete dict[b.dataset.dk]; LS.set('dict', dict); renderDict();
  });
  $('#clearAll').addEventListener('click', function () {
    if (!confirm('짐·사전·설정을 모두 지울까요?')) return;
    Object.keys(localStorage).forEach(function (k) { if (k.indexOf('qc.') === 0) localStorage.removeItem(k); });
    location.reload();
  });

  // ---------- 탭 ----------
  $$('.tab').forEach(function (b) {
    b.addEventListener('click', function () { showTab(b.dataset.tab); });
  });
  function showTab(t) {
    $$('.tab').forEach(function (x) { x.classList.toggle('on', x.dataset.tab === t); });
    $$('.panel').forEach(function (p) { p.classList.toggle('on', p.id === 'tab-' + t); });
    if (t === 'find') renderFind();
    if (t === 'set') renderSettings();
  }
  app.showTab = showTab;
  $('#gpsBtn').addEventListener('click', function () { setGps(gpsWatch == null); });

  function refreshAll() { renderLoads(); renderCorridor(); if (ioQ && ioQ.input.value) ioQ.run(); else renderFind(); }
  app.refreshAll = refreshAll;
  app.setLoads = function (l) { loads = l; LS.set('loads', loads); refreshAll(); };

  // ---------- 시작 ----------
  ioFrom = makeIO('from');
  ioTo = makeIO('to');
  ioQ = makeIO('q', function () { renderFind(); });
  // 찾기 탭: 결과 카드를 입력칸 바로 아래에, 다른 후보는 그 밑에
  $('#findCard').after($('.cands', ioQ.el));
  ioQ2 = makeIO('q2', function () { renderFind(); });
  app.io = { from: ioFrom, to: ioTo, q: ioQ, q2: ioQ2 };
  renderLoads();
  loadData().then(function () {
    $('#loading').classList.add('hide');
    app.ready = true;
    refreshAll();
  }).catch(function (e) {
    $('#loading').textContent = '자료를 못 불러왔습니다. 인터넷 연결 후 다시 열어 주세요. (' + e.message + ')';
  });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(function () { /* 없어도 동작 */ });
  }
})();
