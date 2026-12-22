// ทดสอบฐานข้อมูลวิดีโอควิซ (ข้อมูลสมมติทั้งหมด): MODULES=video node tools/test-video.mjs
import assert from 'node:assert/strict';
process.env.MODULES = 'video';
const { openDb, rpc, TEACHER } = await import('./pg.mjs');

const db = await openDb();
let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };
const eq = (a, b, msg) => { assert.equal(a, b, msg); n++; };
const refused = async (p, re, msg) => { await assert.rejects(p, re, msg); n++; };
const t = (fn, args) => rpc(db, fn, args, TEACHER);
const a = (fn, args) => rpc(db, fn, args, null);
const sql = async (q, params) => (await db.query(q, params)).rows;
// ย้อนเวลาของสัญญาณล่าสุด เพื่อจำลองว่าดูไปแล้วกี่วินาที
const elapse = (sid, secs) => db.query(`update public.video_progress set last_heartbeat = now() - make_interval(secs => $2) where sid = $1`, [sid, secs]);

// สิทธิ์: anon / บัญชีอื่น เรียกฟังก์ชันครูไม่ได้ และอ่านตารางตรง ๆ ไม่ได้
await refused(a('teacher_video_lesson', { p_lesson: '00000000-0000-4000-8000-000000000000' }), /permission denied/, 'anon เรียกฟังก์ชันครูไม่ได้');
await refused(rpc(db, 'teacher_video_status', { p_lesson: '00000000-0000-4000-8000-000000000000', p_status: 'open' }, '00000000-0000-4000-8000-000000000009'), /เฉพาะครู/, 'บัญชีอื่นไม่ใช่ครู');
for (const role of ['anon', 'authenticated']) {
  for (const table of ['video_lessons', 'video_questions', 'video_progress', 'video_answers', 'video_draws']) {
    await refused(db.transaction(async tx => { await tx.exec(`set local role ${role}`); await tx.query(`select * from public.${table}`); }),
      /permission denied/, `${role} อ่าน ${table} ไม่ได้`);
  }
  await refused(db.transaction(async tx => { await tx.exec(`set local role ${role}`); await tx.query(`select private.video_earned(gen_random_uuid(), '1')`); }),
    /permission denied/, `${role} เรียกฟังก์ชันภายในไม่ได้`);
}

const sub = await t('teacher_save_subject', { p: { code: 'ว00001', name: 'วิชาทดสอบ', show_rank: true } });
await t('teacher_save_students', { p_rows: ['11111', '22222', '33333'].map((sid, i) => ({ sid, cid: '1111111111111', no: String(i + 1), grade: 'ม.6', room: '1', first_name: 'น' + i })) });
await t('teacher_enroll', { p_subject: sub, p_sids: ['11111', '22222'], p_on: true });
const login = async sid => (await a('student_login', { p_sid: sid, p_cid: '1111111111111' })).token;
const tk = await login('11111'), tk2 = await login('22222'), tk3 = await login('33333');

// บทเรียน + คำถาม
const lesson = await t('teacher_video_save_lesson', { p: { subject_id: sub, title: 'บทเรียน 1', youtube_id: 'demo-video', duration: 60 } });
const q = async p => t('teacher_video_save_question', { p: { lesson_id: lesson, points: 2, ...p } });
const mc = await q({ type: 'mc', text: 'ข้อ mc', at_second: 10, options: ['ก', 'ข', 'ค'], accepted: 1, explanation: 'คำอธิบายลับ' });
const tf = await q({ type: 'tf', text: 'ข้อ tf', at_second: 20, accepted: true });
const short = await q({ type: 'short', text: 'ข้อสั้น', at_second: 30, accepted: ['คำเฉลยลับ', 'Quark'] });
const gold = await q({ kind: 'golden', type: 'tf', text: 'ข้อทอง', accepted: false, golden_from: 40, golden_to: 45, golden_secs: 10 });
await refused(q({ type: 'mc', text: 'x', at_second: 5, options: ['ก'], accepted: 0 }), /ตัวเลือก/, 'ตัวเลือกไม่พอ');
await refused(q({ type: 'mc', text: 'x', at_second: 5, options: ['ก', 'ข'], accepted: 5 }), /เลือกข้อที่ถูก/, 'เฉลยนอกช่วง');
await refused(q({ type: 'tf', text: 'x', at_second: 61, accepted: true }), /อยู่ในคลิป/, 'คำถามหลังจบคลิป');
await refused(q({ kind: 'golden', type: 'tf', text: 'x', accepted: true, golden_from: 40, golden_to: 58, golden_secs: 10 }), /5 วินาที/, 'นาทีทองใกล้จบเกินไป');
await refused(q({ id: mc, kind: 'golden', type: 'tf', text: 'x', accepted: true, golden_from: 1, golden_to: 5, golden_secs: 10 }), /เปลี่ยนชนิด/, 'เปลี่ยนชนิดไม่ได้');
await refused(t('teacher_video_save_lesson', { p: { id: lesson, subject_id: sub, title: 'บทเรียน 1', youtube_id: 'demo-video', duration: 25 } }), /จุดจบ/, 'ย่อคลิปจนคำถามหลุดไม่ได้');

// ฉบับร่าง: นักเรียนไม่เห็นและเข้าไม่ได้
let home = await a('student_home', { p_token: tk });
eq(home.subjects[0].videos.length, 0, 'ฉบับร่างไม่ขึ้นการ์ด');
await refused(a('video_load', { p_token: tk, p_lesson: lesson }), /ไม่พบบทเรียน/, 'ฉบับร่างเปิดไม่ได้');
await t('teacher_video_status', { p_lesson: lesson, p_status: 'open' });
home = await a('student_home', { p_token: tk });
ok(home.subjects[0].videos.length === 1 && home.subjects[0].videos[0].status === 'open' && !home.subjects[0].videos[0].done, 'การ์ดขึ้นเมื่อเปิด');
await refused(a('video_load', { p_token: tk3, p_lesson: lesson }), /ไม่พบบทเรียน/, 'คนไม่ได้เรียนวิชานี้เข้าไม่ได้');
await refused(a('video_load', { p_token: 'ปลอม', p_lesson: lesson }), /เข้าสู่ระบบ/, 'token ปลอม');

// โหลดบทเรียน: ไม่มีเฉลย ไม่มีนาทีทอง
const load = await a('video_load', { p_token: tk, p_lesson: lesson });
const text = JSON.stringify(load);
ok(!/accepted|คำเฉลยลับ|Quark|คำอธิบายลับ|ข้อทอง|golden_from/.test(text), 'ไม่ส่งเฉลยหรือนาทีทองล่วงหน้า: ' + text);
eq(load.questions.length, 3, 'ได้ข้อปกติ 3 ข้อ');
eq(load.writable, true);

// กันกรอ: บอกว่าอยู่ 50 วิ ทั้งที่เพิ่งเปิด ไม่ได้
let beat = await a('video_beat', { p_token: tk, p_lesson: lesson, p_pos: 50, p_state: 'playing' });
ok(Number(beat.max_watched) < 2, 'กรอไม่ได้ ได้ ' + beat.max_watched);
await refused(a('video_answer', { p_token: tk, p_lesson: lesson, p_question: mc, p_answer: '1' }), /bad/, 'ยังดูไม่ถึงตอบไม่ได้');
await elapse('11111', 10);
beat = await a('video_beat', { p_token: tk, p_lesson: lesson, p_pos: 100, p_state: 'playing' });
ok(Number(beat.max_watched) > 14 && Number(beat.max_watched) < 16, '10 วิจริง = ไม่เกิน 14.5 วิ: ' + beat.max_watched);
await elapse('11111', 30);
beat = await a('video_beat', { p_token: tk, p_lesson: lesson, p_pos: 100, p_state: 'paused' });
ok(Number(beat.max_watched) < 16, 'หยุดอยู่เวลาไม่เดิน');

// ตอบ 2 ครั้ง
await refused(a('video_answer', { p_token: tk, p_lesson: lesson, p_question: mc, p_answer: '9' }), /bad/, 'คำตอบผิดรูปไม่เสียสิทธิ์');
let r = await a('video_answer', { p_token: tk, p_lesson: lesson, p_question: mc, p_answer: '0' });
ok(!r.correct && !r.finished && r.reveal === null && r.explanation === null, 'ผิดครั้งแรกยังไม่เฉลย');
r = await a('video_answer', { p_token: tk, p_lesson: lesson, p_question: mc, p_answer: '1' });
ok(r.correct && Number(r.points) === 1 && r.reveal === 'ข' && r.explanation === 'คำอธิบายลับ', 'ถูกครั้งที่สองได้ครึ่ง');
await refused(a('video_answer', { p_token: tk, p_lesson: lesson, p_question: mc, p_answer: '1' }), /bad/, 'ตอบจบแล้วตอบซ้ำไม่ได้');
await elapse('11111', 30);
beat = await a('video_beat', { p_token: tk, p_lesson: lesson, p_pos: 33, p_state: 'playing' });
r = await a('video_answer', { p_token: tk, p_lesson: lesson, p_question: tf, p_answer: 'true' });
ok(r.correct && Number(r.points) === 2, 'ถูกครั้งแรกได้เต็ม');
r = await a('video_answer', { p_token: tk, p_lesson: lesson, p_question: short, p_answer: ' QUARKS ' });
ok(!r.correct, 'คำตอบสั้นไม่ตรง');
r = await a('video_answer', { p_token: tk, p_lesson: lesson, p_question: short, p_answer: ' quark​ ' });
ok(r.correct && Number(r.points) === 1, 'ตรวจคำตอบสั้นแบบไม่สนตัวใหญ่/ช่องว่าง');

// นาทีทอง: ไม่เด้งจนดูถึง, เด้งแล้วตอบครั้งเดียว
ok(!beat.golden, 'ยังไม่เด้งก่อนถึงช่วง');
await refused(a('video_golden_answer', { p_token: tk, p_lesson: lesson, p_question: gold, p_answer: 'false' }), /bad/, 'ยังไม่เด้งตอบไม่ได้');
await elapse('11111', 30);
beat = await a('video_beat', { p_token: tk, p_lesson: lesson, p_pos: 46, p_state: 'playing' });
ok(beat.golden && beat.golden.id === gold && beat.golden.secs_left > 8, 'นาทีทองเด้ง');
ok(!/accepted|golden_from|at_second/.test(JSON.stringify(beat)), 'ไม่บอกเฉลยหรือช่วงเวลา');
await refused(a('video_answer', { p_token: tk, p_lesson: lesson, p_question: gold, p_answer: 'false' }), /bad/, 'ตอบนาทีทองผ่านช่องปกติไม่ได้');
r = await a('video_golden_answer', { p_token: tk, p_lesson: lesson, p_question: gold, p_answer: 'false' });
ok(r.correct && Number(r.points) === 2 && !('reveal' in r), 'นาทีทองถูก');
await refused(a('video_golden_answer', { p_token: tk, p_lesson: lesson, p_question: gold, p_answer: 'false' }), /bad/, 'ตอบได้ครั้งเดียว');

// จบคลิป
await elapse('11111', 30);
beat = await a('video_beat', { p_token: tk, p_lesson: lesson, p_pos: 60, p_state: 'ended' });
eq(beat.status, 'done', 'ครบแล้ว');
ok(beat.golden_result && Number(beat.golden_result.got) === 2, 'สรุปคะแนนนาทีทอง');
home = await a('student_home', { p_token: tk });
ok(home.subjects[0].videos[0].done && Number(home.subjects[0].videos[0].score) === 6, 'การ์ดบอกจบ ได้ 6/8');

// คะแนนเข้าสมุด: 6/8 ของรายการเต็ม 20 = 15
const item = await t('teacher_save_item', { p: { subject_id: sub, period: 1, title: 'วิดีโอ', max_score: 20, video_id: lesson } });
let book = await t('teacher_gradebook', { p_subject: sub });
eq(Number(book['11111'][item].score), 15, 'คะแนนอัตโนมัติ');
eq(book['22222'][item].score, null, 'ยังไม่เริ่ม = ว่าง');
const data = await t('teacher_data');
ok(data.videos.length === 1 && data.videos[0].id === lesson && data.videos[0].subject_id === sub && data.videos[0].done === 1, 'teacher_data มีวิดีโอ');

// คนที่ 2: เด้งแล้วหมดเวลา = พลาด, ครูเห็นผลและแก้ข้อสั้น
await a('video_load', { p_token: tk2, p_lesson: lesson });
for (const pos of [33, 46]) { await elapse('22222', 40); beat = await a('video_beat', { p_token: tk2, p_lesson: lesson, p_pos: pos, p_state: 'playing' }); }
ok(beat.golden, 'คนที่สองเจอนาทีทอง');
await a('video_answer', { p_token: tk2, p_lesson: lesson, p_question: short, p_answer: 'ควาร์ค' });
await db.query(`update public.video_draws set expires_at = now() - interval '10 seconds' where sid = '22222'`);
let view = await t('teacher_video_lesson', { p_lesson: lesson });
let s2 = view.students.find(s => s.sid === '22222');
eq(s2.golden_missed, 1, 'หมดเวลานับว่าพลาด');
eq(view.students.length, 2, 'เฉพาะคนที่เรียนวิชา');
ok(view.questions.find(x => x.id === mc).wrong_percent !== null, 'มีอัตราตอบผิด');
ok(!JSON.stringify(view).includes('cid'), 'ไม่มีเลขบัตร');
await t('teacher_video_override', { p_sid: '22222', p_question: short, p_correct: true });
view = await t('teacher_video_lesson', { p_lesson: lesson });
eq(Number(view.students.find(s => s.sid === '22222').earned), 2, 'ครูแก้ให้ถูก = เต็มคะแนนข้อ');
await refused(t('teacher_video_override', { p_sid: '22222', p_question: mc, p_correct: true }), /ตอบสั้น/, 'แก้ได้เฉพาะตอบสั้น');
await t('teacher_video_reset', { p_lesson: lesson, p_sid: '22222' });
book = await t('teacher_gradebook', { p_subject: sub });
eq(book['22222'][item].score, null, 'รีเซ็ตแล้วคะแนนหาย');

// ปิดรับ: คนที่เริ่มแล้วส่งต่อได้ 3 ชม. คนใหม่เข้าไม่ได้
await t('teacher_video_status', { p_lesson: lesson, p_status: 'closed' });
await refused(a('video_load', { p_token: tk2, p_lesson: lesson }), /ปิดแล้ว/, 'คนที่ยังไม่เริ่มเข้าไม่ได้');
ok((await a('video_load', { p_token: tk, p_lesson: lesson })).writable, 'ในช่วงผ่อนผันยังส่งได้');
await db.query(`update public.video_lessons set closes_at = now() - interval '4 hours' where id = $1`, [lesson]);
const closed = await a('video_load', { p_token: tk, p_lesson: lesson });
ok(closed.writable === false && !closed.golden, 'เลยผ่อนผัน ดูผลได้อย่างเดียว');
await refused(a('video_beat', { p_token: tk, p_lesson: lesson, p_pos: 1, p_state: 'playing' }), /closed/, 'ส่งเวลาไม่ได้');

// ลบบทเรียนแล้วรายการคะแนนยังอยู่ (เลิกผูก)
await t('teacher_video_delete', { p_kind: 'lesson', p_id: lesson });
eq((await sql('select video_id from public.items where id = $1', [item]))[0].video_id, null, 'รายการคะแนนเลิกผูก');
eq((await sql('select count(*)::int as c from public.video_answers'))[0].c, 0, 'คำตอบถูกลบตาม');

console.log(`ผ่านทั้งหมด ${n} ข้อ`);
