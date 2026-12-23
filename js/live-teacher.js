// Quiz Live ฝั่งครู: เปิดคาบ คุมทีละข้อ (ฉายโจทย์จากสไลด์เอง) รายชื่อห้อง อันดับ กลุ่ม และรายงาน
const LiveTeacher = (() => {
  const { TYPES, shape, colorName, answerText, keyText, isRight, Sound, soundBtn, bindSound } = LiveUI;
  let openId = '', gen = 0;
  const LS = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch (e) { return d; } };
  const LSset = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ข้าม */ } };

  const typeOptions = cur => Object.entries(TYPES).map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`).join('');
  const rooms = ctx => [...new Set(ctx.db.students.filter(s => ctx.enrolled(ctx.subjectId).has(s.sid)).map(roomOf))]
    .sort((a, b) => a.localeCompare(b, 'th', { numeric: true }));
  const when = d => new Date(d).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const people = (ctx, room) => ctx.db.students.filter(s => ctx.enrolled(ctx.subjectId).has(s.sid) && (!room || roomOf(s) === room)).length;

  // ไฟล์ Excel (โหลดตัวสร้างไฟล์เมื่อกดครั้งแรกเท่านั้น)
  let xlsxLoad = null;
  const loadXlsx = () => xlsxLoad ||= new Promise((res, rej) => {
    if (window.XLSX) return res(window.XLSX);
    const sc = document.createElement('script');
    sc.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
    sc.onload = () => res(window.XLSX);
    sc.onerror = () => { xlsxLoad = null; rej(new Error('โหลดตัวสร้างไฟล์ Excel ไม่ได้ (ต้องต่ออินเทอร์เน็ต) ใช้ปุ่ม CSV แทนได้')); };
    document.head.appendChild(sc);
  });
  async function xlsx(name, sheets) {
    const X = await loadXlsx();
    const wb = X.utils.book_new();
    for (const [title, rows] of Object.entries(sheets)) X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(rows), title.slice(0, 31));
    X.writeFile(wb, name.replace(/[\\/:*?"<>|]/g, ' ') + '.xlsx');
  }

  // จำวิชาที่เลือกล่าสุด (ครูสอนหลายวิชา) ใช้ร่วมกันทุกแท็บของควิซสด
  let restored = false;
  function restoreSubject(ctx) {
    if (restored) return;
    restored = true;
    const saved = LS('ph-live-subject', '');
    if (saved && saved !== ctx.subjectId && ctx.db.subjects.some(x => x.id === saved)) ctx.subjectId = saved;
  }
  const subjectPills = ctx => `<div class="lv-subs" role="group" aria-label="วิชา">${ctx.db.subjects.map(x =>
    `<button type="button" class="lv-sub ${x.id === ctx.subjectId ? 'on' : ''}" data-sub="${esc(x.id)}">${esc(x.code)} · ${esc(x.name)}</button>`).join('')}</div>`;
  function bindSubjects(root, ctx) {
    $$('[data-sub]', root).forEach(b => b.onclick = () => { ctx.subjectId = b.dataset.sub; LSset('ph-live-subject', b.dataset.sub); ctx.redraw(); });
  }

  async function tab(box, ctx) {
    const mine = ++gen;
    restoreSubject(ctx);
    App.cleanup = () => { gen++; };
    if (!ctx.subjectId) { box.innerHTML = '<div class="card empty">ยังไม่มีรายวิชา ไปที่แท็บ "รายวิชา" เพื่อเพิ่ม</div>'; return; }
    if (openId) return controller(box, ctx, mine);
    const data = await Api.rpc('teacher_live_data', { p_subject: ctx.subjectId });
    if (mine !== gen) return;
    list(box, ctx, data);
  }

  /* ---------------- หน้าแรก: เปิดคาบใหม่ + ประวัติ ---------------- */
  function list(box, ctx, data) {
    const running = data.sessions.filter(s => s.status === 'live');
    const today = new Date().toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' });
    const root = document.createElement('div');
    root.className = 'stack';
    root.innerHTML = `
      <form class="card stack" id="lv-new">
        <h3>เปิดคาบเรียนใหม่</h3>${subjectPills(ctx)}
        <div class="form">
          <div class="full"><label class="f">ชื่อคาบ / หัวข้อ</label><input name="title" value="คาบเรียนวันที่ ${esc(today)}" required maxlength="200"></div>
          <div><label class="f">ห้อง</label><select name="room"><option value="">ทุกห้อง (ที่ลงวิชานี้)</option>${rooms(ctx).map(r => `<option>${esc(r)}</option>`).join('')}</select></div>
          <div class="full"><label class="f">ใช้คำถามจากคาบก่อน</label><select name="source"><option value="">ไม่ใช้ (สร้างข้อใหม่ตามด้านล่าง)</option>
            ${data.sessions.map(x => `<option value="${esc(x.id)}">${esc(x.title)} · ${esc(when(x.created_at))} (${x.count} ข้อ)</option>`).join('')}</select>
            <div class="small dim">คัดลอกชนิดคำถาม เฉลย และเวลาของแต่ละข้อมาให้ (ไม่มีข้อความโจทย์ ครูฉายจากสไลด์เอง)</div></div>
          <div class="lv-blank"><label class="f">ชนิดคำตอบเริ่มต้น</label><select name="type">${typeOptions('quiz4')}</select></div>
          <div class="lv-blank"><label class="f">จำนวนข้อ (1–50)</label><input name="count" type="number" min="1" max="50" value="5"></div>
          <div class="lv-blank"><label class="f">เวลาต่อข้อ (5–600 วินาที)</label><input name="seconds" type="number" min="5" max="600" value="20"></div>
          <div><label class="f">คะแนนกดตอบ</label><input name="pts_participate" type="number" min="0" max="1000" value="10"></div>
          <div><label class="f">คะแนนตอบถูก</label><input name="pts_correct" type="number" min="0" max="1000" value="10"></div>
          <label class="check full"><input type="checkbox" name="speed" checked> คิดโบนัสตอบถูกตามความไวในการกด (กดไวได้โบนัสเต็ม กดช้าลดหลั่น)</label>
          <label class="check full"><input type="checkbox" name="counts" checked> นับเข้าคะแนน Quiz (เต็ม 10)</label>
          <div class="full small dim" style="margin-top:-6px">คะแนน Quiz ของนักเรียน = คะแนนเกมสะสมของเขา เทียบกับคนที่ได้มากที่สุดในห้องเดียวกัน (คนสูงสุดได้ 10) จะเล่นกี่รอบก็ได้ ไม่ติ๊กคือคาบซ้อม/เล่นสนุก</div>
          <div class="full lv-groupbox"><label class="check"><input type="checkbox" id="lv-grp"> แข่งเป็นกลุ่ม: ให้นักเรียนเลือกกลุ่มเองก่อน (ใครกดก่อนได้ก่อน เต็มแล้วไปกลุ่มอื่น)</label>
            <div class="form" id="lv-grp-box" hidden>
              <div><label class="f">จำนวนกลุ่ม (2–10)</label><input name="group_count" type="number" min="2" max="10" value="5"></div>
              <div><label class="f">โบนัสต่อคน (กลุ่มชนะ)</label><input name="group_bonus" type="number" min="0" max="1000" value="20"></div>
              <div class="full small dim" id="lv-grp-hint"></div></div></div>
        </div>
        <div class="row"><button class="btn primary lv-big" id="lv-go">เปิดห้องรับนักเรียน ▶</button></div>
      </form>
      ${running.map(s => `<div class="card row between lv-card"><div class="grow"><span class="badge lv-onair">● กำลังสด</span><h3>${esc(s.title)}</h3>
        <div class="small dim">${esc(s.room || 'ทุกห้อง')} · เข้าห้องแล้ว ${s.players} คน</div></div><button class="btn primary" data-act="open" data-id="${esc(s.id)}">ควบคุมต่อ →</button></div>`).join('')}
      <div class="row between"><h3 class="grow" style="flex:1 1 200px">ประวัติคาบเรียนที่ผ่านมา</h3>
        <button class="btn" data-act="ledger">สมุดพกคะแนนสะสม</button><button class="btn" data-act="term">รายงานทั้งเทอม</button></div>
      <div class="wrap"><table><thead><tr><th>คาบ</th><th>ห้อง</th><th class="num">เข้า</th><th class="num">เปิดข้อ</th><th>สถานะ</th><th></th></tr></thead><tbody>
        ${data.sessions.map(s => `<tr><td>${esc(s.title)}<div class="small dim">${esc(when(s.created_at))}</div></td><td>${esc(s.room || 'ทุกห้อง')}</td>
          <td class="num">${s.players}</td><td class="num">${s.opened}/${s.count}</td>
          <td>${s.status === 'live' ? '<span class="badge lv-onair">กำลังสด</span>' : '<span class="badge">จบแล้ว</span>'} ${s.counts ? '<span class="badge ok">นับ Quiz</span>' : '<span class="small dim">ไม่นับ</span>'}</td>
          <td><button class="btn sm" data-act="open" data-id="${esc(s.id)}">${s.status === 'live' ? 'ควบคุมต่อ →' : 'ดูผล'}</button>
            <button class="btn sm" data-act="reuse" data-id="${esc(s.id)}">ใช้คำถามซ้ำ</button>
            <button class="btn sm" data-act="xlsx" data-id="${esc(s.id)}">รายงาน Excel</button>
            <button class="btn sm" data-act="csv" data-id="${esc(s.id)}">CSV</button>
            <button class="btn sm red" data-act="del" data-id="${esc(s.id)}">ลบ</button></td></tr>`).join('')
          || '<tr><td colspan="6" class="empty">ยังไม่เคยเปิดห้อง</td></tr>'}
      </tbody></table></div>`;
    box.replaceChildren(root);
    const form = $('#lv-new', root);
    bindSubjects(root, ctx);
    const sync = () => {
      const src = form.source.value;
      $$('.lv-blank', form).forEach(x => x.hidden = !!src);
      $('#lv-grp-box', form).hidden = !$('#lv-grp', form).checked;
      const g = Number(form.group_count.value) || 0, n = people(ctx, form.room.value);
      $('#lv-grp-hint', form).textContent = n && g > 1 ? `ห้องนี้มี ${n} คน แบ่ง ${g} กลุ่ม → กลุ่มละไม่เกิน ${Math.ceil(n / g)} คน` : '';
    };
    form.addEventListener('input', sync); form.addEventListener('change', sync); sync();
    form.onsubmit = e => {
      e.preventDefault();
      const f = form, grp = $('#lv-grp', form).checked;
      busy($('#lv-go', form), async () => {
        const p = { subject_id: ctx.subjectId, title: f.title.value, room: f.room.value, source: f.source.value, type: f.type.value,
          count: Number(f.count.value), seconds: Number(f.seconds.value), pts_participate: Number(f.pts_participate.value),
          pts_correct: Number(f.pts_correct.value), speed: f.speed.checked, counts: f.counts.checked,
          group_count: grp ? Number(f.group_count.value) : 0, group_bonus: Number(f.group_bonus.value) };
        openId = await Api.rpc('teacher_live_create', { p });
        ctx.redraw();
      });
    };
    root.addEventListener('click', async e => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const { act, id } = b.dataset;
      if (act === 'open') { openId = id; ctx.redraw(); }
      if (act === 'reuse') { form.source.value = id; sync(); form.scrollIntoView({ behavior: 'smooth', block: 'start' }); toast('เลือกคำถามจากคาบนี้ให้แล้ว กดเปิดห้องได้เลย', 'ok'); }
      if (act === 'csv') busy(b, () => exportCsv(ctx, id));
      if (act === 'xlsx') busy(b, () => exportXlsx(id));
      if (act === 'ledger') busy(b, () => ledger(ctx));
      if (act === 'term') busy(b, () => termReport(ctx));
      if (act === 'del' && await ask('ลบคาบนี้พร้อมคำตอบทั้งหมด คะแนนในสมุดจะเปลี่ยนตาม กู้คืนไม่ได้', { ok: 'ลบ', danger: true })) {
        busy(b, async () => { await Api.rpc('teacher_live_delete', { p_id: id }); toast('ลบแล้ว', 'ok'); ctx.redraw(); });
      }
    });
  }

  /* ---------------- คุมห้อง ---------------- */
  // ฟอร์มตั้งเฉลยของข้อปัจจุบัน
  const blankKey = () => ({ pick: [], accept: '', all: false, value: '', tol: '' });
  function toKey(q) {
    const f = blankKey(), k = q.key;
    if (!k) return f;
    if (q.type === 'quiz5_multi2') f.pick = k.choices.length ? [...k.choices] : [-1];
    else if (q.type === 'quiz4' || q.type === 'true_false') f.pick = [k.choice];
    else if (q.type === 'type_answer') { f.accept = (k.values || []).join(', '); f.all = !!k.all; }
    else if (q.type === 'numeric') { f.value = String(k.value); f.tol = k.tol ? String(k.tol) : ''; }
    return f;
  }
  function fromKey(q, f) {
    if (q.type === 'quiz4' || q.type === 'true_false') return f.pick.length ? { choice: f.pick[0] } : null;
    if (q.type === 'quiz5_multi2') {
      if (!f.pick.length) return null;
      if (f.pick[0] !== -1 && f.pick.length !== 2) throw new Error('เลือกเฉลยให้ครบ 2 สี');
      return { choices: f.pick[0] === -1 ? [] : f.pick };
    }
    if (q.type === 'type_answer') {
      const values = f.accept.split(',').map(x => x.trim()).filter(Boolean);
      return f.all ? { all: true } : values.length ? { values } : null;
    }
    if (q.type === 'numeric') {
      if (String(f.value).trim() === '') return null;
      const value = Number(f.value), tol = Number(f.tol || 0);
      if (isNaN(value) || isNaN(tol)) throw new Error('เฉลยต้องเป็นตัวเลข');
      return { value, tol: Math.abs(tol) };
    }
    return null;
  }
  function keyFields(q, f) {
    const pickBtn = (c, label, shapeHtml, cls) => `<button type="button" class="lv-kpick ${cls || 'lv-c' + (c < 0 ? 'x' : c)} ${f.pick.includes(c) ? 'on' : ''}" data-pick="${c}" aria-pressed="${f.pick.includes(c)}">${shapeHtml || ''}<span>${label}</span></button>`;
    if (q.type === 'quiz4' || q.type === 'quiz5_multi2') {
      const n = q.type === 'quiz5_multi2' ? 5 : 4;
      return `<div class="lv-kgrid">${Array.from({ length: n }, (_, c) => pickBtn(c, colorName(c), shape(c))).join('')}${pickBtn(-1, '🤝 ถูกทุกสี', '')}</div>`;
    }
    if (q.type === 'true_false') return `<div class="lv-kgrid">${pickBtn(0, 'จริง', '<b class="lv-mark">✓</b>', 'lv-c1')}${pickBtn(1, 'เท็จ', '<b class="lv-mark">✕</b>', 'lv-c0')}${pickBtn(-1, '🤝 ถูกทั้งคู่', '')}</div>`;
    if (q.type === 'type_answer') return `<input data-f="accept" value="${esc(f.accept)}" placeholder="เช่น กรุงเทพ, กรุงเทพมหานคร, กทม. (คั่นด้วยจุลภาค)" aria-label="คำตอบที่ถูก">
      <label class="check"><input type="checkbox" data-f="all" ${f.all ? 'checked' : ''}> ให้โบนัสตอบถูกกับทุกคนที่พิมพ์ส่งคำตอบ</label>`;
    if (q.type === 'numeric') return `<div class="row lv-two"><div><label class="f">คำตอบ</label><input data-f="value" inputmode="decimal" value="${esc(f.value)}"></div>
      <div><label class="f">คลาดเคลื่อนได้ ±</label><input data-f="tol" inputmode="decimal" value="${esc(f.tol)}" placeholder="0"></div></div>
      <div class="small dim">${q.key ? `เฉลยปัจจุบัน ${esc(q.key.value)} (± ${esc(q.key.tol)})` : 'ยังไม่ได้ตั้งเฉลย (นักเรียนจะได้เฉพาะคะแนนความร่วมมือ)'}</div>`;
    return '';
  }

  async function controller(box, ctx, mine) {
    const id = openId;
    let data = null, version = '', offset = 0, timer = null, tick = null;
    let kf = blankKey(), keySig = '', autoReveal = true, liveBars = true, rosterOpen = false, rosterMode = LS('ph-live-roster', 'table');
    let nextSecs = null, gscreen = '', pressTimer = null, suppress = false;
    const drawn = {};
    const alive = () => mine === gen && box.isConnected;
    const stop = () => { gen++; clearTimeout(timer); clearInterval(tick); clearTimeout(pressTimer); };
    App.cleanup = stop;

    const root = document.createElement('div');
    root.className = 'stack lv-ctl';
    root.innerHTML = `<div data-part="head"></div><div data-part="roster"></div><div data-part="qbar"></div>
      <div class="lv-cols"><div class="stack lv-colL"><div data-part="ctl"></div><div data-part="key"></div></div>
      <div class="stack lv-colR"><div data-part="panel"></div><div data-part="groups"></div></div></div><div data-part="over"></div>`;
    box.replaceChildren(root);
    const part = name => $(`[data-part="${name}"]`, root);
    const paint = (name, sig, html) => { if (drawn[name] !== sig) { drawn[name] = sig; part(name).innerHTML = html; } };
    const back = () => { openId = ''; ctx.redraw(); };
    const q = () => data.session.questions[data.session.current - 1];

    async function poll() {
      clearTimeout(timer);
      try {
        const r = await Api.rpc('teacher_live_state', { p_id: id, p_known: version });
        if (!alive()) return;
        offset = r.now - Date.now();
        if (!r.same) { data = r; version = r.v; draw(); }
      } catch (e) {
        if (!alive()) return;
        if (!data) { toast(e.message, 'bad'); return back(); }
      }
      if (alive()) { clearTimeout(timer); timer = setTimeout(poll, 1200); }
    }
    async function act(action, value = {}) {
      try { await Api.rpc('teacher_live_action', { p_id: id, p_action: action, p_value: value }); }
      catch (e) { toast(e.message, 'bad'); }
      version = '';
      if (alive()) await poll();
    }

    const shownNow = () => data.session.state === 'revealed' || data.session.status === 'ended';

    function headHtml() {
      const s = data.session, joined = data.players.length;
      return `<div class="card row between lv-head">
        <button class="btn sm" data-act="back">← แดชบอร์ด</button>
        <div class="grow lv-title"><b>${esc(s.title)}</b><div class="small dim">${esc(s.room || 'ทุกห้อง')}${s.status === 'ended' ? ' · จบแล้ว' : ' · กำลังสด'}</div></div>
        <span class="lv-joined">เข้าเรียน <b>${joined} / ${joined + data.absent.length}</b> คน</span>
        <button class="btn sm ${rosterOpen ? 'primary' : ''}" data-act="roster">เช็คชื่อ / ขาดเรียน</button>
        <button class="btn sm" data-act="link" title="คัดลอกลิงก์เข้าห้อง">คัดลอกลิงก์</button>
        ${soundBtn()}</div>`;
    }

    function rosterHtml() {
      if (!rosterOpen) return '';
      const s = data.session;
      const rows = [...data.players.map(p => ({ ...p, st: p.answered && s.state === 'open' ? 'ตอบแล้ว' : 'อยู่ในห้อง', cls: p.answered && s.state === 'open' ? 'done' : 'in' })),
        ...data.absent.map(p => ({ ...p, st: 'ยังไม่เข้า', cls: 'out', score: '', group: 0 }))]
        .sort((a, b) => a.room.localeCompare(b.room, 'th', { numeric: true }) || a.no - b.no);
      const ans = data.players.filter(p => p.answered).length;
      const none = data.players.filter(p => data.asked && !p.n);
      const sum = `อยู่ในห้อง ${data.players.length} • ตอบข้อนี้แล้ว ${ans} • ยังไม่เข้า ${data.absent.length} • ถามไปแล้ว ${data.asked} ข้อ (ต้องตอบอย่างน้อย ${Math.ceil(data.asked / 2)} ข้อจึงนับว่ามาเรียน)`;
      const noneHtml = none.length ? `<div class="small"><b>เข้าห้องแล้วแต่ยังไม่ตอบข้อไหนเลย (${none.length}):</b> ${none.map(p => esc(p.name)).join(', ')}</div>` : '';
      const nm = p => esc(p.nickname ? `${p.name} (${p.nickname})` : p.name);
      const body = rosterMode === 'table'
        ? `<div class="wrap"><table><thead><tr><th class="num">เลขที่</th><th>ชื่อ</th><th>ห้อง</th><th>สถานะ</th><th class="num">ตอบ</th><th class="num">กลุ่ม</th><th class="num">คะแนน</th></tr></thead><tbody>
          ${rows.map(p => `<tr class="lv-r ${p.cls}"><td class="num">${p.no}</td><td>${nm(p)}</td><td>${esc(p.room)}</td><td><span class="lv-st ${p.cls}">${p.st}</span></td><td class="num">${data.asked ? `${p.n || 0}/${data.asked}` : '-'}</td>
            <td class="num">${p.group || '-'}${p.group ? ` <button class="lv-x" data-act="group" data-sid="${esc(p.sid)}" title="ให้เลือกกลุ่มใหม่" aria-label="ล้างกลุ่มของ ${esc(p.name)}">✕</button>` : ''}</td><td class="num">${p.score === '' ? '-' : num(p.score)}</td></tr>`).join('')}</tbody></table></div>`
        : `<div class="lv-rcards">${rows.map(p => `<div class="lv-rc ${p.cls}"><b>${p.no}</b><span class="grow">${nm(p)}</span><span class="small dim">${data.asked ? `${p.n || 0}/${data.asked}` : ''}</span><span class="lv-st ${p.cls}">${p.st}</span></div>`).join('')}</div>`;
      return `<div class="card stack"><div class="row between"><h3 class="grow">เช็คชื่อ / ขาดเรียน</h3>
        <div class="seg"><button data-act="rmode" data-m="table" class="${rosterMode === 'table' ? 'on' : ''}">ตาราง</button><button data-act="rmode" data-m="cards" class="${rosterMode === 'cards' ? 'on' : ''}">การ์ด</button></div></div>
        <div class="small dim">${sum}</div>${noneHtml}${body}</div>`;
    }

    function qbarHtml() {
      const s = data.session;
      return `<div class="card stack"><div class="small dim">เลือกข้อคำถามที่ต้องการควบคุม (กดค้างที่ข้อเพื่อลบ)</div>
        <div class="lv-qbar">${s.questions.map((x, i) => {
          const n = i + 1, c = data.qcounts[n] || 0;
          return `<button class="lv-qpill ${n === s.current ? 'on' : ''} ${s.opened.includes(n) ? 'done' : ''}" data-q="${n}">ข้อ ${n}${s.opened.includes(n) ? ' ✓' : ''}${c ? `<i class="lv-qc">${c}</i>` : ''}</button>`;
        }).join('')}${s.status === 'live' ? '<button class="lv-qpill add" data-act="add">+ เพิ่มข้อ</button>' : ''}</div></div>`;
    }

    function ctlHtml() {
      const s = data.session, x = q(), ended = s.status === 'ended';
      const badge = ended ? '<span class="badge">จบคาบแล้ว</span>' : s.state === 'open' ? '<span class="badge lv-onair">🟢 กำลังเปิดให้นักเรียนตอบ</span>'
        : s.state === 'revealed' ? '<span class="badge ok">✅ สรุปผลแล้ว</span>' : '<span class="badge warn">⏳ รอเปิดรับคำตอบ</span>';
      if (ended) {
        const at = data.attend || { present: 0, absent: 0 };
        const gone = [...data.players, ...data.absent].filter(p => p.present === false);
        return `<div class="card stack center"><h3>จบคาบเรียนแล้ว</h3><div class="dim small">คะแนนทั้งหมดบันทึกสะสมเข้าสมุดพกของห้องเรียนแล้ว</div>
          <div class="lv-attsum"><b>มาเรียน ${at.present} คน</b> / <b class="bad">ขาด ${at.absent} คน</b><div class="small dim">ถามไปทั้งหมด ${data.asked} ข้อ ต้องตอบอย่างน้อย ${Math.ceil(data.asked / 2)} ข้อ</div></div>
          ${gone.length ? `<details><summary>รายชื่อที่ขาด (${gone.length})</summary><div class="small">${gone.map(p => esc(p.name)).join(', ')}</div></details>` : ''}
          <div class="row lv-center"><button class="btn primary" data-act="xlsx">รายงานท้ายคาบ (Excel)</button><button class="btn" data-act="csv">CSV</button></div></div>`;
      }
      const types = Object.entries(TYPES).map(([v, l]) => `<button class="lv-tbtn ${x.type === v ? 'on' : ''}" data-type="${v}">${l}</button>`).join('');
      const main = s.state === 'open'
        ? '<button class="btn primary lv-big" data-act="reveal">⏹ ปิดรับคำตอบ & เฉลยผล</button>'
        : s.state === 'revealed' ? '<button class="btn lv-big" data-act="reopen">เปิดให้ตอบอีกครั้ง</button>'
        : '<button class="btn primary lv-big" data-act="open">▶ เปิดรับคำตอบ (แสดงบนจอนักเรียน)</button>';
      const cur = nextSecs ?? x.seconds;
      const presets = [15, 20, 30, 60, 0].map(v => `<button class="btn sm ${s.state !== 'open' && cur === v ? 'primary' : ''}" data-preset="${v}">${v ? v + 'วิ' : 'ไม่จำกัด'}</button>`).join('');
      const timeBtns = s.state === 'open' && s.end_at
        ? `<div class="row lv-center">${[-10, -5, 5, 10, 30].map(v => `<button class="btn sm" data-add="${v}">${v > 0 ? '+' : '-'}${Math.abs(v)} วิ</button>`).join('')}</div>` : '';
      return `<div class="card stack lv-qcard">
        <div class="row between"><b>ข้อ ${s.current} / ${s.questions.length}</b>${badge}</div>
        <div class="lv-types" role="group" aria-label="ชนิดคำตอบ">${types}</div>
        <div class="lv-timer ${s.state === 'open' ? '' : 'idle'}" id="lv-time" role="timer"></div>
        ${timeBtns}
        <div class="row lv-center"><span class="small dim">ตั้งเวลา</span>${presets}</div>
        <div class="row between lv-opt2"><label class="check"><input type="checkbox" id="lv-auto" ${autoReveal ? 'checked' : ''}> เฉลยอัตโนมัติเมื่อหมดเวลา</label>
          <label class="check"><input type="checkbox" id="lv-speed" ${s.speed ? 'checked' : ''}> โบนัสตามความไว</label>
          <span class="badge">กดตอบ +${s.pts_participate} | ถูกสูงสุด +${s.pts_correct}</span></div>
        <div class="row lv-center">${main}</div>
        <div class="row lv-center"><button class="btn sm" data-act="reset" ${s.opened.includes(s.current) ? '' : 'disabled'}>ล้างคำตอบข้อนี้</button>
          <button class="btn sm red" data-act="end">จบคาบเรียนนี้</button></div></div>`;
    }

    function keyHtml() {
      const x = q();
      if (x.type === 'poll' || x.type === 'scale') return `<div class="card small dim">ข้อนี้${x.type === 'poll' ? 'เป็นโพล' : 'เป็นมาตราส่วน'} ไม่มีเฉลย ทุกคนได้คะแนนกดตอบ</div>`;
      return `<div class="card stack" id="lv-key"><b>กำหนด${x.type === 'type_answer' || x.type === 'numeric' ? 'เฉลย' : 'สีที่ถูกต้อง'}ของข้อนี้ (เปลี่ยนได้ตลอดเวลา)</b>
        ${keyFields(x, kf)}<button class="btn primary" data-act="key">บันทึกเฉลย</button></div>`;
    }

    function panelHtml() {
      const x = q(), shown = shownNow();
      const total = data.answered;
      const count = v => Number(data.spread.find(r => r[0] === String(v))?.[1] || 0);
      const showBars = shown || liveBars;
      const pct = n => total ? Math.round(n / total * 100) : 0;
      let bars = '';
      if (!showBars) bars = '<div class="dim center small">ซ่อนผลสดไว้ ผลจะแสดงเมื่อเฉลย</div>';
      else if (['quiz4', 'quiz5_multi2', 'poll'].includes(x.type)) {
        const n = x.type === 'quiz5_multi2' ? 5 : 4, max = Math.max(1, ...Array.from({ length: n }, (_, i) => count(i)));
        bars = `<div class="lv-bars">${Array.from({ length: n }, (_, i) => `<div class="lv-vb lv-c${i} ${shown && isRight(x, i) ? 'right' : ''}">
          <b>${x.type === 'poll' ? pct(count(i)) + '%' : count(i)}</b><div class="lv-vcol"><i style="height:${Math.max(count(i) ? 6 : 0, count(i) / max * 100)}%"></i></div><span>${shape(i)}</span>${shown && isRight(x, i) ? '<em>✓</em>' : ''}</div>`).join('')}</div>`;
      } else if (x.type === 'true_false') {
        bars = `<div class="lv-bars wide">${[0, 1].map(i => `<div class="lv-vb ${i === 0 ? 'lv-c1' : 'lv-c0'} ${shown && isRight(x, i) ? 'right' : ''}"><b>${count(i)} คน (${pct(count(i))}%)</b>
          <div class="lv-vcol"><i style="height:${Math.max(count(i) ? 6 : 0, pct(count(i)))}%"></i></div><span>${i === 0 ? '✓ จริง' : '✕ เท็จ'}</span>${shown && isRight(x, i) ? '<em>✓ เฉลย</em>' : ''}</div>`).join('')}</div>`;
      } else if (x.type === 'scale') {
        const vals = Array.from({ length: x.max - x.min + 1 }, (_, i) => x.min + i);
        const sum = vals.reduce((t, v) => t + v * count(v), 0), mx = Math.max(1, ...vals.map(count));
        bars = `<div class="center">⭐ ค่าเฉลี่ยระดับคะแนน <b class="big">${total ? (sum / total).toFixed(2) : '-'}</b></div>
          <div class="lv-bars">${vals.map(v => `<div class="lv-vb lv-c1"><b>${count(v)}</b><div class="lv-vcol"><i style="height:${Math.max(count(v) ? 6 : 0, count(v) / mx * 100)}%"></i></div><span>${v}</span></div>`).join('')}</div>`;
      } else {
        const keyNote = x.type === 'numeric' ? `<div class="lv-keynote">${x.key ? `เฉลย ${esc(x.key.value)} (± ${esc(x.key.tol)})` : 'ยังไม่ได้ตั้งเฉลย'}</div>` : '';
        bars = `${keyNote}<div class="lv-freq">${data.spread.map(r => `<div class="row between"><span>${esc(r[0])}</span><b>× ${r[1]}</b></div>`).join('') || '<div class="dim center small">ยังไม่มีคำตอบ</div>'}</div>`;
        if (data.responses && data.responses.length) {
          bars += `<div class="lv-resp">${data.responses.map(r => `<div class="row between"><span class="grow">${esc(r.name)} <span class="dim small">(เลขที่ ${r.no})</span> · <b>${esc(r.v)}</b></span>
            ${x.type === 'type_answer' ? `<button class="btn sm ${r.correct ? 'ok' : ''}" data-mark="${esc(r.sid)}" data-on="${r.correct ? 0 : 1}">${r.correct ? '✓ ถูก (+โบนัส)' : 'ให้คะแนนถูก'}</button>` : r.correct === null ? '' : `<span class="badge ${r.correct ? 'ok' : ''}">${r.correct ? '✓' : '✕'}</span>`}</div>`).join('')}</div>`;
        }
      }
      const top = data.players.slice(0, 10).map((p, i) => `<div class="row between item"><span class="grow">${['🥇', '🥈', '🥉'][i] || (i + 1) + '.'} ${esc(p.nickname || p.name)} <span class="small dim">(เลขที่ ${p.no})</span></span><b>${num(p.score)}</b></div>`).join('');
      return `<div class="card stack"><div class="row between"><h3 class="grow">สัดส่วนคำตอบของนักเรียนในข้อนี้</h3>
          <label class="check small"><input type="checkbox" id="lv-livebars" ${liveBars ? 'checked' : ''}> แสดงผลสด</label></div>
        ${bars}<div class="center"><span class="lv-count">${total}</span> <span class="dim">/ ${data.players.length} คนตอบแล้ว</span></div></div>
        <div class="card stack"><h3>คะแนนความร่วมมือในคาบนี้</h3>${top || '<div class="dim small">ยังไม่มีคนเข้าห้อง</div>'}</div>`;
    }

    function groupsHtml() {
      const s = data.session;
      if (!s.group_count) return '';
      const sorted = [...data.groups].sort((a, b) => a.rank - b.rank || a.no - b.no);
      return `<div class="card stack"><div class="row between"><h3 class="grow">กลุ่ม</h3>
          <button class="btn sm" data-act="gscreen" data-m="rank">ขึ้นจอผลกลุ่ม</button>
          <button class="btn sm primary" data-act="bonus">มอบโบนัสให้กลุ่มชนะ</button></div>
        ${s.group_winners ? `<div class="lv-win">${s.group_winners.length ? `🏆 กลุ่ม ${s.group_winners.join(', ')} ชนะ ได้คนละ +${s.group_bonus}` : 'ยังไม่มีกลุ่มที่ตอบถูก'}</div>` : ''}
        <div class="wrap"><table><thead><tr><th>กลุ่ม</th><th class="num">สมาชิก</th><th class="num">ตอบถูกรวม</th><th class="num">เฉลี่ย/คน</th><th class="num">คะแนนรวม</th></tr></thead><tbody>
        ${sorted.map(g => `<tr><td>${g.members ? g.rank + '. ' : ''}กลุ่ม ${g.no}</td><td class="num">${g.members}${s.group_capacity ? '/' + s.group_capacity : ''}</td><td class="num">${g.correct}</td><td class="num">${Number(g.avg).toFixed(2)}</td><td class="num">${num(g.points)}</td></tr>`).join('')}
        </tbody></table></div></div>`;
    }

    function overHtml() {
      if (!gscreen) return '';
      const sorted = [...data.groups].filter(g => g.members).sort((a, b) => a.rank - b.rank || a.no - b.no);
      const final = gscreen === 'final';
      return `<div class="lv-gscreen"><button class="btn lv-gclose" data-act="gclose">ปิด ✕</button>
        <h1>${final ? '🏆 ประกาศผลกลุ่ม' : 'อันดับกลุ่มตอนนี้'}</h1><div class="lv-gl">${sorted.map((g, i) => `<div class="lv-gr r${Math.min(i + 1, 4)}" style="animation-delay:${i * .15}s">
          <span class="lv-medal">${['🥇', '🥈', '🥉'][i] || g.rank}</span><b>กลุ่ม ${g.no}</b><span class="grow"></span><span>ถูกเฉลี่ย ${Number(g.avg).toFixed(2)} ข้อ/คน</span><b>${num(g.points)}</b></div>`).join('') || '<div class="dim">ยังไม่มีกลุ่มที่ตอบ</div>'}</div></div>`;
    }

    function draw() {
      const s = data.session, x = q();
      const sig = JSON.stringify([s.current, x]);
      if (keySig !== sig) { keySig = sig; kf = toKey(x); drawn.key = null; }
      paint('head', JSON.stringify([s.title, s.status, rosterOpen, data.players.length, data.absent.length, Sound.on]), headHtml());
      bindSound(part('head'));
      paint('roster', version + rosterOpen + rosterMode, rosterHtml());
      paint('qbar', JSON.stringify([s.current, s.questions.length, s.opened, data.qcounts, s.status]), qbarHtml());
      paint('ctl', JSON.stringify([s.current, s.state, s.status, s.speed, s.opened, x.type, x.seconds, nextSecs, autoReveal, s.end_at === null]), ctlHtml());
      paint('key', sig + s.status, keyHtml());
      paint('panel', version + liveBars + s.state, panelHtml());
      paint('groups', version, groupsHtml());
      paint('over', version + gscreen, overHtml());
      showTime();
    }

    function showTime() {
      if (!alive()) { clearInterval(tick); return; }
      if (!data) return;
      const s = data.session, el = $('#lv-time', root), x = q();
      if (s.state !== 'open') {
        if (el && s.status === 'live') { const v = nextSecs ?? x.seconds; el.textContent = v ? clock(v) : 'ไม่จำกัดเวลา'; el.classList.remove('low', 'late'); }
        return;
      }
      const rest = LiveUI.left(s, offset);
      if (el) {
        el.textContent = rest === null ? 'ไม่จำกัดเวลา' : rest > 0 ? clock(Math.ceil(rest)) : '00:00 (หมดเวลา!)';
        el.classList.toggle('low', rest !== null && rest > 0 && rest <= 5);
        el.classList.toggle('late', rest !== null && rest <= 0);
      }
      const turn = `${s.current}:${s.end_at}`;
      if (autoReveal && rest !== null && rest < -1.6 && drawn.auto !== turn) { drawn.auto = turn; Sound.play('reveal'); act('reveal'); }
    }

    const keyInput = e => { if (e.target.closest('#lv-key') && e.target.dataset.f) kf[e.target.dataset.f] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; };
    root.addEventListener('change', e => {
      if (e.target.id === 'lv-auto') { autoReveal = e.target.checked; return; }
      if (e.target.id === 'lv-livebars') { liveBars = e.target.checked; drawn.panel = null; return draw(); }
      if (e.target.id === 'lv-speed') return act('speed', { on: e.target.checked });
      keyInput(e);
    });
    root.addEventListener('input', keyInput);

    // กดค้างที่ข้อเพื่อลบ
    root.addEventListener('pointerdown', e => {
      const p = e.target.closest('[data-q]');
      if (!p) return;
      clearTimeout(pressTimer);
      pressTimer = setTimeout(async () => {
        suppress = true;
        const n = Number(p.dataset.q);
        if (data.session.questions.length <= 1) { toast('ต้องเหลืออย่างน้อย 1 ข้อ', 'bad'); setTimeout(() => { suppress = false; }, 50); return; }
        if (await ask(`ลบข้อ ${n} พร้อมคำตอบของนักเรียนในข้อนี้ ข้อหลังจะเลื่อนขึ้นมาแทน`, { ok: 'ลบข้อนี้', danger: true })) act('delete', { q: n });
        setTimeout(() => { suppress = false; }, 50);
      }, 600);
    });
    const cancelPress = () => clearTimeout(pressTimer);
    root.addEventListener('pointerup', cancelPress); root.addEventListener('pointerleave', cancelPress); root.addEventListener('pointercancel', cancelPress);
    root.addEventListener('contextmenu', e => { if (e.target.closest('[data-q]')) e.preventDefault(); });

    root.addEventListener('click', async e => {
      if (suppress) { suppress = false; return; }
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      const d = b.dataset;
      if (d.q) { Sound.play('pop'); return act('goto', { q: Number(d.q) }); }
      if (d.type) {
        if (d.type === q().type) return;
        const n = data.qcounts[data.session.current] || 0;
        if (n && !await ask(`เปลี่ยนชนิดคำตอบ จะล้างเฉลยและคำตอบของนักเรียน ${n} คนในข้อนี้`, { ok: 'เปลี่ยนและล้าง', danger: true })) return;
        return act('type', { type: d.type });
      }
      if (d.add !== undefined) return act('time', { add: Number(d.add) });
      if (d.preset !== undefined) {
        const v = Number(d.preset);
        if (data.session.state === 'open') return act('preset', { seconds: v });
        nextSecs = v; drawn.ctl = null; return draw();
      }
      if (d.pick !== undefined) {
        const c = Number(d.pick), t = q().type;
        if (t !== 'quiz5_multi2' || c === -1) kf.pick = kf.pick.includes(c) ? [] : [c];
        else {
          kf.pick = kf.pick.filter(v => v !== -1);
          kf.pick = kf.pick.includes(c) ? kf.pick.filter(v => v !== c) : [...kf.pick, c].slice(-2);
        }
        drawn.key = null; return paint('key', 'k' + Math.random(), keyHtml());
      }
      if (d.mark !== undefined) return act('mark', { sid: d.mark, correct: d.on === '1' });
      const a = d.act;
      if (!a) return;
      if (a === 'back') return back();
      if (a === 'roster') { rosterOpen = !rosterOpen; drawn.head = null; drawn.roster = null; return draw(); }
      if (a === 'rmode') { rosterMode = d.m; LSset('ph-live-roster', d.m); drawn.roster = null; return draw(); }
      if (a === 'link') {
        const url = location.href.split('#')[0] + '#/live/' + id;
        try { await navigator.clipboard.writeText(url); toast('คัดลอกลิงก์แล้ว', 'ok'); } catch (err) { toast(url); }
        return;
      }
      if (a === 'open') { Sound.play('open'); return act('open', nextSecs === null ? {} : { seconds: nextSecs }); }
      if (a === 'reveal') { Sound.play('reveal'); return act('reveal'); }
      if (a === 'reopen') {
        if (await ask('เปิดข้อนี้ให้ตอบอีกครั้ง? คำตอบที่ส่งแล้วยังอยู่ครบ คนที่ยังไม่ตอบจะตอบเพิ่มได้', { ok: 'เปิดให้ตอบ' })) return act('reopen', nextSecs === null ? {} : { seconds: nextSecs });
        return;
      }
      if (a === 'add') return act('add', { type: q().type, seconds: q().seconds });
      if (a === 'key') {
        try { await act('key', { q: data.session.current, key: fromKey(q(), kf) }); toast('บันทึกเฉลยแล้ว', 'ok'); }
        catch (err) { toast(err.message, 'bad'); }
        return;
      }
      if (a === 'bonus') {
        if (await ask('มอบโบนัสให้กลุ่มที่ชนะตอนนี้? (กดซ้ำได้ ไม่บวกซ้อน)', { ok: 'มอบโบนัส' })) { await act('bonus'); gscreen = 'final'; drawn.over = null; draw(); }
        return;
      }
      if (a === 'gscreen') { gscreen = d.m; drawn.over = null; return draw(); }
      if (a === 'gclose') { gscreen = ''; drawn.over = null; return draw(); }
      if (a === 'group') return act('group', { sid: d.sid });
      if (a === 'csv') return busy(b, () => exportCsv(ctx, id));
      if (a === 'xlsx') return busy(b, () => exportXlsx(id));
      if (a === 'reset' && await ask('ล้างคำตอบของทุกคนในข้อนี้ แล้วเปิดถามใหม่ได้', { ok: 'ล้างคำตอบ', danger: true })) return act('reset');
      if (a === 'end' && await ask('คะแนนทั้งหมดในคาบนี้ถูกบันทึกสะสมเข้าสมุดพกของห้องเรียนแล้ว ต้องการปิดคาบเรียนนี้ใช่หรือไม่? นักเรียนจะตอบต่อไม่ได้', { ok: 'จบคาบเรียน', danger: true })) {
        await act('end');
        const m = modal('รายงานท้ายคาบ', '<p style="margin:0">จบคาบเรียนแล้ว ต้องการดาวน์โหลดรายงานท้ายคาบ (Excel) เลยไหม?</p>',
          { foot: '<button class="btn" data-close>ไว้ก่อน</button><button class="btn primary" id="lv-rep">ดาวน์โหลด Excel</button>' });
        $('#lv-rep', m.el).onclick = e2 => busy(e2.target, async () => { await exportXlsx(id); m.close(); });
      }
    });

    tick = setInterval(showTime, 250);
    await poll();
  }

  /* ---------------- รายงาน ---------------- */
  const mark = a => !a ? '' : a.correct === null ? '' : a.correct ? ' ✓' : ' ✗';
  async function exportCsv(ctx, id) {
    const { session: s, rows } = await Api.rpc('teacher_live_report', { p_id: id });
    const qs = s.opened.slice().sort((a, b) => a - b);
    ctx.csv(`QuizLive_${s.title.replace(/[\\/:*?"<>|]/g, ' ')}.csv`, [
      ['ห้อง', 'เลขที่', 'รหัส', 'ชื่อ', 'กลุ่ม', 'เข้าห้อง', 'คะแนนเกมรวม', 'โบนัสกลุ่ม',
        ...qs.flatMap(n => [`ข้อ ${n} (เฉลย: ${keyText(s.questions[n - 1])})`, `ข้อ ${n} คะแนน`])],
      ...rows.map(r => [r.room, r.no, r.sid, r.name, r.group || '', r.joined ? 'เข้า' : 'ไม่เข้า', r.score, r.bonus || '',
        ...qs.flatMap(n => { const a = r.answers[n]; return [a ? answerText(s.questions[n - 1], a.v) + mark(a) : '', a ? a.points : '']; })])]);
  }

  // รายงานท้ายคาบ 4 แผ่น: สรุปคาบ / คะแนนรายคน / คำตอบรายข้อ / สรุปรายข้อ
  async function exportXlsx(id) {
    const { session: s, rows } = await Api.rpc('teacher_live_report', { p_id: id });
    const qs = s.opened.slice().sort((a, b) => a - b);
    const joined = rows.filter(r => r.joined);
    await xlsx(`QuizLive_${s.title}`, {
      'สรุปคาบ': [['หัวข้อ', s.title], ['ห้อง', s.room || 'ทุกห้อง'], ['วันที่', new Date(s.created_at).toLocaleString('th-TH')],
        ['นับเข้าคะแนน Quiz', s.counts ? 'นับ' : 'ไม่นับ'], ['จำนวนข้อ', s.questions.length], ['เปิดไปแล้ว', qs.length],
        ['นักเรียนทั้งหมด', rows.length], ['เข้าเรียน', joined.length], ['ขาด', rows.length - joined.length],
        ['คะแนนเฉลี่ย (ผู้เข้าเรียน)', joined.length ? Math.round(joined.reduce((t, r) => t + r.score, 0) / joined.length * 100) / 100 : '-']],
      'คะแนนรายคน': [['ห้อง', 'เลขที่', 'รหัส', 'ชื่อ', 'เข้าเรียน', 'กลุ่ม', 'โบนัสกลุ่ม', 'คะแนนรวม'],
        ...rows.map(r => [r.room, r.no, r.sid, r.name, r.joined ? 'เข้า' : 'ขาด', r.group || '', r.bonus || '', r.score])],
      'คำตอบรายข้อ': [['ห้อง', 'เลขที่', 'ชื่อ', ...qs.map(n => `ข้อ ${n}`)],
        ...rows.map(r => [r.room, r.no, r.name, ...qs.map(n => { const a = r.answers[n]; return a ? answerText(s.questions[n - 1], a.v) + mark(a) : ''; })])],
      'สรุปรายข้อ': [['ข้อ', 'ชนิด', 'เฉลย', 'ตอบแล้ว', 'ตอบถูก', '% ถูก', 'ค่าเฉลี่ยเวลา (วินาที)'],
        ...qs.map(n => {
          const as = rows.map(r => r.answers[n]).filter(Boolean), ok = as.filter(a => a.correct).length;
          return [n, TYPES[s.questions[n - 1].type], keyText(s.questions[n - 1]), as.length, ok, as.length ? Math.round(ok / as.length * 100) : '',
            as.length ? Math.round(as.reduce((t, a) => t + a.ms, 0) / as.length / 10) / 100 : ''];
        })]
    });
  }

  // สมุดพก: เด็ก · แต้มล่าสุด · แต้มรวม · คะแนนที่ได้ (Quiz /10) · ลำดับที่ในห้อง  กดชื่อเด็กดูแต้มแต่ละคาบ
  async function ledger(ctx) {
    const d = await Api.rpc('teacher_live_ledger', { p_subject: ctx.subjectId });
    const counting = d.sessions.filter(x => x.counts);
    const mySes = r => counting.filter(x => r.joined && x.id in r.joined);       // คาบที่ห้องของเด็กคนนี้อยู่ในขอบเขต
    const detail = r => { let run = 0; return mySes(r).map(x => { const p = Number(r.scores[x.id] || 0); run += p; return { s: x, p, run }; }); };
    const last = r => { const ds = detail(r); return ds.length ? ds[ds.length - 1].p : ''; };
    let sort = 'no';
    const sorters = {
      no: (a, b) => a.room.localeCompare(b.room, 'th', { numeric: true }) || a.no - b.no,
      total: (a, b) => (b.quiz ? b.quiz.points : -1) - (a.quiz ? a.quiz.points : -1),
      rank: (a, b) => a.room.localeCompare(b.room, 'th', { numeric: true }) || (a.quiz ? a.quiz.rank : 999) - (b.quiz ? b.quiz.rank : 999)
    };
    const head = ['เด็ก', 'แต้มล่าสุด', 'แต้มรวม', 'คะแนนที่ได้ (เต็ม 10)', 'ลำดับที่ในห้อง'];
    const lines = () => d.rows.slice().sort(sorters[sort]).map(r => ({ r, cells: [last(r), r.quiz ? r.quiz.points : '', r.quiz ? Number(r.quiz.score) : '', r.quiz ? r.quiz.rank + ' / ' + r.quiz.of : ''] }));
    const html = () => {
      const l = lines();
      return '<div class="wrap"><table><thead><tr>' + head.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' +
        l.map(x => '<tr><td><button class="lv-link" data-sid="' + esc(x.r.sid) + '">' + esc(x.r.room) + ' เลขที่ ' + esc(x.r.no) + ' ' + esc(x.r.name) + '</button></td>' +
          x.cells.map(v => '<td class="num">' + esc(v ?? '') + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
    };
    const main = () => [['รหัส', 'ชั้น', 'เลขที่', 'ชื่อ', ...head.slice(1)], ...lines().map(x => [x.r.sid, x.r.room, x.r.no, x.r.name, ...x.cells])];
    const perSession = () => [['รหัส', 'ชั้น', 'เลขที่', 'ชื่อ', 'วันที่', 'คาบ', 'แต้มคาบนั้น', 'แต้มรวมสะสม'],
      ...lines().flatMap(x => detail(x.r).map(e => [x.r.sid, x.r.room, x.r.no, x.r.name, new Date(e.s.created_at).toLocaleDateString('th-TH'), e.s.title, e.p, e.run]))];
    const m = modal('สมุดพกคะแนนสะสม', '<div class="stack"><div class="small dim">คะแนนที่ได้ = 10 × แต้มรวม ÷ แต้มรวมของคนสูงสุดในห้องเดียวกัน (นับเฉพาะคาบที่ติ๊กนับ Quiz) · กดชื่อเด็กเพื่อดูแต้มแต่ละคาบ</div>' +
      '<div class="row"><label class="f">เรียงตาม</label><select id="lg-sort" style="width:auto"><option value="no">เรียงตามเลขที่</option><option value="total">แต้มรวมสูงสุด</option><option value="rank">ลำดับที่ในห้อง</option></select></div>' +
      '<div id="lg-body">' + html() + '</div></div>',
      { wide: true, foot: '<button class="btn" data-close>ปิด</button><button class="btn" id="lg-csv">ส่งออก CSV</button><button class="btn primary" id="lg-xlsx">ส่งออกสมุดพก (Excel)</button>' });
    $('#lg-sort', m.el).onchange = e => { sort = e.target.value; $('#lg-body', m.el).innerHTML = html(); };
    $('#lg-body', m.el).addEventListener('click', e => {
      const b = e.target.closest('[data-sid]');
      if (!b) return;
      const r = d.rows.find(x => x.sid === b.dataset.sid), ds = detail(r);
      modal(r.name + ' · แต้มแต่ละคาบ', '<div class="small dim">' + esc(r.room) + ' เลขที่ ' + esc(r.no) + (r.quiz ? ' · คะแนนที่ได้ ' + num(r.quiz.score) + ' / 10 · ลำดับที่ ' + r.quiz.rank + ' จาก ' + r.quiz.of : '') + '</div>' +
        '<div class="wrap"><table><thead><tr><th>วันที่</th><th>คาบ</th><th class="num">แต้มคาบนั้น</th><th class="num">แต้มรวมสะสม</th></tr></thead><tbody>' +
        (ds.map(e => '<tr><td>' + esc(new Date(e.s.created_at).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })) + '</td><td>' + esc(e.s.title) + '</td><td class="num">' + num(e.p) + '</td><td class="num">' + num(e.run) + '</td></tr>').join('') || '<tr><td colspan="4" class="empty">ยังไม่มีคาบที่นับ</td></tr>') +
        '</tbody></table></div>', { foot: '<button class="btn" data-close>ปิด</button>' });
    });
    $('#lg-csv', m.el).onclick = () => ctx.csv('QuizLive_สมุดพก.csv', main());
    $('#lg-xlsx', m.el).onclick = e => busy(e.target, () => xlsx('QuizLive_สมุดพก', { 'สมุดพก': main(), 'แต้มรายคาบ': perSession() }));
  }

  /* ---------------- แท็บเช็คชื่อ (ครู/แอดมิน) ---------------- */
  async function attendanceTab(box, ctx) {
    const mine = ++gen;
    App.cleanup = () => { gen++; };
    restoreSubject(ctx);
    if (!ctx.subjectId) { box.innerHTML = '<div class="card empty">ยังไม่มีรายวิชา</div>'; return; }
    const room = LS('ph-att-room', '');
    const myRoom = rooms(ctx).includes(room) ? room : '';
    let d = await Api.rpc('teacher_live_attendance', { p_subject: ctx.subjectId, p_room: myRoom || null });
    if (mine !== gen) return;
    const ses = d.sessions;
    const cov = r => new Set((r.makeup && r.makeup.ids) || []);
    const per = (ctx.db.subjects.find(s => s.id === ctx.subjectId) || {}).makeup_minutes ?? 50;
    const stat = r => { const c = Object.values(r.cells).filter(x => x.present !== null); const n = c.filter(x => x.present).length + Object.keys(r.cells).filter(id => cov(r).has(id) && r.cells[id].present === false).length; return { n, t: c.length, pct: c.length ? Math.round(n / c.length * 100) : null }; };
    const dt = x => new Date(x).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
    const cellText = c => !c ? '-' : c.present === null ? '…' : c.present ? '✓' : 'ขาด';
    const bodyHtml = () => (d.rows.map(r => { const st = stat(r); return '<tr class="' + (st.pct !== null && st.pct < 80 ? 'lv-low' : '') + '"><td class="num">' + esc(r.no) + '</td><td>' + esc(r.name) + '</td><td>' + esc(r.room) + '</td>' +
        ses.map(x => { const c = r.cells[x.id]; const cv = c && c.present === false && cov(r).has(x.id); return '<td class="lv-ac ' + (c ? (c.present === null ? 'wait' : c.present || cv ? 'yes' : 'no') : '') + '">' + (c ? '<button data-s="' + esc(x.id) + '" data-sid="' + esc(r.sid) + '">' + (cv ? 'ชดเชย' : cellText(c)) + (c.manual ? ' ✎' : '') + (c.present === null ? ' ' + c.n + '/' + x.asked : '') + '</button>' : '-') + '</td>'; }).join('') +
        '<td class="num">' + st.n + ' / ' + st.t + '</td><td class="num"><b>' + (st.pct === null ? '-' : st.pct + '%') + '</b></td><td class="num small">' + (r.makeup && r.makeup.absent ? r.makeup.covered + '/' + r.makeup.absent + ' คาบ · ' + r.makeup.minutes + ' น.' : (r.makeup && r.makeup.minutes ? r.makeup.minutes + ' น.' : '-')) + '</td></tr>'; }).join('') || '<tr><td colspan="' + (6 + ses.length) + '" class="empty">ยังไม่มีนักเรียน/คาบ</td></tr>');
    const root = document.createElement('div');
    root.className = 'stack';
    root.innerHTML = '<div class="card stack"><div class="row between"><h3 class="grow">เช็คชื่อ (Quiz Live)</h3></div>' + subjectPills(ctx) +
      '<div class="row"><select id="at-room" style="width:auto;max-width:100%" aria-label="ห้อง"><option value="">ทุกห้อง</option>' + rooms(ctx).map(r => '<option ' + (r === myRoom ? 'selected' : '') + '>' + esc(r) + '</option>').join('') + '</select>' +
      '<button class="btn" id="at-new">+ คาบเช็คชื่อเอง</button><button class="btn" id="at-csv">CSV</button><button class="btn primary" id="at-xlsx">Excel</button></div>' +
      '<div class="row"><label class="small" for="at-per">ชดเชยด้วยวิดีโอ: ขาด 1 คาบ ต้องดูคลิปครบ (100% และตอบคำถามได้ตั้งแต่ครึ่งหนึ่ง) รวม</label><input id="at-per" type="number" min="0" max="600" step="5" value="' + per + '" style="width:90px"><span class="small">นาที (0 = ปิด)</span><button class="btn sm" id="at-per-save">บันทึก</button></div>' +
      '<div class="small dim">นับว่ามาเรียนเมื่อคาบจบแล้วและตอบอย่างน้อยครึ่งหนึ่ง (ปัดขึ้น) ของข้อที่ถามจริง · ระหว่างคาบแสดง … · กดช่องเพื่อสลับ มา / ขาด ทันที (✎ = ครูเช็คเอง · กดค้างหรือคลิกขวาเพื่อกลับไปใช้ค่าที่ระบบคิด) · แถวสีแดง = มาต่ำกว่า 80%</div></div>' +
      '<div class="wrap"><table class="lv-att"><thead><tr><th>เลขที่</th><th>ชื่อ</th><th>ห้อง</th>' +
      ses.map(x => '<th class="lv-athead">' + esc(dt(x.date)) + '<div class="small dim">' + esc(x.title) + (x.manual ? ' ✎' : '') + '</div><div class="small dim">' + (x.status === 'ended' ? 'ถาม ' + x.asked + ' · ต้อง ' + x.need : 'กำลังสด') + '</div></th>').join('') +
      '<th class="num">มา</th><th class="num">%</th><th class="num">ชดเชยวิดีโอ</th></tr></thead><tbody id="at-body">' +
      bodyHtml() + '</tbody></table></div>';
    box.replaceChildren(root);
    bindSubjects(root, ctx);
    $('#at-room', root).onchange = e => { LSset('ph-att-room', e.target.value); ctx.redraw(); };
    const table = () => [['เลขที่', 'ชื่อ', 'ห้อง', ...ses.map(x => dt(x.date) + ' ' + x.title), 'มา (รวมชดเชย)', 'ทั้งหมด', '%', 'ชดเชยด้วยวิดีโอ (คาบ)', 'นาทีวิดีโอที่ผ่าน'],
      ...d.rows.map(r => { const st = stat(r); return [r.no, r.name, r.room, ...ses.map(x => { const c = r.cells[x.id]; return !c ? '' : c.present === null ? 'กำลังสด' : (c.present ? 'มา' : cov(r).has(x.id) ? 'ชดเชยด้วยวิดีโอ' : 'ขาด') + (c.manual ? ' (ครูเช็คเอง)' : ''); }), st.n, st.t, st.pct ?? '', r.makeup ? r.makeup.covered : '', r.makeup ? r.makeup.minutes : '']; })];
    $('#at-csv', root).onclick = () => ctx.csv('QuizLive_เช็คชื่อ.csv', table());
    $('#at-xlsx', root).onclick = e => busy(e.target, () => xlsx('QuizLive_เช็คชื่อ', { 'เช็คชื่อ': table() }));
    $('#at-per-save', root).onclick = e => busy(e.target, async () => {
      const v = Number($('#at-per', root).value);
      if (!Number.isInteger(v) || v < 0 || v > 600) throw new Error('ใส่จำนวนนาที 0-600');
      await Api.rpc('teacher_live_makeup_set', { p_subject: ctx.subjectId, p_minutes: v });
      toast('บันทึกแล้ว', 'ok'); await ctx.reload();
    });
    $('#at-new', root).onclick = () => {
      const m = modal('คาบเช็คชื่อเอง (ไม่ได้เล่น)', '<div class="form"><div class="full small dim">สร้างคาบเพื่อติ๊กมา/ขาดเอง ไม่นับเข้าคะแนน Quiz</div>' +
        '<div><label class="f">วันที่</label><input type="date" id="an-date" value="' + new Date().toLocaleDateString('sv-SE') + '"></div>' +
        '<div><label class="f">ห้อง</label><select id="an-room"><option value="">ทุกห้อง</option>' + rooms(ctx).map(r => '<option ' + (r === myRoom ? 'selected' : '') + '>' + esc(r) + '</option>').join('') + '</select></div>' +
        '<div class="full"><label class="f">ชื่อคาบ</label><input id="an-title" maxlength="200" value="คาบเรียน"></div></div>',
        { foot: '<button class="btn" data-close>ยกเลิก</button><button class="btn primary" id="an-go">สร้างคาบ</button>' });
      $('#an-go', m.el).onclick = e => busy(e.target, async () => {
        await Api.rpc('teacher_live_attendance_session', { p_subject: ctx.subjectId, p_room: $('#an-room', m.el).value, p_date: $('#an-date', m.el).value, p_title: $('#an-title', m.el).value });
        m.close(); toast('สร้างคาบแล้ว กดช่องเพื่อติ๊กมา/ขาด', 'ok'); ctx.redraw();
      });
    };
    const setCell = async (b, value) => {
      b.disabled = true;
      try {
        await Api.rpc('teacher_live_attendance_set', { p_session: b.dataset.s, p_sid: b.dataset.sid, p_present: value });
        d = await Api.rpc('teacher_live_attendance', { p_subject: ctx.subjectId, p_room: myRoom || null });
        $('#at-body', root).innerHTML = bodyHtml();
      } catch (err) { toast(err.message, 'bad'); b.disabled = false; }
    };
    const cellBtn = e => e.target.closest('button[data-s]');
    let press = null;
    root.addEventListener('pointerdown', e => {
      const b = cellBtn(e);
      if (!b) return;
      press = setTimeout(() => { press = 'done'; setCell(b, null); }, 700);   // กดค้าง = กลับไปใช้ค่าที่ระบบคิด
    });
    const cancelPress = () => { if (press && press !== 'done') { clearTimeout(press); press = null; } };
    root.addEventListener('pointerup', cancelPress);
    root.addEventListener('pointerleave', cancelPress, true);
    root.addEventListener('contextmenu', e => { const b = cellBtn(e); if (b) { e.preventDefault(); cancelPress(); setCell(b, null); } });
    root.addEventListener('click', e => {
      const b = cellBtn(e);
      if (!b || b.disabled) return;
      if (press === 'done') { press = null; return; }
      const c = d.rows.find(x => x.sid === b.dataset.sid).cells[b.dataset.s];
      setCell(b, c.present !== true);   // มา -> ขาด, ขาด / ยังไม่ตัดสิน -> มา
    });
  }

  // รายงานทั้งเทอม 3 แผ่น: คะแนนรายคาบ / การเข้าเรียน / รายการคาบ (เลือกช่วงวันที่ได้)
  async function termReport(ctx) {
    const d = await Api.rpc('teacher_live_ledger', { p_subject: ctx.subjectId });
    const sub = ctx.db.subjects.find(s => s.id === ctx.subjectId);
    const m = modal('รายงานทั้งเทอม', `<div class="form"><div class="full small dim">วิชา ${esc(sub ? sub.code + ' ' + sub.name : '')} · ${d.sessions.length} คาบ</div>
      <div><label class="f">ตั้งแต่วันที่</label><input type="date" id="tr-from"></div><div><label class="f">ถึงวันที่</label><input type="date" id="tr-to"></div></div>`,
      { foot: '<button class="btn" data-close>ปิด</button><button class="btn primary" id="tr-go">ดาวน์โหลด Excel</button>' });
    $('#tr-go', m.el).onclick = e => busy(e.target, async () => {
      const f = $('#tr-from', m.el).value, t = $('#tr-to', m.el).value;
      const day = x => new Date(x).toLocaleDateString('sv-SE');
      const ses = d.sessions.filter(s => (!f || day(s.created_at) >= f) && (!t || day(s.created_at) <= t));
      if (!ses.length) throw new Error('ไม่มีคาบในช่วงวันที่นี้');
      const total = r => ses.reduce((tt, s) => tt + Number(r.scores[s.id] || 0), 0);
      const sorted = d.rows.slice().sort((a, b) => a.room.localeCompare(b.room, 'th', { numeric: true }) || a.no - b.no);
      const rank = r => 1 + d.rows.filter(o => o.room === r.room && total(o) > total(r)).length;
      await xlsx(`QuizLive_รายงานเทอม_${sub?.code || ''}`, {
        'คะแนนรายคาบ': [['อันดับในห้อง', 'ห้อง', 'เลขที่', 'รหัส', 'ชื่อ', ...ses.map(s => s.title), 'รวม'],
          ...sorted.map(r => [rank(r), r.room, r.no, r.sid, r.name, ...ses.map(s => r.scores[s.id] ?? ''), total(r)])],
        'การเข้าเรียน': [['ห้อง', 'เลขที่', 'รหัส', 'ชื่อ', ...ses.map(s => s.title), 'เข้า', 'ทั้งหมด', '% เข้าเรียน'],
          ...sorted.map(r => {
            const js = ses.map(s => r.joined[s.id]), all = js.filter(v => v !== undefined), n = all.filter(Boolean).length;
            return [r.room, r.no, r.sid, r.name, ...js.map(v => v === undefined ? '-' : v ? '✓' : 'ขาด'), n, all.length, all.length ? Math.round(n / all.length * 100) : ''];
          })],
        'รายการคาบ': [['วันที่', 'คาบ', 'ห้อง', 'จำนวนข้อ', 'นับ Quiz', 'เข้าเรียน', 'สถานะ'],
          ...ses.map(s => [new Date(s.created_at).toLocaleDateString('th-TH'), s.title, s.room || 'ทุกห้อง', s.count, s.counts ? 'นับ' : 'ไม่นับ',
            d.rows.filter(r => r.joined[s.id]).length, s.status === 'live' ? 'กำลังสด' : 'จบแล้ว'])]
      });
      m.close();
    });
  }

  return { tab, attendanceTab };
})();
