'use strict';
/* 行走中国 · MySQL 数据层（结构化分表）
   数据库: walkchina @ 127.0.0.1:3307   用户: walkchina / walkchina123
   表: users / user_profiles / sessions / visited / reservations / rail_orders
       expenses / user_kv / posts / settings
   设计原则：把原先塞在 user_data(JSON) 里的数据拆成语义清晰的多张表，
   同时保留 user_kv 兜底，兼容前端所有 data key（plan/routes/budgetCaps 等）。 */
const mysql = require('mysql2/promise');

const DB_CFG = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3307),
  user: process.env.DB_USER || 'walkchina',
  password: process.env.DB_PASSWORD || 'walkchina123',
  database: process.env.DB_NAME || 'walkchina',
  charset: 'utf8mb4',
  waitForConnections: true,
  connectionLimit: 10
};
let pool = null;
function getPool() {
  if (!pool) pool = mysql.createPool(DB_CFG);
  return pool;
}
async function q(sql, params) {
  const [rows] = await getPool().execute(sql, params || []);
  return rows;
}

/* ---------- 建表（结构化分表）---------- */
async function initSchema() {
  const p = getPool();
  await p.query(`
    CREATE TABLE IF NOT EXISTS users (
      id VARCHAR(64) PRIMARY KEY,
      username VARCHAR(64) NOT NULL UNIQUE,
      pwd VARCHAR(128) NOT NULL,
      role VARCHAR(20) NOT NULL DEFAULT 'user',
      nick VARCHAR(100) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'active',
      createdAt VARCHAR(40) NOT NULL,
      INDEX idx_username (username), INDEX idx_role (role)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await p.query(`
    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id VARCHAR(64) PRIMARY KEY,
      realName VARCHAR(80) DEFAULT '', phone VARCHAR(30) DEFAULT '',
      idNo VARCHAR(60) DEFAULT '', gender VARCHAR(20) DEFAULT '',
      birthday VARCHAR(30) DEFAULT '', city VARCHAR(80) DEFAULT '',
      occupation VARCHAR(80) DEFAULT '', salary VARCHAR(40) DEFAULT '',
      company VARCHAR(120) DEFAULT '', level VARCHAR(40) DEFAULT '普通会员',
      avatar VARCHAR(255) DEFAULT '', note VARCHAR(500) DEFAULT '',
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      INDEX idx_phone (phone), INDEX idx_city (city)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await p.query(`
    CREATE TABLE IF NOT EXISTS sessions (
      token VARCHAR(128) PRIMARY KEY,
      user_id VARCHAR(64) NOT NULL,
      created_at BIGINT NOT NULL,
      INDEX idx_uid (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await p.query(`
    CREATE TABLE IF NOT EXISTS visited (
      user_id VARCHAR(64) NOT NULL, city_id VARCHAR(64) NOT NULL,
      visited_date VARCHAR(30) DEFAULT '',
      PRIMARY KEY (user_id, city_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await p.query(`
    CREATE TABLE IF NOT EXISTS reservations (
      id VARCHAR(64) PRIMARY KEY, user_id VARCHAR(64) NOT NULL,
      type VARCHAR(40) DEFAULT '', name VARCHAR(120) DEFAULT '', city VARCHAR(80) DEFAULT '',
      price VARCHAR(40) DEFAULT '', date VARCHAR(30) DEFAULT '', slot VARCHAR(80) DEFAULT '',
      people VARCHAR(20) DEFAULT '', person VARCHAR(80) DEFAULT '',
      id_type VARCHAR(30) DEFAULT '', id_no VARCHAR(60) DEFAULT '', phone VARCHAR(30) DEFAULT '',
      companions LONGTEXT NULL, official_no VARCHAR(80) DEFAULT '',
      status VARCHAR(30) DEFAULT '', verify VARCHAR(30) DEFAULT '',
      verified_at VARCHAR(40) DEFAULT '', created_at VARCHAR(40) DEFAULT '',
      extra LONGTEXT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      INDEX idx_uid (user_id), INDEX idx_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await p.query(`
    CREATE TABLE IF NOT EXISTS rail_orders (
      id VARCHAR(64) PRIMARY KEY, user_id VARCHAR(64) NOT NULL,
      order_no VARCHAR(80) DEFAULT '', from_city VARCHAR(80) DEFAULT '', to_city VARCHAR(80) DEFAULT '',
      date VARCHAR(30) DEFAULT '', fare VARCHAR(40) DEFAULT '', transfers VARCHAR(20) DEFAULT '',
      seq LONGTEXT NULL, status VARCHAR(30) DEFAULT '', verify VARCHAR(30) DEFAULT '',
      verified_at VARCHAR(40) DEFAULT '', created_at VARCHAR(40) DEFAULT '', extra LONGTEXT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      INDEX idx_uid (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await p.query(`
    CREATE TABLE IF NOT EXISTS expenses (
      id VARCHAR(64) PRIMARY KEY, user_id VARCHAR(64) NOT NULL,
      cat VARCHAR(40) DEFAULT '', place VARCHAR(180) DEFAULT '',
      amount VARCHAR(40) DEFAULT '', date VARCHAR(30) DEFAULT '', note VARCHAR(300) DEFAULT '',
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      INDEX idx_uid (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await p.query(`
    CREATE TABLE IF NOT EXISTS user_kv (
      user_id VARCHAR(64) NOT NULL, k VARCHAR(64) NOT NULL, value LONGTEXT NOT NULL,
      PRIMARY KEY (user_id, k),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await p.query(`
    CREATE TABLE IF NOT EXISTS posts (
      id VARCHAR(64) PRIMARY KEY, data LONGTEXT NOT NULL, createdAt VARCHAR(40) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await p.query(`
    CREATE TABLE IF NOT EXISTS settings (
      k VARCHAR(64) PRIMARY KEY, value LONGTEXT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  // 自动升级旧库中的 TEXT 字段为 LONGTEXT（TEXT 上限 64KB，城市目录等大 JSON 会超）
  var upgrades = [
    'ALTER TABLE settings MODIFY COLUMN value LONGTEXT NOT NULL',
    'ALTER TABLE user_kv MODIFY COLUMN value LONGTEXT NOT NULL',
    'ALTER TABLE posts MODIFY COLUMN data LONGTEXT NOT NULL',
    'ALTER TABLE reservations MODIFY COLUMN companions LONGTEXT NULL',
    'ALTER TABLE reservations MODIFY COLUMN extra LONGTEXT NULL',
    'ALTER TABLE rail_orders MODIFY COLUMN seq LONGTEXT NULL',
    'ALTER TABLE rail_orders MODIFY COLUMN extra LONGTEXT NULL'
  ];
  for (var i = 0; i < upgrades.length; i++) {
    try { await p.query(upgrades[i]); } catch (e) { /* 旧表可能不存在，忽略 */ }
  }
}

const PROFILE_FIELDS = ['realName','phone','idNo','gender','birthday','city','occupation','salary','company','level','avatar','note'];

/* ---------- 用户相关 ---------- */
async function getUserById(id) {
  const rows = await q(`SELECT u.*, p.realName,p.phone,p.idNo,p.gender,p.birthday,p.city,p.occupation,
    p.salary,p.company,p.level,p.avatar,p.note
    FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id WHERE u.id=?`, [id]);
  return rows[0] || null;
}
async function getUserByAccount(account) {
  const rows = await q(`SELECT u.*, p.realName,p.phone,p.idNo,p.gender,p.birthday,p.city,p.occupation,
    p.salary,p.company,p.level,p.avatar,p.note
    FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id
    WHERE u.username=? OR p.phone=? LIMIT 1`, [account, account]);
  return rows[0] || null;
}
async function allUsers() {
  return q(`SELECT u.*, p.realName,p.phone,p.idNo,p.gender,p.birthday,p.city,p.occupation,
    p.salary,p.company,p.level,p.avatar,p.note
    FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id ORDER BY u.createdAt`);
}
async function insertUser(u) {
  await q('INSERT INTO users(id,username,pwd,role,nick,status,createdAt) VALUES(?,?,?,?,?,?,?)',
    [u.id, u.username, u.pwd, u.role || 'user', u.nick, u.status || 'active', u.createdAt || new Date().toLocaleString('zh-CN')]);
  await q(`INSERT INTO user_profiles(user_id,${PROFILE_FIELDS.join(',')}) VALUES(?,${PROFILE_FIELDS.map(()=>'?').join(',')})`,
    [u.id].concat(PROFILE_FIELDS.map(k => u[k] == null ? (k === 'level' ? '普通会员' : '') : String(u[k]))));
}
async function updateUser(id, patch) {
  const uKeys = Object.keys(patch).filter(k => ['username','pwd','role','nick','status'].includes(k));
  const pKeys = Object.keys(patch).filter(k => PROFILE_FIELDS.includes(k));
  if (uKeys.length) await q('UPDATE users SET ' + uKeys.map(k=>k+'=?').join(',') + ' WHERE id=?', uKeys.map(k=>patch[k]).concat([id]));
  if (pKeys.length) {
    await q(`INSERT INTO user_profiles(user_id,${pKeys.join(',')}) VALUES(?,${pKeys.map(()=>'?').join(',')})
      ON DUPLICATE KEY UPDATE ${pKeys.map(k=>k+'=VALUES('+k+')').join(',')}`,
      [id].concat(pKeys.map(k => patch[k] == null ? '' : String(patch[k]))));
  }
}
async function deleteUser(id) {
  await q('DELETE FROM sessions WHERE user_id=?', [id]);
  await q('DELETE FROM users WHERE id=?', [id]); // 外键级联删除子表
}

/* ---------- 会话 ---------- */
async function sessionUser(token) {
  const rows = await q('SELECT user_id FROM sessions WHERE token=?', [token]);
  return rows.length ? getUserById(rows[0].user_id) : null;
}
async function addSession(token, uid) { await q('INSERT INTO sessions VALUES(?,?,?)', [token, uid, Date.now()]); }
async function delSession(token) { await q('DELETE FROM sessions WHERE token=?', [token]); }

/* ---------- 用户业务数据：分表 + KV 兜底 ---------- */
async function getUserData(userId) {
  const out = {};
  const kv = await q('SELECT k,value FROM user_kv WHERE user_id=?', [userId]);
  kv.forEach(r => { try { out[r.k] = JSON.parse(r.value); } catch (e) { out[r.k] = r.value; } });
  const vis = await q('SELECT city_id,visited_date FROM visited WHERE user_id=?', [userId]);
  if (vis.length) {
    out.visited = {};
    vis.forEach(r => out.visited[r.city_id] = r.visited_date);
  }
  const res = await q('SELECT * FROM reservations WHERE user_id=?', [userId]);
  if (res.length) out.res = res.map(rowToReservation);
  const rail = await q('SELECT * FROM rail_orders WHERE user_id=?', [userId]);
  if (rail.length) out.railOrders = rail.map(rowToRail);
  const exp = await q('SELECT * FROM expenses WHERE user_id=?', [userId]);
  if (exp.length) out.expenses = exp.map(r => ({ id:r.id, cat:r.cat, place:r.place, amount:r.amount, date:r.date, note:r.note }));
  return out;
}
function rowToReservation(r) {
  const o = { id:r.id, type:r.type, name:r.name, city:r.city, price:r.price, date:r.date, slot:r.slot,
    people:r.people, person:r.person, idType:r.id_type, idNo:r.id_no, phone:r.phone,
    status:r.status, order:r.official_no, verify:r.verify, verifiedAt:r.verified_at, createdAt:r.created_at };
  try { o.companions = JSON.parse(r.companions || '[]'); } catch (e) { o.companions = []; }
  if (r.extra) { try { Object.assign(o, JSON.parse(r.extra)); } catch (e) {} }
  return o;
}
function rowToRail(r) {
  const o = { id:r.id, order:r.order_no, from:r.from_city, to:r.to_city, date:r.date, fare:r.fare,
    transfers:r.transfers, status:r.status, verify:r.verify, verifiedAt:r.verified_at, createdAt:r.created_at };
  try { o.seq = JSON.parse(r.seq || '[]'); } catch (e) { o.seq = []; }
  if (r.extra) { try { Object.assign(o, JSON.parse(r.extra)); } catch (e) {} }
  return o;
}
async function setUserData(userId, key, value) {
  if (key === 'visited' && value && typeof value === 'object') {
    await q('DELETE FROM visited WHERE user_id=?', [userId]);
    const entries = Object.keys(value);
    for (const cid of entries) await q('INSERT INTO visited(user_id,city_id,visited_date) VALUES(?,?,?)', [userId, cid, String(value[cid])]);
    return;
  }
  // 把非固定列的扩展字段并入 extra，读取时由 rowTo* 合并回对象
  const packExtra = (o, keys) => {
    const e = Object.assign({}, o.extra || {});
    keys.forEach(k => { if (o[k] !== undefined) e[k] = o[k]; });
    return JSON.stringify(e);
  };
  if (key === 'res' && Array.isArray(value)) {
    await q('DELETE FROM reservations WHERE user_id=?', [userId]);
    for (const o of value) {
      await q(`INSERT INTO reservations(id,user_id,type,name,city,price,date,slot,people,person,id_type,id_no,phone,companions,official_no,status,verify,verified_at,created_at,extra)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [o.id, userId, o.type||'', o.name||'', o.city||'', String(o.price||''), o.date||'', o.slot||'',
         String(o.people||''), o.person||'', o.idType||'', o.idNo||'', o.phone||'',
         JSON.stringify(o.companions||[]), o.order||'', o.status||'', o.verify||'', o.verifiedAt||'', o.createdAt||'',
         packExtra(o, ['officialNo','userId','userNick','remark'])]);
    }
    return;
  }
  if (key === 'railOrders' && Array.isArray(value)) {
    await q('DELETE FROM rail_orders WHERE user_id=?', [userId]);
    for (const o of value) {
      await q(`INSERT INTO rail_orders(id,user_id,order_no,from_city,to_city,date,fare,transfers,seq,status,verify,verified_at,created_at,extra)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [o.id, userId, o.order||'', o.from||'', o.to||'', o.date||'', String(o.fare||''), String(o.transfers||''),
         JSON.stringify(o.seq||[]), o.status||'', o.verify||'', o.verifiedAt||'', o.createdAt||'',
         packExtra(o, ['officialNo','userId','userNick','remark'])]);
    }
    return;
  }
  if (key === 'expenses' && Array.isArray(value)) {
    await q('DELETE FROM expenses WHERE user_id=?', [userId]);
    for (const o of value) await q('INSERT INTO expenses(id,user_id,cat,place,amount,date,note) VALUES(?,?,?,?,?,?,?)',
      [o.id, userId, o.cat||'', o.place||'', String(o.amount||''), o.date||'', o.note||'']);
    return;
  }
  await q(`INSERT INTO user_kv(user_id,k,value) VALUES(?,?,?)
    ON DUPLICATE KEY UPDATE value=VALUES(value)`, [userId, key, JSON.stringify(value)]);
}

/* ---------- 社区 / 设置 ---------- */
async function allPosts() {
  const rows = await q('SELECT data FROM posts');
  return rows.map(r => { try { return JSON.parse(r.data); } catch (e) { return null; } }).filter(Boolean);
}
async function replacePosts(list) {
  await q('DELETE FROM posts');
  for (const p of list) await q('INSERT INTO posts(id,data,createdAt) VALUES(?,?,?)', [String(p.id), JSON.stringify(p), String(p.time||'')]);
}
async function delPost(id) { await q('DELETE FROM posts WHERE id=?', [id]); }
async function getSetting(k) {
  const rows = await q('SELECT value FROM settings WHERE k=?', [k]);
  return rows.length ? rows[0].value : null;
}
async function setSetting(k, value) {
  await q('INSERT INTO settings(k,value) VALUES(?,?) ON DUPLICATE KEY UPDATE value=VALUES(value)', [k, String(value)]);
}
async function delSetting(k) { await q('DELETE FROM settings WHERE k=?', [k]); }
async function orderCount() {
  const a = await q('SELECT COUNT(*) AS n FROM reservations');
  const b = await q('SELECT COUNT(*) AS n FROM rail_orders');
  return a[0].n + b[0].n;
}
async function countTable(t) { const r = await q('SELECT COUNT(*) AS n FROM ' + t); return r[0].n; }

module.exports = {
  initSchema, getUserById, getUserByAccount, allUsers, insertUser, updateUser, deleteUser,
  sessionUser, addSession, delSession, getUserData, setUserData,
  allPosts, replacePosts, delPost, getSetting, setSetting, delSetting,
  orderCount, countTable, PROFILE_FIELDS
};
