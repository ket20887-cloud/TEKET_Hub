// ลองใช้วิดีโอควิซในเบราว์เซอร์จริง (โหมดทดลอง วิดีโอจำลอง)
// ต้องรันเซิร์ฟเวอร์ค้างไว้ก่อน: MODULES=video PORT=5201 node tools/dev-server.mjs
import puppeteer from 'puppeteer-core';
import { mkdirSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://127.0.0.1:5201/';
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
mkdirSync(new URL('./shots/', import.meta.url), { recursive: true });
const shot = (page, name) => page.screenshot({ path: `tools/shots/video-${name}.png` });
const TEACHER = '00000000-0000-4000-8000-000000000001';

const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
const errors = [];
const wait = ms => new Promise(r => setTimeout(r, ms));
async function open(width) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text() + ' ' + (m.location().url || '')); });
  await page.setViewport({ width, height: width === 375 ? 740 : 800 });
  return page;
}
const click = async (page, sel) => { await page.waitForSelector(sel, { visible: true }); await page.click(sel); };
const fill = async (page, sel, value) => {
  await page.waitForSelector(sel, { visible: true });
  await page.$eval(sel, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, value);
};
const clickText = async (page, sel, text) => {
  await page.waitForFunction((s, t) => [...document.querySelectorAll(s)].some(e => e.textContent.includes(t) && !e.disabled), {}, sel, text);
  await page.evaluate((s, t) => [...document.querySelectorAll(s)].find(e => e.textContent.includes(t) && !e.disabled).click(), sel, text);
};
const has = (page, text, timeout = 15000) => page.waitForFunction(t => document.body.textContent.includes(t), { timeout }, text);
const overflow = async (page, label) => {
  const w = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  if (w[0] > w[1]) errors.push(`${label}: หน้ากว้างเกินจอ ${w[0]} > ${w[1]}`);
};
const rpc = (page, fn, args) => page.evaluate(async (fn, args, user) => (await (await fetch('rpc/' + fn, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-dev-user': user }, body: JSON.stringify(args) })).json()).data, fn, args, TEACHER);

async function teacherPage(width) {
  const page = await open(width);
  await page.goto(BASE + '#/t', { waitUntil: 'networkidle2' });
  await page.type('#em', 'teacher@example.com');
  await page.type('#pw', 'x');
  await click(page, '#tl button');
  await click(page, '[data-tab="videos"]');
  await page.waitForSelector('#vt-add');
  return page;
}

// ---------- ครูสร้างบทเรียนผ่านหน้าเว็บ
const t = await teacherPage(1280);
await click(t, '#vt-add');
await fill(t, '#mf [name=link]', 'https://example.com/x');
await has(t, 'ใช้ลิงก์ youtube.com หรือ youtu.be');
await fill(t, '#mf [name=link]', 'demo-e2e');
await t.waitForFunction(() => document.querySelector('#mf [name=duration]')?.value === '0:40');
await fill(t, '#mf [name=title]', 'การเคลื่อนที่ <img src=x onerror=alert(1)>');
await shot(t, '1-t-lesson-form-1280');
await click(t, 'button[form=mf]');
await t.waitForSelector('#vt-q');
assert.equal(await t.$('#tbody img'), null, 'ชื่อบทเรียนไม่ถูกตีความเป็น HTML');

async function addQuestion(button, values, check) {
  await click(t, button);
  for (const [name, value] of Object.entries(values)) await fill(t, `.dialog [name=${name}]`, value);
  if (check) await check();
  await click(t, 'button[form=mf]');
  await t.waitForFunction(() => !document.querySelector('.scrim'));
}
await addQuestion('#vt-q', { at_second: '0:04', type: 'mc', text: 'ความเร่งมีหน่วยอะไร', opt0: 'm/s', opt1: 'm/s²', opt2: 'kg', correct: '1', points: '2', explanation: 'ความเร่งคืออัตราเปลี่ยนความเร็ว' },
  () => shot(t, '2-t-question-form-1280'));
await t.waitForFunction(() => document.querySelectorAll('[data-q]').length === 1);
await addQuestion('#vt-q', { at_second: '0:12', type: 'short', text: 'หน่วยของแรงคืออะไร', accepted: 'นิวตัน\nN', points: '2' });
await t.waitForFunction(() => document.querySelectorAll('[data-q]').length === 2);
await addQuestion('#vt-g', { golden_from: '0:15', golden_to: '0:17', golden_secs: '30', type: 'tf', text: 'แสงเป็นคลื่นแม่เหล็กไฟฟ้า', tf: 'true', points: '1' });
await t.waitForFunction(() => document.querySelectorAll('[data-q]').length === 3);
await overflow(t, 'ครูแก้คำถาม 1280');
await shot(t, '3-t-editor-1280');
await click(t, '#vt-back');
await clickText(t, '[data-act="toggle"]', 'เปิดให้นักเรียน');
await has(t, 'เปิดอยู่');
const data = await rpc(t, 'teacher_data', {});
const lesson = data.videos[0];

// ---------- นักเรียน
async function student(width, sid) {
  const page = await open(width);
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await page.type('#sid', sid);
  await page.type('#cid', '1111111111111');
  await click(page, '#login button');
  await click(page, '[data-nav="quiz"]');
  await page.waitForSelector(`[data-route="video/${lesson.id}"]`);
  await overflow(page, `การ์ด ${width}`);
  await shot(page, `4-s-card-${width}`);
  await click(page, `[data-route="video/${lesson.id}"]`);
  await page.waitForSelector('.vq-play');
  await overflow(page, `หน้าเรียน ${width}`);
  await shot(page, `5-s-lesson-${width}`);
  await click(page, '.vq-play');
  await wait(1200);
  // กรอข้าม: กดปลายแถบแล้วต้องไม่ไป
  const box = await (await page.$('.vq-bar')).boundingBox();
  await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
  await wait(300);
  const time = await page.$eval('.vq-time', e => e.textContent);
  assert.match(time, /^0:0\d /, 'กรอไปข้างหน้าไม่ได้: ' + time);

  // ข้อ 1: ผิดครั้งแรก ถูกครั้งที่สอง
  await page.waitForSelector('.sheet .opt', { timeout: 20000 });
  await overflow(page, `แผ่นคำถาม ${width}`);
  await clickText(page, '.sheet .opt', 'kg');
  await has(page, 'ยังไม่ถูก ลองอีกครั้ง');
  await shot(page, `6-s-question-${width}`);
  await clickText(page, '.sheet .opt', 'm/s²');
  await has(page, 'ถูกต้อง ได้ 1 จาก 2 คะแนน');
  await clickText(page, '.sheet .btn', 'ดูต่อ');

  // ข้อ 2: ตอบสั้น (คนที่สองตอบผิดสองครั้ง ให้ครูแก้ให้)
  await page.waitForSelector('.sheet .short-form input', { timeout: 30000 });
  const answers = width === 375 ? ['n'] : ['นิว ตัน', 'ไม่รู้'];
  for (const a of answers) {
    await page.type('.sheet .short-form input', a);
    await click(page, '.sheet .short-form button');
    await has(page, a === 'n' ? 'ถูกต้อง ได้ 2' : a === 'ไม่รู้' ? 'ยังไม่ถูกทั้ง 2 ครั้ง' : 'ยังไม่ถูก ลองอีกครั้ง');
  }
  await clickText(page, '.sheet .btn', 'ดูต่อ');

  // ออกจากหน้ากลางคันแล้วกลับมา ต้องดูต่อจากเดิม
  if (width === 375) {
    await click(page, '#vq-back');
    await page.waitForSelector(`[data-route="video/${lesson.id}"], [data-nav]`);
    await click(page, '[data-nav="quiz"]');
    await click(page, `[data-route="video/${lesson.id}"]`);
    await page.waitForSelector('.vq-play');
    const resumed = await page.$eval('.vq-time', e => e.textContent);
    assert.match(resumed, /^0:(1\d) /, 'กลับมาดูต่อจากเดิม: ' + resumed);
    await click(page, '.vq-play');
  }

  // นาทีทอง
  await page.waitForSelector('.gold-sheet .opt', { timeout: 40000 });
  await overflow(page, `นาทีทอง ${width}`);
  await shot(page, `7-s-golden-${width}`);
  await clickText(page, '.gold-sheet .opt', 'ถูก');
  await has(page, 'ตอบทัน +1 คะแนน');

  await page.waitForSelector('.vq-score', { timeout: 60000 });
  await overflow(page, `สรุปผล ${width}`);
  await shot(page, `8-s-done-${width}`);
  const score = await page.$eval('.vq-score', e => e.textContent);
  assert.equal(score, width === 375 ? '80%' : '40%', 'คะแนนรวม');
  await clickText(page, '.btn', 'กลับหน้ากิจกรรม');
  await click(page, '[data-nav="quiz"]');
  await has(page, 'ดูครบแล้ว');
  await click(page, '[data-nav="home"]');
  await page.waitForSelector('[data-period="1"]');
  const period = await page.$eval('[data-period="1"]', e => e.textContent);
  assert.match(period, /- \/ 20/, 'วิดีโอควิซไม่เข้าคะแนนช่วง (เต็ม 20 ตายตัว): ' + period);
}
await Promise.all([student(375, '90001'), student(1280, '90002')]);

// ---------- ครูดูผล แก้ข้อตอบสั้น
for (const width of [1280, 375]) {
  const page = width === 1280 ? t : await teacherPage(375);
  if (width === 1280) await click(page, '[data-tab="videos"]');
  await page.waitForSelector('[data-act="results"]');
  await overflow(page, `ครูรายการ ${width}`);
  await shot(page, `9-t-list-${width}`);
  await click(page, '[data-act="results"]');
  await page.waitForSelector('[data-sid="90002"]');
  await overflow(page, `ครูผล ${width}`);
  await shot(page, `10-t-results-${width}`);
  if (width === 1280) {
    await click(page, '[data-sid="90002"] [data-short]');
    await shot(page, '11-t-short-1280');
    await clickText(page, '.dialog .btn', 'แก้เป็นถูก');
    await page.waitForFunction(() => !document.querySelector('.scrim')
      && document.querySelector('[data-sid="90002"]')?.textContent.includes('80'));
    await click(page, '#vt-csv');
  }
  await click(page, '#vt-ed');
  await page.waitForSelector('#vt-q');
  await wait(400);
  await overflow(page, `ครูแก้คำถาม ${width}`);
  await shot(page, `12-t-editor-${width}`);
  await click(page, '[data-edit]');
  await page.waitForSelector('.dialog');
  await overflow(page, `ฟอร์มคำถาม ${width}`);
  await shot(page, `13-t-qform-${width}`);
  await click(page, '.dialog [data-close]');
}

await browser.close();
if (errors.length) { console.log('พบปัญหา:\n' + [...new Set(errors)].join('\n')); process.exit(1); }
console.log('วิดีโอควิซในเบราว์เซอร์ผ่านทั้งหมด (375 และ 1280 px)');
