// ทดสอบระบบคะแนนที่เชื่อมกัน: ช่วงคะแนนตายตัว 20/20/30/30 + Quiz Live 10 = 110
// แบบทดสอบ + ครูกรอกเอง รวมในสมุดเล่มเดียว  วิดีโอควิซไม่เข้าสมุดคะแนน
import assert from 'node:assert/strict';
import { openDb, rpc, TEACHER } from './pg.mjs';

const db = await openDb();
let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };
const t = (fn, args) => rpc(db, fn, args, TEACHER);
const a = (fn, args) => rpc(db, fn, args, null);

const sub = await t('teacher_save_subject', { p: { code: 'ว00001', name: 'วิชาทดสอบ' } });
await t('teacher_save_students', { p_rows: [{ sid: '11111', cid: '1111111111111', grade: 'ม.6', room: '1', first_name: 'ก' }] });
await t('teacher_enroll', { p_subject: sub, p_sids: ['11111'], p_on: true });
const item = (period, p) => t('teacher_save_item', { p: { subject_id: sub, period, ...p } });

const quiz = await t('teacher_save_quiz', { p: { subject_id: sub, title: 'แบบทดสอบ', status: 'open' } });
const qq = await t('teacher_save_question', { p: { quiz_id: quiz, title: 'ข้อ 1', parts: [{ id: 'x', type: 'numeric', label: 'x', points: 2 }], key: { x: { value: 5 } } } });
const video = await t('teacher_video_save_lesson', { p: { subject_id: sub, title: 'วิดีโอ', youtube_id: 'demo-link', duration: 40 } });
const vq = await t('teacher_video_save_question', { p: { lesson_id: video, at_second: 0, type: 'tf', text: 'ข้อ', accepted: true, points: 4 } });
await t('teacher_video_status', { p_lesson: video, p_status: 'open' });

const iQuiz = await item(1, { title: 'ก แบบทดสอบ', max_score: 10, quiz_id: quiz });
const iHand1 = await item(1, { title: 'ข งานก่อนกลางภาค', max_score: 10 });
const iMid = await item(2, { title: 'ค สอบกลางภาค', max_score: 20 });
const iAfter = await item(3, { title: 'ง หลังกลางภาค', max_score: 30 });
const iFinal = await item(4, { title: 'จ สอบปลายภาค', max_score: 30 });
const book = async () => (await t('teacher_gradebook', { p_subject: sub }))['11111'];

// ช่วงเต็มตายตัว 20 / 20 / 30 / 30
await assert.rejects(item(1, { title: 'เกิน', max_score: 1 }), /เหลือ/); n++;
await assert.rejects(item(2, { title: 'เกิน', max_score: 0.5 }), /เหลือ/); n++;
await assert.rejects(item(3, { title: 'เกิน', max_score: 31 }), /เหลือ/); n++;
await assert.rejects(item(4, { title: 'เกิน', max_score: 30.5 }), /เหลือ/); n++;
// แก้รายการเดิมเป็นค่าเท่าเดิมได้ (ไม่นับซ้ำตัวเอง)
await item(2, { id: iMid, title: 'ค สอบกลางภาค', max_score: 20 }); n++;
await assert.rejects(item(2, { id: iMid, title: 'ค สอบกลางภาค', max_score: 21 }), /เหลือ/); n++;
// ย้ายช่วงต้องไม่ทำให้ช่วงปลายทางเกิน
await assert.rejects(item(1, { id: iMid, title: 'ค สอบกลางภาค', max_score: 20 }), /เหลือ/); n++;

let b = await book();
ok([iQuiz, iHand1, iMid, iAfter, iFinal].every(i => b[i].score === null), 'ยังไม่ทำอะไร ช่องว่างทุกช่อง');
ok(b._quiz === null || b._quiz === undefined, 'ยังไม่มีรอบ Quiz Live ที่นับคะแนน');

const { token } = await a('student_login', { p_sid: '11111', p_cid: '1111111111111' });
const start = await a('quiz_start', { p_token: token, p_quiz: quiz });
await a('quiz_submit', { p_token: token, p_attempt: start.attempt_id, p_answers: { [qq]: { x: '5' } } });
await t('teacher_set_scores', { p_rows: [{ item_id: iHand1, sid: '11111', score: '7' }, { item_id: iMid, sid: '11111', score: '15' }] });

b = await book();
ok(Number(b[iQuiz].score) === 10 && !b[iQuiz].manual, 'แบบทดสอบเข้าสมุดเอง ' + b[iQuiz].score);
ok(Number(b[iMid].score) === 15 && b[iMid].manual, 'คะแนนที่ครูกรอก');

let home = (await a('student_home', { p_token: token })).subjects[0];
ok(Number(home.total) === 32 && Number(home.max) === 100, `นักเรียนเห็นรวม ${home.total}/${home.max} ควรเป็น 32/100`);
ok(home.quiz === null || home.quiz === undefined, 'หน้านักเรียน: Quiz Live ยังไม่มีคะแนน');

// วิดีโอควิซไม่เข้าคะแนน
await a('video_load', { p_token: token, p_lesson: video });
await a('video_answer', { p_token: token, p_lesson: video, p_question: vq, p_answer: 'true' });
home = (await a('student_home', { p_token: token })).subjects[0];
ok(Number(home.total) === 32, 'ดูวิดีโอควิซแล้วคะแนนรวมไม่เปลี่ยน');
ok(home.videos.length === 1, 'วิดีโอยังเป็นกิจกรรมของนักเรียน');

await t('teacher_set_scores', { p_rows: [{ item_id: iQuiz, sid: '11111', score: '3' }] });
ok(Number((await book())[iQuiz].score) === 3, 'ครูกรอกทับคะแนนอัตโนมัติได้');
await t('teacher_set_scores', { p_rows: [{ item_id: iQuiz, sid: '11111', score: null }] });
ok(Number((await book())[iQuiz].score) === 10, 'ลบคะแนนที่กรอก กลับไปใช้อัตโนมัติ');

// รายการเดียวดึงคะแนนจากหลายแบบทดสอบ: รวมครั้งที่ดีที่สุดของแต่ละชุดตามน้ำหนักคะแนนของชุด
await item(3, { id: iAfter, title: 'ง หลังกลางภาค', max_score: 10 });
const quiz2 = await t('teacher_save_quiz', { p: { subject_id: sub, title: 'แบบทดสอบชุดที่ 2', status: 'open' } });
const qq2 = await t('teacher_save_question', { p: { quiz_id: quiz2, title: 'ข้อ 1', parts: [{ id: 'x', type: 'numeric', label: 'x', points: 2 }], key: { x: { value: 5 } } } });
const other = await t('teacher_save_subject', { p: { code: 'ว00002', name: 'วิชาอื่น' } });
const quizOther = await t('teacher_save_quiz', { p: { subject_id: other, title: 'ของวิชาอื่น', status: 'open' } });
await assert.rejects(item(3, { title: 'ผิดวิชา', max_score: 5, quiz_ids: [quizOther] }), /วิชาอื่น/); n++;
const iMulti = await item(3, { title: 'ฉ รวมหลายชุด', max_score: 10, quiz_ids: [quiz, quiz2] });
ok(JSON.stringify((await a('student_home', { p_token: token })).subjects[0].items.find(i => i.id === iMulti).quiz_ids.sort()) === JSON.stringify([quiz, quiz2].sort()), 'หน้านักเรียนรู้ว่ารายการนี้มาจาก 2 ชุด');
ok(Number((await book())[iMulti].score) === 5, 'ทำชุดเดียว (เต็ม 2 จาก 2 ชุด) ได้ครึ่งของรายการ ' + (await book())[iMulti].score);
const st2 = await a('quiz_start', { p_token: token, p_quiz: quiz2 });
await a('quiz_submit', { p_token: token, p_attempt: st2.attempt_id, p_answers: { [qq2]: { x: '5' } } });
ok(Number((await book())[iMulti].score) === 10, 'ทำครบ 2 ชุดได้เต็ม');
const iLegacy = await item(3, { title: 'ช ชุดเดียว', max_score: 5, quiz_id: quiz2 });
ok(Number((await book())[iLegacy].score) === 5, 'quiz_id เดี่ยว (รุ่นเก่า) ยังใช้ได้');
await item(3, { id: iMulti, title: 'ฉ รวมหลายชุด', max_score: 10, quiz_ids: [quiz2] });
ok(((await t('teacher_data', {})).items.find(i => i.id === iMulti).quiz_ids || []).length === 1, 'แก้เหลือชุดเดียวได้');
await t('teacher_delete', { p_kind: 'item', p_id: iMulti }); await t('teacher_delete', { p_kind: 'item', p_id: iLegacy });

// กำหนดคะแนนต่อแบบทดสอบ: ชุดเต็ม 2 คะแนน ให้ 5 คะแนน (ตัวคูณ 2.5) ทำได้ 2/2 = 5 ; คะแนนเต็มรายการ = ผลรวมที่กำหนด
await item(3, { id: iAfter, title: 'ง หลังกลางภาค', max_score: 5 });
const iW = await item(3, { title: 'ซ สัดส่วน', max_score: 1, quizzes: [{ id: quiz, points: 5 }, { id: quiz2, points: 3 }] });
const wData = (await t('teacher_data', {})).items.find(i => i.id === iW);
ok(Number(wData.max_score) === 8 && wData.quizzes.length === 2, 'คะแนนเต็มรายการ = ผลรวม 5+3 = 8 ได้ ' + wData.max_score);
ok(Number((await book())[iW].score) === 8, 'ทำเต็มทั้งสองชุด = 5 + 3');
await assert.rejects(item(3, { title: 'ทศนิยม', max_score: 1, quizzes: [{ id: quiz, points: 2.5 }] })); n++;
await assert.rejects(item(3, { title: 'ศูนย์', max_score: 1, quizzes: [{ id: quiz, points: 0 }] }), /จำนวนเต็ม/); n++;
await assert.rejects(item(3, { title: 'ซ้ำ', max_score: 1, quizzes: [{ id: quiz, points: 1 }, { id: quiz, points: 1 }] }), /ซ้ำ/); n++;
await assert.rejects(item(3, { id: iW, title: 'ซ สัดส่วน', max_score: 1, quizzes: [{ id: quiz, points: 30 }] }), /เหลือ/); n++;
await t('teacher_delete', { p_kind: 'item', p_id: iW });
await item(3, { id: iAfter, title: 'ง หลังกลางภาค', max_score: 10 });

// Quiz Live เข้าคะแนนเต็ม 10 และรวมเป็น 110
const session = await t('teacher_live_create', { p: { subject_id: sub, title: 'คาบ', counts: true, count: 1, speed: false } });
await a('live_join', { p_token: token, p_session: session });
await t('teacher_live_action', { p_id: session, p_action: 'open' });
await a('live_answer', { p_token: token, p_session: session, p_q: 1, p_answer: { v: 2 } });
await t('teacher_live_action', { p_id: session, p_action: 'reveal' });
await t('teacher_live_action', { p_id: session, p_action: 'key', p_value: { key: { choice: 2 } } });
home = (await a('student_home', { p_token: token })).subjects[0];
ok(home.quiz && Number(home.quiz.score) === 10 && Number(home.quiz.max) === 10, 'Quiz Live ได้ 10 (คนเดียวในห้อง = ฐาน) ' + JSON.stringify(home.quiz));
ok(Number(home.total) === 42 && Number(home.max) === 100, 'รวมงาน 32 + Quiz 10 = 42/100 ได้ ' + home.total + '/' + home.max);
ok(Number((await t('teacher_gradebook', { p_subject: sub }))['11111']._quiz.score) === 10, 'สมุดคะแนนครูเห็น Quiz Live 10');

await t('teacher_video_delete', { p_kind: 'lesson', p_id: video });
ok(Number((await a('student_home', { p_token: token })).subjects[0].total) === 42, 'ลบบทเรียนแล้วคะแนนรวมเท่าเดิม');

console.log(`คะแนนเชื่อมกัน: ผ่านทั้งหมด ${n} ข้อ`);
