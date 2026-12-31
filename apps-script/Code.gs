/**
 * Hanwha Vision Summit (정상회담) — 구글 Apps Script 서버
 *
 * 처음 한 번만:
 *  1) script.google.com 에서 새 프로젝트를 만들고 이 코드를 통째로 붙여 넣습니다.
 *  2) 아래 APP_KEY 를 총무만 아는 비밀번호로 바꿉니다.
 *  3) 함수 목록에서 setup 을 고르고 ▶실행 → 권한 허락.
 *     드라이브에 '산행자료' 폴더와 'Summit 산행 기록' 시트가 만들어집니다.
 *  4) 배포 > 새 배포 > 유형: 웹 앱, 실행 사용자: 나, 액세스: 모든 사용자 → 배포.
 *  5) 나온 웹 앱 주소(…/exec)를 index.html 의 window.API_URL 에 넣습니다.
 */

var APP_KEY = 'change-me';          // ← 총무 비밀번호로 바꿔 주세요 (앱 설정 탭에 같은 값 입력)
var ROOT_FOLDER_NAME = '산행자료';
var SHEET_NAME = 'Summit 산행 기록';
var TZ = 'Asia/Seoul';
var MAX_PHOTOS = 3;

var TABS = {
  trips:    ['id', '상태', '날짜', '산', '코스', '집결시간', '집결장소', '산악대장', '준비물', '회비', '신청마감', '메모', '참가인원', '참가자', '사진ID', '유튜브', '수정시각', '구분'],
  receipts: ['id', '산행id', '사용일', '항목', '사용처', '내용', '금액', '결제수단', '결제자', '사진ID', '등록시각', '사용구분', '인원'],
  members:  ['이름', '영상동의'],
  settings: ['키', '값']
};
var TAB_NAMES = { trips: '산행', receipts: '영수증', members: '회원', settings: '설정' };
var TRIP_KEYS = ['id', 'status', 'date', 'mountain', 'course', 'meetTime', 'meetPlace', 'leader', 'prep', 'fee', 'deadline', 'memo', 'headcount', 'members', 'photos', 'youtube', 'updated', 'kind'];
var REC_KEYS = ['id', 'tripId', 'date', 'category', 'vendor', 'desc', 'amount', 'payment', 'payer', 'photoId', 'created', 'usage', 'people'];

/* ---------- 처음 설정 ---------- */
function setup() {
  var p = PropertiesService.getScriptProperties();
  var folder = p.getProperty('ROOT_ID') ? DriveApp.getFolderById(p.getProperty('ROOT_ID')) : null;
  if (!folder) {
    var it = DriveApp.getFoldersByName(ROOT_FOLDER_NAME);
    folder = it.hasNext() ? it.next() : DriveApp.createFolder(ROOT_FOLDER_NAME);
    p.setProperty('ROOT_ID', folder.getId());
  }
  var ss;
  if (p.getProperty('SHEET_ID')) ss = SpreadsheetApp.openById(p.getProperty('SHEET_ID'));
  else {
    ss = SpreadsheetApp.create(SHEET_NAME);
    DriveApp.getFileById(ss.getId()).moveTo(folder);
    p.setProperty('SHEET_ID', ss.getId());
  }
  Object.keys(TABS).forEach(function (k) {
    var sh = ss.getSheetByName(TAB_NAMES[k]) || ss.insertSheet(TAB_NAMES[k]);
    if (sh.getLastRow() === 0) { sh.appendRow(TABS[k]); sh.setFrozenRows(1); sh.getRange(1, 1, 1, TABS[k].length).setFontWeight('bold').setBackground('#1E2A44').setFontColor('#ffffff'); }
  });
  var first = ss.getSheetByName('시트1') || ss.getSheetByName('Sheet1');
  if (first && ss.getSheets().length > 1) ss.deleteSheet(first);
  // 드라이브 OCR(영수증 글자 읽기)에 필요한 권한도 함께 받습니다
  UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/about?fields=user', { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } });
  Logger.log('준비 완료! 폴더: ' + folder.getUrl() + '\n시트: ' + ss.getUrl() + '\n이제 배포 > 새 배포 > 웹 앱으로 배포해 주세요.');
}

/* ---------- 웹 앱 입구 ---------- */
function doGet(e) {
  var q = (e && e.parameter) || {};
  try {
    // 보기는 비밀번호 없이 누구나 (회원들이 링크로 열어요)
    if (q.api === 'data') return json_(getData_(q.month));
    if (q.api === 'img') return json_(getImage_(q.id));
    return json_({ ok: true, app: 'Hanwha Vision Summit' });
  } catch (err) { return json_({ error: String(err.message || err) }); }
}

function doPost(e) {
  try {
    var b = JSON.parse(e.postData.contents);
    // 올리기(공지·영수증·사진)는 비밀번호 없이, 지우기와 설정 바꾸기만 총무 비밀번호가 필요해요
    if (MEMBER_DELETE_APIS.indexOf(b.api) >= 0) { if (String(b.key || '') !== MEMBER_PIN) auth_(b.key); }
    else if (ADMIN_APIS.indexOf(b.api) >= 0) auth_(b.key);
    if (b.api === 'ocr') return json_(readPhoto_(b));
    if (b.api === 'mailMonth') return json_(mailMonth_(b.month, b.to, b));
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      if (b.api === 'saveTrip') saveTrip_(b.trip, b.newPhotosB64 || [], b.key);
      else if (b.api === 'deleteTrip') deleteTrip_(b.id);
      else if (b.api === 'joinTrip') joinTrip_(b.id, b.name, b.leave);
      else if (b.api === 'saveReceipts') saveReceipts_(b.tripId, b.items || []);
      else if (b.api === 'updateReceipt') updateReceipt_(b.receipt);
      else if (b.api === 'deleteReceipt') deleteReceipt_(b.id);
      else if (b.api === 'saveSettings') saveSettings_(b.settings, b.members);
      else throw new Error('알 수 없는 요청이에요: ' + b.api);
      SpreadsheetApp.flush();
    } finally { lock.releaseLock(); }
    return json_(getData_(b.month));
  } catch (err) { return json_({ error: String(err.message || err) }); }
}

var ADMIN_APIS = ['saveSettings', 'mailMonth'];
// 산행 일정 취소·영수증 삭제는 모든 회원 공통 비밀번호(1234)로도 할 수 있어요 (총무 비밀번호도 돼요)
var MEMBER_PIN = '1234';
var MEMBER_DELETE_APIS = ['deleteTrip', 'deleteReceipt'];
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function auth_(key) {
  if (APP_KEY === 'change-me') throw new Error('Apps Script 코드의 APP_KEY 를 먼저 바꿔 주세요');
  if (String(key || '') !== APP_KEY) throw new Error('비밀번호가 맞지 않아요. 설정 탭에서 확인해 주세요');
}

/* ---------- 시트 읽고 쓰기 ---------- */
function ss_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new Error('먼저 Apps Script 편집기에서 setup 을 실행해 주세요');
  return SpreadsheetApp.openById(id);
}
function tab_(k) { return ss_().getSheetByName(TAB_NAMES[k]); }
function rows_(k) {
  var sh = tab_(k), n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, TABS[k].length).getValues();
}
function findRow_(k, id) {
  var sh = tab_(k), n = sh.getLastRow() - 1;
  if (n < 1) return -1;
  var ids = sh.getRange(2, 1, n, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return -1;
}
function str_(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : String(v == null ? '' : v); }
function time_(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'HH:mm') : String(v == null ? '' : v); }
function clip_(v, n) { return String(v == null ? '' : v).slice(0, n || 200); }
function okDate_(s) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) throw new Error('날짜를 확인해 주세요'); return s; }

function tripFromRow_(r) {
  var t = {};
  TRIP_KEYS.forEach(function (k, i) { t[k] = r[i]; });
  t.date = str_(t.date); t.deadline = str_(t.deadline); t.meetTime = time_(t.meetTime);
  t.photos = String(t.photos || '').split(',').filter(String);
  t.headcount = t.headcount === '' ? '' : String(t.headcount);
  ['id', 'status', 'mountain', 'course', 'meetPlace', 'leader', 'prep', 'fee', 'memo', 'members', 'youtube', 'kind'].forEach(function (k) { t[k] = String(t[k] == null ? '' : t[k]); });
  delete t.updated;
  return t;
}
function recFromRow_(r) {
  var x = {};
  REC_KEYS.forEach(function (k, i) { x[k] = r[i]; });
  x.date = str_(x.date); x.amount = Number(x.amount) || 0;
  x.people = x.people === '' ? '' : Number(x.people) || '';
  ['id', 'tripId', 'category', 'vendor', 'desc', 'payment', 'payer', 'photoId', 'usage'].forEach(function (k) { x[k] = String(x[k] == null ? '' : x[k]); });
  delete x.created;
  return x;
}

function getData_(month) {
  month = /^\d{4}-\d{2}$/.test(String(month)) ? month : Utilities.formatDate(new Date(), TZ, 'yyyy-MM');
  var today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  var all = rows_('trips').map(tripFromRow_).filter(function (t) { return t.id; });
  var trips = all.filter(function (t) { return t.date.slice(0, 7) === month; });
  var upcoming = all.filter(function (t) { return t.status === '공지' && t.date >= today; });
  var ids = {}; trips.forEach(function (t) { ids[t.id] = 1; });
  var receipts = rows_('receipts').map(recFromRow_).filter(function (r) { return ids[r.tripId]; });
  var members = rows_('members').map(function (r) { return { name: String(r[0]).trim(), consent: r[1] === true || r[1] === 'O' || r[1] === 'TRUE' }; }).filter(function (m) { return m.name; });
  var settings = {};
  rows_('settings').forEach(function (r) { if (r[0]) settings[String(r[0])] = String(r[1]); });
  return { ok: true, month: month, trips: trips, receipts: receipts, upcoming: upcoming, members: members, settings: settings };
}

/* ---------- 산행 ---------- */
function saveTrip_(t, newPhotos, key) {
  if (!t) throw new Error('산행 정보가 없어요');
  var sh = tab_('trips'), row = t.id ? findRow_('trips', t.id) : -1;
  var cur = row > 0 ? tripFromRow_(sh.getRange(row, 1, 1, TRIP_KEYS.length).getValues()[0]) : { id: Utilities.getUuid().slice(0, 12), status: '공지', photos: [], kind: '번개' };
  // 정기산행 지정·해제는 총무 비밀번호를 아는 사람만 (번개산행은 누구나)
  if (t.kind !== undefined) {
    var kind = t.kind === '정기' ? '정기' : '번개';
    if (kind !== (cur.kind || '번개') && (kind === '정기' || cur.kind === '정기')) {
      try { auth_(key); } catch (e) { throw new Error('정기산행 비밀번호가 맞지 않아요'); }
    }
    cur.kind = kind;
  }
  ['status', 'date', 'mountain', 'course', 'meetTime', 'meetPlace', 'leader', 'prep', 'fee', 'deadline', 'memo', 'headcount', 'members', 'youtube'].forEach(function (k) {
    if (t[k] !== undefined) cur[k] = clip_(t[k], k === 'members' ? 1000 : 300);
  });
  okDate_(cur.date);
  if (!cur.mountain) throw new Error('산 이름을 넣어 주세요');
  if (cur.youtube && !/^https:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//.test(cur.youtube)) throw new Error('유튜브 링크를 확인해 주세요');
  // 사진: 앱에서 남긴 목록에 없는 사진은 휴지통으로
  var keep = Array.isArray(t.photos) ? t.photos.map(String) : cur.photos;
  cur.photos.forEach(function (id) { if (keep.indexOf(id) < 0) trash_(id); });
  var photos = keep.slice(0, MAX_PHOTOS);
  var room = MAX_PHOTOS - photos.length;
  newPhotos.slice(0, Math.max(0, room)).forEach(function (b, i) {
    photos.push(saveImage_(b, cur.date, '산행사진', cur.date.slice(5).replace('-', '') + '_' + cur.mountain + '_단체' + (photos.length + 1)));
  });
  cur.photos = photos;
  var vals = TRIP_KEYS.map(function (k) {
    if (k === 'photos') return photos.join(',');
    if (k === 'updated') return new Date();
    // 시간·회비는 시트가 숫자/시각으로 바꾸지 않게 글자로 저장 (시각으로 바뀌면 33분 어긋나 읽혀요)
    if ((k === 'meetTime' || k === 'fee') && cur[k]) return "'" + cur[k];
    return cur[k] == null ? '' : cur[k];
  });
  if (row > 0) sh.getRange(row, 1, 1, vals.length).setValues([vals]);
  else sh.appendRow(vals);
  var r = row > 0 ? row : sh.getLastRow();
  sh.getRange(r, 3).setNumberFormat('yyyy-mm-dd');
  sh.getRange(r, 11).setNumberFormat('yyyy-mm-dd');
}
function deleteTrip_(id) {
  var row = findRow_('trips', id);
  if (row < 0) return;
  var t = tripFromRow_(tab_('trips').getRange(row, 1, 1, TRIP_KEYS.length).getValues()[0]);
  t.photos.forEach(trash_);
  // 이 산행의 영수증도 함께 정리
  var rs = rows_('receipts');
  for (var i = rs.length - 1; i >= 0; i--) if (String(rs[i][1]) === String(id)) { if (rs[i][9]) trash_(String(rs[i][9])); tab_('receipts').deleteRow(i + 2); }
  tab_('trips').deleteRow(row);
}

/* ---------- 영수증 ---------- */
function saveReceipts_(tripId, items) {
  var trow = findRow_('trips', tripId);
  if (trow < 0) throw new Error('산행을 찾을 수 없어요');
  var trip = tripFromRow_(tab_('trips').getRange(trow, 1, 1, TRIP_KEYS.length).getValues()[0]);
  var sh = tab_('receipts');
  var count = rows_('receipts').filter(function (r) { return String(r[1]) === String(tripId); }).length;
  items.slice(0, 20).forEach(function (it) {
    var date = okDate_(it.date || trip.date);
    var amount = Number(it.amount);
    if (!(amount > 0) || amount > 10000000) throw new Error('금액을 확인해 주세요');
    count++;
    var photoId = it.image ? saveImage_(it.image, trip.date, '영수증', trip.date.slice(5).replace('-', '') + '_' + trip.mountain + '_영수증' + ('0' + count).slice(-2)) : '';
    sh.appendRow([Utilities.getUuid().slice(0, 12), tripId, date, clip_(it.category, 30), clip_(it.vendor, 60), clip_(it.desc, 100), amount, clip_(it.payment, 20), clip_(it.payer, 20), photoId, new Date(), it.usage === '개인' ? '개인' : '단체', Number(it.people) || '']);
    sh.getRange(sh.getLastRow(), 3).setNumberFormat('yyyy-mm-dd');
  });
}
function updateReceipt_(r) {
  var row = findRow_('receipts', r && r.id);
  if (row < 0) throw new Error('영수증을 찾을 수 없어요');
  var sh = tab_('receipts');
  sh.getRange(row, 3, 1, 5).setValues([[okDate_(r.date), clip_(r.category, 30), clip_(r.vendor, 60), clip_(r.desc, 100), Number(r.amount) || 0]]);
  if (r.payer !== undefined) sh.getRange(row, 9).setValue(clip_(r.payer, 20));
  if (r.usage !== undefined) sh.getRange(row, 12, 1, 2).setValues([[r.usage === '개인' ? '개인' : '단체', Number(r.people) || '']]);
}
function deleteReceipt_(id) {
  var row = findRow_('receipts', id);
  if (row < 0) return;
  var pid = String(tab_('receipts').getRange(row, 10).getValue() || '');
  if (pid) trash_(pid);
  tab_('receipts').deleteRow(row);
}

/* ---------- 설정·회원 ---------- */
function saveSettings_(settings, members) {
  if (settings) {
    var sh = tab_('settings');
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 2).clearContent();
    var vals = Object.keys(settings).slice(0, 20).map(function (k) { return [clip_(k, 40), clip_(settings[k], 300)]; });
    if (vals.length) sh.getRange(2, 1, vals.length, 2).setValues(vals);
  }
  if (members) {
    var ms = tab_('members');
    if (ms.getLastRow() > 1) ms.getRange(2, 1, ms.getLastRow() - 1, 2).clearContent();
    var mv = members.slice(0, 60).map(function (m) { return [clip_(m.name, 20), m.consent ? 'O' : '']; }).filter(function (r) { return r[0]; });
    if (mv.length) ms.getRange(2, 1, mv.length, 2).setValues(mv);
  }
}

/* ---------- 드라이브 사진 ---------- */
// 산행자료/2026-12/영수증 처럼 월별 폴더에 저장
function folder_(date, kind) {
  var root = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('ROOT_ID'));
  var m = String(date).slice(0, 7);
  var mf = root.getFoldersByName(m); mf = mf.hasNext() ? mf.next() : root.createFolder(m);
  var kf = mf.getFoldersByName(kind); return kf.hasNext() ? kf.next() : mf.createFolder(kind);
}
function saveImage_(b64, date, kind, name) {
  if (String(b64).length > 6000000) throw new Error('사진이 너무 커요');
  var blob = Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', String(name).replace(/[\\\/:*?"<>|]/g, '') + '.jpg');
  return folder_(date, kind).createFile(blob).getId();
}
function getImage_(id) {
  if (!id) throw new Error('사진 id가 없어요');
  var f = DriveApp.getFileById(id);
  // 이 앱이 만든 '산행자료' 폴더 안의 사진만 보여 줍니다
  var rootId = PropertiesService.getScriptProperties().getProperty('ROOT_ID'), ok = false;
  var ps = f.getParents();
  while (ps.hasNext() && !ok) { var k = ps.next(), gp = k.getParents(); while (gp.hasNext()) { var m = gp.next(), r = m.getParents(); while (r.hasNext()) if (r.next().getId() === rootId) ok = true; } }
  if (!ok) throw new Error('볼 수 없는 사진이에요');
  var b = f.getBlob();
  return { ok: true, mime: b.getContentType(), data: Utilities.base64Encode(b.getBytes()) };
}
function trash_(id) { try { DriveApp.getFileById(id).setTrashed(true); } catch (e) {} }

/* ---------- 영수증 글자 읽기 (지구한바퀴와 같은 방식: 드라이브 OCR, 무료) ---------- */
// ---- 영수증 읽기 ----
// ① 제미나이(AI)로 읽기: 스크립트 속성 GEMINI_KEY 에 키가 있으면 사용 (금액·날짜·상호·항목을 바로 골라 줌)
// ② 키가 없거나 AI가 실패하면 구글 드라이브 글자 읽기(OCR)로 읽기
var AI_MODELS = ['gemini-flash-latest', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'];
function readPhoto_(body) {
  var key = PropertiesService.getScriptProperties().getProperty('GEMINI_KEY');
  var aiErr = '';
  if (key) {
    try { var ai = readByAI_(body, key); if (ai) return { ok: true, by: 'ai', ai: ai, text: ai.text || '' }; }
    catch (err) { aiErr = String(err.message || err); }
  }
  var r = readByOCR_(body);
  r.by = 'ocr'; if (aiErr) r.aiError = aiErr.slice(0, 200);
  return r;
}
function readByAI_(body, key) {
  var b64 = String(body.image || '');
  if (!b64) throw new Error('사진이 없어요');
  var cats = (body.categories || ['식사', '음료·간식', '버스·교통', '입장료', '기타']).join(', ');
  var prompt = '한국 영수증(또는 카드 전표) 사진이에요. 아래 JSON 하나만 돌려주세요.\n' +
    '{"amount": 최종 결제한 총금액(숫자, 원 단위, 부가세 포함, 거스름돈·받은돈 아님), ' +
    '"date": "YYYY-MM-DD" (사용한 날짜, 모르면 ""), ' +
    '"vendor": 가게 이름(상호, 모르면 ""), ' +
    '"category": 다음 중 하나 [' + cats + '], ' +
    '"people": 몇 명이 먹었는지 짐작되면 숫자(예: 2인분·4명 표시), 모르면 0, ' +
    '"items": 산 품목 이름들을 쉼표로 짧게, ' +
    '"text": 영수증 글자 중 중요한 줄들}\n금액이 여러 개면 "합계/결제금액/받을금액" 중 실제로 낸 돈을 고르세요.';
  var payload = {
    contents: [{ parts: [{ inline_data: { mime_type: 'image/jpeg', data: b64 } }, { text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0 }
  };
  var last = '';
  for (var i = 0; i < AI_MODELS.length; i++) {
    var res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + AI_MODELS[i] + ':generateContent', {
      method: 'post', contentType: 'application/json', payload: JSON.stringify(payload),
      headers: { 'x-goog-api-key': key }, muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    if (code === 404) { last = AI_MODELS[i] + ' 모델 없음'; continue; }
    if (code >= 300) throw new Error('AI 읽기 실패(' + code + '): ' + res.getContentText().slice(0, 150));
    var j = JSON.parse(res.getContentText());
    var t = (((j.candidates || [])[0] || {}).content || {}).parts;
    t = t && t.map(function (p) { return p.text || ''; }).join('');
    if (!t) throw new Error('AI가 답을 주지 않았어요');
    t = t.replace(/^```(json)?/i, '').replace(/```\s*$/, '').trim();
    var o = JSON.parse(t);
    var amt = Math.round(+String(o.amount || 0).replace(/[^\d.]/g, '') || 0);
    return {
      amount: amt, date: /^20\d{2}-\d{2}-\d{2}$/.test(o.date || '') ? o.date : '',
      vendor: String(o.vendor || '').slice(0, 30), category: String(o.category || ''),
      people: Math.max(0, Math.round(+o.people || 0)), items: String(o.items || '').slice(0, 60),
      text: String(o.text || '').slice(0, 1500), model: AI_MODELS[i]
    };
  }
  throw new Error(last || 'AI 모델을 찾지 못했어요');
}
// 편집기에서 실행해 보는 용도: 키가 잘 들어갔는지 확인 (보기 → 실행 로그)
function testAI() {
  var key = PropertiesService.getScriptProperties().getProperty('GEMINI_KEY');
  if (!key) { Logger.log('GEMINI_KEY 가 아직 없어요. 프로젝트 설정 → 스크립트 속성에 넣어 주세요.'); return; }
  var res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + AI_MODELS[0] + ':generateContent', {
    method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key }, muteHttpExceptions: true,
    payload: JSON.stringify({ contents: [{ parts: [{ text: '"준비됐어요" 라고만 답해 주세요' }] }] })
  });
  Logger.log(res.getResponseCode() + ' ' + res.getContentText().slice(0, 300));
}
function readByOCR_(body) {
  var b64 = String(body.image || '');
  if (!b64) throw new Error('사진이 없어요');
  if (b64.length > 6000000) throw new Error('사진이 너무 커요');
  var bytes = Utilities.base64Decode(b64);
  var token = ScriptApp.getOAuthToken();
  var boundary = 'summit' + Date.now();
  var meta = JSON.stringify({ name: 'Summit_영수증읽기_임시', mimeType: 'application/vnd.google-apps.document' });
  var head = Utilities.newBlob('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta +
    '\r\n--' + boundary + '\r\nContent-Type: image/jpeg\r\n\r\n').getBytes();
  var tail = Utilities.newBlob('\r\n--' + boundary + '--').getBytes();
  var up = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&ocrLanguage=ko&fields=id', {
    method: 'post', contentType: 'multipart/related; boundary=' + boundary, payload: head.concat(bytes, tail),
    headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true
  });
  if (up.getResponseCode() >= 300) throw new Error('사진 올리기 실패: ' + up.getContentText().slice(0, 200));
  var id = JSON.parse(up.getContentText()).id;
  try {
    var ex = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + id + '/export?mimeType=text/plain', { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
    if (ex.getResponseCode() >= 300) throw new Error('글자 꺼내기 실패: ' + ex.getContentText().slice(0, 200));
    return { ok: true, text: ex.getContentText('UTF-8').replace(/^\uFEFF/, '') };
  } finally {
    UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + id, { method: 'delete', headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  }
}


/* ---------- 참가 신청: 이름 넣기·빼기 (누구나) ---------- */
function joinTrip_(id, name, leave) {
  var row = findRow_('trips', id);
  if (row < 0) throw new Error('산행을 찾을 수 없어요');
  name = clip_(String(name || '').trim(), 20);
  if (!name) throw new Error('이름을 넣어 주세요');
  var col = TRIP_KEYS.indexOf('members') + 1, cell = tab_('trips').getRange(row, col);
  var ns = String(cell.getValue() || '').split(',').map(function (x) { return x.trim(); }).filter(function (x) { return x && x !== name; });
  if (!leave) ns.push(name);
  cell.setValue(ns.slice(0, 60).join(', '));
}

/* ---------- 결재용 메일: 그 달 영수증·산행 사진을 첨부해서 보내기 (총무 비밀번호 필요) ---------- */
// 지메일 한 통 첨부 한도는 25MB라서, 18MB가 넘으면 여러 통으로 나눠 보내요.
var MAIL_PART_BYTES = 18 * 1024 * 1024;
// 결재 메일 받는 주소 (서버에만 두고 앱 화면·공개 코드에는 보이지 않아요)
var MAIL_TO = '';
function mailMonth_(month, to, opt) {
  if (!/^\d{4}-\d{2}$/.test(String(month))) throw new Error('보낼 달을 확인해 주세요');
  var list = String(to || MAIL_TO).split(/[,;\s]+/).filter(String);
  if (!list.length) throw new Error('Apps Script 코드의 MAIL_TO 에 받는 주소를 넣어 주세요');
  if (list.length > 5 || list.some(function (a) { return !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a); })) throw new Error('받는 메일 주소를 확인해 주세요');
  opt = opt || {};
  var d = getData_(month), s = d.settings, club = s.club || '정상회담';
  var trips = d.trips.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  var tmap = {}; trips.forEach(function (t) { tmap[t.id] = t; });
  var recs = d.receipts.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  var clean = function (x) { return String(x || '').replace(/[\\\/:*?"<>|\s]+/g, '_').slice(0, 40); };
  var md = function (x) { return String(x).slice(5).replace('-', ''); };
  var files = [];
  if (opt.receipts !== false) recs.forEach(function (r, i) {
    if (r.photoId) files.push({ id: r.photoId, name: '영수증' + ('0' + (i + 1)).slice(-2) + '_' + md(r.date) + '_' + clean(r.vendor || r.category) + '_' + r.amount + '원.jpg' });
  });
  if (opt.photos !== false) trips.forEach(function (t) {
    (t.photos || []).forEach(function (id, j) { files.push({ id: id, name: '산행사진_' + md(t.date) + '_' + clean(t.mountain) + '_' + (j + 1) + '.jpg' }); });
  });
  var total = recs.reduce(function (a, r) { return a + (Number(r.amount) || 0); }, 0);
  var won = function (n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
  var e = function (x) { return String(x == null ? '' : x).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var p = month.split('-'), title = club + ' ' + p[0] + '년 ' + (+p[1]) + '월 산행 활동비 정산';
  var html = '<h2>' + e(title) + '</h2><p>지출 합계 <b>' + won(total) + '원</b> · 산행 ' + trips.length + '회 · 영수증 ' + recs.length + '건</p>' +
    '<table border="1" cellpadding="4" cellspacing="0" style="border-collapse:collapse;font-size:13px"><tr><th>날짜</th><th>산</th><th>산악대장</th><th>인원</th><th>지출액</th></tr>' +
    trips.map(function (t) { var sub = recs.filter(function (r) { return r.tripId === t.id; }).reduce(function (a, r) { return a + (Number(r.amount) || 0); }, 0);
      return '<tr><td>' + e(t.date) + '</td><td>' + (t.kind ? '[' + e(t.kind) + '] ' : '') + e(t.mountain) + '</td><td>' + e(t.leader) + '</td><td>' + e(t.headcount) + '</td><td align="right">' + won(sub) + '</td></tr>'; }).join('') + '</table>' +
    '<h3>지출 상세</h3><table border="1" cellpadding="4" cellspacing="0" style="border-collapse:collapse;font-size:13px"><tr><th>No</th><th>사용일</th><th>산행</th><th>항목</th><th>사용처</th><th>결제자</th><th>금액</th></tr>' +
    recs.map(function (r, i) { return '<tr><td>' + (i + 1) + '</td><td>' + e(r.date) + '</td><td>' + e((tmap[r.tripId] || {}).mountain) + '</td><td>' + e(r.category) + '</td><td>' + e(r.vendor) + '</td><td>' + e(r.payer) + '</td><td align="right">' + won(r.amount) + '</td></tr>'; }).join('') +
    '<tr><td colspan="6" align="center"><b>합계</b></td><td align="right"><b>' + won(total) + '</b></td></tr></table>' +
    '<p style="color:#666;font-size:12px">Summit 앱에서 보낸 메일이에요. 첨부: 영수증·산행 사진 ' + files.length + '장, 지출 내역(CSV)</p>';
  // 지출 내역 CSV (엑셀에서 열려요)
  var rows = [['사용일', '산행일', '산', '산악대장', '항목', '사용처', '내용', '사용구분', '인원', '결제수단', '결제자', '금액']];
  recs.forEach(function (r) { var t = tmap[r.tripId] || {}; rows.push([r.date, t.date, t.mountain, t.leader, r.category, r.vendor, r.desc, r.usage, r.people, r.payment, r.payer, r.amount]); });
  var csv = '\uFEFF' + rows.map(function (r) { return r.map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n');
  var csvBlob = Utilities.newBlob(csv, 'text/csv', 'Summit_지출_' + month + '.csv');
  // 사진을 용량에 맞춰 여러 통으로 나누기
  var parts = [[csvBlob]], size = csvBlob.getBytes().length, missing = 0;
  files.forEach(function (f) {
    var b; try { b = DriveApp.getFileById(f.id).getBlob().setName(f.name); } catch (x) { missing++; return; }
    var n = b.getBytes().length;
    if (size + n > MAIL_PART_BYTES && parts[parts.length - 1].length) { parts.push([]); size = 0; }
    parts[parts.length - 1].push(b); size += n;
  });
  if (opt.dryRun) return { ok: true, dryRun: true, to: list, parts: parts.map(function (x) { return x.map(function (b) { return b.getName(); }); }), missing: missing, quota: MailApp.getRemainingDailyQuota() };
  if (MailApp.getRemainingDailyQuota() < list.length * parts.length) throw new Error('오늘 보낼 수 있는 메일 수를 넘었어요. 내일 다시 보내 주세요');
  parts.forEach(function (att, i) {
    var sub = title + (parts.length > 1 ? ' (' + (i + 1) + '/' + parts.length + ')' : '');
    MailApp.sendEmail({ to: list.join(','), subject: sub, htmlBody: i === 0 ? html : '<p>' + e(title) + ' 첨부 사진 이어서 보내요 (' + (i + 1) + '/' + parts.length + ')</p>', attachments: att, name: 'Summit 앱' });
  });
  return { ok: true, sent: parts.length, files: files.length - missing, missing: missing };
}
// 재배포 뒤 편집기에서 한 번 실행해 메일 보내기 권한을 허락해 주세요 (메일은 보내지 않아요)
function allowMail() { Logger.log('오늘 남은 메일 수: ' + MailApp.getRemainingDailyQuota()); }
