// โหมดทดลองในเครื่อง: เปิดเว็บที่ http://127.0.0.1:5200 ใช้ฐานข้อมูลจำลอง (ปิดแล้วข้อมูลหาย)
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { openDb, rpc, TEACHER } from './pg.mjs';

const PORT = Number(process.env.PORT) || 5200;
const root = fileURLToPath(new URL('..', import.meta.url));
const site = path.join(root, 'docs');
const seed = path.join(root, 'private/seed.sql');
const db = await openDb(existsSync(seed) ? readFileSync(seed, 'utf8') : '');

// นักเรียนสมมติ: 90001-90006 เลขบัตร 1111111111111
const students = ['สมชาย', 'สมหญิง', 'มานะ', 'มานี', 'ปิติ', 'ชูใจ'].map((first_name, i) => ({
  sid: String(90001 + i), cid: '1111111111111', no: String(i + 1), grade: 'ม.6', room: i < 3 ? '1' : '2', first_name, last_name: 'ตัวอย่าง', nickname: first_name }));
await rpc(db, 'teacher_save_students', { p_rows: students }, TEACHER);
const data = await rpc(db, 'teacher_data', {}, TEACHER);
for (const s of data.subjects) await rpc(db, 'teacher_enroll', { p_subject: s.id, p_sids: students.map(x => x.sid), p_on: true }, TEACHER);
for (const q of data.quizzes) await rpc(db, 'teacher_save_quiz', { p: { ...q, status: 'open' } }, TEACHER);
// ตัวอย่างรายการคะแนนที่ผูกกับแบบทดสอบ Pre-Final (ปลายภาค เต็ม 10) ให้เห็นว่าคะแนนเข้าสมุดอย่างไร
const pre = data.quizzes.find(q => /Pre-Final/.test(q.title));
if (pre && process.env.DEMO !== '0') await rpc(db, 'teacher_save_item', { p: { subject_id: pre.subject_id, period: 4, title: 'สอบก่อนปลายภาค (Pre-Final)', max_score: 10, quiz_id: pre.id } }, TEACHER);

// ตัวอย่างวิดีโอควิซ (วิดีโอจำลอง) ให้ลองได้ทันที  ปิดได้ด้วย DEMO=0
const sub = data.subjects[0]?.id;
const modules = (process.env.MODULES ?? 'video,live').split(',');
if (sub && process.env.DEMO !== '0' && modules.includes('video')) {
  const lesson = await rpc(db, 'teacher_video_save_lesson', { p: { subject_id: sub, title: 'ตัวอย่าง: โฟโตอิเล็กทริก (วิดีโอจำลอง)', youtube_id: 'demo-intro', duration: 40 } }, TEACHER);
  const q = (at_second, type, text, extra) => rpc(db, 'teacher_video_save_question', { p: { lesson_id: lesson, at_second, type, text, points: 1, ...extra } }, TEACHER);
  await q(6, 'mc', 'อนุภาคที่หลุดออกจากผิวโลหะคืออะไร', { options: ['โปรตอน', 'อิเล็กตรอน', 'นิวตรอน'], accepted: 1 });
  await q(20, 'tf', 'เพิ่มความเข้มแสงแล้วพลังงานจลน์สูงสุดเพิ่มตาม', { accepted: false });
  await rpc(db, 'teacher_video_status', { p_lesson: lesson, p_status: 'open' }, TEACHER);
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store' }); res.end(body); };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'POST' && url.pathname.startsWith('/rpc/')) {
    let body = '';
    for await (const chunk of req) body += chunk;
    try {
      const out = await rpc(db, url.pathname.slice(5), JSON.parse(body || '{}'), req.headers['x-dev-user'] || null);
      send(res, 200, JSON.stringify({ data: out }));
    } catch (e) { send(res, 400, JSON.stringify({ message: e.message, code: e.code })); }
    return;
  }
  const file = path.join(site, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(site + path.sep) || !existsSync(file) || !statSync(file).isFile()) return send(res, 404, 'not found', 'text/plain');
  send(res, 200, readFileSync(file), TYPES[path.extname(file)] || 'application/octet-stream');
}).listen(PORT, '127.0.0.1', () => console.log('http://127.0.0.1:' + PORT));
