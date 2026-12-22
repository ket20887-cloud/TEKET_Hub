// หน้าทำแบบทดสอบ + กรอบแลบ interactive (ใช้ซ้ำในหน้าแก้คำถามของครู)
const Lab = (() => {
  // โค้ดแลบรันในกรอบแยก (sandbox ไม่มี allow-same-origin) จึงอ่านข้อมูลเข้าระบบของเว็บไม่ได้
  const helper = `<script>(function(){var last=0;function h(){var b=document.body;if(!b)return;var v=Math.ceil(b.getBoundingClientRect().height)+
    (parseFloat(getComputedStyle(b).marginTop)||0)+(parseFloat(getComputedStyle(b).marginBottom)||0);v=Math.max(v,b.scrollHeight);
    if(Math.abs(v-last)>2){last=v;parent.postMessage({type:'LAB_HEIGHT',height:v},'*')}}
    addEventListener('load',h);addEventListener('resize',h);setInterval(h,700);try{new ResizeObserver(h).observe(document.documentElement)}catch(e){}
    window.setAnswer=function(part,value){parent.postMessage({type:'LAB_ANSWER',part:part,value:value},'*')};})();<\/script>`;

  function mount(box, lab, onAnswer) {
    box.innerHTML = '';
    if (!lab || lab.kind === 'none') return () => {};
    const frame = document.createElement('iframe');
    frame.className = 'lab';
    frame.title = 'แลบจำลอง';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.style.height = (Number(lab.height) || 440) + 'px';
    frame.style.maxWidth = '100%';
    frame.setAttribute('scrolling', lab.height ? 'auto' : 'no');
    const listen = e => {
      if (e.source !== frame.contentWindow || !e.data) return;
      if (e.data.type === 'LAB_HEIGHT' && !lab.height) frame.style.height = Math.min(1600, Math.max(260, Number(e.data.height) || 440)) + 'px';
      if (e.data.type === 'LAB_ANSWER' && onAnswer) onAnswer(e.data.part, e.data.value);
    };
    window.addEventListener('message', listen);
    if (lab.kind === 'file' && /^[a-z0-9-]+$/.test(lab.name)) {
      frame.src = `labs/${lab.name}.html?v=2#${encodeURIComponent(JSON.stringify(lab.config || {}))}`;
    } else {
      const html = String(lab.html || '');
      frame.srcdoc = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, () => helper + '</body>')
        : `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0">${html}${helper}</body>`;
    }
    box.appendChild(frame);
    return () => window.removeEventListener('message', listen);
  }
  return { mount };
})();

const Quiz = (() => {
  let run = null, index = 0, saveTimer = null;

  async function intro(q) {
    const go = q.resume || await ask(
      `${q.title}\n${q.questions} ข้อ ${num(q.points)} คะแนน · ครั้งที่ ${q.attempts.length + 1} จาก ${q.max_attempts}\n\n` +
      '• ระบบเริ่มจับเวลาและนับครั้งทันทีที่กดเริ่ม\n• ถ้าหลุดหรือปิดหน้าไป กลับมาทำต่อได้ เวลายังเดินต่อ\n• ไม่มีคำใบ้ และส่งแล้วเห็นเฉพาะคะแนน',
      { ok: q.resume ? 'ทำต่อ' : 'เริ่มทำแบบทดสอบ' });
    if (go) App.go('quiz/' + q.id);
  }

  const answerOf = q => run.answers[q.id] || (run.answers[q.id] = {});
  const filled = (q) => q.parts.every(p => {
    const v = (run.answers[q.id] || {})[p.id];
    return p.type === 'multi' ? Array.isArray(v) && v.length === p.pick : v !== undefined && String(v).trim() !== '';
  });

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!run) return;
      Api.rpc('quiz_save', { p_token: Store.token, p_attempt: run.attempt_id, p_answers: run.answers })
        .catch(() => toast('บันทึกคำตอบชั่วคราวไม่สำเร็จ ตรวจอินเทอร์เน็ต', 'bad'));
    }, 1200);
  }

  function partHtml(q, p) {
    const v = (run.answers[q.id] || {})[p.id];
    const label = `<label class="f">${esc(p.label || 'คำตอบ')} <span style="white-space:nowrap">· ${num(p.points)} คะแนน</span></label>`;
    if (p.type === 'numeric') return `<div>${label}<div class="row" style="flex-wrap:nowrap">
      <input data-part="${esc(p.id)}" inputmode="decimal" value="${esc(v ?? '')}" placeholder="ตัวเลข"><span style="white-space:nowrap">${esc(p.unit || '')}</span></div></div>`;
    if (p.type === 'text') return `<div>${label}<input data-part="${esc(p.id)}" value="${esc(v ?? '')}"></div>`;
    const multi = p.type === 'multi';
    return `<div>${label}${multi ? `<div class="small dim" style="margin-bottom:6px">เลือก ${p.pick} ข้อ</div>` : ''}
      ${p.options.map(o => `<label class="opt"><input type="${multi ? 'checkbox' : 'radio'}" data-part="${esc(p.id)}" name="${esc(p.id)}" value="${esc(o)}"
        ${(multi ? (v || []).includes(o) : v === o) ? 'checked' : ''}><span>${esc(o)}</span></label>`).join('')}</div>`;
  }

  function drawNav() {
    $('#qnav').innerHTML = run.questions.map((q, i) => `<button class="${i === index ? 'on' : filled(q) ? 'done' : ''}" data-i="${i}">${i + 1}</button>`).join('');
    $('#progress').textContent = `ตอบครบแล้ว ${run.questions.filter(filled).length}/${run.questions.length} ข้อ`;
    $$('#qnav button').forEach(b => b.onclick = () => show(Number(b.dataset.i)));
  }

  let unmount = () => {};
  function show(i) {
    index = i;
    unmount();
    const q = run.questions[i];
    $('#question').innerHTML = `<div class="card stack">
      <div><div class="small dim">ข้อ ${i + 1} จาก ${run.questions.length}</div><h3>${esc(q.title)}</h3></div>
      <div class="prompt">${safeHtml(q.prompt)}</div>
      <div id="labbox"></div>
      <div class="stack" id="parts">${q.parts.map(p => partHtml(q, p)).join('')}</div>
      <div class="row between">
        <button class="btn" id="prev" ${i === 0 ? 'disabled' : ''}>‹ ข้อก่อนหน้า</button>
        ${i < run.questions.length - 1 ? '<button class="btn primary" id="next">ข้อถัดไป ›</button>' : '<button class="btn green" id="send">ส่งแบบทดสอบ</button>'}
      </div></div>`;
    unmount = Lab.mount($('#labbox'), q.lab, (part, value) => {
      const p = q.parts.find(x => x.id === part);
      if (!p || p.type === 'multi') return;
      answerOf(q)[part] = String(value);
      $('#parts').innerHTML = q.parts.map(x => partHtml(q, x)).join('');
      drawNav(); save();
    });
    $('#parts').oninput = e => {
      const id = e.target.dataset.part;
      if (!id) return;
      const p = q.parts.find(x => x.id === id);
      if (p.type === 'multi') {
        const picked = $$(`input[data-part="${id}"]:checked`).map(x => x.value);
        if (picked.length > p.pick) { e.target.checked = false; return toast(`เลือกได้ ${p.pick} ข้อ`); }
        answerOf(q)[id] = picked;
      } else answerOf(q)[id] = e.target.value;
      drawNav(); save();
    };
    $('#prev').onclick = () => show(index - 1);
    if ($('#next')) $('#next').onclick = () => show(index + 1);
    if ($('#send')) $('#send').onclick = submit;
    drawNav();
    window.scrollTo(0, 0);
  }

  async function submit() {
    const missing = run.questions.map((q, i) => filled(q) ? null : i + 1).filter(Boolean);
    const sure = await ask(missing.length ? `ยังตอบไม่ครบ: ข้อ ${missing.join(', ')}\nต้องการส่งเลยหรือไม่` : 'ตอบครบทุกข้อแล้ว ต้องการส่งหรือไม่', { ok: 'ส่งคำตอบ' });
    if (!sure) return;
    await busy($('#send'), async () => {
      clearTimeout(saveTimer);
      const r = await Api.rpc('quiz_submit', { p_token: Store.token, p_attempt: run.attempt_id, p_answers: run.answers });
      stop();
      header('Physics Hub', 'ส่งแบบทดสอบแล้ว');
      $('#app').innerHTML = `<div class="card center stack" style="max-width:460px;margin:30px auto">
        <h2>บันทึกคะแนนแล้ว</h2><div class="dim">ครั้งที่ ${r.no}</div>
        ${gauge(Number(r.score), Number(r.max))}
        <div class="big" style="font-size:64px;margin-top:-70px">${num(r.score)} <span class="dim" style="font-size:24px">/ ${num(r.max)}</span></div>
        <div class="dim">ใช้เวลา ${clock(r.seconds)}</div>
        <button class="btn primary" id="back">กลับหน้าหลัก</button></div>`;
      $('#back').onclick = () => App.go('');
    });
  }

  // หน้าปัดครึ่งวงกลม: ขีดสีฟ้าตามสัดส่วนคะแนน
  function gauge(score, max) {
    const p = max > 0 ? Math.min(1, Math.max(0, score / max)) : 0;
    const at = (f, r) => [150 - r * Math.cos(Math.PI * f), 150 - r * Math.sin(Math.PI * f)].map(v => v.toFixed(1));
    const ticks = Array.from({ length: 41 }, (_, i) => {
      const a = at(i / 40, 128), b = at(i / 40, 142);
      return `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${i / 40 <= p && p > 0 ? '#4f93d9' : '#cfdcea'}" stroke-width="3" stroke-linecap="round"/>`;
    }).join('');
    const k = at(p, 108);
    return `<svg class="gauge" viewBox="0 0 300 165" role="img" aria-label="ได้ ${num(score)} จาก ${num(max)}">${ticks}
      <path d="M42 150 A108 108 0 0 1 258 150" fill="none" stroke="#d9e9f8" stroke-width="3" stroke-linecap="round"/>
      <circle cx="${k[0]}" cy="${k[1]}" r="9" fill="#2f6cb3" stroke="#fff" stroke-width="3"/></svg>`;
  }

  let tick = null;
  function stop() { clearInterval(tick); unmount(); unmount = () => {}; run = null; }

  async function render(quizId) {
    try {
      run = await Api.rpc('quiz_start', { p_token: Store.token, p_quiz: quizId });
    } catch (e) {
      if (e.code === '28000') throw e;
      toast(e.message, 'bad');
      return App.go('');
    }
    run.answers = run.answers || {};
    const offset = new Date(run.now) - Date.now();
    const started = new Date(run.started_at).getTime();
    header(run.quiz.title, `ครั้งที่ ${run.no} จาก ${run.quiz.max_attempts}`, '<span class="timer" id="timer">00:00</span>');
    const draw = () => { const el = $('#timer'); if (el) el.textContent = clock(Math.max(0, (Date.now() + offset - started) / 1000)); };
    draw();
    tick = setInterval(draw, 1000);
    $('#app').innerHTML = `<div class="stack" style="max-width:920px;margin:0 auto">
      <div class="card stack"><div class="row between"><span class="small dim" id="progress"></span>
        <button class="btn sm" id="home">พักไว้ก่อน</button></div><div class="qnav" id="qnav"></div></div>
      <div id="question"></div></div>`;
    $('#home').onclick = () => App.go('');
    App.cleanup = () => { if (run) save(); clearInterval(tick); unmount(); unmount = () => {}; };
    show(0);
  }

  return { intro, render };
})();
