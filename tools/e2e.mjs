// เปิดเว็บในเบราว์เซอร์จริง (โหมดทดลอง) ลองใช้ทั้งฝั่งนักเรียนและครู
// ต้องรัน npm run dev ค้างไว้ก่อน / ภาพหน้าจอออกที่ tools/shots/
import puppeteer from 'puppeteer-core';
import { mkdirSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const BASE = 'http://127.0.0.1:5200/';
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
mkdirSync(new URL('./shots/', import.meta.url), { recursive: true });
const shot = (page, name) => page.screenshot({ path: `tools/shots/${name}.png`, fullPage: true });

const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
const errors = [];
const page = await browser.newPage();
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const wait = ms => new Promise(r => setTimeout(r, ms));
const click = async sel => { for (let k = 0; ; k++) { try { await page.waitForSelector(sel, { visible: true }); await page.click(sel); return; } catch (err) { if (k > 3 || !/detached|not clickable/.test(err.message)) throw err; await wait(250); } } };
const overflow = async label => {
  const w = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  if (w[0] > w[1]) errors.push(`${label}: หน้ากว้างเกินจอ ${w[0]} > ${w[1]}`);
};
// เฉลยอ่านจากฐานข้อมูลด้วยสิทธิ์ครู ไม่ได้เขียนไว้ในไฟล์นี้
const rpc = (fn, args) => page.evaluate(async (fn, args) => (await (await fetch('rpc/' + fn, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-dev-user': '00000000-0000-4000-8000-000000000001' }, body: JSON.stringify(args) })).json()).data, fn, args);

for (const width of [375, 1280]) {
  await page.setViewport({ width, height: 800 });
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await page.waitForSelector('#login');
  await overflow(`หน้าแรก ${width}`);
  await shot(page, `1-landing-${width}`);
  await page.type('#sid', width === 375 ? '90001' : '90002');
  await page.type('#cid', '1111111111111');
  await click('#login button');
  await page.waitForSelector('[data-nav]');
  await overflow(`หน้าหลัก ${width}`);
  await shot(page, `2-home-${width}`);
  await click('[data-nav="news"]');
  await overflow(`ปฏิทิน ${width}`);
  await shot(page, `2b-news-${width}`);
  await click('[data-nav="quiz"]');
  await overflow(`รายการแบบทดสอบ ${width}`);
  await shot(page, `2c-quizzes-${width}`);

  const data = await rpc('teacher_data', {});
  const quiz = data.quizzes.find(q => q.points == 20);
  const { questions } = await rpc('teacher_quiz', { p_quiz: quiz.id });
  await click(`[data-quiz="${quiz.id}"]`);
  await click('[data-ok]');
  for (let i = 0; i < questions.length; i++) {
    await page.waitForFunction((t) => document.querySelector('#question h3')?.textContent === t, {}, questions[i].title);
    await wait(questions[i].lab.kind === 'none' ? 100 : 1300);
    const q = questions[i];
    if (q.lab.kind !== 'none') {
      const frame = await (await page.$('#labbox iframe')).contentFrame();
      assert.ok(await frame.$('canvas'), `ข้อ ${i + 1}: แลบไม่ขึ้น`);
      // ข้อที่ตอบผ่านแลบ: เลือกในแลบแล้วค่าต้องเข้าช่องคำตอบ
      if (q.lab.config?.report) {
        await frame.select('#bohr-ni', q.key.a.value.replace('n = ', ''));
        await frame.select('#bohr-nf', q.key.b.value.replace('n = ', ''));
        await wait(400);
        const got = await page.$$eval('#parts input:checked', els => els.map(e => e.value));
        assert.deepEqual(got, [q.key.a.value, q.key.b.value], 'คำตอบจากแลบเข้าช่องคำตอบ');
      }
    }
    for (const p of q.lab.config?.report ? [] : q.parts) {
      const k = q.key[p.id];
      if (p.type === 'numeric') await page.type(`#parts input[data-part="${p.id}"]`, String(k.value));
      else for (const value of p.type === 'multi' ? k.values : [k.value]) {
        await page.evaluate((id, v) => [...document.querySelectorAll(`#parts input[data-part="${id}"]`)].find(x => x.value === v).click(), p.id, value);
      }
    }
    await overflow(`ข้อ ${i + 1} ${width}`);
    if ([0, 1, 2, 5].includes(i)) await shot(page, `3-q${i + 1}-${width}`);
    if (i === 4) {   // รีโหลดกลางทาง คำตอบต้องยังอยู่
      await wait(1600);
      await page.reload({ waitUntil: 'networkidle2' });
      await page.waitForSelector('#qnav button');
      const done = await page.$eval('#progress', e => e.textContent);
      assert.match(done, /5\/10/, 'รีโหลดแล้วคำตอบเดิมยังอยู่: ' + done);
      await click('#qnav button[data-i="5"]');
    } else if (i < questions.length - 1) await click('#next');
  }
  await click('#send');
  await click('[data-ok]');
  await page.waitForSelector('#back');
  const score = await page.$eval('#app .big', e => e.textContent.replace(/\s+/g, ' ').trim());
  assert.equal(score, '20 / 20', 'ตอบถูกทุกข้อ');
  await shot(page, `3z-result-${width}`);
  await click('#back');
  await click('[data-nav="home"]');
  await page.waitForSelector('[data-period="1"]');
  await shot(page, `4a-home-done-${width}`);
  assert.match(await page.$eval('[data-period="1"]', e => e.textContent), /20 \/ 20/, 'คะแนนเข้าช่วงก่อนกลางภาค');
  await click('[data-period="1"]');
  await page.waitForSelector('.dialog');
  await shot(page, `4-items-${width}`);
  await click('.dialog [data-close]');

  // ครู
  await page.goto(BASE + '#/t', { waitUntil: 'networkidle2' });
  await page.type('#em', 'teacher@example.com');
  await page.type('#pw', 'x');
  await click('#tl button');
  await page.waitForSelector('[data-tab]');
  for (const tab of ['scores', 'quizzes', 'students', 'subjects', 'posts', 'settings']) {
    await click(`[data-tab="${tab}"]`);
    await wait(500);
    await overflow(`ครู ${tab} ${width}`);
    await shot(page, `5-t-${tab}-${width}`);
  }
  await click('[data-tab="quizzes"]');
  await click(`[data-open="${quiz.id}"]`);
  await page.waitForSelector('#add');
  await overflow(`ครู ผลสอบ ${width}`);
  await shot(page, `6-t-quiz-${width}`);
  await click('[data-edit]');          // แก้ข้อ 1 แล้วบันทึกโดยไม่เปลี่ยนอะไร
  await page.waitForSelector('#q-save');
  await click('#q-preview');
  await wait(1200);
  await shot(page, `7-editor-${width}`);
  await click('#q-save');
  await page.waitForFunction(() => !document.querySelector('.scrim'));
  const after = (await rpc('teacher_quiz', { p_quiz: quiz.id })).questions;
  assert.deepEqual(after.map(x => [x.parts, x.key]), questions.map(x => [x.parts, x.key]), 'บันทึกซ้ำแล้วเฉลยเหมือนเดิม');

  if (width === 1280) {
    // สร้างคำถามใหม่ด้วยโค้ดแลบตัวอย่าง + เพิ่มคะแนนในสมุด + ประกาศ
    await click('#add');
    await page.type('#q-title', 'คำถามทดลองสร้าง');
    await page.select('#q-lab', 'html');
    await click('#q-starter');
    await click('#q-preview');
    await page.type('.part [data-f=label]', 'เหลือกี่เปอร์เซ็นต์');
    await page.type('.part [data-f=value]', '12.5');
    await click('#q-save');
    await page.waitForFunction(() => document.body.textContent.includes('คำถามทดลองสร้าง') && !document.querySelector('.scrim'));
    await click('[data-tab="scores"]');
    await click('#add');
    await page.type('#mf [name=title]', 'สอบกลางภาค');
    await page.select('#mf [name=period]', '2');
    await click('button[form=mf]');
    await page.waitForFunction(() => !document.querySelector('.scrim') && document.querySelectorAll('input.cell').length > 6);
    const cells = await page.$$('input.cell');
    await cells[1].type('8');
    await click('#save');
    await page.waitForFunction(() => [...document.querySelectorAll('input.cell')].some(c => c.dataset.old === '8'));
    await shot(page, '8-gradebook-1280');
    await click('[data-tab="posts"]');
    await click('#add');
    await page.type('#mf [name=title]', 'ยินดีต้อนรับ <img src=x onerror=alert(1)>');
    await click('button[form=mf]');
    await page.waitForFunction(() => document.body.textContent.includes('ยินดีต้อนรับ') && !document.querySelector('.scrim'));
    assert.equal(await page.$('#tbody img'), null, 'ข้อความประกาศไม่ถูกตีความเป็น HTML');
  }
  await click('#out');
  await page.waitForSelector('#login, [data-nav]');
}

await browser.close();
if (errors.length) { console.log('พบปัญหา:\n' + [...new Set(errors)].join('\n')); process.exit(1); }
console.log('ลองใช้ในเบราว์เซอร์ผ่านทั้งหมด (375 และ 1280 px)');
