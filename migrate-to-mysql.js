'use strict';
/* 一次性迁移：SQLite (data/walkchina.db) -> MySQL (walkchina @3307)
   按结构化分表写入。可重复执行（幂等：先清空 MySQL 业务表）。 */
const { DatabaseSync } = require('node:sqlite');
const M = require('./db-mysql');

async function main() {
  console.log('[migrate] 初始化 MySQL 表结构...');
  await M.initSchema();

  const sq = new DatabaseSync('data/walkchina.db', { readOnly: true });
  // 清空 MySQL 业务表（幂等）
  const mysql = require('mysql2/promise');
  const pool = mysql.createPool({ host:'127.0.0.1', port:3307, user:'walkchina', password:'walkchina123', database:'walkchina' });
  for (const t of ['sessions','visited','reservations','rail_orders','expenses','user_kv','posts','settings','user_profiles','users']) {
    await pool.query('DELETE FROM ' + t);
  }

  // 迁移用户 + 档案
  const users = sq.prepare('SELECT * FROM users').all();
  console.log('[migrate] 用户数:', users.length);
  for (const u of users) {
    await M.insertUser({ id:u.id, username:u.username, pwd:u.pwd, role:u.role, nick:u.nick,
      status:u.status, createdAt:u.createdAt,
      realName:u.realName, phone:u.phone, idNo:u.idNo, gender:u.gender, birthday:u.birthday,
      city:u.city, occupation:u.occupation, salary:u.salary, company:u.company, level:u.level,
      avatar:u.avatar, note:u.note });
  }
  // 迁移会话
  const sessions = sq.prepare('SELECT * FROM sessions').all();
  for (const s of sessions) await M.addSession(s.token, s.user_id);
  console.log('[migrate] 会话数:', sessions.length);

  // 迁移用户业务数据（分表）
  const ud = sq.prepare('SELECT * FROM user_data').all();
  const byUser = {};
  ud.forEach(r => { (byUser[r.user_id] = byUser[r.user_id] || {})[r.key] = r.value; });
  for (const uid of Object.keys(byUser)) {
    for (const key of Object.keys(byUser[uid])) {
      let val; try { val = JSON.parse(byUser[uid][key]); } catch (e) { val = byUser[uid][key]; }
      await M.setUserData(uid, key, val);
    }
  }
  console.log('[migrate] 用户数据键:', ud.length);

  // 迁移社区帖子
  const posts = sq.prepare('SELECT * FROM posts').all().map(r => { try { return JSON.parse(r.data); } catch(e){ return null; } }).filter(Boolean);
  await M.replacePosts(posts);
  console.log('[migrate] 帖子数:', posts.length);

  // 迁移设置（notice / catalog）
  const settings = sq.prepare('SELECT * FROM settings').all();
  for (const s of settings) await M.setSetting(s.key, s.value);
  console.log('[migrate] 设置数:', settings.length);

  // 校验
  console.log('\n[migrate] === 校验 ===');
  console.log('用户表:', await M.countTable('users'), '| 档案表:', await M.countTable('user_profiles'),
    '| 足迹:', await M.countTable('visited'), '| 预约:', await M.countTable('reservations'),
    '| 车票订单:', await M.countTable('rail_orders'), '| 记账:', await M.countTable('expenses'),
    '| KV:', await M.countTable('user_kv'), '| 帖子:', await M.countTable('posts'));
  const admin = await M.getUserById('admin');
  console.log('管理员档案:', admin ? `${admin.username}/${admin.nick}/¥${admin.salary}` : '缺失');
  const demoData = await M.getUserData('demo');
  console.log('demo 分表数据:', Object.keys(demoData).join(', '));
  sq.close();
  await pool.end();
  console.log('[migrate] 完成');
}
main().catch(e => { console.error('[migrate] 失败:', e); process.exit(1); });
