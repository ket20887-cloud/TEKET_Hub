// ลองควิซสดในเบราว์เซอร์จริง: ครู 1 จอ นักเรียน 2 จอพร้อมกัน (375 และ 1280 px)
// ต้องเปิดเซิร์ฟเวอร์ใหม่ก่อน: MODULES=live PORT=5202 node tools/dev-server.mjs
import puppeteer from 'puppeteer-core';
import { mkdirSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://127.0.0.1:5202/';
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
mkdirSync(new URL('./shots/', import.meta.url), { recursive: true });
const browser = await puppeteer.launch({ executablePath: chrome, headless: true,
  args: ['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });
const errors = [];
const wait = ms => new Promise(r => setTimeout(r, ms));
const shot = (page, name) => page.screenshot({ path: `tools/shots/${name}.png`, fullPage: true });

async function open(width, hash = '') {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.setViewport({ width, height: 800 });
  await page.goto(BASE + hash, { waitUntil: 'networkidle2' });
  return page;
}
const see = (page, sel) => page.waitForSelector(sel, { visible: true, timeout: 15000 });
const click = async (page, sel) => {
  for (let i = 0; ; i++) {   // หน้าจอวาดใหม่ระหว่างทางได้ ลองซ้ำ
    try { await (await see(page, sel)).click(); return; }
    catch (e) { if (i > 4) throw new Error(`กด ${sel} ไม่ได้: ${e.message}`); await wait(300); }
  }
};
const textHas = (page, text) => page.waitForFunction(t => document.body.innerText.includes(t), { polling: 200, timeout: 15000 }, text);
const overflow = async (page, label) => {
  const w = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  if (w[0] > w[1]) errors.push(`${label}: หน้ากว้างเกินจอ ${w[0]} > ${w[1]}`);
};
const rpc = (page, fn, args) => page.evaluate(async (fn, args) => {
  const r = await (await fetch('rpc/' + fn, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dev-user': '00000000-0000-4000-8000-000000000001' }, body: JSON.stringify(args) })).json();
  if (r.message) throw new Error(r.message);
  return r.data;
}, fn, args);

const teacher = await open(1280, '#/t');
await teacher.type('#em', 'teacher@example.com');
await teacher.type('#pw', 'x');
await click(teacher, '#tl button');
await see(teacher, '[data-tab="live"]');
const data = await rpc(teacher, 'teacher_data', {});
const subject = data.subjects[0].id;
await teacher.reload({ waitUntil: 'networkidle2' });
await click(teacher, '[data-tab="live"]');
await see(teacher, '#lv-new');
await shot(teacher, 'live-1-teacher-new-1280');
await teacher.setViewport({ width: 375, height: 800 });
await overflow(teacher, 'ครู เปิดคาบ 375');
await shot(teacher, 'live-1-teacher-new-375');
await teacher.setViewport({ width: 1280, height: 800 });

// นักเรียนเข้าห้องรอ (#/live) ก่อนครูเปิดห้อง
const students = [];
for (const [sid, width] of [['90001', 375], ['90002', 1280]]) {
  const page = await open(width);
  await see(page, '#login');
  await page.type('#sid', sid);
  await page.type('#cid', '1111111111111');
  await click(page, '#login button');
  await see(page, '[data-nav]');
  await page.evaluate(() => { location.hash = '#/live'; });
  await textHas(page, 'รออาจารย์เปิดห้อง');
  await textHas(page, 'คุณอยู่ห้อง ม.6/1');
  if (width === 375) { await overflow(page, 'ห้องรอ 375'); await shot(page, 'live-4-wait-375'); }
  students.push(page);
}

// เปิดห้อง: ติ๊กนับ Quiz (ค่าเริ่มต้น) แข่ง 2 กลุ่ม 3 ข้อ
assert.equal(await teacher.$eval('#lv-new [name=counts]', e => e.checked), true, 'นับเข้า Quiz เป็นค่าเริ่มต้น');
assert.equal(await teacher.$eval('#lv-new [name=speed]', e => e.checked), true, 'โบนัสความไวเป็นค่าเริ่มต้น');
await teacher.$eval('#lv-new [name=count]', e => { e.value = '3'; });
await teacher.$eval('#lv-grp', e => e.click());
await teacher.$eval('#lv-new [name=group_count]', e => { e.value = '2'; e.dispatchEvent(new Event('input', { bubbles: true })); });
await shot(teacher, 'live-3-create-1280');
await click(teacher, '#lv-go');
await see(teacher, '[data-act="open"].lv-big');

// ห้องรอพาเข้าให้เอง (มีห้องเดียว) แล้วเลือกกลุ่ม
for (const [i, page] of students.entries()) {
  await see(page, '[data-group]');
  if (i === 0) await shot(page, 'live-5-group-375');
  await click(page, `[data-group="${i + 1}"]`);
  await textHas(page, 'เตรียมพร้อมสำหรับข้อที่ 1');
}
const [s1, s2] = students;
await textHas(teacher, 'เข้าเรียน 2 /');
await shot(teacher, 'live-6-lobby-1280');

// ครูเปิดรายชื่อห้อง: เห็นคนที่ยังไม่เข้า
await click(teacher, '[data-act="roster"]');
await textHas(teacher, 'ยังไม่เข้า');
await shot(teacher, 'live-6b-roster-1280');
await click(teacher, '[data-act="roster"]');

// ข้อ 1: ตั้งเฉลยสีน้ำเงิน (ปุ่ม data-pick=1) แล้วเปิดรับคำตอบ
await click(teacher, '[data-pick="1"]');
await click(teacher, '#lv-key [data-act="key"]');
await click(teacher, '[data-act="open"].lv-big');
await see(s1, '[data-answer="1"]');
await see(s2, '[data-answer="0"]');
assert.equal(await s1.$('.lv-qtext'), null, 'นักเรียนไม่เห็นข้อความโจทย์');
assert.ok(!(await s1.evaluate(() => /สีแดง|สีน้ำเงิน/.test(document.querySelector('#lv-input').innerText))), 'ปุ่มไม่มีชื่อสีเป็นตัวหนังสือ');
await overflow(s1, 'ตอบข้อ 1');
await shot(s1, 'live-7-open-375');
await shot(s2, 'live-7-open-1280');
await click(s1, '[data-answer="1"]');
await textHas(s1, 'เลือก "สีน้ำเงิน" เรียบร้อยแล้ว!');
await textHas(s1, 'ตอบใน');
await shot(s1, 'live-8-answered-375');
await textHas(teacher, '/ 2 คนตอบแล้ว');
await click(s2, '[data-answer="0"]');
await teacher.waitForFunction(() => document.querySelector('.lv-count')?.textContent === '2', { polling: 200 });
assert.ok(!(await s1.evaluate(() => document.body.innerText.includes('ยอดเยี่ยม'))), 'ยังไม่แสดงผลถูกผิด');
await shot(teacher, 'live-9-control-open-1280');
await click(teacher, '[data-act="reveal"]');
await textHas(s1, 'ยอดเยี่ยม! ตอบถูกต้อง');
await textHas(s2, 'ขอบคุณที่ร่วมตอบคำถาม!');
await shot(s1, 'live-10-right-375');
await shot(s2, 'live-10-wrong-1280');

// ข้อ 2: ชนิด 5 สี (เลือก 2) ครูใช้จอ 375
await teacher.setViewport({ width: 375, height: 800 });
await click(teacher, '[data-q="2"]');
await click(teacher, '[data-type="quiz5_multi2"]');
await click(teacher, '[data-pick="0"]');
await click(teacher, '[data-pick="4"]');
await click(teacher, '#lv-key [data-act="key"]');
await click(teacher, '[data-act="open"].lv-big');
await click(s1, '[data-multi="0"]');
await click(s1, '[data-multi="4"]');
await click(s1, '[data-multi="2"]');
await textHas(s1, 'ส่งคำตอบ 2 สีที่เลือก');
await shot(s1, 'live-11-multi-375');
await click(s1, '#lv-send');
await click(s2, '[data-multi="0"]');
await click(s2, '[data-multi="1"]');
await click(s2, '#lv-send');
await textHas(s2, 'ส่งคำตอบเรียบร้อยแล้ว!');
await overflow(teacher, 'ครูคุมห้อง 375');
await shot(teacher, 'live-12-control-open-375');
await click(teacher, '[data-act="reveal"]');
await textHas(s1, 'ยอดเยี่ยม! ตอบถูกต้อง');
await textHas(s2, 'ถูกบางส่วน');
await shot(s2, 'live-13-partial-1280');
await shot(teacher, 'live-13-control-reveal-375');
await overflow(teacher, 'ครูหลังเฉลย 375');

// ข้อ 3: ตัวเลข กดแป้นตัวเลขบนจอ s2 รีโหลดกลางข้อ แล้วยังตอบได้
await click(teacher, '[data-q="3"]');
await click(teacher, '[data-type="numeric"]');
await see(teacher, '#lv-key [data-f="value"]');
await teacher.type('#lv-key [data-f="value"]', '3.1');
await teacher.type('#lv-key [data-f="tol"]', '0.05');
await click(teacher, '#lv-key [data-act="key"]');
await click(teacher, '[data-act="open"].lv-big');
await see(s1, '[data-key="3"]');
for (const k of ['3', '.', '1', '2']) await click(s1, `[data-key="${k}"]`);
await textHas(s1, '0003.12');
await s2.reload({ waitUntil: 'networkidle2' });
await see(s2, '[data-key="5"]');
await click(s2, '[data-key="5"]');
await wait(1800);
assert.equal(await s1.$eval('.lv-preview b', e => e.textContent), '0003.12', 'ตัวเลขที่กดค้างไว้ไม่หายระหว่างอัปเดต');
await overflow(s1, 'แป้นตัวเลข 375');
await shot(s1, 'live-14-numeric-375');
await click(s1, '#lv-send');
await click(s2, '#lv-send');
await textHas(s2, 'ส่งคำตอบเรียบร้อยแล้ว!');
// ครูเฉลยแล้วแก้ค่าคลาดเคลื่อนทีหลัง คะแนนคิดใหม่
await click(teacher, '[data-act="reveal"]');
await textHas(s2, 'เฉลย 3.1');
await teacher.$eval('#lv-key [data-f="tol"]', el => { el.value = ''; });
await teacher.type('#lv-key [data-f="tol"]', '2');
await click(teacher, '#lv-key [data-act="key"]');
await textHas(s2, 'ยอดเยี่ยม! ตอบถูกต้อง');
await teacher.setViewport({ width: 1280, height: 800 });
await see(teacher, '[data-act="bonus"]');

// โบนัสกลุ่ม (ยืนยันก่อน) แล้วจบคาบ
await click(teacher, '[data-act="bonus"]');
await click(teacher, '.scrim [data-ok]');
await textHas(teacher, 'ประกาศผลกลุ่ม');
await shot(teacher, 'live-15-groups-1280');
await click(teacher, '[data-act="gclose"]');
await click(teacher, '[data-act="end"]');
await click(teacher, '.scrim [data-ok]');
await textHas(teacher, 'ดาวน์โหลดรายงานท้ายคาบ');
await click(teacher, '.scrim .dfoot [data-close]');
await textHas(teacher, 'จบคาบเรียนแล้ว');
await textHas(s1, 'จบคาบเรียนแล้ว!');
await shot(s1, 'live-16-end-375');
await overflow(s1, 'สรุปท้ายคาบ 375');
await textHas(s1, 'คะแนน Quiz ตอนนี้');
await textHas(s2, 'คะแนน Quiz ตอนนี้');
const book = await rpc(teacher, 'teacher_gradebook', { p_subject: subject });
assert.equal(Number(book['90001']._quiz.score), 10, 'คนที่ได้มากที่สุดในห้อง = เต็ม 10');
assert.ok(Number(book['90002']._quiz.score) < 10 && Number(book['90002']._quiz.score) > 0, 'อีกคนได้ตามสัดส่วน ' + book['90002']._quiz.score);
assert.equal(Number(book['90003']._quiz.score), 0, 'ขาดเรียนได้ 0');
assert.ok((await s1.evaluate(() => document.body.innerText)).includes('10'), 'นักเรียนเห็นคะแนน Quiz ของตัวเอง');
await shot(s1, 'live-16-quiz-375');
await shot(s2, 'live-16-quiz-1280');

// กลับห้องรอ: ครูเปิดสองห้องพร้อมกัน นักเรียนเลือกเอง แล้วกดออกไปเข้าอีกห้อง
await click(s1, '#lv-home');
await textHas(s1, 'รออาจารย์เปิดห้อง');
await textHas(s1, 'คะแนน Quiz ตอนนี้');
const two = [];
for (const title of ['ห้องแรก', 'ห้องที่สอง']) two.push(await rpc(teacher, 'teacher_live_create', { p: { subject_id: subject, title, count: 2, room: 'ม.6/1' } }));
await see(s1, '[data-join]');
assert.equal((await s1.$$('[data-join]')).length, 2, 'มีหลายห้อง = ให้เลือกเอง');
await overflow(s1, 'ห้องรอ เลือกห้อง 375');
await shot(s1, 'live-19-pick-375');
await click(s1, `[data-join="${two[0]}"]`);
await textHas(s1, 'เตรียมพร้อมสำหรับข้อที่ 1');
await click(s1, '#lv-out');
await textHas(s1, 'เตรียมพร้อมสำหรับข้อที่ 1');   // เหลือห้องเดียว พาเข้าให้เอง ไม่วนกลับห้องที่ออกมา
await textHas(s1, 'ห้องที่สอง');
for (const id of two) await rpc(teacher, 'teacher_live_delete', { p_id: id });

await click(teacher, '[data-act="back"]');
await see(teacher, '[data-act="ledger"]');
await shot(teacher, 'live-17-list-1280');
await teacher.setViewport({ width: 375, height: 800 });
await overflow(teacher, 'ครู รายการ 375');
await shot(teacher, 'live-17-list-375');
await click(teacher, '[data-act="ledger"]');
await see(teacher, '#lg-csv');
await textHas(teacher, 'คะแนนที่ได้ (เต็ม 10)');
await shot(teacher, 'live-18-ledger-375');
await click(teacher, '#lg-csv');
await click(teacher, '.scrim [data-close]');
await click(teacher, '[data-act="csv"]');
await wait(500);

await browser.close();
if (errors.length) { console.log('พบปัญหา:\n' + [...new Set(errors)].join('\n')); process.exit(1); }
console.log('ควิซสดในเบราว์เซอร์ผ่านทั้งหมด (ครู + นักเรียน 2 คน, 375 และ 1280 px)');
