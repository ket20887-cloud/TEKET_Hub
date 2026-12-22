// ทดสอบฐานข้อมูล: สิทธิ์ การเข้าระบบ การตรวจคะแนน (ข้อมูลสมมติทั้งหมด)
import assert from 'node:assert/strict';
import { openDb, rpc, TEACHER } from './pg.mjs';

const db = await openDb();
let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };
const refused = async (p, msg) => { await assert.rejects(p, undefined, msg); n++; };
const t = (fn, args) => rpc(db, fn, args, TEACHER);
const a = (fn, args) => rpc(db, fn, args, null);

// คนที่ไม่ใช่ครูทำอะไรฝั่งครูไม่ได้ และอ่านตารางตรง ๆ ไม่ได้
await refused(a('teacher_data'), 'anon เรียกฟังก์ชันครูไม่ได้');
await refused(rpc(db, 'teacher_data', {}, '00000000-0000-4000-8000-000000000009'), 'บัญชีอื่นไม่ใช่ครู');
for (const role of ['anon', 'authenticated']) {
  for (const table of ['students', 'questions', 'attempts', 'teachers', 'scores']) {
    await refused(db.transaction(async tx => { await tx.exec(`set local role ${role}`); await tx.query(`select * from public.${table}`); }),
      `${role} อ่านตาราง ${table} ไม่ได้`);
  }
}

const sub = await t('teacher_save_subject', { p: { code: 'ว00001', name: 'วิชาทดสอบ', show_rank: true, show_grade: true } });
const saved = await t('teacher_save_students', { p_rows: [
  { sid: '11111', cid: '1-1111-11111-11-1', no: '1', grade: 'ม.6', room: '1', first_name: 'ก' },
  { sid: '22222', cid: '2222222222222', no: '2', grade: 'ม.6', room: '1', first_name: 'ข' },
  { sid: '33333', cid: '333', no: '3', grade: 'ม.6', room: '1', first_name: 'ค' }] });
ok(saved.added === 2 && saved.errors.length === 1, 'เลขบัตรไม่ครบถูกปฏิเสธ');
const data = await t('teacher_data');
ok(!JSON.stringify(data).includes('cid'), 'ไม่มีเลขบัตรส่งกลับแม้เป็นครู');
await t('teacher_enroll', { p_subject: sub, p_sids: ['11111', '22222'], p_on: true });

const quiz = await t('teacher_save_quiz', { p: { subject_id: sub, title: 'ทดสอบ', max_attempts: 2, status: 'open' } });
const parts = [
  { id: 'num', type: 'numeric', label: 'ค่า', points: 2 },
  { id: 'ch', type: 'choice', label: 'เลือก', options: ['ก', 'ข'], points: 1 },
  { id: 'mu', type: 'multi', label: 'เลือกสอง', options: ['A', 'B', 'C'], pick: 2, points: 2 },
  { id: 'tx', type: 'text', label: 'พิมพ์', points: 1 }];
const key = { num: { value: 3.25, tol: 0.05 }, ch: { value: 'ข' }, mu: { values: ['A', 'C'] }, tx: { values: ['ควาร์ก'] } };
const qid = await t('teacher_save_question', { p: { quiz_id: quiz, title: 'ข้อ 1', parts, key } });
await refused(t('teacher_save_question', { p: { quiz_id: quiz, title: 'ผิด', parts: [parts[1]], key: { ch: { value: 'ง' } } } }), 'เฉลยต้องอยู่ในตัวเลือก');
const item = await t('teacher_save_item', { p: { subject_id: sub, period: 1, title: 'ควิซ', max_score: 10, quiz_id: quiz } });
const item2 = await t('teacher_save_item', { p: { subject_id: sub, period: 2, title: 'กลางภาค', max_score: 20 } });

// เข้าระบบ
ok((await a('student_login', { p_sid: '11111', p_cid: '9999999999999' })).error === 'invalid', 'เลขบัตรผิดเข้าไม่ได้');
const { token } = await a('student_login', { p_sid: '11111', p_cid: '1111111111111' });
ok(token.length === 48, 'ได้ token');
for (let i = 0; i < 5; i++) await a('student_login', { p_sid: '22222', p_cid: '0000000000000' });
ok((await a('student_login', { p_sid: '22222', p_cid: '2222222222222' })).error === 'locked', 'ผิด 5 ครั้งถูกล็อก');
await refused(a('student_home', { p_token: 'ปลอม' }), 'token ปลอมใช้ไม่ได้');

// ทำแบบทดสอบ
const start = await a('quiz_start', { p_token: token, p_quiz: quiz });
ok(!/"key"|1\.72|ควาร์ก/.test(JSON.stringify(start)), 'เฉลยไม่ถูกส่งให้นักเรียน');
ok((await a('quiz_start', { p_token: token, p_quiz: quiz })).attempt_id === start.attempt_id, 'รีโหลดแล้วได้ครั้งเดิม');
const answers = { [qid]: { num: '3.22', ch: 'ข', mu: ['A', 'B'], tx: ' ควา ร์ก ' } };
const res = await a('quiz_submit', { p_token: token, p_attempt: start.attempt_id, p_answers: answers });
ok(Number(res.score) === 5 && Number(res.max) === 6, `คะแนน ${res.score}/${res.max} ควรเป็น 5/6`);
const again = await a('quiz_submit', { p_token: token, p_attempt: start.attempt_id, p_answers: {} });
ok(Number(again.score) === 5, 'ส่งซ้ำแล้วคะแนนไม่เปลี่ยน');
const s2 = await a('quiz_start', { p_token: token, p_quiz: quiz });
const r2 = await a('quiz_submit', { p_token: token, p_attempt: s2.attempt_id, p_answers: { [qid]: { num: 'abc', mu: ['A', 'B', 'C'] } } });
ok(Number(r2.score) === 0, 'คำตอบมั่วหรือเลือกเกินได้ 0');
await refused(a('quiz_start', { p_token: token, p_quiz: quiz }), 'ครบ 2 ครั้งแล้ว');

// คะแนนเข้าสมุดคะแนน
let home = await a('student_home', { p_token: token });
let s = home.subjects[0];
ok(Number(s.items.find(i => i.id === item).score) === 8, 'ใช้ครั้งที่ดีที่สุด ปรับเป็นเต็ม 10 ปัดเป็นจำนวนเต็ม');
await refused(t('teacher_set_scores', { p_rows: [{ item_id: item2, sid: '11111', score: 21 }] }), 'เกินคะแนนเต็มไม่ได้');
await t('teacher_set_scores', { p_rows: [{ item_id: item2, sid: '11111', score: 17 }, { item_id: item, sid: '11111', score: 9 }] });
home = await a('student_home', { p_token: token });
s = home.subjects[0];
ok(Number(s.total) === 26 && Number(s.max) === 100 && s.grade === '0' && Number(s.expected_pct) > 0 && s.expected_grade !== undefined && s.stats.rank === 1 && s.stats.of === 2, 'รวม เต็ม 100 เกรด เกรดคาดการณ์ อันดับ');
ok(s.quiz === null, 'ยังไม่มีรอบ Quiz Live ที่นับคะแนน');
await refused(t('teacher_save_item', { p: { subject_id: sub, period: 2, title: 'เกินช่วง', max_score: 1 } }), 'คะแนนรวมของช่วงเกินเต็มตายตัว (กลางภาค 20)');
await refused(t('teacher_save_item', { p: { subject_id: sub, period: 1, title: 'เกินช่วง2', max_score: 11 } }), 'ก่อนกลางภาค เต็ม 20 (ใช้ 10 แล้ว เพิ่ม 11 ไม่ได้)');
ok(await t('teacher_save_item', { p: { subject_id: sub, period: 1, title: 'พอดี', max_score: 10 } }), 'เพิ่มให้ครบ 20 พอดีได้');
await t('teacher_set_scores', { p_rows: [{ item_id: item, sid: '11111', score: null }] });
ok(Number((await t('teacher_gradebook', { p_subject: sub }))['11111'][item].score) === 8, 'ลบคะแนนที่กรอก กลับไปใช้อัตโนมัติ');

await t('teacher_save_quiz', { p: { id: quiz, subject_id: sub, title: 'ทดสอบ', status: 'closed' } });
await refused(a('quiz_start', { p_token: token, p_quiz: quiz }), 'ปิดแล้วเริ่มไม่ได้');
await a('student_logout', { p_token: token });
await refused(a('student_home', { p_token: token }), 'ออกจากระบบแล้ว token ใช้ไม่ได้');

console.log(`ผ่านทั้งหมด ${n} ข้อ`);
