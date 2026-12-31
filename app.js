'use strict';
/* Hanwha Vision Summit — 정상회담 산행·영수증 정리
 * 화면: GitHub Pages / 저장: 구글 Apps Script → 구글 시트 + 드라이브
 * window.API_URL 이 비어 있으면 체험 모드(이 기기 브라우저에만 저장)로 동작합니다. */

var $ = function (id) { return document.getElementById(id); };
var DEFAULT_SETTINGS = { club: '한화비전 등산동아리 정상회담', writer: '', approvers: '담당,총무,회장', categories: '식사,음료·간식,버스·교통,입장료,기타' };
var PAYMENTS = ['동아리카드', '법인카드', '현금', '계좌이체', '개인카드'];
var MAX_PHOTOS = 3;

var S = {
  month: ym(new Date()),
  data: { settings: Object.assign({}, DEFAULT_SETTINGS), members: [], trips: [], receipts: [] },
  page: 'home',
  items: [],          // 입력 중인 영수증
  pay: PAYMENTS[0],
  editTrip: null, editRec: null, tdPhotos: [], tdNew: []
};
var imgCache = {};

/* ---------------- 유틸 ---------------- */
function ym(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
function ymd(d) { return ym(d) + '-' + String(d.getDate()).padStart(2, '0'); }
function parseD(s) { var p = String(s).split('-'); return new Date(+p[0], p[1] - 1, +p[2]); }
function shiftMonth(m, k) { var p = m.split('-'); return ym(new Date(+p[0], p[1] - 1 + k, 1)); }
function fmtD(s) { if (!s) return ''; var d = parseD(s); return (d.getMonth() + 1) + '/' + d.getDate() + '(' + '일월화수목금토'[d.getDay()] + ')'; }
function won(n) { return (Number(n) || 0).toLocaleString('ko-KR'); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function list(s) { return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function daysUntil(s) { var t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((parseD(s) - t) / 86400000); }
function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove('on'); }, 2400); }
function busy(on, text) { $('busy').classList.toggle('hidden', !on); if (text) $('busyText').textContent = text; }
function settings() { return Object.assign({}, DEFAULT_SETTINGS, S.data.settings || {}); }
function memberNames() { return (S.data.members || []).map(function (m) { return m.name; }); }

// 사진 줄이기: 긴 변 1600px JPEG (휴대폰 사진 방향은 브라우저가 바로 세워 줌)
function shrink(file, max, q) {
  max = max || 1600; q = q || 0.78;
  return new Promise(function (res, rej) {
    var url = URL.createObjectURL(file), im = new Image();
    im.onload = function () {
      var k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
      var c = document.createElement('canvas');
      c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
      var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      x.drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', q));
    };
    im.onerror = function () { URL.revokeObjectURL(url); rej(new Error('사진을 읽을 수 없어요')); };
    im.src = url;
  });
}
var b64 = function (dataUrl) { return String(dataUrl).split(',')[1]; };

/* ---------------- 저장소: 서버(Apps Script) 또는 체험 모드 ---------------- */
var Server = {
  key: function () { return localStorage.getItem('summit-key') || ''; },
  get: function (params) {
    params.key = this.key(); params.t = Date.now();
    var q = Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
    return fetch(window.API_URL + '?' + q).then(function (r) { return r.json(); }).then(chk);
  },
  post: function (body) {
    if (!body.key) body.key = this.key();
    return fetch(window.API_URL, { method: 'POST', body: JSON.stringify(body) }).then(function (r) { return r.json(); }).then(chk);
  },
  data: function (month) { return this.get({ api: 'data', month: month }); },
  img: function (id) { return this.get({ api: 'img', id: id }).then(function (d) { return 'data:' + (d.mime || 'image/jpeg') + ';base64,' + d.data; }); },
  call: function (api, payload) { return this.post(Object.assign({ api: api, month: S.month }, payload)); }
};
function chk(d) { if (!d || d.error) throw new Error((d && d.error) || '응답이 없어요'); return d; }

// 체험 모드: IndexedDB 한 칸에 모두 저장
var Demo = (function () {
  var dbp;
  function db() {
    if (!dbp) dbp = new Promise(function (res, rej) {
      var r = indexedDB.open('summit-demo', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
      r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); };
    });
    return dbp;
  }
  function kv(mode, fn) { return db().then(function (d) { return new Promise(function (res, rej) { var t = d.transaction('kv', mode), s = t.objectStore('kv'), r = fn(s); t.oncomplete = function () { res(r && r.result); }; t.onerror = function () { rej(t.error); }; }); }); }
  function getK(k) { return kv('readonly', function (s) { return s.get(k); }); }
  function setK(k, v) { return kv('readwrite', function (s) { s.put(v, k); }); }
  function delK(k) { return kv('readwrite', function (s) { s.delete(k); }); }
  function all() { return getK('db').then(function (d) { return d || { settings: Object.assign({}, DEFAULT_SETTINGS), members: [], trips: [], receipts: [] }; }); }
  function view(d, month) {
    var trips = d.trips.filter(function (t) { return String(t.date).slice(0, 7) === month; });
    var ids = trips.map(function (t) { return t.id; });
    return { settings: d.settings, members: d.members, trips: trips, receipts: d.receipts.filter(function (r) { return ids.indexOf(r.tripId) >= 0; }), upcoming: d.trips.filter(function (t) { return t.status === '공지' && daysUntil(t.date) >= 0; }) };
  }
  function saveImg(dataUrl) { var id = 'demo-' + uid(); return setK('img:' + id, dataUrl).then(function () { return id; }); }
  return {
    data: function (month) { return all().then(function (d) { return view(d, month); }); },
    img: function (id) { return getK('img:' + id); },
    call: function (api, p) {
      return all().then(function (d) {
        var job = Promise.resolve();
        if (api === 'saveTrip') {
          var t = p.trip; if (!t.id) t.id = uid();
          var i = d.trips.findIndex(function (x) { return x.id === t.id; });
          if (i >= 0) d.trips[i] = Object.assign(d.trips[i], t); else d.trips.push(Object.assign({ photos: [], status: '공지' }, t));
          job = Promise.all((p.newPhotos || []).map(saveImg)).then(function (ids) {
            var tt = d.trips.find(function (x) { return x.id === t.id; });
            tt.photos = (tt.photos || []).concat(ids).slice(0, MAX_PHOTOS);
          });
        } else if (api === 'deleteTrip') {
          d.trips = d.trips.filter(function (x) { return x.id !== p.id; });
          d.receipts = d.receipts.filter(function (r) { return r.tripId !== p.id; });
        } else if (api === 'saveReceipts') {
          job = Promise.all(p.items.map(function (it) {
            return (it.image ? saveImg('data:image/jpeg;base64,' + it.image) : Promise.resolve('')).then(function (imgId) {
              var r = Object.assign({}, it); delete r.image; r.id = uid(); r.tripId = p.tripId; r.photoId = imgId; d.receipts.push(r);
            });
          }));
        } else if (api === 'updateReceipt') {
          var j = d.receipts.findIndex(function (x) { return x.id === p.receipt.id; }); if (j >= 0) Object.assign(d.receipts[j], p.receipt);
        } else if (api === 'deleteReceipt') {
          d.receipts = d.receipts.filter(function (x) { return x.id !== p.id; });
        } else if (api === 'saveSettings') {
          if (p.settings) d.settings = p.settings; if (p.members) d.members = p.members;
        } else if (api === 'joinTrip') {
          var jt = d.trips.find(function (x) { return x.id === p.id; });
          if (jt) { var jn = list(jt.members).filter(function (n) { return n !== p.name; }); if (!p.leave) jn.push(p.name); jt.members = jn.join(', '); }
        } else if (api === 'mailMonth') {
          return Promise.reject(new Error('체험 모드에서는 메일을 보낼 수 없어요'));
        } else if (api === 'ocr') {
          return Promise.reject(new Error('체험 모드에서는 글자 읽기가 안 돼요. 직접 입력해 주세요.'));
        }
        return job.then(function () { return setK('db', d); }).then(function () { return view(d, p.month || S.month); });
      });
    }
  };
})();

var API = { demo: function () { return !window.API_URL; } };
API.data = function (m) { return API.demo() ? Demo.data(m) : Server.data(m); };
API.call = function (a, p) { p = p || {}; p.month = p.month || S.month; return API.demo() ? Demo.call(a, p) : Server.call(a, p); };
API.img = function (id) {
  if (!id) return Promise.resolve('');
  if (imgCache[id]) return Promise.resolve(imgCache[id]);
  return (API.demo() ? Demo.img(id) : Server.img(id)).then(function (src) { imgCache[id] = src || ''; return imgCache[id]; }).catch(function () { return ''; });
};

/* ---------------- 불러오기 ---------------- */
function load() {
  $('monthLabel').textContent = S.month.replace('-', '년 ') + '월';
  busy(true, '불러오는 중…');
  return API.data(S.month).then(function (d) { apply(d); }).catch(function (e) {
    toast('불러오기 실패: ' + e.message);
  }).then(function () { busy(false); });
}
function apply(d) {
  if (!d) return;
  var live = function (t) { return t.status !== '취소'; }; // 취소된 산행은 화면·결재 문서에서 빼요
  S.data = { settings: Object.assign({}, DEFAULT_SETTINGS, d.settings || {}), members: d.members || [], trips: (d.trips || []).filter(live).sort(byDate), receipts: (d.receipts || []).slice().sort(byDate), upcoming: (d.upcoming || []).filter(live) };
  renderAll();
}
function byDate(a, b) { return String(a.date).localeCompare(String(b.date)); }
function renderAll() { renderHome(); renderNoticeList(); fillSelects(); renderReceiptItems(); if (S.page === 'report') renderReport(); if (S.page === 'settings') renderSettings(); }

/* ---------------- 산행 날씨 (Open-Meteo, 무료·키 없음) ---------------- */
// 이번 주(월~일)와 다음 주 산행만, 매주 수요일에 한 번 받은 예보를 이 기기에 저장해 두고 그 주 내내 보여 줘요
var MOUNTAINS = {
  '선자령': [37.6880, 128.7470], '북한산': [37.6587, 126.9779], '도봉산': [37.6990, 127.0153], '관악산': [37.4446, 126.9637],
  '인왕산': [37.5838, 126.9580], '청계산': [37.4241, 127.0565], '수락산': [37.6987, 127.0817], '불암산': [37.6577, 127.0974],
  '아차산': [37.5703, 127.1050], '소요산': [37.9446, 127.0800], '명성산': [38.1130, 127.3150], '운악산': [37.8786, 127.3320],
  '설악산': [38.1197, 128.4655], '대청봉': [38.1197, 128.4655], '오대산': [37.7948, 128.5434], '태백산': [37.0960, 128.9150],
  '계방산': [37.7286, 128.4650], '소백산': [36.9570, 128.4850], '치악산': [37.3650, 128.0560], '덕유산': [35.8600, 127.7460],
  '지리산': [35.3370, 127.7310], '천왕봉': [35.3370, 127.7310], '한라산': [33.3617, 126.5292], '속리산': [36.5430, 127.8710],
  '월악산': [36.8890, 128.1060], '계룡산': [36.3450, 127.2050], '내장산': [35.4870, 126.8920], '무등산': [35.1340, 126.9890],
  '가야산': [35.8230, 128.1170], '팔공산': [36.0170, 128.6950], '민주지산': [36.0490, 127.8550], '대둔산': [36.1220, 127.3210],
  '마니산': [37.6160, 126.4300], '감악산': [37.9420, 126.9690], '용문산': [37.5480, 127.4740], '유명산': [37.5910, 127.4930],
  '축령산': [37.7480, 127.3330], '광교산': [37.3400, 127.0220], '수리산': [37.3550, 126.9190], '검단산': [37.5070, 127.2180],
  '예봉산': [37.5600, 127.2360], '사패산': [37.7260, 127.0090], '함백산': [37.1590, 128.9170], '발왕산': [37.6420, 128.6800],
  '영남알프스': [35.6205, 129.0032], '가지산': [35.6205, 129.0032], '신불산': [35.5440, 129.0450], '팔영산': [34.6161, 127.4357], '남한산성': [37.4780, 127.1830]
};
var Weather = {
  // 가장 최근 수요일 (오늘이 수요일이면 오늘)
  wed: function () { var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 4) % 7)); return ymd(d); },
  // 다음 주 일요일까지 (오늘부터)
  inRange: function (date) {
    var d = new Date(); d.setHours(0, 0, 0, 0); var dow = (d.getDay() + 6) % 7; // 월=0
    var end = new Date(d); end.setDate(d.getDate() - dow + 13);
    var t = new Date(date + 'T00:00:00'); return t >= d && t <= end;
  },
  place: function (name) {
    name = String(name || '').trim();
    var k = Object.keys(MOUNTAINS).find(function (m) { return name.indexOf(m) >= 0; });
    if (k) return Promise.resolve(MOUNTAINS[k]);
    var key = 'summit-geo:' + name, c = localStorage.getItem(key);
    if (c) return Promise.resolve(c === 'x' ? null : JSON.parse(c));
    var q = name.split(/[\s(·,]/)[0];
    return fetch('https://geocoding-api.open-meteo.com/v1/search?count=5&language=ko&countryCode=KR&name=' + encodeURIComponent(q))
      .then(function (r) { return r.json(); }).then(function (j) {
        var g = (j.results || [])[0]; var v = g ? [g.latitude, g.longitude] : null;
        localStorage.setItem(key, v ? JSON.stringify(v) : 'x'); return v;
      }).catch(function () { return null; });
  },
  get: function (t) {
    var wed = Weather.wed(), key = 'summit-wx:' + wed + ':' + t.mountain + ':' + t.date, c = localStorage.getItem(key);
    if (c) return Promise.resolve(c === 'x' ? null : JSON.parse(c));
    return Weather.place(t.mountain).then(function (ll) { return ll || (t.course ? Weather.place(t.course) : null); }).then(function (ll) {
      if (!ll) return null;
      var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + ll[0] + '&longitude=' + ll[1] +
        '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max' +
        '&wind_speed_unit=ms&timezone=Asia%2FSeoul&forecast_days=16';
      return fetch(url).then(function (r) { return r.json(); }).then(function (j) {
        var dd = j.daily || {}, i = (dd.time || []).indexOf(t.date);
        if (i < 0) return null; // 예보가 아직 없는 날짜
        var code = dd.weather_code[i];
        var w = { icon: Weather.icon(code), tmax: Math.round(dd.temperature_2m_max[i]), tmin: Math.round(dd.temperature_2m_min[i]),
          pop: dd.precipitation_probability_max[i] == null ? 0 : dd.precipitation_probability_max[i],
          rain: Math.round((dd.precipitation_sum[i] || 0) * 10) / 10, wind: Math.round(dd.wind_speed_10m_max[i] || 0) };
        Weather.clean(); localStorage.setItem(key, JSON.stringify(w)); return w;
      });
    }).catch(function () { return null; });
  },
  icon: function (c) { return c === 0 ? '☀️' : c <= 2 ? '🌤' : c === 3 ? '☁️' : c <= 48 ? '🌫' : (c >= 71 && c <= 77) || c === 85 || c === 86 ? '❄️' : c >= 95 ? '⛈' : c >= 51 ? '🌧' : '🌤'; },
  // 지난주 예보는 지워요
  clean: function () { var wed = Weather.wed(); Object.keys(localStorage).forEach(function (k) { if (k.indexOf('summit-wx:') === 0 && k.indexOf('summit-wx:' + wed) !== 0) localStorage.removeItem(k); }); }
};

/* ---------------- 홈 ---------------- */
function renderHome() {
  var trips = S.data.trips, recs = S.data.receipts;
  var total = recs.reduce(function (s, r) { return s + (+r.amount || 0); }, 0);
  var noImg = recs.filter(function (r) { return !r.photoId; }).length;
  $('heroSub').textContent = settings().club;
  $('stats').innerHTML =
    '<div class="stat"><div class="v">' + trips.length + '회</div><div class="l">산행</div></div>' +
    '<div class="stat"><div class="v">' + recs.length + '건</div><div class="l">영수증' + (noImg ? ' · 사진없음 ' + noImg : '') + '</div></div>' +
    '<div class="stat"><div class="v">' + won(total) + '</div><div class="l">지출 합계(원)</div></div>';

  // 3일 전 공지 알림
  var up = (S.data.upcoming || []).concat(trips.filter(function (t) { return t.status === '공지'; }))
    .filter(function (t, i, a) { return daysUntil(t.date) >= 0 && a.findIndex(function (x) { return x.id === t.id; }) === i; }).sort(byDate);
  // 대시보드: 3일 전 공지가 올라온 산행을 글자 목록으로
  var al;
  if (up.length) {
    al = '<div class="board"><div class="board-t">📢 다가오는 산행</div>' + up.map(function (n) {
      var dd = daysUntil(n.date);
      return '<div class="board-r" data-trip="' + esc(n.id) + '"><span class="dd' + (dd <= 3 ? ' soon' : '') + '">' + (dd === 0 ? 'D-DAY' : 'D-' + dd) + '</span>' +
        '<span class="bt"><span>' + kindTag(n) + '산악대장 <b>' + esc(n.leader || '미정') + '</b> · <b>' + esc(n.mountain) + '</b> 산행 예정</span>' +
        '<small>' + esc(fmtD(n.date)) + ' ' + esc(n.meetTime || '') + ' · ' + esc(n.meetPlace || '집결지 미정') + '</small>' +
        (Weather.inRange(n.date) ? '<small class="wx" data-wx="' + esc(n.id) + '">🌤 날씨 불러오는 중…</small>' : '') + joinBox(n) + '</span>' +
        '<button class="bcancel" data-cancel="' + esc(n.id) + '" title="일정 취소">취소</button></div>';
    }).join('') + (up.some(function (n) { return Weather.inRange(n.date); }) ? '<div class="wx-note">날씨: 이번 주·다음 주 산행만 · 수요일마다 새 예보로 바뀌어요 · Open-Meteo</div>' : '') + '</div>';
  } else {
    al = '<div class="alert">📢 아직 다음 산행 공지가 없어요. 산행 <b>3일 전</b>까지 <a href="#" data-go="notice">공지</a>를 올려 주세요.</div>';
  }
  $('noticeAlert').innerHTML = al;
  bindJoin($('noticeAlert'));
  $('noticeAlert').querySelectorAll('[data-cancel]').forEach(function (b) {
    b.addEventListener('click', function () { var id = b.getAttribute('data-cancel'); cancelTrip(S.data.upcoming.concat(S.data.trips).find(function (t) { return t.id === id; })); });
  });
  up.filter(function (n) { return Weather.inRange(n.date); }).forEach(function (n) {
    Weather.get(n).then(function (w) {
      var el = document.querySelector('[data-wx="' + n.id + '"]'); if (!el) return;
      if (!w) { el.remove(); return; }
      el.textContent = w.icon + ' ' + w.tmin + '~' + w.tmax + '°C · ☔ ' + w.pop + '%' + (w.rain > 0 ? ' ' + w.rain + 'mm' : '') + ' · 💨 ' + w.wind + 'm/s';
    });
  });

  var box = $('tripList');
  if (!trips.length) { box.innerHTML = '<div class="card empty">이번 달 산행이 아직 없어요.<br>공지 탭에서 산행을 먼저 등록해 주세요.</div>'; return; }
  box.innerHTML = trips.map(function (t) {
    var rs = recs.filter(function (r) { return r.tripId === t.id; });
    var sub = rs.reduce(function (s, r) { return s + (+r.amount || 0); }, 0);
    var dd = daysUntil(t.date);
    var badge = t.status === '완료' ? '<span class="badge done">완료</span>' : (dd >= 0 ? '<span class="badge dday">' + (dd === 0 ? 'D-DAY' : 'D-' + dd) + '</span>' : '<span class="badge notice">마무리 필요</span>');
    return '<div class="card" data-trip="' + esc(t.id) + '">' +
      '<div class="trip-head"><div><h3>' + esc(fmtD(t.date)) + ' ' + esc(t.mountain) + ' ' + kindTag(t) + badge + '</h3>' +
      '<div class="trip-meta">산악대장 ' + esc(t.leader || '-') + ' · ' + (t.headcount ? esc(t.headcount) + '명' : '인원 미정') + (t.course ? '<br>' + esc(t.course) : '') + '</div>' + joinBox(t) + '</div>' +
      '<div class="amt">' + won(sub) + '원</div></div>' +
      (rs.length ? '<div class="rlist">' + rs.map(function (r) {
        return '<div class="ritem" data-rec="' + esc(r.id) + '"><div class="thumb-ph" data-img="' + esc(r.photoId || '') + '"></div><div class="rt"><div>' + esc(r.vendor || r.category) + ' <small>' + esc(r.category) + '</small></div><small>' + esc(fmtD(r.date)) + ' · ' + (r.usage === '개인' ? '혼자' : esc(r.people || '?') + '명') + ' · ' + esc(r.payer || '') + ' · ' + esc(r.payment || '') + '</small></div><div class="amt">' + won(r.amount) + '</div>' + (r.photoId ? '' : '<span class="badge warn">사진없음</span>') + '<button class="rdel" data-recdel="' + esc(r.id) + '" title="영수증 삭제">🗑</button></div>';
      }).join('') + '</div>' : '') +
      ((t.photos || []).length ? '<div class="thumbs">' + t.photos.map(function (p) { return '<div class="thumb-ph" data-img="' + esc(p) + '"></div>'; }).join('') + '</div>' : '') +
      '<div class="trip-actions"><button data-act="addRec">📸 영수증 넣기</button><button data-act="finish">✅ 산행 마무리</button><button data-act="editNotice">✏️ 공지 수정</button>' +
      (t.status === '완료' ? '<button data-act="undone">↩️ 완료 취소</button>' : '') +
      '<button data-act="cancel">🚫 일정 취소</button>' +
      (t.youtube ? '<button data-act="yt">▶ 영상 보기</button>' : '') + '</div></div>';
  }).join('');
  hydrateThumbs(box);
  bindJoin(box);
}
/* ---------- 참가 신청: 누구나 이름을 넣고 뺄 수 있어요 (비밀번호 없음) ---------- */
function joinBox(t) {
  var ns = list(t.members);
  return '<div class="join"><span class="jl">🙋 참가 ' + ns.length + '명</span>' +
    ns.map(function (n) { return '<span class="jn">' + esc(n) + '<button data-jout="' + esc(t.id) + '" data-n="' + esc(n) + '" title="빼기">×</button></span>'; }).join('') +
    '<button class="jadd" data-jin="' + esc(t.id) + '">＋ 참가</button></div>';
}
function findTrip(id) { return S.data.trips.concat(S.data.upcoming || []).find(function (t) { return t.id === id; }); }
function bindJoin(root) {
  root.querySelectorAll('[data-jin],[data-jout]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      var add = b.hasAttribute('data-jin'), t = findTrip(b.getAttribute(add ? 'data-jin' : 'data-jout')); if (!t) return;
      var name;
      if (add) {
        name = prompt(fmtD(t.date) + ' ' + t.mountain + ' 산행에 참가할 분 이름을 넣어 주세요', localStorage.getItem('summit-me') || '');
        if (!name || !name.trim()) return; name = name.trim().slice(0, 20);
        if (list(t.members).indexOf(name) >= 0) return toast(name + ' 님은 이미 참가 명단에 있어요');
        localStorage.setItem('summit-me', name);
      } else {
        name = b.getAttribute('data-n');
        if (!confirm(name + ' 님을 ' + t.mountain + ' 참가 명단에서 뺄까요?')) return;
      }
      joinTrip(t, name, !add);
    });
  });
}
function joinTrip(t, name, leave) {
  busy(true, leave ? '명단에서 빼는 중…' : '참가 신청 중…');
  var done = function (d) { apply(d); toast(leave ? name + ' 님을 명단에서 뺐어요' : name + ' 님 참가 신청했어요'); };
  API.call('joinTrip', { id: t.id, name: name, leave: !!leave }).then(done).catch(function (e) {
    if (!/알 수 없는 요청/.test(e.message)) throw e;
    // 서버를 새로 배포하기 전: 최신 명단을 받아 와서 고친 뒤 저장
    return Server.data(t.date.slice(0, 7)).then(function (d) {
      var cur = d.trips.find(function (x) { return x.id === t.id; }) || t, ns = list(cur.members).filter(function (n) { return n !== name; });
      if (!leave) ns.push(name);
      return API.call('saveTrip', { trip: { id: t.id, members: ns.join(', ') } });
    }).then(done);
  }).catch(function (e) { toast('저장 실패: ' + e.message); }).then(function () { busy(false); });
}
function hydrateThumbs(root) {
  root.querySelectorAll('.thumb-ph[data-img]').forEach(function (el) {
    var id = el.getAttribute('data-img'); if (!id) return;
    API.img(id).then(function (src) {
      if (!src) return;
      var im = new Image(); im.src = src; im.alt = ''; im.className = el.className; im.setAttribute('data-full', '1');
      im.addEventListener('click', function (e) { e.stopPropagation(); openViewer(src); });
      el.replaceWith(im);
    });
  });
}
$('tripList').addEventListener('click', function (e) {
  var card = e.target.closest('[data-trip]'); if (!card) return;
  var t = S.data.trips.find(function (x) { return x.id === card.getAttribute('data-trip'); }); if (!t) return;
  var rdel = e.target.closest('[data-recdel]');
  if (rdel) return deleteRec(S.data.receipts.find(function (r) { return r.id === rdel.getAttribute('data-recdel'); }));
  var rec = e.target.closest('[data-rec]');
  if (rec) return openRec(S.data.receipts.find(function (r) { return r.id === rec.getAttribute('data-rec'); }));
  var act = e.target.getAttribute('data-act');
  if (act === 'addRec') { go('add'); $('r-trip').value = t.id; }
  else if (act === 'finish') openTrip(t);
  else if (act === 'editNotice') { go('notice'); fillNotice(t); }
  else if (act === 'yt') window.open(t.youtube, '_blank', 'noopener');
  else if (act === 'cancel') cancelTrip(t);
  else if (act === 'undone') {
    // 완료된 산행을 다시 '진행 전'(공지)으로 돌려요. 사진·참가자·영수증은 그대로 남아요
    if (!confirm(fmtD(t.date) + ' ' + t.mountain + ' 산행을 완료 전으로 돌릴까요?\n사진·참가자·영수증은 그대로 남아요.')) return;
    busy(true, '바꾸는 중…');
    API.call('saveTrip', { trip: { id: t.id, status: '공지' }, newPhotos: [], newPhotosB64: [], month: t.date.slice(0, 7) })
      .then(function (d) { apply(d); toast('완료를 취소했어요'); }).catch(function (e) { toast('바꾸기 실패: ' + e.message); }).then(function () { busy(false); });
  }
});
document.addEventListener('click', function (e) { var g = e.target.closest('[data-go]'); if (g) { e.preventDefault(); go(g.getAttribute('data-go')); } });

/* ---------------- 공지 ---------------- */
function nextSaturdays() {
  var out = [], d = new Date(); d.setHours(0, 0, 0, 0);
  for (var i = 0; i < 21 && out.length < 3; i++) { var x = new Date(d.getTime() + i * 86400000); if (x.getDay() === 6 || x.getDay() === 0) out.push(x); }
  return out;
}
function renderNoticeDates() {
  $('n-dates').innerHTML = nextSaturdays().map(function (d) { var s = ymd(d); return '<button class="chip" data-d="' + s + '">' + fmtD(s) + '</button>'; }).join('');
}
$('n-dates').addEventListener('click', function (e) { var d = e.target.getAttribute('data-d'); if (d) { $('n-date').value = d; autoDeadline(); } });
$('n-date').addEventListener('change', autoDeadline);
function autoDeadline() { if (!$('n-date').value) return; var d = parseD($('n-date').value); d.setDate(d.getDate() - 1); $('n-deadline').value = ymd(d); }
function fillNotice(t) {
  $('n-id').value = t ? t.id : '';
  $('n-date').value = t ? t.date : ''; $('n-mountain').value = t ? t.mountain || '' : ''; $('n-course').value = t ? t.course || '' : '';
  $('n-time').value = t ? t.meetTime || '09:00' : '09:00'; $('n-place').value = t ? t.meetPlace || '' : '';
  setName('n-leader', t ? t.leader : ''); $('n-prep').value = t ? t.prep || '' : ''; $('n-fee').value = t ? t.fee || '' : '';
  $('n-deadline').value = t ? t.deadline || '' : ''; $('n-memo').value = t ? t.memo || '' : '';
  $('n-regular').checked = !!(t && t.kind === '정기');
  $('n-save').textContent = t ? '공지 수정 저장' : '공지 저장하기';
  $('n-cancel').classList.toggle('hidden', !t);
  if (t) showPreview(t); else $('n-preview-card').classList.add('hidden');
  window.scrollTo(0, 0);
}
// 정기/번개 표기 (예전 기록은 구분이 비어 있어 표시하지 않아요)
function kindTag(t) { return t.kind === '정기' ? '<span class="kind reg">정기</span>' : t.kind === '번개' ? '<span class="kind bolt">⚡번개</span>' : ''; }
function noticeText(t) {
  var s = settings();
  var L = ['⛰️ [' + (s.club || '정상회담') + '] 산행 공지', '',
    (t.kind ? '🏷️ 구분: ' + t.kind + '산행' : null),
    '📅 일시: ' + fmtD(t.date) + ' ' + (t.meetTime || ''),
    '📍 집결: ' + (t.meetPlace || '-'),
    '🏔️ 산/코스: ' + t.mountain + (t.course ? ' (' + t.course + ')' : ''),
    '🧗 산악대장: ' + (t.leader || '-')];
  if (t.prep) L.push('🎒 준비물: ' + t.prep);
  if (t.fee) L.push('💰 회비: ' + t.fee);
  if (t.deadline) L.push('⏰ 신청 마감: ' + fmtD(t.deadline) + '까지 댓글로 참가 표시 부탁드려요');
  if (t.memo) L.push('📝 ' + t.memo);
  L = L.filter(function (x) { return x !== null; });
  L.push('', 'Meet at the Summit! 🙌', '▶ 지난 산행 영상: youtube.com/@summitmeeting');
  return L.join('\n');
}
function showPreview(t) { $('n-preview').textContent = noticeText(t); $('n-preview-card').classList.remove('hidden'); }
$('n-save').addEventListener('click', function () {
  var t = { id: $('n-id').value || '', date: $('n-date').value, mountain: $('n-mountain').value.trim(), course: $('n-course').value.trim(),
    meetTime: $('n-time').value, meetPlace: $('n-place').value.trim(), leader: getName('n-leader'), prep: $('n-prep').value.trim(),
    fee: $('n-fee').value.trim(), deadline: $('n-deadline').value, memo: $('n-memo').value.trim(),
    kind: $('n-regular').checked ? '정기' : '번개' };
  if (!t.date) return toast('산행 날짜를 넣어 주세요');
  if (!t.mountain) return toast('산 이름을 넣어 주세요');
  if (!t.leader) return toast('산악대장을 골라 주세요');
  var old = S.data.trips.find(function (x) { return x.id === t.id; });
  if (!old) t.status = '공지';
  // 정기산행으로 바꾸거나 정기산행을 풀 때만 총무 비밀번호(두 분만 알아요)를 물어요
  var extra = {};
  if (t.kind !== ((old && old.kind) || '번개') && (t.kind === '정기' || (old && old.kind === '정기'))) {
    var k = Server.key() || prompt('정기산행은 정기산행 비밀번호를 아는 분만 체크할 수 있어요.\n비밀번호를 넣어 주세요');
    if (!k) return toast('비밀번호가 없으면 번개산행으로만 저장할 수 있어요');
    extra.key = k.trim();
  }
  busy(true, '공지 저장 중…');
  var month = t.date.slice(0, 7);
  API.call('saveTrip', Object.assign({ trip: t, month: month }, extra)).then(function (d) {
    if (month !== S.month) { S.month = month; return load().then(function () { return d; }); }
    apply(d); return d;
  }).then(function () {
    var saved = S.data.trips.find(function (x) { return x.date === t.date && x.mountain === t.mountain; }) || t;
    if (extra.key && !Server.key()) localStorage.setItem('summit-key', extra.key);
    fillNotice(null); showPreview(saved);
    if (t.kind === '정기' && saved.kind !== '정기') toast('저장했지만 정기 표시는 서버 코드를 새로 배포한 뒤부터 돼요');
    else toast('공지를 저장했어요. 아래 문구를 단톡방에 올려 주세요');
    $('n-preview-card').scrollIntoView({ behavior: 'smooth' });
  }).catch(function (e) {
    if (/정기산행 비밀번호/.test(e.message) && Server.key() === extra.key) localStorage.removeItem('summit-key');
    toast('저장 실패: ' + e.message);
  }).then(function () { busy(false); });
});
$('n-cancel').addEventListener('click', function () { fillNotice(null); });
$('n-copy').addEventListener('click', function () {
  var txt = $('n-preview').textContent;
  (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { toast('복사했어요. 단톡방에 붙여 넣어 주세요'); }, function () {
    var r = document.createRange(); r.selectNodeContents($('n-preview')); var sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); toast('문구를 길게 눌러 복사해 주세요');
  });
});
$('n-share').addEventListener('click', function () {
  var txt = $('n-preview').textContent;
  if (navigator.share) navigator.share({ text: txt }).catch(function () {}); else $('n-copy').click();
});
function renderNoticeList() {
  var ts = S.data.trips;
  $('n-list').innerHTML = ts.length ? ts.map(function (t) {
    return '<div class="nrow" data-id="' + esc(t.id) + '"><span>' + esc(fmtD(t.date)) + ' ' + esc(t.mountain) + ' ' + kindTag(t) + '<span class="mut">· ' + esc(t.leader || '') + '</span></span>' +
      (t.status === '완료' ? '<span class="badge done">완료</span>' : '<span class="badge notice">공지</span>') + '</div>';
  }).join('') : '<div class="empty">이번 달 공지가 없어요</div>';
}
$('n-list').addEventListener('click', function (e) { var r = e.target.closest('[data-id]'); if (r) fillNotice(S.data.trips.find(function (t) { return t.id === r.getAttribute('data-id'); })); });

/* ---------------- 이름 고르기 (지구한바퀴 방식) ---------------- */
function nameOptions(cur) {
  var names = memberNames(); if (cur && names.indexOf(cur) < 0) names.push(cur);
  return '<option value="">이름 선택</option>' + names.map(function (n) { return '<option' + (n === cur ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '<option value="__new">+ 새 이름 입력</option>';
}
function setName(id, cur) { var sel = $(id); sel.innerHTML = nameOptions(cur); var nw = $(id + '-new'); if (nw) { nw.classList.add('hidden'); nw.value = ''; } }
function getName(id) { var v = $(id).value; if (v === '__new') return ($(id + '-new').value || '').trim(); return v; }
document.querySelectorAll('.name-select').forEach(function (sel) {
  sel.addEventListener('change', function () { var nw = $(sel.id + '-new'); if (nw) { nw.classList.toggle('hidden', sel.value !== '__new'); if (sel.value === '__new') nw.focus(); } });
});
function fillSelects() {
  var keepL = getName('n-leader'), keepP = getName('r-payer') || localStorage.getItem('summit-payer') || '';
  setName('n-leader', keepL); setName('r-payer', keepP);
  var cur = $('r-trip').value;
  var trips = S.data.trips.slice();
  (S.data.upcoming || []).forEach(function (u) { if (!trips.find(function (t) { return t.id === u.id; })) trips.push(u); });
  $('r-trip').innerHTML = trips.sort(byDate).map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(fmtD(t.date) + ' ' + t.mountain) + '</option>'; }).join('') +
    '<option value="__new">➕ 공지 안 한 산행 직접 입력</option>';
  if (cur && (cur === '__new' || trips.find(function (t) { return t.id === cur; }))) $('r-trip').value = cur;
  else { var past = trips.filter(function (t) { return daysUntil(t.date) <= 0; }); $('r-trip').value = past.length ? past[past.length - 1].id : '__new'; }
  var keepNL = getName('nt-leader'); setName('nt-leader', keepNL);
  newTripToggle();
  $('r-pay').innerHTML = PAYMENTS.map(function (p) { return '<button class="chip' + (p === S.pay ? ' on' : '') + '" data-p="' + p + '">' + p + '</button>'; }).join('');
  renderNoticeDates();
}
$('r-pay').addEventListener('click', function (e) { var p = e.target.getAttribute('data-p'); if (p) { S.pay = p; fillSelects(); } });

/* ---------------- 영수증 입력 ---------------- */
$('r-pick').addEventListener('click', function () { $('r-file').click(); });
$('r-file').addEventListener('change', function () { addFiles(this.files); this.value = ''; });
$('r-manual').addEventListener('click', function () { S.items.push(newItem(null)); renderReceiptItems(); });
function newItem(src) {
  var t = S.data.trips.find(function (x) { return x.id === $('r-trip').value; });
  var nw = $('r-trip').value === '__new';
  if (nw) t = { date: $('nt-date').value || ymd(new Date()), headcount: $('nt-count').value };
  return { id: uid(), src: src, date: t ? t.date : ymd(new Date()), category: list(settings().categories)[0] || '식사', vendor: '', desc: '', amount: '', usage: '단체', people: t && t.headcount ? t.headcount : '', ok: false, state: src ? 'reading' : 'manual' };
}
function addFiles(files) {
  Array.prototype.forEach.call(files, function (f) {
    shrink(f).then(function (src) {
      var it = newItem(src); S.items.push(it); renderReceiptItems();
      if (API.demo()) { it.state = 'manual'; renderReceiptItems(); return; }
      API.call('ocr', { image: b64(src), categories: list(settings().categories) }).then(function (d) {
        var a = d.ai, cats = list(settings().categories);
        if (a && a.amount) {
          it.amount = a.amount; if (a.date) it.date = a.date; if (a.vendor) it.vendor = a.vendor;
          if (a.items && !it.desc) it.desc = a.items;
          if (cats.indexOf(a.category) >= 0) it.category = a.category; else { var g0 = guessCategory((a.text || '') + ' ' + (a.items || ''), a.vendor); if (g0) it.category = g0; }
          if (a.people > 1 && !it.people) it.people = a.people;
          it.state = 'read'; it.by = 'ai'; return;
        }
        var p = parseReceipt(d.text || '');
        if (p.amount) it.amount = p.amount; if (p.date) it.date = p.date; if (p.vendor) it.vendor = p.vendor;
        var g = guessCategory(d.text || '', p.vendor); if (g) it.category = g;
        it.state = p.amount ? 'read' : 'unread';
      }).catch(function () { it.state = 'unread'; }).then(renderReceiptItems);
    }).catch(function (e) { toast(e.message); });
  });
}
// 영수증 글자에서 금액·날짜·상호 찾기
function parseReceipt(text) {
  var lines = String(text).split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
  // 121,000 / 121.000(점으로 찍힌 쉼표) / 121000 모두 금액으로 읽기
  var num = function (s) { var m = String(s).replace(/\s/g, '').match(/(\d{1,3}([,.]\d{3})+(?!\d)|\d{3,8})(원)?/g); return m ? m.map(function (x) { return +x.replace(/[,.원]/g, ''); }) : []; };
  // 먼저 합계·받을금액, 그다음 결제·승인금액 순서로 찾고, 글자 옆 또는 아래 두 줄 안의 숫자를 봐요
  var amount = 0, keyGroups = [/(합\s*계|총\s*액|총\s*금\s*액|받을\s*금액|청구\s*금액|TOTAL)/i, /(결\s*제\s*금\s*액|승인\s*금액|판매\s*금액)/];
  keyGroups.forEach(function (keys) {
    for (var i = 0; i < lines.length && !amount; i++) {
      if (keys.test(lines[i]) && !/(과세|부가|면세|공급)/.test(lines[i])) {
        var ns = num(lines[i].replace(keys, ' ')), k2 = 1;
        while (!ns.length && k2 <= 2) { if (/[가-힣]{2,}/.test(lines[i + k2] || '') && !num(lines[i + k2]).length) { k2++; continue; } ns = num(lines[i + k2] || ''); k2++; }
        ns = ns.filter(function (n) { return n >= 100 && n < 10000000; });
        if (ns.length) amount = Math.max.apply(null, ns);
      }
    }
  });
  if (!amount) {
    var all = []; lines.forEach(function (l) { if (!/(전화|TEL|사업자|번호|카드|승인번호|\d{2,4}-\d{2,4}-\d{4})/i.test(l)) all = all.concat(num(l).filter(function (n) { return n >= 100 && n < 5000000 && n % 10 === 0; })); });
    if (all.length) amount = Math.max.apply(null, all);
  }
  var date = '', re = /(20\d{2}|\d{2})\s*[.\-\/년]\s*(\d{1,2})\s*[.\-\/월]\s*(\d{1,2})(?!\d)/g, dm;
  while (!date && (dm = re.exec(String(text)))) { var y = +dm[1]; if (y < 100) y += 2000; var mo = +dm[2], dd = +dm[3]; if (y >= 2020 && y <= 2099 && mo >= 1 && mo <= 12 && dd >= 1 && dd <= 31) date = y + '-' + String(mo).padStart(2, '0') + '-' + String(dd).padStart(2, '0'); }
  var vendor = '';
  for (var k = 0; k < lines.length; k++) {
    var m = lines[k].match(/(상\s*호|가맹점명?|매장명)\s*[\]】)]?\s*[:：]?\s*(.+)/);
    if (m && m[2].trim().length > 1) { vendor = m[2].trim(); break; }
  }
  if (!vendor) vendor = (lines.find(function (l) { return /[가-힣A-Za-z]{2,}/.test(l) && !/(영수증|receipt|고객|매출|카드|전표|사업자|주소|전화)/i.test(l); }) || '');
  return { amount: amount, date: date, vendor: vendor.slice(0, 30) };
}
// 영수증 글자로 항목 짐작: 버스·교통 / 음료·간식 / 식사 / 입장료
function guessCategory(text, vendor) {
  var cats = list(settings().categories), t = String(text) + ' ' + String(vendor || '');
  var pick = function (re) { return cats.find(function (c) { return re.test(c); }); };
  // 낱말이 가장 많이 나온 쪽으로 골라요 (가게 이름은 두 배로 쳐요)
  var rules = [
    [/(버스|고속|시외|택시|티머니|교통|코레일|KTX|SRT|주차|톨게이트|하이패스|주유)/gi, /교통|버스/],
    [/(커피|카페|CAFE|COFFEE|스타벅스|이디야|메가|투썸|빽다방|아메리카노|라떼|편의점|GS25|CU|세븐일레븐|이마트24|생수)/gi, /음료|간식/],
    [/(입장|관람|매표|입산|케이블카)/g, /입장/],
    [/(식당|국수|칼국수|고기|갈비|한식|분식|김밥|찌개|국밥|치킨|중국|짜장|횟집|정식|백반|식사|면옥|냉면|두부|보쌈|족발|막국수|파전|전\b|비빔밥|제육|묵|공기밥|정식|탕|산채)/g, /식/]
  ];
  var best = '', bestN = 0;
  rules.forEach(function (r) {
    var n = (t.match(r[0]) || []).length + (String(vendor || '').match(r[0]) || []).length;
    if (n > bestN) { bestN = n; best = pick(r[1]) || best; }
  });
  return best;
}
function perText(it) {
  var a = +it.amount || 0, n = it.usage === '개인' ? 1 : (+it.people || 0);
  if (!a) return '';
  return it.usage === '개인' ? '혼자 사용 · ' + won(a) + '원' : (n ? n + '명 · 1인당 약 ' + won(Math.round(a / n)) + '원' : '몇 명이 썼는지 넣어 주세요');
}
function renderReceiptItems() {
  var cats = list(settings().categories);
  var box = $('r-items');
  box.innerHTML = S.items.map(function (it) {
    var st = { reading: '🔎 영수증 읽는 중…', read: it.by === 'ai' ? '🤖 AI가 읽었어요. 확인해 주세요' : '✅ 읽었어요. 확인해 주세요', unread: '✏️ 금액을 못 읽었어요. 직접 넣어 주세요', manual: '✏️ 직접 입력' }[it.state] || '';
    return '<div class="ocr-item" data-id="' + it.id + '">' +
      (it.src ? '<img class="thumb" src="' + it.src + '" alt="" style="width:68px;height:68px;object-fit:cover;border-radius:10px">' : '<div class="thumb-ph" style="display:flex;align-items:center;justify-content:center;font-size:12px;color:#999">사진 없음</div>') +
      '<div class="f"><div class="st">' + st + '</div>' +
      '<div class="full amt-box"><span>총 금액</span><input data-k="amount" type="number" inputmode="numeric" placeholder="금액" value="' + esc(it.amount) + '"><span>원</span></div>' +
      '<label class="full ok-ck"><input type="checkbox" data-ok="1"' + (it.ok ? ' checked' : '') + '> 영수증과 금액이 맞아요</label>' +
      '<input data-k="date" type="date" value="' + esc(it.date) + '">' +
      '<input data-k="vendor" class="full" placeholder="사용처 (예: OO식당)" value="' + esc(it.vendor) + '">' +
      '<input data-k="desc" class="full" placeholder="내용 (예: 점심 12인)" value="' + esc(it.desc) + '">' +
      '<div class="chips">' + cats.map(function (c) { return '<button class="chip' + (c === it.category ? ' on' : '') + '" data-cat="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div>' +
      '<div class="full use-row"><div class="chips">' + ['단체', '개인'].map(function (u) { return '<button class="chip' + (u === it.usage ? ' on' : '') + '" data-use="' + u + '">' + (u === '단체' ? '👥 여럿이 사용' : '🙋 혼자 사용') + '</button>'; }).join('') + '</div>' +
      (it.usage === '단체' ? '<div class="ppl"><input data-k="people" type="number" inputmode="numeric" min="1" placeholder="몇 명" value="' + esc(it.people) + '">명</div>' : '') + '</div>' +
      '<div class="per">' + perText(it) + '</div>' +
      '<button class="del" data-del="1">이 영수증 빼기</button></div></div>';
  }).join('');
  box.querySelectorAll('img.thumb').forEach(function (im) { im.addEventListener('click', function () { openViewer(im.src); }); });
  var sum = S.items.reduce(function (s, it) { return s + (+it.amount || 0); }, 0);
  $('r-sum').textContent = S.items.length ? S.items.length + '건 · 합계 ' + won(sum) + '원' : '';
}
$('r-items').addEventListener('input', function (e) {
  var row = e.target.closest('[data-id]'), k = e.target.getAttribute('data-k'); if (!row || !k) return;
  var it = S.items.find(function (x) { return x.id === row.getAttribute('data-id'); }); it[k] = e.target.value;
  if (k === 'amount' || k === 'people') row.querySelector('.per').textContent = perText(it);
  if (k === 'amount') { it.ok = false; var ck = row.querySelector('[data-ok]'); if (ck) ck.checked = false; var sum = S.items.reduce(function (s, x) { return s + (+x.amount || 0); }, 0); $('r-sum').textContent = S.items.length + '건 · 합계 ' + won(sum) + '원'; }
});
$('r-items').addEventListener('click', function (e) {
  var row = e.target.closest('[data-id]'); if (!row) return;
  var it = S.items.find(function (x) { return x.id === row.getAttribute('data-id'); });
  if (e.target.getAttribute('data-cat')) { it.category = e.target.getAttribute('data-cat'); renderReceiptItems(); }
  if (e.target.getAttribute('data-use')) { it.usage = e.target.getAttribute('data-use'); renderReceiptItems(); }
  if (e.target.getAttribute('data-ok')) { it.ok = e.target.checked; }
  if (e.target.getAttribute('data-del')) { S.items = S.items.filter(function (x) { return x !== it; }); renderReceiptItems(); }
});
function newTripToggle() {
  var on = $('r-trip').value === '__new';
  $('r-newtrip').classList.toggle('hidden', !on);
  if (on && !$('nt-date').value) $('nt-date').value = ymd(new Date());
}
$('r-trip').addEventListener('change', newTripToggle);
// 공지 안 한 산행을 먼저 저장하고 그 산행 id를 돌려줘요
function ensureTrip() {
  var id = $('r-trip').value;
  if (id !== '__new') return Promise.resolve(id);
  var nt = { date: $('nt-date').value, mountain: $('nt-mountain').value.trim(), leader: getName('nt-leader'), headcount: $('nt-count').value, status: '공지' };
  var before = S.data.trips.map(function (t) { return t.id; });
  return API.call('saveTrip', { trip: nt, newPhotos: [], newPhotosB64: [], month: nt.date.slice(0, 7) }).then(function (d) {
    var made = (d.trips || []).filter(function (t) { return before.indexOf(t.id) < 0 && t.date === nt.date && t.mountain === nt.mountain; }).pop();
    if (!made) throw new Error('산행을 만들지 못했어요');
    $('nt-mountain').value = ''; $('nt-count').value = '';
    return made.id;
  });
}
$('r-save').addEventListener('click', function () {
  var tripId = $('r-trip').value, payer = getName('r-payer');
  if (!tripId) return toast('산행을 골라 주세요');
  if (tripId === '__new') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test($('nt-date').value)) return toast('산행 날짜를 넣어 주세요');
    if (!$('nt-mountain').value.trim()) return toast('산 이름을 넣어 주세요');
    if (!getName('nt-leader')) return toast('산악대장을 골라 주세요');
    if (!(+$('nt-count').value > 0)) return toast('참가 인원을 넣어 주세요');
  }
  if (!S.items.length) return toast('영수증 사진을 올리거나 직접 입력해 주세요');
  if (S.items.some(function (x) { return x.state === 'reading'; })) return toast('글자 읽기가 끝날 때까지 잠깐만요');
  var bad = S.items.find(function (x) { return !(+x.amount > 0); }); if (bad) return toast('금액이 빠진 영수증이 있어요');
  if (S.items.some(function (x) { return !x.ok; })) return toast('영수증마다 "금액이 맞아요"를 확인해 주세요');
  if (S.items.some(function (x) { return x.usage === '단체' && !(+x.people > 0); })) return toast('여럿이 쓴 영수증은 몇 명인지 넣어 주세요');
  if (!payer) return toast('결제한 사람 이름을 골라 주세요');
  localStorage.setItem('summit-payer', payer);
  var items = S.items.map(function (x) { return { date: x.date, category: x.category, vendor: x.vendor.trim(), desc: x.desc.trim(), amount: +x.amount, usage: x.usage, people: x.usage === '개인' ? 1 : +x.people, payment: S.pay, payer: payer, image: x.src ? b64(x.src) : '' }; });
  var isNew = tripId === '__new', ntMonth = $('nt-date').value.slice(0, 7);
  busy(true, '영수증 ' + items.length + '건 저장 중…');
  ensureTrip().then(function (id) {
    var trip = S.data.trips.concat(S.data.upcoming || []).find(function (t) { return t.id === id; });
    return API.call('saveReceipts', { tripId: id, items: items, month: isNew ? ntMonth : (trip ? trip.date.slice(0, 7) : S.month) });
  }).then(function (d) {
    if (isNew && ntMonth !== S.month) { S.month = ntMonth; $('monthLabel').textContent = S.month.replace('-', '년 ') + '월'; }
    S.items = []; imgCache = imgCache; apply(d); toast('저장했어요'); go('home');
  }).catch(function (e) { toast('저장 실패: ' + e.message); }).then(function () { busy(false); });
});

/* ---------------- 산행 마무리 ---------------- */
function openTrip(t) {
  S.editTrip = t; S.tdPhotos = (t.photos || []).slice(); S.tdNew = [];
  $('td-title').textContent = fmtD(t.date) + ' ' + t.mountain + ' 마무리';
  $('td-count').value = t.headcount || '';
  var chosen = list(t.members);
  var names = memberNames(); chosen.forEach(function (n) { if (names.indexOf(n) < 0) names.push(n); });
  $('td-members').innerHTML = names.length ? names.map(function (n) { return '<button class="chip' + (chosen.indexOf(n) >= 0 ? ' on' : '') + '" data-n="' + esc(n) + '">' + esc(n) + '</button>'; }).join('') : '<span class="mut">설정 탭에서 회원 명단을 넣으면 여기서 고를 수 있어요</span>';
  $('td-yt').value = t.youtube || '';
  renderTdPhotos();
  $('tripDialog').showModal();
}
function renderTdPhotos() {
  var box = $('td-photos');
  box.innerHTML = S.tdPhotos.map(function (id) { return '<div class="th"><div class="thumb-ph" data-img="' + esc(id) + '"></div><button class="x" data-rm="' + esc(id) + '">×</button></div>'; }).join('') +
    S.tdNew.map(function (src, i) { return '<div class="th"><img src="' + src + '" alt=""><button class="x" data-rmnew="' + i + '">×</button></div>'; }).join('');
  hydrateThumbs(box);
  $('td-pick').classList.toggle('hidden', S.tdPhotos.length + S.tdNew.length >= MAX_PHOTOS);
}
$('td-members').addEventListener('click', function (e) {
  var n = e.target.getAttribute('data-n'); if (!n) return; e.target.classList.toggle('on');
  $('td-count').value = $('td-members').querySelectorAll('.chip.on').length || $('td-count').value;
});
$('td-photos').addEventListener('click', function (e) {
  var rm = e.target.getAttribute('data-rm'), rn = e.target.getAttribute('data-rmnew');
  if (rm) { S.tdPhotos = S.tdPhotos.filter(function (x) { return x !== rm; }); renderTdPhotos(); }
  if (rn !== null && rn !== undefined && rn !== '') { S.tdNew.splice(+rn, 1); renderTdPhotos(); }
});
$('td-pick').addEventListener('click', function () { $('td-file').click(); });
$('td-file').addEventListener('change', function () {
  var room = MAX_PHOTOS - S.tdPhotos.length - S.tdNew.length;
  var fs = Array.prototype.slice.call(this.files, 0, room); this.value = '';
  if (this.files && this.files.length > room) toast('단체 사진은 산행당 ' + MAX_PHOTOS + '장까지예요');
  Promise.all(fs.map(function (f) { return shrink(f); })).then(function (srcs) { S.tdNew = S.tdNew.concat(srcs); renderTdPhotos(); });
});
$('td-close').addEventListener('click', function () { $('tripDialog').close(); });
$('td-save').addEventListener('click', function () {
  var t = S.editTrip;
  var members = Array.prototype.map.call($('td-members').querySelectorAll('.chip.on'), function (c) { return c.getAttribute('data-n'); });
  var yt = $('td-yt').value.trim();
  if (yt && !/^https:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//.test(yt)) return toast('유튜브 링크를 확인해 주세요');
  var upd = { id: t.id, headcount: $('td-count').value, members: members.join(', '), youtube: yt, photos: S.tdPhotos, status: '완료' };
  busy(true, '산행 저장 중…');
  API.call('saveTrip', { trip: upd, newPhotos: S.tdNew, newPhotosB64: S.tdNew.map(b64), month: t.date.slice(0, 7) })
    .then(function (d) { apply(d); $('tripDialog').close(); toast('산행을 마무리했어요'); })
    .catch(function (e) { toast('저장 실패: ' + e.message); }).then(function () { busy(false); });
});
$('td-delete').addEventListener('click', function () { cancelTrip(S.editTrip); });

/* ---------------- 영수증 수정 ---------------- */
function openRec(r) {
  if (!r) return; S.editRec = r;
  $('rd-date').value = r.date || ''; $('rd-vendor').value = r.vendor || ''; $('rd-desc').value = r.desc || ''; $('rd-amount').value = r.amount || '';
  var cats = list(settings().categories); if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category);
  $('rd-cat').innerHTML = cats.map(function (c) { return '<button class="chip' + (c === r.category ? ' on' : '') + '" data-c="' + esc(c) + '">' + esc(c) + '</button>'; }).join('');
  $('rd-use').innerHTML = ['단체', '개인'].map(function (u) { return '<button class="chip' + ((r.usage || '단체') === u ? ' on' : '') + '" data-u="' + u + '">' + (u === '단체' ? '👥 여럿이 사용' : '🙋 혼자 사용') + '</button>'; }).join('');
  $('rd-people').value = r.people || '';
  $('rd-payer').innerHTML = nameOptions(r.payer).replace('<option value="__new">+ 새 이름 입력</option>', '');
  $('rd-img').innerHTML = r.photoId ? '<div class="thumb-ph" data-img="' + esc(r.photoId) + '"></div>' : '<span class="mut">사진 없음</span>';
  hydrateThumbs($('rd-img'));
  $('recDialog').showModal();
}
$('rd-cat').addEventListener('click', function (e) { if (e.target.getAttribute('data-c')) { $('rd-cat').querySelectorAll('.chip').forEach(function (c) { c.classList.remove('on'); }); e.target.classList.add('on'); } });
$('rd-use').addEventListener('click', function (e) { if (e.target.getAttribute('data-u')) { $('rd-use').querySelectorAll('.chip').forEach(function (c) { c.classList.remove('on'); }); e.target.classList.add('on'); } });
$('rd-close').addEventListener('click', function () { $('recDialog').close(); });
$('rd-save').addEventListener('click', function () {
  var on = $('rd-cat').querySelector('.chip.on');
  var r = { id: S.editRec.id, date: $('rd-date').value, category: on ? on.getAttribute('data-c') : S.editRec.category, vendor: $('rd-vendor').value.trim(), desc: $('rd-desc').value.trim(), amount: +$('rd-amount').value || 0, payer: $('rd-payer').value };
  var u = $('rd-use').querySelector('.chip.on'); r.usage = u ? u.getAttribute('data-u') : '단체'; r.people = r.usage === '개인' ? 1 : (+$('rd-people').value || '');
  busy(true, '저장 중…');
  API.call('updateReceipt', { receipt: r }).then(function (d) { apply(d); $('recDialog').close(); toast('고쳤어요'); }).catch(function (e) { toast('저장 실패: ' + e.message); }).then(function () { busy(false); });
});
// 지우기·설정처럼 총무 비밀번호가 필요한 요청: 비밀번호가 없거나 틀리면 물어보고 한 번 더 시도해요
function adminCall(api, p) {
  return API.call(api, Object.assign({}, p)).catch(function (e) {
    if (!/비밀번호/.test(e.message)) throw e;
    var k = prompt('총무 비밀번호를 넣어 주세요 (지우기·설정 저장·결재 메일에 필요해요)');
    if (!k) throw new Error('비밀번호를 넣지 않았어요');
    localStorage.setItem('summit-key', k.trim());
    return API.call(api, Object.assign({}, p));
  });
}
// 지우기·일정 취소: 모든 회원 공통 비밀번호(1234) 또는 총무 비밀번호
var MEMBER_PIN = '1234';
function askPin(what) {
  var k = prompt(what + ' 비밀번호를 넣어 주세요');
  if (k === null) return null;
  k = k.trim();
  if (k !== MEMBER_PIN && k !== Server.key()) { toast('비밀번호가 맞지 않아요'); return null; }
  return k;
}
function cancelTrip(t) {
  if (!t) return;
  if (!confirm(fmtD(t.date) + ' ' + t.mountain + ' 산행 일정을 취소할까요?\n공지와 이 산행의 영수증·사진 기록이 함께 지워져요.')) return;
  var k = askPin('일정 취소'); if (!k) return;
  busy(true, '취소하는 중…');
  var month = t.date.slice(0, 7);
  API.call('deleteTrip', { id: t.id, month: month, key: k }).catch(function (e) {
    // 서버가 예전 버전이라 회원 비밀번호를 모르면, 일정을 '취소' 상태로 바꿔 화면에서 빼요
    if (!/비밀번호/.test(e.message)) throw e;
    return API.call('saveTrip', { trip: { id: t.id, status: '취소' }, newPhotos: [], newPhotosB64: [], month: month });
  }).then(function (d) { apply(d); if ($('tripDialog').open) $('tripDialog').close(); toast('산행 일정을 취소했어요'); })
    .catch(function (e) { toast('취소 실패: ' + e.message); }).then(function () { busy(false); });
}
function deleteRec(r) {
  if (!r) return;
  if (!confirm(fmtD(r.date) + ' ' + (r.vendor || r.category) + ' ' + won(r.amount) + '원 영수증을 지울까요?\n시트 기록이 지워지고, 드라이브의 영수증 사진도 휴지통으로 가요.')) return;
  var k = askPin('영수증 삭제'); if (!k) return;
  busy(true, '삭제 중…');
  adminCall('deleteReceipt', { id: r.id, month: r.date.slice(0, 7), key: k }).then(function (d) { apply(d); if ($('recDialog').open) $('recDialog').close(); toast('지웠어요'); }).catch(function (e) { toast('삭제 실패: ' + e.message); }).then(function () { busy(false); });
}
$('rd-delete').addEventListener('click', function () { deleteRec(S.editRec); });

/* ---------------- 결재 문서 ---------------- */
function renderReport() {
  var s = settings(), trips = S.data.trips, recs = S.data.receipts;
  var p = S.month.split('-'), y = +p[0], m = +p[1];
  var total = recs.reduce(function (a, r) { return a + (+r.amount || 0); }, 0);
  var cats = {}; recs.forEach(function (r) { cats[r.category] = (cats[r.category] || 0) + (+r.amount || 0); });
  var tn = function (id) { var t = trips.find(function (x) { return x.id === id; }); return t ? t.mountain : ''; };
  var today = new Date(), ts = today.getFullYear() + '. ' + (today.getMonth() + 1) + '. ' + today.getDate() + '.';
  var appr = list(s.approvers);
  var h = '<div class="doc"><h1>지 출 결 의 서</h1><div class="doc-top"><div class="doc-info">' +
    '<div><b>건명</b> : ' + esc(s.club) + ' ' + y + '년 ' + m + '월 산행 활동비 정산</div>' +
    '<div><b>기간</b> : ' + y + '. ' + m + '. 1. ~ ' + y + '. ' + m + '. ' + new Date(y, m, 0).getDate() + '.</div>' +
    '<div><b>작성일</b> : ' + ts + '　<b>작성자</b> : ' + esc(s.writer) + '</div>' +
    '<div><b>지출 합계</b> : <b>금 ' + won(total) + '원</b></div></div>' +
    '<table class="approval"><tr><th class="side" rowspan="2">결재</th>' + appr.map(function (a) { return '<th>' + esc(a) + '</th>'; }).join('') + '</tr><tr>' + appr.map(function () { return '<td></td>'; }).join('') + '</tr></table></div>' +
    '<h2>1. 산행 내역</h2><table class="dt"><tr><th>No</th><th>날짜</th><th>산 / 코스</th><th>산악대장</th><th>인원</th><th>지출액</th></tr>' +
    (trips.map(function (t, i) { var sub = recs.filter(function (r) { return r.tripId === t.id; }).reduce(function (a, r) { return a + (+r.amount || 0); }, 0);
      return '<tr><td class="c">' + (i + 1) + '</td><td class="c">' + esc(fmtD(t.date)) + '</td><td>' + (t.kind ? '[' + esc(t.kind) + '] ' : '') + esc(t.mountain) + (t.course ? ' <small>(' + esc(t.course) + ')</small>' : '') + '</td><td class="c">' + esc(t.leader || '') + '</td><td class="c">' + esc(t.headcount || '') + '</td><td class="r">' + won(sub) + '</td></tr>'; }).join('') || '<tr><td colspan="6" class="c">산행 없음</td></tr>') +
    '</table><h2>2. 항목별 합계</h2><table class="dt"><tr>' + Object.keys(cats).map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '<th>합계</th></tr><tr>' +
    Object.keys(cats).map(function (c) { return '<td class="r">' + won(cats[c]) + '</td>'; }).join('') + '<td class="r"><b>' + won(total) + '</b></td></tr></table>' +
    '<h2>3. 지출 상세</h2><table class="dt"><tr><th>No</th><th>사용일</th><th>산행</th><th>항목</th><th>사용처</th><th>내용</th><th>인원</th><th>결제</th><th>결제자</th><th>금액</th><th>증빙</th></tr>' +
    (recs.map(function (r, i) { return '<tr><td class="c">' + (i + 1) + '</td><td class="c">' + esc(fmtD(r.date)) + '</td><td>' + esc(tn(r.tripId)) + '</td><td class="c">' + esc(r.category) + '</td><td>' + esc(r.vendor) + '</td><td>' + esc(r.desc) + '</td><td class="c">' + (r.usage === '개인' ? '개인' : esc(r.people || '') + '명') + '</td><td class="c">' + esc(r.payment) + '</td><td class="c">' + esc(r.payer) + '</td><td class="r">' + won(r.amount) + '</td><td class="c">' + (r.photoId ? '#' + (i + 1) : '없음') + '</td></tr>'; }).join('') || '<tr><td colspan="11" class="c">지출 없음</td></tr>') +
    '<tr class="tot"><td colspan="9" class="c">합 계</td><td class="r">' + won(total) + '</td><td></td></tr></table>' +
    '<p style="font-size:13px">위와 같이 지출하였음을 보고합니다.</p><div class="sign">' + ts + '　작성자 ' + esc(s.writer) + ' (인)</div></div>';
  var rp = recs.map(function (r, i) { return { id: r.photoId, cap: '#' + (i + 1) + ' ' + fmtD(r.date) + ' ' + (r.vendor || r.category) + ' ' + won(r.amount) + '원' }; }).filter(function (x) { return x.id; });
  var tp = []; trips.forEach(function (t) { (t.photos || []).forEach(function (id) { tp.push({ id: id, cap: fmtD(t.date) + ' ' + t.mountain }); }); });
  if ($('optReceipts').checked && rp.length) h += '<div class="doc pb"><h2>첨부 1. 영수증</h2><div class="att">' + rp.map(fig).join('') + '</div></div>';
  if ($('optPhotos').checked && tp.length) h += '<div class="doc pb"><h2>첨부 2. 산행 사진</h2><div class="att">' + tp.map(fig).join('') + '</div></div>';
  $('reportArea').innerHTML = h;
  $('reportArea').querySelectorAll('img[data-id]').forEach(function (im) { API.img(im.getAttribute('data-id')).then(function (src) { if (src) im.src = src; }); });
}
function fig(x) { return '<figure><img data-id="' + esc(x.id) + '" alt=""><figcaption>' + esc(x.cap) + '</figcaption></figure>'; }
$('optReceipts').addEventListener('change', renderReport);
$('optPhotos').addEventListener('change', renderReport);
$('printBtn').addEventListener('click', function () {
  var imgs = $('reportArea').querySelectorAll('img[data-id]'), left = Array.prototype.filter.call(imgs, function (i) { return !i.complete || !i.src; }).length;
  if (left) { toast('사진 ' + left + '장을 불러오는 중이에요. 잠시 후 다시 눌러 주세요'); return; }
  window.print();
});
$('csvBtn').addEventListener('click', function () {
  var trips = S.data.trips, tn = function (id) { return trips.find(function (t) { return t.id === id; }) || {}; };
  var rows = [['사용일', '산행일', '산', '산악대장', '항목', '사용처', '내용', '사용구분', '인원', '결제수단', '결제자', '금액', '영수증사진']];
  S.data.receipts.forEach(function (r) { var t = tn(r.tripId); rows.push([r.date, t.date, t.mountain, t.leader, r.category, r.vendor, r.desc, r.usage, r.people, r.payment, r.payer, r.amount, r.photoId ? 'O' : 'X']); });
  rows.push(['', '', '', '', '', '', '', '', '', '', '합계', S.data.receipts.reduce(function (a, r) { return a + (+r.amount || 0); }, 0), '']);
  var csv = '\uFEFF' + rows.map(function (r) { return r.map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n');
  var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'Summit_지출_' + S.month + '.csv';
  document.body.appendChild(a); a.click(); a.remove();
});

$('mailBtn').addEventListener('click', function () {
  var p = S.month.split('-'), nr = S.data.receipts.filter(function (r) { return r.photoId; }).length, np = S.data.trips.reduce(function (a, t) { return a + (t.photos || []).length; }, 0);
  var withR = $('optReceipts').checked, withP = $('optPhotos').checked;
  var what = [withR ? '영수증 사진 ' + nr + '장' : '', withP ? '산행 사진 ' + np + '장' : ''].filter(String).join(', ') || '사진 없이 지출 내역만';
  if (!confirm(p[0] + '년 ' + (+p[1]) + '월 결재 자료를 메일로 보낼까요?\n' + what + ' + 지출 내역(CSV)')) return;
  busy(true, '메일 보내는 중… (사진이 많으면 1분쯤 걸려요)');
  adminCall('mailMonth', { month: S.month, receipts: withR, photos: withP }).then(function (d) {
    toast('메일을 보냈어요' + (d.sent > 1 ? ' (' + d.sent + '통으로 나눠서)' : '') + (d.missing ? ' · 찾을 수 없는 사진 ' + d.missing + '장 제외' : ''));
  }).catch(function (e) { toast('메일 보내기 실패: ' + e.message); }).then(function () { busy(false); });
});

/* ---------------- 설정 ---------------- */
function renderSettings() {
  var s = settings();
  $('s-key').value = Server.key();
  $('s-club').value = s.club; $('s-writer').value = s.writer; $('s-approvers').value = s.approvers; $('s-categories').value = s.categories;
  var ms = S.data.members || [];
  $('s-count').textContent = ms.length + '명';
  $('s-members').innerHTML = ms.map(function (m, i) {
    return '<div class="mrow"><span class="nm">' + esc(m.name) + '</span><label><input type="checkbox" data-i="' + i + '"' + (m.consent ? ' checked' : '') + '> 영상 동의</label><button data-rm="' + i + '">빼기</button></div>';
  }).join('') || '<div class="empty">아직 회원이 없어요</div>';
  $('s-info').innerHTML = API.demo()
    ? '지금은 <b>체험 모드</b>예요. 이 기기 브라우저에만 저장되고, 영수증 글자 읽기는 꺼져 있어요. Apps Script를 배포한 뒤 index.html의 API_URL에 주소를 넣으면 구글 시트·드라이브에 저장됩니다.'
    : '구글 시트·드라이브에 저장 중이에요.<br>사진: 드라이브 <b>산행자료/월/영수증 · 산행사진</b> 폴더';
}
$('s-key-save').addEventListener('click', function () { localStorage.setItem('summit-key', $('s-key').value.trim()); toast('이 기기에 저장했어요'); load(); });
$('s-add-member').addEventListener('click', function () {
  var n = $('s-new-member').value.trim(); if (!n) return;
  if (memberNames().indexOf(n) >= 0) return toast('이미 있는 이름이에요');
  if ((S.data.members || []).length >= 40) return toast('회원은 40명까지 넣을 수 있어요');
  saveMembers((S.data.members || []).concat([{ name: n, consent: false }])); $('s-new-member').value = '';
});
$('s-members').addEventListener('click', function (e) {
  var rm = e.target.getAttribute('data-rm');
  if (rm !== null) { var ms = S.data.members.slice(); if (!confirm(ms[+rm].name + ' 님을 명단에서 뺄까요?')) return; ms.splice(+rm, 1); saveMembers(ms); }
});
$('s-members').addEventListener('change', function (e) {
  var i = e.target.getAttribute('data-i'); if (i === null) return;
  var ms = S.data.members.map(function (m) { return Object.assign({}, m); }); ms[+i].consent = e.target.checked; saveMembers(ms);
});
function saveMembers(ms) {
  adminCall('saveSettings', { members: ms }).then(function (d) { apply(d); renderSettings(); }).catch(function (e) { toast('저장 실패: ' + e.message); });
}
$('s-save').addEventListener('click', function () {
  var s = { club: $('s-club').value.trim() || DEFAULT_SETTINGS.club, writer: $('s-writer').value.trim(), approvers: $('s-approvers').value.trim() || DEFAULT_SETTINGS.approvers, categories: $('s-categories').value.trim() || DEFAULT_SETTINGS.categories };
  busy(true, '저장 중…');
  adminCall('saveSettings', { settings: s }).then(function (d) { apply(d); toast('설정을 저장했어요'); }).catch(function (e) { toast('저장 실패: ' + e.message); }).then(function () { busy(false); });
});

/* ---------------- 화면 전환 ---------------- */
function go(p) {
  S.page = p;
  document.querySelectorAll('.page').forEach(function (s) { s.classList.toggle('on', s.id === 'p-' + p); });
  document.querySelectorAll('nav button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-p') === p); });
  if (p === 'report') renderReport();
  if (p === 'settings') renderSettings();
  window.scrollTo(0, 0);
}
document.querySelectorAll('nav button').forEach(function (b) { b.addEventListener('click', function () { go(b.getAttribute('data-p')); }); });
$('prevMonth').addEventListener('click', function () { S.month = shiftMonth(S.month, -1); load(); });
$('nextMonth').addEventListener('click', function () { S.month = shiftMonth(S.month, 1); load(); });
function openViewer(src) { $('viewerImg').src = src; $('viewer').showModal(); }
$('viewerClose').addEventListener('click', function () { $('viewer').close(); });

// 대문: 동아리 반다나 두 장 중 하나
// 대문: 크리스마스 시즌(12/1~1/6)에는 트리 영상·사진, 그 밖에는 동아리 반다나 두 장 중 하나
// 신년 표지 사진: 1~4 위키미디어 공용(CC BY-SA 4.0), 5 TJ님 사진, 6 붉은 양의 해(CC BY 2.0). 작가 이름을 함께 표시해요
var NEWYEAR_HEROES = [
  { src: 'img/ny-1.jpg', msg: '새해 첫 해처럼, 우리 모두 힘차게 떠오르길', pos: '70% 50%', credit: 'Photo: Jakub Hałun / CC BY-SA 4.0' },
  { src: 'img/ny-2.jpg', msg: '함께 오르면 어떤 겨울 산도 두렵지 않아요', pos: '12% 50%', credit: 'Photo: Jakub Hałun / CC BY-SA 4.0' },
  { src: 'img/ny-3.jpg', msg: '한 걸음 한 걸음, 2027년에도 정상까지', pos: '75% 50%', credit: 'Photo: Jakub Hałun / CC BY-SA 4.0' },
  { src: 'img/ny-4.jpg', msg: '구름 위 봉우리처럼 더 높이, 더 멀리', pos: '60% 50%', credit: 'Photo: Jakub Hałun / CC BY-SA 4.0' },
  { src: 'img/ny-5.jpg', msg: '올해도 산 위에서 첫 해를 함께 맞아요', pos: '78% 50%', credit: '' },
  { src: 'img/ny-6.jpg', msg: '붉은 양의 해, 따뜻하고 넉넉한 한 해 되세요', pos: '50% 50%', credit: 'Photo: Tim Green / CC BY 2.0' }
];
(function () {
  var d = new Date(), m = d.getMonth() + 1, dd = d.getDate();
  // 신년 표지: 12/26 ~ 1/31, 크리스마스 표지: 12/1 ~ 12/25
  var newyear = (m === 12 && dd >= 26) || m === 1, xmas = m === 12 && dd < 26;
  var hero = $('hero');
  if (newyear) {
    // 지구한바퀴 리캡처럼: 위쪽 진행 막대, 천천히 확대되는 사진, 4.5초마다 다음 장, 끝나면 처음부터 반복
    // 화면 왼쪽·오른쪽을 누르면 이전·다음 사진, ❚❚ 버튼으로 멈춤/다시 재생
    hero.classList.add('newyear', 'rc');
    hero.querySelector('.hero-cap b').textContent = 'Happy New Year 2027, Summit! 🌅';
    var RC = { i: 0, h: null, paused: false, ms: 4500, t0: 0, left: 0 };
    var bars = document.createElement('div'); bars.className = 'rc-bars';
    var slides = document.createElement('div'); slides.className = 'rc-slides';
    NEWYEAR_HEROES.forEach(function (h) {
      var sl = document.createElement('div'); sl.className = 'rc-s';
      var im = document.createElement('img'); im.className = 'kb'; im.src = h.src; im.alt = ''; if (h.pos) im.style.objectPosition = h.pos;
      sl.appendChild(im); slides.appendChild(sl);
      var bi = document.createElement('i'); bi.appendChild(document.createElement('b')); bars.appendChild(bi);
    });
    var cr = document.createElement('small'); cr.className = 'hero-credit';
    var msg = document.createElement('div'); msg.className = 'rc-msg';
    var cap = hero.querySelector('.hero-cap'); cap.insertBefore(msg, cap.querySelector('#heroSub'));
    var navL = document.createElement('div'); navL.className = 'rc-nav l';
    var navR = document.createElement('div'); navR.className = 'rc-nav r';
    var pp = document.createElement('button'); pp.className = 'rc-pp'; pp.type = 'button'; pp.textContent = '❚❚';
    hero.insertBefore(slides, hero.firstChild);
    [bars, cr, navL, navR, pp].forEach(function (e) { hero.appendChild(e); });
    var rcShow = function (i) {
      var n = NEWYEAR_HEROES.length; RC.i = (i + n) % n;
      var ss = slides.children, bs = bars.children;
      Array.prototype.forEach.call(ss, function (e, k) { e.classList.toggle('on', k === RC.i); });
      Array.prototype.forEach.call(bs, function (e, k) {
        e.className = k < RC.i ? 'done' : ''; var bb = e.firstChild; bb.style.animation = 'none'; void bb.offsetWidth; bb.style.animation = '';
        if (k === RC.i) { e.className = 'on'; bb.style.animationDuration = RC.ms + 'ms'; }
      });
      var im = ss[RC.i].querySelector('img'); im.style.animation = 'none'; void im.offsetWidth; im.style.animation = '';
      var h = NEWYEAR_HEROES[RC.i]; msg.textContent = h.msg || ''; msg.style.animation = 'none'; void msg.offsetWidth; msg.style.animation = ''; cr.textContent = h.credit || ''; cr.style.display = h.credit ? '' : 'none';
      clearTimeout(RC.h); RC.t0 = Date.now(); RC.left = RC.ms;
      if (!RC.paused) RC.h = setTimeout(function () { rcShow(RC.i + 1); }, RC.ms);
    };
    var rcGo = function (d) { RC.paused = false; hero.classList.remove('paused'); pp.textContent = '❚❚'; rcShow(RC.i + d); };
    navL.addEventListener('click', function () { rcGo(-1); });
    navR.addEventListener('click', function () { rcGo(1); });
    pp.addEventListener('click', function () {
      RC.paused = !RC.paused; hero.classList.toggle('paused', RC.paused); pp.textContent = RC.paused ? '▶' : '❚❚';
      if (RC.paused) { clearTimeout(RC.h); RC.left -= Date.now() - RC.t0; }
      else { RC.t0 = Date.now(); RC.h = setTimeout(function () { rcShow(RC.i + 1); }, Math.max(200, RC.left)); }
    });
    rcShow(0);
    return;
  }
  if (!xmas) { hero.style.backgroundImage = 'url(img/hero-' + (1 + Math.floor(Math.random() * 2)) + '.jpg)'; return; }
  hero.classList.add('xmas');
  if (Math.random() < 0.5) { hero.style.backgroundImage = 'url(img/xmas-photo.jpg)'; }
  else {
    hero.style.backgroundImage = 'url(img/xmas-poster.jpg)';
    var v = document.createElement('video');
    v.src = 'img/xmas-hero.mp4'; v.muted = true; v.loop = true; v.autoplay = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.poster = 'img/xmas-poster.jpg';
    v.className = 'hero-video';
    hero.insertBefore(v, hero.firstChild);
    var p = v.play(); if (p && p.catch) p.catch(function () {});
  }
  hero.querySelector('.hero-cap b').textContent = 'Merry Christmas, Summit! 🎄';
})();
if (API.demo()) { $('modeBar').textContent = '체험 모드: 이 기기에만 저장돼요 (구글 연결 전)'; $('modeBar').classList.remove('hidden'); }
fillNotice(null);
load();

