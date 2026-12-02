'use strict';
/* 行走中国 · 本地全栈后端
   启动：node server.js   然后访问 http://localhost:3000
   数据：./data/walkchina.db（Node 22 内置 SQLite，无需安装依赖） */
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const DB_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DB_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DB_DIR, 'walkchina.db'));

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  pwd TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  nick TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS user_data(
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY(user_id, key)
);
CREATE TABLE IF NOT EXISTS posts(
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings(
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

/* 用户档案扩展字段（含薪资等），通过迁移兼容已有数据库 */
var USER_EXTRA_COLS = {
  realName: "TEXT DEFAULT ''", phone: "TEXT DEFAULT ''", idNo: "TEXT DEFAULT ''",
  gender: "TEXT DEFAULT ''", birthday: "TEXT DEFAULT ''", city: "TEXT DEFAULT ''",
  occupation: "TEXT DEFAULT ''", salary: "TEXT DEFAULT ''", company: "TEXT DEFAULT ''",
  level: "TEXT DEFAULT '普通会员'", avatar: "TEXT DEFAULT ''", note: "TEXT DEFAULT ''"
};
(function migrateUserCols() {
  var cols = db.prepare('PRAGMA table_info(users)').all().map(function (c) { return c.name; });
  Object.keys(USER_EXTRA_COLS).forEach(function (k) {
    if (cols.indexOf(k) < 0) { try { db.exec('ALTER TABLE users ADD COLUMN ' + k + ' ' + USER_EXTRA_COLS[k]); } catch (e) { } }
  });
})();
var PROFILE_KEYS = Object.keys(USER_EXTRA_COLS).concat(['nick']);

function hashPwd(s) { return crypto.createHash('sha256').update('walkchina:' + String(s || '')).digest('hex'); }
function newToken() { return crypto.randomBytes(24).toString('hex'); }
function newId(prefix) { return prefix + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'); }
function publicUser(u) {
  var out = { id: u.id, username: u.username, role: u.role, nick: u.nick, status: u.status, createdAt: u.createdAt };
  Object.keys(USER_EXTRA_COLS).forEach(function (k) { out[k] = u[k] === undefined || u[k] === null ? (k === 'level' ? '普通会员' : '') : u[k]; });
  return out;
}

var INSERT_USER = 'INSERT INTO users(id,username,pwd,role,nick,status,createdAt) VALUES(?,?,?,?,?,?,?)';
function seed() {
  if (!db.prepare('SELECT id FROM users WHERE username=?').get('admin')) {
    db.prepare(INSERT_USER).run('admin', 'admin', hashPwd('admin123'), 'admin', '系统管理员', 'active', '2026-01-01 09:00');
    db.prepare("UPDATE users SET realName=?,phone=?,city=?,occupation=?,salary=?,company=?,level=?,note=? WHERE id='admin'")
      .run('管理员', '13800000000', '北京', '系统运维', '15000', '行走中国', '超级管理员', '拥有系统全部管理权限');
  }
  if (!db.prepare('SELECT id FROM users WHERE username=?').get('demo')) {
    db.prepare(INSERT_USER).run('demo', 'demo', hashPwd('demo123'), 'user', '旅行达人', 'active', '2026-01-02 10:30');
    db.prepare("UPDATE users SET realName=?,phone=?,gender=?,city=?,occupation=?,salary=?,company=?,level=?,note=? WHERE id='demo'")
      .run('王小美', '13800138000', '女', '郑州', '产品设计师', '12000', '某互联网公司', '黄金会员', '热爱旅行的产品设计师');
  }
  /* 旧库兜底：已存在的演示账号若档案为空，补充示例资料（含薪资） */
  var demoRow = db.prepare('SELECT salary FROM users WHERE username=?').get('demo');
  if (demoRow && !demoRow.salary) {
    db.prepare("UPDATE users SET realName=?,phone=?,gender=?,city=?,occupation=?,salary=?,company=?,level=?,note=? WHERE username='demo'")
      .run('王小美', '13800138000', '女', '郑州', '产品设计师', '12000', '某互联网公司', '黄金会员', '热爱旅行的产品设计师');
  }
  var adminRow = db.prepare('SELECT salary FROM users WHERE username=?').get('admin');
  if (adminRow && !adminRow.salary) {
    db.prepare("UPDATE users SET realName=?,phone=?,city=?,occupation=?,salary=?,company=?,level=?,note=? WHERE username='admin'")
      .run('管理员', '13800000000', '北京', '系统运维', '15000', '行走中国', '超级管理员', '拥有系统全部管理权限');
  }
  if (!db.prepare('SELECT value FROM user_data WHERE user_id=? AND key=?').get('demo', 'visited')) {
    var demo = {
      visited: { chengdu: '2026-03-12', xian: '2026-04-02', hangzhou: '2026-05-18', sanya: '2026-07-06', lijiang: '2026-09-21' },
      res: [{ id: 'rseed1', type: '景点', name: '武侯祠', city: '成都', price: 50, date: '2026-10-02', slot: '上午 09:00-12:00', people: 2, person: '旅行达人', idType: '身份证', idNo: '110101199003077918', phone: '13800138000', companions: [], status: '已确认', order: 'YY26010001', createdAt: '2026-09-20 10:00' }],
      expenses: [
        { id: 'es1', cat: '交通', place: '郑州 → 成都 高铁', amount: 431, date: '2026-09-30', note: '' },
        { id: 'es2', cat: '住宿', place: '春熙路酒店', amount: 420, date: '2026-10-01', note: '' },
        { id: 'es3', cat: '门票', place: '武侯祠', amount: 50, date: '2026-10-02', note: '' },
        { id: 'es4', cat: '美食', place: '老灶火锅', amount: 268, date: '2026-10-02', note: '' },
        { id: 'es5', cat: '门票', place: '都江堰', amount: 80, date: '2026-10-03', note: '' }
      ],
      railOrders: [{ id: 'rs1', order: 'TK26093001', from: '郑州', to: '成都', date: '2026-09-30', fare: 431, transfers: 0, seq: ['zhengzhou', 'chengdu'], status: '待出行', createdAt: '2026-09-20 10:05' }]
    };
    Object.keys(demo).forEach(function (k) {
      db.prepare('INSERT INTO user_data VALUES(?,?,?)').run('demo', k, JSON.stringify(demo[k]));
    });
  }
}
seed();

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise(function (resolve) {
    var b = '';
    req.on('data', function (c) { b += c; });
    req.on('end', function () { try { resolve(JSON.parse(b || '{}')); } catch (e) { resolve({}); } });
  });
}
function currentUser(req) {
  var token = String(req.headers['authorization'] || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  var row = db.prepare('SELECT user_id FROM sessions WHERE token=?').get(token);
  if (!row) return null;
  var u = db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id);
  if (!u || u.status !== 'active') return null;
  return u;
}
function dataOf(userId) {
  var out = {};
  db.prepare('SELECT key,value FROM user_data WHERE user_id=?').all(userId).forEach(function (r) {
    try { out[r.key] = JSON.parse(r.value); } catch (e) { out[r.key] = r.value; }
  });
  return out;
}
function setData(userId, key, value) {
  db.prepare('INSERT INTO user_data(user_id,key,value) VALUES(?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value').run(userId, key, JSON.stringify(value));
}
function allPosts() {
  return db.prepare('SELECT data FROM posts').all().map(function (r) { try { return JSON.parse(r.data); } catch (e) { return null; } }).filter(Boolean);
}
function orderCount() {
  var n = 0;
  db.prepare("SELECT value FROM user_data WHERE key IN ('res','railOrders')").all().forEach(function (r) {
    try { n += JSON.parse(r.value).length; } catch (e) { }
  });
  return n;
}
function serveStatic(req, res, pathname) {
  var rel = pathname === '/' ? '/index.html' : pathname;
  var file = path.resolve(ROOT, '.' + decodeURIComponent(rel));
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(file, function (err, data) {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
    var ext = path.extname(file).toLowerCase();
    var mime = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' }[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

/* ==================== 12306 实时车次 / 真实票价 ====================
   数据来源：12306 官方余票查询页 https://kyfw.12306.cn/otn/leftTicket/init
   说明：展示的是 12306 返回的公布票价（所选席别），不是历史估算值。
   余票、折扣与实际支付金额仍以 12306 下单页为准。 */
const RAIL_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';
const RAIL_REFERER = 'https://kyfw.12306.cn/otn/leftTicket/init';
var railCookie = '', railCookieAt = 0, railStations = null;
var railCache = new Map();
var railFlights = new Map();   // 防重复并发请求

function httpsText(url, headers) {
  return new Promise(function (resolve, reject) {
    https.get(url, { headers: headers || {}, timeout: 12000 }, function (res) {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return httpsText(new URL(res.headers.location, url).href, headers).then(resolve, reject);
      }
      var buf = '';
      res.setEncoding('utf8');
      res.on('data', function (c) { buf += c; });
      res.on('end', function () { resolve({ body: buf, headers: res.headers }); });
    }).on('timeout', function () { reject(new Error('12306 请求超时')); }).on('error', reject);
  });
}
async function railPrepare() {
  if (railStations && railCookie && Date.now() - railCookieAt < 8 * 60 * 1000) return;
  try {
    var init = await httpsText('https://kyfw.12306.cn/otn/leftTicket/init', { 'User-Agent': RAIL_UA });
    var sc = init.headers['set-cookie'] || [];
    railCookie = sc.map(function (x) { return String(x).split(';')[0]; }).join('; ');
    railCookieAt = Date.now();
  } catch (e) { /* 有站点表也能继续尝试 */ }
  if (!railStations) {
    var js = await httpsText('https://kyfw.12306.cn/otn/resources/js/framework/station_name.js', { 'User-Agent': RAIL_UA });
    var m = String(js.body).match(/station_names\s*=\s*'([^']+)'/);
    if (m) {
      var map = {};
      m[1].split('@').forEach(function (part) {
        var p = part.split('|');
        if (p.length >= 3 && p[1] && p[2]) {
          if (!map[p[1]]) map[p[1]] = p[2];
          if (p.length >= 8 && p[7] && !map[p[7]]) map[p[7]] = p[2];
        }
      });
      railStations = map;
    }
  }
}
function railStationCode(name) {
  if (!railStations) return '';
  var n = String(name || '').replace(/市$/, '');
  return railStations[n] || '';
}
function railMin(s) { var p = String(s || '0:0').split(':'); return (+p[0]) * 60 + (+p[1]); }
function railClock(m) { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
/* 12306 结果第 39 字段：每 10 字符一组 = 席别码 + 5 位票价(÷10) + 余量信息 */
function railFares(str) {
  var out = [], s = String(str || '').replace(/\s/g, '');
  for (var i = 0; i + 10 <= s.length; i += 10) {
    var code = s[i], val = parseInt(s.slice(i + 1, i + 6), 10);
    if (isFinite(val) && val > 0) out.push({ code: code, fare: Math.round(val / 10 * 10) / 10 });
  }
  return out;
}
/* 席别码 -> 规范名称（动车 J=一等座、I=商务座；高铁 M=一等座、9=商务座） */
var SEAT_NAMES = { O: '二等座', M: '一等座', J: '一等座', 9: '商务座', I: '商务座', W: '无座', '5': '无座',
  '1': '硬座', '2': '软座', '3': '硬卧', '4': '软卧', '6': '高级软卧' };
/* 用户席别选项 -> 12306 可能的席别码；auto 按车次类型自动选代表席别 */
var SEAT_GROUPS = {
  auto:        { codes: null, hs: ['O', 'M', '9'], normal: ['1', '3', '4'] },
  second:      { codes: ['O'], name: '二等座' },
  first:       { codes: ['M', 'J'], name: '一等座' },
  business:    { codes: ['9', 'I'], name: '商务座' },
  hardseat:    { codes: ['1'], name: '硬座' },
  softseat:    { codes: ['2'], name: '软座' },
  hardsleeper: { codes: ['3'], name: '硬卧' },
  softsleeper: { codes: ['4', '6'], name: '软卧' },
  noseat:      { codes: ['W', '5'], name: '无座' }
};
function railPickFare(code, fares, seat) {
  if (!fares.length) return null;
  var highSpeed = /^[GDC]/.test(code);
  var cfg = SEAT_GROUPS[seat] || SEAT_GROUPS.auto;
  var codes = cfg.codes || (highSpeed ? cfg.hs : cfg.normal);
  for (var i = 0; i < codes.length; i++) {
    var f = fares.filter(function (x) { return x.code === codes[i]; })[0];
    if (f) return { fare: f.fare, seat: SEAT_NAMES[f.code] || cfg.name || f.code, code: f.code };
  }
  /* 自动模式：目标席别都没有时退回最低价；用户指定席别则返回 null（该车次无此席别） */
  if (!cfg.codes) {
    var min = fares.reduce(function (a, b) { return a.fare < b.fare ? a : b; });
    return { fare: min.fare, seat: SEAT_NAMES[min.code] || '其他席别', code: min.code };
  }
  return null;
}
async function queryRailLeg(fromName, toName, date) {
  await railPrepare();
  var fc = railStationCode(fromName), tc = railStationCode(toName);
  if (!fc || !tc) return [];
  var key = fc + '|' + tc + '|' + date;
  var hit = railCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.legs;
  if (railFlights.has(key)) return railFlights.get(key);
  var task = (async function () {
    var url = 'https://kyfw.12306.cn/otn/leftTicket/queryG?leftTicketDTO.train_date=' + encodeURIComponent(date) +
      '&leftTicketDTO.from_station=' + fc + '&leftTicketDTO.to_station=' + tc + '&purpose_codes=ADULT';
    var r = await httpsText(url, {
      'User-Agent': RAIL_UA, 'Cookie': railCookie, 'Referer': RAIL_REFERER,
      'Accept': 'application/json, text/javascript, */*; q=0.01'
    });
    var j;
    try { j = JSON.parse(r.body); } catch (e) { return []; }
    if (!j.status || !j.data || !Array.isArray(j.data.result)) return [];
    var legs = [];
    j.data.result.forEach(function (row) {
      var p = row.split('|');
      if (p.length < 40) return;
      var code = p[3] || '';
      var allFares = railFares(p[39]);                 // 该车次全部席别真实票价
      var autoFare = railPickFare(code, allFares, 'auto');
      if (!autoFare || !/^\d{2}:\d{2}$/.test(p[8])) return;
      var dur = railMin(p[10]);
      if (dur < 10) return;
      var depMin = railMin(p[8]);
      var type = /^[GDC]/.test(code) ? (code[0] === 'C' ? 'D' : code[0]) : 'K';
      legs.push({
        code: code, trainNo: p[2], type: type, dep: p[8], arr: railClock(depMin + dur),
        depMin: depMin, arrMin: depMin + dur, dur: dur,
        fare: autoFare.fare, seat: autoFare.seat, fares: allFares, real: true
      });
    });
    railCache.set(key, { at: Date.now(), legs: legs });
    return legs;
  })();
  railFlights.set(key, task);
  try { return await task; } finally { railFlights.delete(key); }
}
function mapLimit(items, limit, fn) {
  return new Promise(function (resolve) {
    var out = new Array(items.length), i = 0, done = 0;
    function next() {
      if (i >= items.length) { if (done === items.length) resolve(out); return; }
      var idx = i++;
      Promise.resolve(fn(items[idx], idx)).then(function (v) { out[idx] = v; done++; next(); },
        function () { out[idx] = []; done++; next(); });
    }
    for (var k = 0; k < Math.min(limit, items.length); k++) next();
  });
}
function railLeg(a, b, raw) {
  return Object.assign({}, raw, { a: a.id, b: b.id });
}
/* 按用户席别重取一段车票的真实价格；无该席别返回 null */
function seatFare(leg, seat) {
  var f = railPickFare(leg.code, leg.fares || [], seat);
  if (!f) return null;
  return Object.assign({}, leg, { fare: f.fare, seat: f.seat });
}
async function railSearchPlan(from, to, date, hubs, seat) {
  seat = SEAT_GROUPS[seat] ? seat : 'auto';
  var pairs = [[from, to]];
  hubs.forEach(function (h) { if (h.id !== from.id && h.id !== to.id) { pairs.push([from, h]); pairs.push([h, to]); } });
  var h2 = hubs.filter(function (h) { return h.id !== from.id && h.id !== to.id; }).slice(0, 2);
  h2.forEach(function (a) { h2.forEach(function (b) { if (a.id !== b.id) pairs.push([a, b]); }); });
  var seenPair = {}, uniquePairs = [];
  pairs.forEach(function (p) { var k = p[0].id + '>' + p[1].id; if (!seenPair[k]) { seenPair[k] = 1; uniquePairs.push(p); } });
  var results = await mapLimit(uniquePairs, 5, function (p) {
    return queryRailLeg(p[0].n, p[1].n, date).catch(function () { return []; });
  });
  var legMap = {};
  uniquePairs.forEach(function (p, i) {
    /* 按用户席别重定价并剔除无该席别的车次 */
    var priced = (results[i] || []).map(function (l) { return seatFare(l, seat); }).filter(Boolean);
    legMap[p[0].id + '>' + p[1].id] = priced;
  });
  var plans = [];
  function addPlan(seq, legs) {
    var dep = legs[0].depMin, arr = legs[legs.length - 1].arrMin;
    var fare = legs.reduce(function (s, l) { return s + l.fare; }, 0);
    plans.push({
      seq: seq, legs: legs, transfers: legs.length - 1, fare: Math.round(fare * 10) / 10,
      hours: Math.round((arr - dep) / 6) / 10, totalMin: arr - dep, real: true
    });
  }
  (legMap[from.id + '>' + to.id] || []).slice(0, 10).forEach(function (l) {
    addPlan([from.id, to.id], [railLeg(from, to, l)]);
  });
  hubs.forEach(function (h) {
    if (h.id === from.id || h.id === to.id) return;
    var A = legMap[from.id + '>' + h.id] || [], B = legMap[h.id + '>' + to.id] || [];
    var combos = [];
    A.slice(0, 7).forEach(function (l1) {
      B.slice(0, 7).forEach(function (l2) {
        var wait = l2.depMin - l1.arrMin;
        if (wait >= 30 && wait <= 360) combos.push([railLeg(from, h, l1), railLeg(h, to, l2)]);
      });
    });
    combos.sort(function (x, y) { return (x[0].fare + x[1].fare) - (y[0].fare + y[1].fare); });
    combos.slice(0, 5).forEach(function (c) { addPlan([from.id, h.id, to.id], c); });
  });
  h2.forEach(function (h1) {
    h2.forEach(function (h2c) {
      if (h1.id === h2c.id || h1.id === from.id || h2c.id === to.id) return;
      var A = legMap[from.id + '>' + h1.id] || [], M = legMap[h1.id + '>' + h2c.id] || [], B = legMap[h2c.id + '>' + to.id] || [];
      var combos = [];
      A.slice(0, 5).forEach(function (l1) {
        M.slice(0, 5).forEach(function (l2) {
          var w1 = l2.depMin - l1.arrMin;
          if (w1 < 30 || w1 > 360) return;
          B.slice(0, 5).forEach(function (l3) {
            var w2 = l3.depMin - l2.arrMin;
            if (w2 >= 30 && w2 <= 360) combos.push([railLeg(from, h1, l1), railLeg(h1, h2c, l2), railLeg(h2c, to, l3)]);
          });
        });
      });
      combos.sort(function (x, y) {
        var fx = x.reduce(function (s, l) { return s + l.fare; }, 0), fy = y.reduce(function (s, l) { return s + l.fare; }, 0);
        return fx - fy;
      });
      combos.slice(0, 3).forEach(function (c) { addPlan([from.id, h1.id, h2c.id, to.id], c); });
    });
  });
  return plans;
}

async function handle(req, res) {
  var parsed = new URL(req.url, 'http://localhost');
  var pathname = parsed.pathname;
  var method = req.method.toUpperCase();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  if (method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (!pathname.startsWith('/api/')) { serveStatic(req, res, pathname); return; }

  var u = currentUser(req);
  if (pathname === '/api/health' && method === 'GET') return json(res, 200, { ok: true, service: 'walkchina' });

  /* 12306 实时车票：公开接口，返回真实车次、时刻、公布票价 */
  if (pathname === '/api/rail/search' && method === 'GET') {
    var q = parsed.searchParams;
    var fid = q.get('fromId'), tid = q.get('toId'), fnm = q.get('fromName'), tnm = q.get('toName');
    var date = q.get('date') || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      var dd = new Date(); dd.setDate(dd.getDate() + 1);
      date = dd.getFullYear() + '-' + String(dd.getMonth() + 1).padStart(2, '0') + '-' + String(dd.getDate()).padStart(2, '0');
    }
    if (!fid || !tid || !fnm || !tnm || fid === tid) return json(res, 200, { ok: false, msg: '请选择不同的出发地和目的地' });
    var hubs = [];
    try { hubs = JSON.parse(q.get('hubs') || '[]'); } catch (e) { hubs = []; }
    if (!Array.isArray(hubs)) hubs = [];
    hubs = hubs.filter(function (h) { return h && h.id && h.n && h.id !== fid && h.id !== tid; }).slice(0, 5);
    var seat = q.get('seat') || 'auto';
    try {
      var plans = await railSearchPlan({ id: fid, n: fnm }, { id: tid, n: tnm }, date, hubs, seat);
      return json(res, 200, {
        ok: true, source: '12306', date: date, seat: seat, plans: plans,
        fetchedAt: new Date().toLocaleString('zh-CN')
      });
    } catch (e) {
      return json(res, 200, { ok: false, msg: '12306 查询失败：' + (e.message || e) });
    }
  }

  if (pathname === '/api/auth/register' && method === 'POST') {
    var b = await readBody(req);
    var name = String(b.username || '').trim();
    var phone = String(b.phone || '').trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) return json(res, 200, { ok: false, msg: '请填写正确的 11 位手机号' });
    if (name.length < 2) return json(res, 200, { ok: false, msg: '用户名至少 2 个字符' });
    if (!/^[\w\u4e00-\u9fa5]+$/.test(name)) return json(res, 200, { ok: false, msg: '用户名格式不正确' });
    if (String(b.password || '').length < 6) return json(res, 200, { ok: false, msg: '密码至少 6 位' });
    if (db.prepare('SELECT id FROM users WHERE username=?').get(name)) return json(res, 200, { ok: false, msg: '用户名已存在' });
    if (db.prepare('SELECT id FROM users WHERE phone=?').get(phone)) return json(res, 200, { ok: false, msg: '该手机号已注册，请直接登录或换一个手机号' });
    var uid = newId('u');
    db.prepare(INSERT_USER).run(uid, name, hashPwd(b.password), 'user', String(b.nick || name).slice(0, 16) || name, 'active', new Date().toLocaleString('zh-CN'));
    db.prepare('UPDATE users SET phone=? WHERE id=?').run(phone, uid);
    var token = newToken();
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(token, uid, Date.now());
    return json(res, 200, { ok: true, msg: '注册成功', token: token, user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(uid)) });
  }
  if (pathname === '/api/auth/login' && method === 'POST') {
    var lb = await readBody(req);
    var account = String(lb.account || lb.username || '').trim();
    var lu = db.prepare('SELECT * FROM users WHERE username=? OR phone=?').get(account, account);
    if (!lu) return json(res, 200, { ok: false, msg: '用户名或手机号不存在' });
    if (lu.status !== 'active') return json(res, 200, { ok: false, msg: '该账号已被停用' });
    if (lu.pwd !== hashPwd(lb.password)) return json(res, 200, { ok: false, msg: '密码不正确' });
    var lt = newToken();
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(lt, lu.id, Date.now());
    return json(res, 200, { ok: true, msg: '登录成功', token: lt, user: publicUser(lu) });
  }
  if (pathname === '/api/auth/logout' && method === 'POST') {
    var tk = String(req.headers['authorization'] || '').replace(/^Bearer\s+/i, '').trim();
    if (tk) db.prepare('DELETE FROM sessions WHERE token=?').run(tk);
    return json(res, 200, { ok: true });
  }
  if (pathname === '/api/me' && method === 'GET') return json(res, 200, { user: u ? publicUser(u) : null });
  /* 用户自助更新本人档案：仅允许档案字段，禁止越权改角色/状态；手机号保持唯一 */
  if (pathname === '/api/profile' && method === 'PUT') {
    if (!u) return json(res, 401, { ok: false, msg: '请先登录' });
    var pb = await readBody(req);
    if (pb.phone !== undefined) {
      var ph = String(pb.phone).trim();
      if (!/^1[3-9]\d{9}$/.test(ph)) return json(res, 200, { ok: false, msg: '请填写正确的 11 位手机号' });
      var dup = db.prepare('SELECT id FROM users WHERE phone=? AND id<>?').get(ph, u.id);
      if (dup) return json(res, 200, { ok: false, msg: '该手机号已被其他账号使用' });
    }
    var psets = [], pvals = [];
    PROFILE_KEYS.forEach(function (k) { if (Object.prototype.hasOwnProperty.call(pb, k)) { psets.push(k + '=?'); pvals.push(String(pb[k] == null ? '' : pb[k]).slice(0, 500)); } });
    if (psets.length) { pvals.push(u.id); var pstmt = db.prepare('UPDATE users SET ' + psets.join(',') + ' WHERE id=?'); pstmt.run.apply(pstmt, pvals); }
    return json(res, 200, { ok: true, user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(u.id)) });
  }

  if (pathname === '/api/data' && method === 'GET') return json(res, 200, u ? dataOf(u.id) : {});
  var dm = pathname.match(/^\/api\/data\/([A-Za-z0-9_-]+)$/);
  if (dm && method === 'PUT') {
    if (!u) return json(res, 401, { ok: false, msg: '请先登录' });
    setData(u.id, dm[1], await readBody(req));
    return json(res, 200, { ok: true });
  }
  if (pathname === '/api/posts' && method === 'GET') return json(res, 200, allPosts());
  if (pathname === '/api/posts' && method === 'PUT') {
    if (!u) return json(res, 401, { ok: false, msg: '请先登录' });
    var list = await readBody(req);
    if (!Array.isArray(list)) return json(res, 400, { ok: false });
    db.prepare('DELETE FROM posts').run();
    var ins = db.prepare('INSERT INTO posts(id,data,createdAt) VALUES(?,?,?)');
    list.forEach(function (p) { ins.run(String(p.id), JSON.stringify(p), String(p.time || '')); });
    return json(res, 200, { ok: true });
  }
  var dp = pathname.match(/^\/api\/posts\/([^/]+)$/);
  if (dp && method === 'DELETE') {
    if (!u || u.role !== 'admin') return json(res, 403, { ok: false, msg: '需要管理员权限' });
    db.prepare('DELETE FROM posts WHERE id=?').run(decodeURIComponent(dp[1]));
    return json(res, 200, { ok: true });
  }
  if (pathname === '/api/notice' && method === 'GET') {
    var nr = db.prepare('SELECT value FROM settings WHERE key=?').get('notice');
    return json(res, 200, { text: nr ? nr.value : '' });
  }
  if (pathname === '/api/notice' && method === 'PUT') {
    if (!u || u.role !== 'admin') return json(res, 403, { ok: false, msg: '需要管理员权限' });
    var nb = await readBody(req);
    db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('notice', String(nb.text || ''));
    return json(res, 200, { ok: true });
  }

  /* ---------- 管理员接口 ---------- */
  if (pathname === '/api/admin/stats' && method === 'GET') {
    if (!u || u.role !== 'admin') return json(res, 403, { ok: false });
    var allU = db.prepare('SELECT * FROM users').all();
    var salaries = allU.map(function (x) { return parseFloat(x.salary) || 0; }).filter(function (n) { return n > 0; });
    var totalSalary = salaries.reduce(function (a, b) { return a + b; }, 0);
    var byCity = {}, byOccupation = {};
    allU.forEach(function (x) {
      var ct = x.city || '未填写', ob = x.occupation || '未填写';
      byCity[ct] = (byCity[ct] || 0) + 1; byOccupation[ob] = (byOccupation[ob] || 0) + 1;
    });
    return json(res, 200, {
      users: allU.length, activeUsers: allU.filter(function (x) { return x.status === 'active'; }).length,
      admins: allU.filter(function (x) { return x.role === 'admin'; }).length,
      posts: db.prepare('SELECT COUNT(*) AS n FROM posts').get().n, orders: orderCount(),
      salaryTotal: Math.round(totalSalary), salaryAvg: salaries.length ? Math.round(totalSalary / salaries.length) : 0,
      salaryCount: salaries.length, byCity: byCity, byOccupation: byOccupation
    });
  }
  if (pathname === '/api/admin/users' && method === 'GET') {
    if (!u || u.role !== 'admin') return json(res, 403, { ok: false });
    return json(res, 200, { users: db.prepare('SELECT * FROM users ORDER BY createdAt').all().map(publicUser) });
  }
  var du = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (du && method === 'PUT') {
    if (!u || u.role !== 'admin') return json(res, 403, { ok: false });
    var id = decodeURIComponent(du[1]), ub = await readBody(req);
    var target = db.prepare('SELECT * FROM users WHERE id=?').get(id);
    if (!target) return json(res, 404, { ok: false });
    var admins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND status='active'").get().n;
    if (ub.role && target.role === 'admin' && ub.role === 'user' && admins <= 1) return json(res, 200, { ok: false, msg: '至少保留一位管理员' });
    if (ub.status === 'disabled' && target.role === 'admin' && admins <= 1) return json(res, 200, { ok: false, msg: '不能停用唯一的管理员' });
    /* 档案字段 + 角色 + 状态，白名单更新 */
    var sets = [], vals = [];
    PROFILE_KEYS.forEach(function (k) { if (Object.prototype.hasOwnProperty.call(ub, k)) { sets.push(k + '=?'); vals.push(String(ub[k] == null ? '' : ub[k]).slice(0, 500)); } });
    ['role', 'status'].forEach(function (k) { if (ub[k]) { sets.push(k + '=?'); vals.push(ub[k]); } });
    if (sets.length) { vals.push(id); var ustmt = db.prepare('UPDATE users SET ' + sets.join(',') + ' WHERE id=?'); ustmt.run.apply(ustmt, vals); }
    return json(res, 200, { ok: true, user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(id)) });
  }
  /* 新增用户（后台） */
  if (pathname === '/api/admin/users' && method === 'POST') {
    if (!u || u.role !== 'admin') return json(res, 403, { ok: false });
    var cb = await readBody(req), cname = String(cb.username || '').trim();
    if (cname.length < 2) return json(res, 200, { ok: false, msg: '用户名至少 2 个字符' });
    if (!/^[\w\u4e00-\u9fa5]+$/.test(cname)) return json(res, 200, { ok: false, msg: '用户名格式不正确' });
    if (String(cb.password || '').length < 6) return json(res, 200, { ok: false, msg: '密码至少 6 位' });
    if (db.prepare('SELECT id FROM users WHERE username=?').get(cname)) return json(res, 200, { ok: false, msg: '用户名已存在' });
    var cuid = newId('u');
    db.prepare(INSERT_USER).run(cuid, cname, hashPwd(cb.password), cb.role === 'admin' ? 'admin' : 'user', String(cb.nick || cname).slice(0, 16) || cname, 'active', new Date().toLocaleString('zh-CN'));
    var csets = [], cvals = [];
    PROFILE_KEYS.forEach(function (k) { if (Object.prototype.hasOwnProperty.call(cb, k)) { csets.push(k + '=?'); cvals.push(String(cb[k] == null ? '' : cb[k]).slice(0, 500)); } });
    if (csets.length) { cvals.push(cuid); var cstmt = db.prepare('UPDATE users SET ' + csets.join(',') + ' WHERE id=?'); cstmt.run.apply(cstmt, cvals); }
    return json(res, 200, { ok: true, user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(cuid)) });
  }
  /* 删除用户（后台）：不能删自己、不能删最后一个管理员 */
  if (du && method === 'DELETE') {
    if (!u || u.role !== 'admin') return json(res, 403, { ok: false });
    var did = decodeURIComponent(du[1]);
    var dt = db.prepare('SELECT * FROM users WHERE id=?').get(did);
    if (!dt) return json(res, 404, { ok: false });
    if (did === u.id) return json(res, 200, { ok: false, msg: '不能删除当前登录账号' });
    if (dt.role === 'admin' && db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND status='active'").get().n <= 1) return json(res, 200, { ok: false, msg: '至少保留一位管理员' });
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(did);
    db.prepare('DELETE FROM user_data WHERE user_id=?').run(did);
    db.prepare('DELETE FROM users WHERE id=?').run(did);
    return json(res, 200, { ok: true });
  }
  /* 系统目录数据（城市/景点等），管理员可整体覆盖，所有人可读 */
  if (pathname === '/api/catalog' && method === 'GET') {
    var cr = db.prepare('SELECT value FROM settings WHERE key=?').get('catalog');
    var catalog = null;
    try { catalog = cr ? JSON.parse(cr.value) : null; } catch (e) { catalog = null; }
    return json(res, 200, { ok: true, catalog: catalog });
  }
  if (pathname === '/api/catalog' && method === 'PUT') {
    if (!u || u.role !== 'admin') return json(res, 403, { ok: false });
    var cb2 = await readBody(req);
    if (!Array.isArray(cb2.catalog)) return json(res, 200, { ok: false, msg: '目录数据格式不正确' });
    db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('catalog', JSON.stringify(cb2.catalog));
    return json(res, 200, { ok: true });
  }
  /* 目录重置：恢复内置数据 */
  if (pathname === '/api/catalog/reset' && method === 'POST') {
    if (!u || u.role !== 'admin') return json(res, 403, { ok: false });
    db.prepare('DELETE FROM settings WHERE key=?').run('catalog');
    return json(res, 200, { ok: true });
  }
  if (pathname === '/api/admin/data' && method === 'GET') {
    if (!u || u.role !== 'admin') return json(res, 403, { ok: false });
    var rows = db.prepare('SELECT * FROM users').all().map(function (x) { return { user: publicUser(x), data: dataOf(x.id) }; });
    return json(res, 200, { rows: rows });
  }
  if (pathname === '/api/admin/order' && method === 'PUT') {
    if (!u || u.role !== 'admin') return json(res, 403, { ok: false });
    var ob = await readBody(req), key = ob.key === 'railOrders' ? 'railOrders' : 'res';
    var row = db.prepare('SELECT value FROM user_data WHERE user_id=? AND key=?').get(ob.userId, key);
    if (!row) return json(res, 200, { ok: false, msg: '订单不存在' });
    var arr = JSON.parse(row.value);
    arr.forEach(function (r) {
      if (r.id !== ob.orderId) return;
      if (ob.status) r.status = ob.status;
      if (ob.verify) r.verify = ob.verify;
      if (ob.verify === '已核验') r.status = '已核验';
      if (ob.verify === '驳回') r.status = '核验未通过';
      if (ob.verify) r.verifiedAt = new Date().toLocaleString('zh-CN');
    });
    setData(ob.userId, key, arr);
    return json(res, 200, { ok: true });
  }
  return json(res, 404, { ok: false, msg: 'Not found' });
}

http.createServer(function (req, res) {
  handle(req, res).catch(function (e) {
    console.error('[server]', e);
    try { json(res, 500, { ok: false, msg: String(e.message || e) }); } catch (x) { }
  });
}).listen(PORT, function () {
  console.log('行走中国后端已启动: http://localhost:' + PORT);
  console.log('管理员: admin / admin123    演示用户: demo / demo123');
  console.log('数据库: ' + path.join(DB_DIR, 'walkchina.db'));
});
