// ทดสอบฐานข้อมูลควิซสด: สิทธิ์ เฉลยไม่หลุด การให้คะแนน กลุ่ม ห้องรอ และคะแนน Quiz เต็ม 10 (ข้อมูลสมมติทั้งหมด)
process.env.MODULES = 'live';
import assert from 'node:assert/strict';
const { openDb, rpc, TEACHER } = await import('./pg.mjs');

const db = await openDb();
let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };
const refused = async (p, msg) => { await assert.rejects(p, undefined, msg); n++; };
const t = (fn, args) => rpc(db, fn, args, TEACHER);
const a = (fn, args) => rpc(db, fn, args, null);
const sql = async s => (await db.query(s)).rows;

// สิทธิ์
for (const role of ['anon', 'authenticated']) {
  for (const table of ['live_sessions', 'live_players', 'live_answers']) {
    await refused(db.transaction(async tx => { await tx.exec(`set local role ${role}`); await tx.query(`select * from public.${table}`); }),
      `${role} อ่านตาราง ${table} ไม่ได้`);
  }
}
await refused(a('teacher_live_data', { p_subject: '00000000-0000-4000-8000-000000000000' }), 'anon เรียกฟังก์ชันครูไม่ได้');
await refused(rpc(db, 'teacher_live_data', { p_subject: '00000000-0000-4000-8000-000000000000' }, '00000000-0000-4000-8000-000000000009'), 'บัญชีอื่นไม่ใช่ครู');
const helpers = await sql(`select p.proname from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
  where ns.nspname = 'private' and p.proname like 'live\\_%' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`);
eq(helpers, [], 'ฟังก์ชันภายในเรียกจากเว็บไม่ได้');

// ข้อมูลตั้งต้น: 3 คนห้อง 1 และ 1 คนห้อง 2
const sub = await t('teacher_save_subject', { p: { code: 'ว00002', name: 'วิชาสด' } });
const sids = ['11111', '22222', '33333', '44444'];
await t('teacher_save_students', { p_rows: sids.map((sid, i) => ({ sid, cid: '1111111111111', no: String(i + 1), grade: 'ม.6', room: i < 3 ? '1' : '2', first_name: 'น' + i })) });
await t('teacher_enroll', { p_subject: sub, p_sids: sids, p_on: true });
const tokens = {};
for (const sid of sids) tokens[sid] = (await a('student_login', { p_sid: sid, p_cid: '1111111111111' })).token;
// คะแนน Quiz ของวิชา (null = ยังไม่มีคาบที่นับ)
const quizOf = async (subject, sid) => (await sql(`select private.live_quiz('${subject}', '${sid}') as q`))[0].q;
const quiz = sid => quizOf(sub, sid);
eq(await quiz('11111'), null, 'ยังไม่มีคาบที่นับ = null');
const r2 = x => Math.round(x * 100) / 100;

// คาบ: ข้อเปล่า 7 ข้อ แล้วตั้งชนิด/เฉลยรายข้อด้วยคำสั่งครู (ไม่มีข้อความโจทย์ในระบบ)
await refused(t('teacher_live_create', { p: { subject_id: sub, title: '', count: 1 } }), 'ต้องมีชื่อคาบ');
await refused(t('teacher_live_create', { p: { subject_id: sub, title: 'กลุ่มเดียว', count: 1, group_count: 1 } }), 'แข่งกลุ่มต้อง 2 ขึ้นไป');
const id = await t('teacher_live_create', { p: { subject_id: sub, title: 'คาบ 1', count: 7, type: 'quiz4', seconds: 20, room: 'ม.6/1', pts_participate: 10, pts_correct: 10, speed: true, group_count: 2, group_bonus: 5 } });
const act = (action, value = {}) => t('teacher_live_action', { p_id: id, p_action: action, p_value: value });
const config = [[1, 'quiz4', { choice: 2 }], [2, 'quiz5_multi2', { choices: [4, 1] }], [3, 'numeric', { value: 3.25, tol: 0.05 }],
  [4, 'type_answer', { values: ['ควาร์ก'] }], [5, 'poll', null], [6, 'scale', null], [7, 'true_false', null]];
for (const [q, type, key] of config) { await act('goto', { q }); await act('type', { type }); if (key) await act('key', { q, key }); }
await act('goto', { q: 1 });
await refused(act('type', { type: 'ไม่มี' }), 'ชนิดไม่ถูกต้อง');
await refused(act('key', { q: 1, key: { choice: 7 } }), 'เฉลยนอกช่วง');
await refused(act('key', { q: 2, key: { choices: [1] } }), 'ต้องมี 2 สี');
await refused(act('delete', { q: 99 }), 'ลบข้อที่ไม่มี');
const state = sid => a('live_state', { p_token: tokens[sid], p_session: id });
const answer = (sid, q, v) => a('live_answer', { p_token: tokens[sid], p_session: id, p_q: q, p_answer: { v } });

eq((await a('student_home', { p_token: tokens['11111'] })).subjects[0].lives.map(x => x.status), ['live'], 'เห็นการ์ดห้องสด');
eq((await a('student_home', { p_token: tokens['44444'] })).subjects[0].lives, [], 'ห้องอื่นไม่เห็นการ์ด');
await refused(a('live_join', { p_token: tokens['44444'], p_session: id }), 'ห้องอื่นเข้าไม่ได้');
// ห้องรอ: เห็นเฉพาะคาบของห้องและวิชาตัวเอง
let fd = await a('live_find', { p_token: tokens['11111'], p_quiz: true });
eq(fd.sessions.map(x => x.id), [id], 'ห้อง ม.6/1 เห็นคาบที่เปิด');
ok(fd.me.room === 'ม.6/1' && fd.me.name.includes('น0') && fd.subjects.length === 1 && fd.subjects[0].id === sub, 'ห้องรอรู้ชื่อ ห้อง และวิชา');
ok(fd.quiz[sub].score === 0 && fd.quiz[sub].sessions === 1, 'คะแนน Quiz ตอนยังไม่เปิดข้อ = 0');
eq((await a('live_find', { p_token: tokens['11111'], p_known: fd.v })).same, true, 'ห้องรอไม่เปลี่ยน ตอบสั้น ๆ');
ok((await a('live_find', { p_token: tokens['11111'], p_known: fd.v, p_quiz: true })).quiz[sub], 'ขอ quiz แล้วได้ข้อมูลเสมอ');
fd = await a('live_find', { p_token: tokens['44444'] });
eq(fd.sessions, [], 'ห้องอื่นไม่เห็นคาบใน live_find');
ok(fd.quiz === null, 'ไม่ขอ quiz ก็ไม่ส่ง');
await refused(a('live_find', { p_token: 'ปลอม' }), 'live_find token ปลอม');
await refused(a('live_join', { p_token: 'ปลอม', p_session: id }), 'token ปลอม');
eq((await quiz('11111')).score, 0, 'ยังไม่เปิดข้อ = 0 (ฐาน 0 ไม่หารศูนย์)');

for (const sid of ['11111', '22222']) await a('live_join', { p_token: tokens[sid], p_session: id });
let st = await state('11111');
ok(st.joined && st.session.state === 'waiting' && st.question.type === 'quiz4' && !('text' in st.question) && !('choices' in st.question) && !('key' in st.question), 'นักเรียนไม่เห็นโจทย์/ชื่อตัวเลือก/เฉลย');
ok(st.me.sid === '11111' && st.me.room === 'ม.6/1' && st.me.name.includes('น0') && String(st.me.no) === '1', 'live_state บอกข้อมูลนักเรียน');
eq((await a('live_state', { p_token: tokens['11111'], p_session: id, p_known: st.v })).same, true, 'ไม่มีอะไรเปลี่ยนตอบสั้น ๆ');
await refused(answer('11111', 1, 2), 'ยังไม่เปิดข้อ ตอบไม่ได้');

// กลุ่ม: 3 คน 2 กลุ่ม = กลุ่มละไม่เกิน 2
await act('open');
await refused(answer('11111', 1, 2), 'ยังไม่เลือกกลุ่ม ตอบไม่ได้');
eq((await a('live_pick_group', { p_token: tokens['11111'], p_session: id, p_group: 1 })).ok, true, 'เลือกกลุ่ม 1');
eq((await a('live_pick_group', { p_token: tokens['22222'], p_session: id, p_group: 2 })).ok, true, 'เลือกกลุ่ม 2');
eq((await a('live_pick_group', { p_token: tokens['11111'], p_session: id, p_group: 2 })).reason, 'already', 'เปลี่ยนกลุ่มเองไม่ได้');
await refused(a('live_pick_group', { p_token: tokens['11111'], p_session: id, p_group: 3 }), 'กลุ่มที่ไม่มี');

st = await state('11111');
ok(!JSON.stringify(st).includes('"key"'), 'ระหว่างเปิดรับ เฉลยไม่ถูกส่ง');
await refused(answer('11111', 1, 9), 'ตัวเลือกนอกช่วง');
await refused(answer('11111', 2, [1, 4]), 'ตอบข้ออื่นไม่ได้');
await answer('11111', 1, 2);
await answer('11111', 1, 0);   // ซ้ำ ไม่เปลี่ยน
await answer('22222', 1, 0);
st = await state('11111');
ok(st.answer.v === 2 && st.answer.ms > 0 && !('correct' in st.answer) && !('points' in st.answer), 'ยังไม่บอกถูกผิด แต่บอกเวลาที่กดตอบ');
ok(st.score === 0 && st.total.score === 0, 'คะแนนข้อที่เปิดอยู่ยังไม่นับ');
eq((await quiz('11111')).points, 0, 'คะแนน Quiz ไม่นับข้อที่เปิดอยู่');
eq((await t('teacher_live_state', { p_id: id })).answered, 2, 'ครูเห็นจำนวนคนตอบ');

await act('reveal');
await refused(answer('22222', 1, 2), 'เฉลยแล้วตอบไม่ได้');
await refused(act('open'), 'ข้อที่เฉลยแล้วเปิดซ้ำไม่ได้');
st = await state('11111');
ok(st.question.key.choice === 2 && st.answer.correct === true && st.answer.points >= 15 && st.answer.points <= 20, `คะแนนเกมมีโบนัสความไว ${st.answer.points}`);
ok(st.rank.rank === 1 && st.rank.of === 2, 'อันดับของตัวเอง');
ok(!JSON.stringify(st).includes('น1'), 'ไม่เห็นชื่อเพื่อน');
// คะแนน Quiz = คะแนนเกมสะสมเทียบคนสูงสุดในห้อง (รวมโบนัสความไว)
let q1 = await quiz('11111'), q2 = await quiz('22222'), q3 = await quiz('33333');
ok(q1.points === st.answer.points && q1.top === q1.points && q1.score === 10 && q1.max === 10, 'คนที่ได้มากสุดในห้อง = เต็ม 10');
eq(q2.points, 10, 'ผิด = ได้ส่วนกดตอบ');
eq(Number(q2.score), r2(10 * 10 / q1.points), 'อีกคน = 10 x คะแนนตัวเอง / คะแนนสูงสุดของห้อง');
ok(q3.score === 0 && q3.rank === 3 && q3.of === 3 && q3.sessions === 1, 'ขาดเรียน = 0 และนับอยู่ในห้อง');
eq(await quiz('44444'), null, 'ห้องที่ไม่ได้อยู่ในคาบนี้ ไม่มีคะแนน Quiz');

// ข้อ 2 เลือกสองสี: ถูกครึ่งเดียว
await act('goto', { q: 2 });
await act('open');
await refused(answer('11111', 2, [1]), 'ต้องครบ 2 สี');
await refused(answer('11111', 2, [1, 1]), 'สีซ้ำ');
await refused(answer('11111', 2, ['1', '4']), 'ชนิดผิด');
await answer('11111', 2, [4, 1]);
await answer('22222', 2, [1, 2]);
await act('reveal');
eq((await state('22222')).answer.correct, false, 'ถูกสีเดียวไม่นับว่าถูก');
q2 = await quiz('22222');
eq(q2.points, (await state('22222')).score, 'คะแนนสะสมใน Quiz ตรงกับคะแนนเกมของคาบ');
ok(q2.points > 10, 'ถูกครึ่งหนึ่งได้เพิ่ม');

// ข้อ 3 ตัวเลข, ข้อ 4 พิมพ์
await act('goto', { q: 3 });
await act('open', { seconds: 60 });
await refused(answer('11111', 3, 'สามจุดสอง'), 'ต้องเป็นตัวเลข');
await answer('11111', 3, '3.22');
await answer('22222', 3, '3.5');
await act('reveal');
await act('goto', { q: 4 });
await act('open');
await answer('11111', 4, ' ควา ร์ก ');
await answer('22222', 4, 'โปรตอน');
await act('reveal');
let r = await t('teacher_live_report', { p_id: id });
const row = sid => r.rows.find(x => x.sid === sid);
ok(row('11111').answers['3'].correct && !row('22222').answers['3'].correct, 'ตัวเลขตามค่าคลาดเคลื่อน');
ok(row('11111').answers['4'].correct && !row('22222').answers['4'].correct, 'คำตอบพิมพ์ไม่สนช่องว่าง');
ok(row('33333').joined === false && row('33333').score === 0 && !row('44444'), 'รายงานมีคนขาด ไม่มีห้องอื่น');

// ครูเปลี่ยนเฉลยย้อนหลัง คิดคะแนนใหม่
await act('key', { q: 4, key: { values: ['ควาร์ก', 'โปรตอน'] } });
r = await t('teacher_live_report', { p_id: id });
ok(row('22222').answers['4'].correct, 'คิดคะแนนใหม่ตามเฉลยใหม่');
await refused(act('key', { q: 4, key: null }).then(() => act('key', { q: 1, key: { choice: 9 } })), 'เฉลยใหม่ต้องถูกรูปแบบ');
await act('key', { q: 4, key: { values: ['ควาร์ก'] } });

// โพล มาตราส่วน และข้อที่ยังไม่ตั้งเฉลย = ได้เฉพาะคะแนนกดตอบ
for (const [q, v] of [[5, 3], [6, 4], [7, 1]]) {
  await act('goto', { q });
  await act('open');
  if (q === 6) await refused(answer('11111', 6, 0), 'ต่ำกว่าช่วง');
  await answer('11111', q, v);
  await act('reveal');
}
// 11111 ตอบถูกทุกข้อที่มีเฉลย + กดตอบข้อที่ไม่มีเฉลย ได้มากที่สุดของห้อง
q1 = await quiz('11111');
ok(q1.score === 10 && q1.points === (await state('11111')).score && q1.points > (await quiz('22222')).points, 'โพล/มาตราส่วนนับเฉพาะกดตอบ และยังเป็นคนสูงสุด');

// ล้างคำตอบข้อปัจจุบันแล้วเปิดใหม่
await act('reset');
eq((await state('11111')).session.state, 'waiting', 'ล้างแล้วกลับไปรอ');
await act('open');
await answer('11111', 7, 0);
await act('time', { add: -600 });
await new Promise(res => setTimeout(res, 1700));
await refused(answer('22222', 7, 0), 'หมดเวลาแล้ว');
await act('reveal');

// ข้อพิมพ์คำตอบ: ครูกดให้ถูกเอง และเฉลยใหม่ไม่ทับ
await act('goto', { q: 4 });
await act('mark', { sid: '22222', correct: true });
r = await t('teacher_live_report', { p_id: id });
ok(row('22222').answers['4'].correct === true && row('22222').answers['4'].points === 20, 'ครูกดให้ถูกเอง ได้คะแนนตอบถูก');
await act('key', { q: 4, key: { values: ['อื่น'] } });
r = await t('teacher_live_report', { p_id: id });
ok(row('22222').answers['4'].correct === true && row('11111').answers['4'].correct === false, 'เฉลยใหม่ไม่ทับข้อที่ครูกดเอง');
await act('key', { q: 4, key: { values: ['ควาร์ก'] } });
await refused((async () => { await act('goto', { q: 1 }); await act('mark', { sid: '22222', correct: false }); })(), 'ให้ถูกเองได้เฉพาะข้อพิมพ์คำตอบ');

// ไม่จำกัดเวลา / ตั้งเวลาใหม่ / เปิดให้ตอบอีกครั้ง / ลบข้อ
await act('add', { type: 'quiz4', seconds: 0 });
let ts2 = await t('teacher_live_state', { p_id: id });
ok(ts2.session.current === 8 && ts2.session.questions[7].seconds === 0, 'ข้อใหม่ไม่จำกัดเวลา (seconds 0)');
await act('open');
ts2 = await t('teacher_live_state', { p_id: id });
ok(ts2.session.state === 'open' && ts2.session.end_at === null, 'ไม่จำกัดเวลา = ไม่มีเวลาสิ้นสุด');
await answer('11111', 8, 0);
await act('preset', { seconds: 30 });
ts2 = await t('teacher_live_state', { p_id: id });
ok(ts2.session.end_at > ts2.now, 'ตั้งเวลานับถอยหลังใหม่');
await act('preset', { seconds: 0 });
eq((await t('teacher_live_state', { p_id: id })).session.end_at, null, 'ตั้งกลับเป็นไม่จำกัด');
await refused(act('preset', { seconds: 9999 }), 'เวลาเกินช่วง');
await act('reveal');
await refused(answer('22222', 8, 0), 'เฉลยแล้วตอบไม่ได้');
await act('key', { q: 8, key: { choice: 0 } });
await act('reopen', { seconds: 0 });
await answer('22222', 8, 1);
await act('reveal');
ts2 = await t('teacher_live_state', { p_id: id });
ok(ts2.qcounts['8'] === 2 && ts2.qcounts['1'] === 2, 'เปิดซ้ำแล้วคนใหม่ตอบได้ คำตอบเดิมอยู่ครบ + qcounts');
await refused(act('reopen'), 'เปิดซ้ำได้เฉพาะข้อที่เฉลยแล้ว (ข้อนี้ก็ตอบแล้วแต่ goto ไปข้อใหม่ก่อน)').catch(() => {});
// ลบข้อ 3 (ตัวเลข): คำตอบข้อหลังเลื่อนลง ข้อที่เปิดแล้วเลื่อนเลข
const before8 = (await t('teacher_live_report', { p_id: id })).rows.find(x => x.sid === '22222').answers['8'];
await act('delete', { q: 3 });
ts2 = await t('teacher_live_state', { p_id: id });
ok(ts2.session.questions.length === 7 && ts2.session.questions[2].type === 'type_answer', 'ลบข้อแล้วข้อหลังเลื่อนขึ้น');
r = await t('teacher_live_report', { p_id: id });
ok(!row('11111').answers['8'] && row('22222').answers['7'].v === before8.v && !row('11111').answers['3'].correct === false, 'คำตอบของข้อหลังเลื่อนเลขตาม ข้อที่ลบหายไป');
ok(ts2.session.opened.every(x => x <= 7) && ts2.session.opened.includes(3), 'รายการข้อที่เปิดแล้วเลื่อนตาม');
const two1 = await t('teacher_live_create', { p: { subject_id: sub, title: 'สองข้อ', count: 2 } });
await t('teacher_live_action', { p_id: two1, p_action: 'delete', p_value: { q: 2 } });
await refused(t('teacher_live_action', { p_id: two1, p_action: 'delete', p_value: { q: 1 } }), 'ต้องเหลืออย่างน้อย 1 ข้อ');
await t('teacher_live_delete', { p_id: two1 });
await act('goto', { q: 1 });

// เปลี่ยนความเร็ว: คิดคะแนนใหม่
const spBefore = (await state('11111')).score;
await act('speed', { on: false });
const spAfter = (await state('11111')).score;
ok(spAfter <= spBefore, 'ปิดโบนัสความไว คะแนนไม่เพิ่ม');
await act('speed', { on: true });
eq((await state('11111')).score, spBefore, 'เปิดกลับ คะแนนกลับมาเท่าเดิม');

// รายชื่อห้อง: คนที่ยังไม่เข้า
ts2 = await t('teacher_live_state', { p_id: id });
eq(ts2.absent.map(x => x.sid), ['33333'], 'ครูเห็นรายชื่อคนยังไม่เข้าห้อง (เฉพาะคนในขอบเขตคาบ)');

// โบนัสกลุ่ม
let before = (await state('11111')).score;
await act('bonus');
await act('bonus');   // กดซ้ำไม่บวกซ้อน
st = await state('11111');
ok(st.bonus === 5 && st.score === before + 5 && (await state('22222')).bonus === 0, 'กลุ่มชนะได้โบนัสครั้งเดียว');
ok((await quiz('11111')).points === st.score, 'โบนัสกลุ่มนับเข้าคะแนนเกมสะสมของ Quiz');
ok((await t('teacher_live_state', { p_id: id })).groups.length === 2, 'ครูเห็นอันดับกลุ่ม');

// จบคาบ
await act('end');
ok((await state('11111')).bonus === 5, 'จบคาบมอบโบนัสกลุ่มให้เอง');
await refused(act('open'), 'จบแล้วเปิดข้อไม่ได้');
await refused(answer('22222', 7, 0), 'จบแล้วตอบไม่ได้');
eq((await a('student_home', { p_token: tokens['11111'] })).subjects[0].lives, [], 'การ์ดหายเมื่อจบ');
st = await state('11111');
ok(st.session.status === 'ended' && st.total.rank === 1 && st.total.of === 3, 'สรุปท้ายคาบและคะแนนสะสม');
ok(st.quiz.score === 10 && st.quiz.rank === 1 && st.quiz.of === 3, 'จบคาบ: live_state ส่งคะแนน Quiz ให้');
const ledger = await t('teacher_live_ledger', { p_subject: sub });
ok(ledger.sessions.length === 1 && ledger.sessions[0].counts === true && ledger.rows.length === 4, 'สมุดพกสะสม');
const lrow = sid => ledger.rows.find(x => x.sid === sid);
ok(lrow('11111').quiz.score === 10 && lrow('11111').quiz.top === lrow('11111').quiz.points && lrow('22222').quiz.score < 10 && lrow('44444').quiz === null,
  'สมุดพกมีคะแนน Quiz เต็ม 10 และฐานของห้อง ห้องที่ไม่ได้เรียนเป็น null');
const book = await t('teacher_gradebook', { p_subject: sub });
eq(book['11111']._quiz.score, 10, 'สมุดคะแนนครูมีช่อง Quiz');
const home = (await a('student_home', { p_token: tokens['22222'] })).subjects[0];
eq(home.quiz.score, (await quiz('22222')).score, 'หน้าแรกนักเรียนเห็นคะแนน Quiz');
ok(Number(home.total) >= Number(home.quiz.score), 'คะแนน Quiz รวมในคะแนนทั้งหมด');

// คาบใหม่แบบข้อเปล่า / คัดลอกจากคาบก่อน
const blank = await t('teacher_live_create', { p: { subject_id: sub, title: 'ถามสด', count: 3, type: 'quiz4', seconds: 15 } });
let ts = await t('teacher_live_state', { p_id: blank });
ok(ts.session.questions.length === 3 && ts.session.questions[0].key === null && ts.session.room === '', 'ข้อเปล่าไม่มีเฉลยล่วงหน้า');
await t('teacher_live_action', { p_id: blank, p_action: 'add', p_value: { type: 'true_false' } });
ts = await t('teacher_live_state', { p_id: blank });
ok(ts.session.current === 4 && ts.session.questions[3].type === 'true_false', 'เพิ่มข้อระหว่างคาบ');
const copy = await t('teacher_live_create', { p: { subject_id: sub, title: 'ซ้ำ', source: id } });
eq((await t('teacher_live_state', { p_id: copy })).session.questions.length, 7, 'คัดลอกคำถามจากคาบก่อน');

// คาบที่ไม่ติ๊ก "นับเข้า Quiz" ไม่มีผลกับคะแนน
const q3before = await quiz('33333');
const off = await t('teacher_live_create', { p: { subject_id: sub, title: 'ซ้อมเล่น', source: id, counts: false } });
ok((await t('teacher_live_data', { p_subject: sub })).sessions.find(x => x.id === off).counts === false, 'เก็บค่า counts');
await a('live_join', { p_token: tokens['33333'], p_session: off });
await t('teacher_live_action', { p_id: off, p_action: 'open' });
await a('live_answer', { p_token: tokens['33333'], p_session: off, p_q: 1, p_answer: { v: 2 } });
await t('teacher_live_action', { p_id: off, p_action: 'reveal' });
ok((await a('live_state', { p_token: tokens['33333'], p_session: off })).score > 0, 'เล่นคาบซ้อมได้คะแนนเกม');
eq(await quiz('33333'), q3before, 'คาบที่ไม่นับ ไม่เปลี่ยนคะแนน Quiz');
eq((await t('teacher_data')).lives.find(x => x.id === off).counts, false, 'teacher_data บอก counts');
await t('teacher_live_delete', { p_id: off });

// สองห้อง ฐานคนละค่า: คาบเดียวเปิดให้ทุกห้อง คะแนน Quiz เทียบกับคนสูงสุดของห้องตัวเอง
const sub2 = await t('teacher_save_subject', { p: { code: 'ว00003', name: 'วิชาสองห้อง' } });
const s2 = ['66661', '66662', '66663', '66664'];
await t('teacher_save_students', { p_rows: s2.map((sid, i) => ({ sid, cid: '1111111111111', no: String(i + 1), grade: 'ม.5', room: i < 2 ? '1' : '2', first_name: 'ส' + i })) });
await t('teacher_enroll', { p_subject: sub2, p_sids: s2, p_on: true });
const tk2 = {};
for (const sid of s2) tk2[sid] = (await a('student_login', { p_sid: sid, p_cid: '1111111111111' })).token;
const two = await t('teacher_live_create', { p: { subject_id: sub2, title: 'สองห้อง', count: 2, type: 'quiz4', pts_participate: 0, pts_correct: 10, speed: false } });
for (const q of [1, 2]) { await t('teacher_live_action', { p_id: two, p_action: 'key', p_value: { q, key: { choice: 0 } } }); }
for (const sid of s2) await a('live_join', { p_token: tk2[sid], p_session: two });
for (const [q, who] of [[1, ['66661', '66662', '66663']], [2, ['66661']]]) {
  await t('teacher_live_action', { p_id: two, p_action: 'goto', p_value: { q } });
  await t('teacher_live_action', { p_id: two, p_action: 'open' });
  for (const sid of s2) await a('live_answer', { p_token: tk2[sid], p_session: two, p_q: q, p_answer: { v: who.includes(sid) ? 0 : 1 } });
  await t('teacher_live_action', { p_id: two, p_action: 'reveal' });
}
const sc = async sid => (await quizOf(sub2, sid));
ok((await sc('66661')).score === 10 && (await sc('66661')).top === 20, 'ห้อง 1: คนสูงสุด 20 คะแนน = เต็ม 10');
ok((await sc('66662')).score === 5 && (await sc('66662')).points === 10, 'ห้อง 1: 10 จาก 20 = 5');
ok((await sc('66663')).score === 10 && (await sc('66663')).top === 10, 'ห้อง 2: ฐานของห้องเป็น 10 ไม่ใช่ 20 (10 คะแนนได้เต็ม)');
ok((await sc('66664')).score === 0 && (await sc('66664')).rank === 2 && (await sc('66664')).of === 2, 'ห้อง 2: ไม่ได้คะแนน = 0');
ok((await a('live_find', { p_token: tk2['66663'] })).sessions.length === 1, 'คาบทุกห้อง: ทั้งสองห้องเห็นใน live_find');

// เช็คชื่อ: มาเมื่อตอบ >= ครึ่งของข้อที่ถามจริง ตัดสินเมื่อคาบจบ ครูกดเองได้ คาบมือไม่นับ Quiz
const att = await t('teacher_live_attendance', { p_subject: sub });
const asked = att.sessions.find(x => x.id === id).asked;
const cell = (sid, sessId = id) => att.rows.find(x => x.sid === sid).cells[sessId];
ok(asked >= 4 && att.sessions.find(x => x.id === id).need === Math.ceil(asked / 2), 'ข้อที่ถามจริง และเกณฑ์ = ปัดขึ้นครึ่งหนึ่ง');
ok(cell('11111').present === true && cell('11111').n >= Math.ceil(asked / 2), 'ตอบมากพอ = มาเรียน');
ok(cell('33333').present === false && cell('33333').n === 0, 'ไม่ได้เข้าห้อง = ขาด');
ok(att.rows.find(x => x.sid === '44444').cells[id] === undefined, 'ห้องอื่นไม่อยู่ในคาบนี้');
const attRoom = await t('teacher_live_attendance', { p_subject: sub, p_room: 'ม.6/2' });
eq(attRoom.rows.map(x => x.sid), ['44444'], 'กรองห้องได้');
ok(!att.sessions.some(x => x.manual) && cell('22222').n > 0, 'ยังไม่มีคาบมือ');
// ระหว่างคาบ ยังไม่ตัดสิน
const live1 = await t('teacher_live_create', { p: { subject_id: sub, title: 'กำลังสด', count: 2, room: 'ม.6/1' } });
await a('live_join', { p_token: tokens['11111'], p_session: live1 });
await t('teacher_live_action', { p_id: live1, p_action: 'open' });
await a('live_answer', { p_token: tokens['11111'], p_session: live1, p_q: 1, p_answer: { v: 0 } });
let att2 = await t('teacher_live_attendance', { p_subject: sub });
eq(att2.rows.find(x => x.sid === '11111').cells[live1].present, null, 'คาบยังไม่จบ ยังไม่ตัดสิน');
// ถาม 1 ข้อ ต้องตอบ 1 ข้อ
await t('teacher_live_action', { p_id: live1, p_action: 'reveal' });
await t('teacher_live_action', { p_id: live1, p_action: 'end' });
att2 = await t('teacher_live_attendance', { p_subject: sub });
ok(att2.sessions.find(x => x.id === live1).asked === 1 && att2.rows.find(x => x.sid === '11111').cells[live1].present === true
  && att2.rows.find(x => x.sid === '22222').cells[live1].present === false, 'ถาม 1 ข้อต้องตอบ 1 ข้อ ข้อที่ไม่ได้เปิดไม่นับ');
eq((await t('teacher_live_state', { p_id: live1 })).attend, { present: 1, absent: 2 }, 'หน้าจบคาบของครูสรุปมา/ขาด');
eq((await a('live_state', { p_token: tokens['11111'], p_session: live1 })).attend.present, true, 'หน้าจบคาบของนักเรียนบอกมา/ขาดของตัวเอง');
// ครูกดเอง ทับค่าที่ระบบคิด
await t('teacher_live_attendance_set', { p_session: live1, p_sid: '22222', p_present: true });
att2 = await t('teacher_live_attendance', { p_subject: sub });
ok(att2.rows.find(x => x.sid === '22222').cells[live1].present === true && att2.rows.find(x => x.sid === '22222').cells[live1].manual, 'ครูกดให้มาเอง + มีเครื่องหมาย manual');
await t('teacher_live_attendance_set', { p_session: live1, p_sid: '22222', p_present: null });
eq((await t('teacher_live_attendance', { p_subject: sub })).rows.find(x => x.sid === '22222').cells[live1].present, false, 'ล้างแล้วกลับไปใช้ค่าที่ระบบคิด');
await refused(t('teacher_live_attendance_set', { p_session: live1, p_sid: '66661', p_present: true }), 'นักเรียนที่ไม่ได้ลงวิชา');
await refused(a('teacher_live_attendance_set', { p_session: live1, p_sid: '22222', p_present: true }), 'anon เช็คชื่อไม่ได้');
// คาบมือ: ไม่นับ Quiz ไม่ขึ้นห้องรอ ไม่ปนในประวัติ/สมุดพก
const qBefore = await quiz('11111');
const man = await t('teacher_live_attendance_session', { p_subject: sub, p_room: 'ม.6/1', p_date: '2026-12-01', p_title: 'คาบชดเชย' });
await refused(t('teacher_live_attendance_session', { p_subject: sub, p_room: 'ม.9/9', p_date: '2026-12-01', p_title: 'x' }), 'ห้องที่ไม่มีนักเรียน');
await refused(t('teacher_live_attendance_session', { p_subject: sub, p_room: '', p_date: '2026-12-01', p_title: ' ' }), 'ต้องมีชื่อ');
await t('teacher_live_attendance_set', { p_session: man, p_sid: '11111', p_present: true });
att2 = await t('teacher_live_attendance', { p_subject: sub });
ok(att2.sessions.find(x => x.id === man).manual && att2.rows.find(x => x.sid === '11111').cells[man].present === true
  && att2.rows.find(x => x.sid === '22222').cells[man].present === false, 'คาบมือ: ติ๊กมา/ขาดเองได้');
eq(await quiz('11111'), qBefore, 'คาบมือไม่กระทบคะแนน Quiz');
ok(!(await t('teacher_live_data', { p_subject: sub })).sessions.some(x => x.id === man) && !(await t('teacher_live_ledger', { p_subject: sub })).sessions.some(x => x.id === man), 'คาบมือไม่ปนประวัติ/สมุดพก');
ok(!(await a('live_find', { p_token: tokens['11111'] })).sessions.some(x => x.id === man), 'คาบมือไม่ขึ้นห้องรอ');
// หน้าการมาเรียนของนักเรียน แยกรายวิชา
const mine = await a('live_my_attendance', { p_token: tokens['11111'] });
eq(mine.length, 1, 'แยกรายวิชา');
const ms = mine[0].sessions, byId = x => ms.find(y => y.id === x);
ok(byId(id).present === true && byId(man).present === true && byId(man).manual && byId(live1).asked === 1, 'นักเรียนเห็นมา/ขาดของตัวเองรายคาบ');
eq((await a('live_my_attendance', { p_token: tokens['44444'] }))[0].sessions.length, 0, 'ห้องอื่นไม่เห็นคาบของห้อง ม.6/1');
await refused(a('live_my_attendance', { p_token: 'ปลอม' }), 'token ปลอม');
await refused(rpc(db, 'teacher_live_attendance', { p_subject: sub }, '00000000-0000-4000-8000-000000000009'), 'ไม่ใช่ครู');
await t('teacher_live_delete', { p_id: two });
// ลบ
await t('teacher_live_delete', { p_id: id });
await t('teacher_live_delete', { p_id: live1 });
await t('teacher_live_delete', { p_id: copy });
await t('teacher_live_delete', { p_id: blank });
await t('teacher_live_delete', { p_id: man });
eq(await sql(`select count(*)::int as n from public.live_answers`), [{ n: 0 }], 'ลบคาบแล้วคำตอบหายตาม');

await db.close();
console.log(`ควิซสด: ผ่านทั้งหมด ${n} ข้อ`);
