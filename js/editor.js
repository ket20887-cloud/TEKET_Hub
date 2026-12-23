// แบบทดสอบฝั่งครู: สร้าง / เปิด-ปิด / แก้คำถามและแลบ / ดูผล / นำเข้า-ส่งออก
const Editor = (() => {
  let c, openId = null, sub = 'q', fRoom = '', fText = '';
  const STATUS = { draft: 'ยังไม่เปิด', open: 'เปิดให้ทำ', closed: 'ปิดแล้ว' };
  const LABS = { photoelectric: 'โฟโตอิเล็กทริก', bohr: 'สเปกตรัมไฮโดรเจน', laser: 'เลเซอร์กับโฟตอน', debroglie: 'คลื่นเดอบรอยล์' };
  const STARTER = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  body { margin:0; padding:16px; font-family:sans-serif; background:#eef5fd; color:#1c2431; text-align:center }
  input[type=range] { width:100%; accent-color:#2f6cb3 }
  .val { font-size:22px; font-weight:bold; color:#2f6cb3 }
</style>
</head>
<body>
  <p>เลื่อนเพื่อเปลี่ยนเวลา (ครึ่งชีวิต 10 ปี)</p>
  <input id="t" type="range" min="0" max="40" step="10" value="0">
  <p class="val" id="out">t = 0 ปี เหลือ 100%</p>
  <script>
    const t = document.getElementById('t');
    t.oninput = () => {
      const left = 100 * Math.pow(0.5, t.value / 10);
      document.getElementById('out').textContent = 't = ' + t.value + ' ปี เหลือ ' + left + '%';
      // ส่งค่าเข้าช่องคำตอบ (ถ้าต้องการ): setAnswer('a', left);
    };
  <\/script>
</body>
</html>`;

  const quiz = () => c.db.quizzes.find(q => q.id === openId);
  const letter = i => String.fromCharCode(97 + i);

  function quizForm(q) {
    const v = q || { subject_id: c.subjectId, max_attempts: 2, status: 'draft' };
    c.formModal(q ? 'ตั้งค่าแบบทดสอบ' : 'สร้างแบบทดสอบ', `
      ${c.field('ชื่อแบบทดสอบ', 'title', v.title, 'required', true)}
      <div><label class="f">รายวิชา</label><select name="subject_id">${c.subjectOptions(v.subject_id)}</select></div>
      ${c.field('ทำได้กี่ครั้ง', 'max_attempts', v.max_attempts, 'type="number" min="1" max="20" required')}
      <div><label class="f">สถานะ</label><select name="status">${Object.entries(STATUS).map(([k, t]) => `<option value="${k}" ${v.status === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="full"><label class="f">คำอธิบาย</label><textarea name="description" rows="2">${esc(v.description || '')}</textarea></div>`,
      values => Api.rpc('teacher_save_quiz', { p: { ...values, id: v.id || '' } }));
  }

  /* ---------- แก้คำถาม ---------- */
  // ตัวเลือก: บรรทัดละข้อ ใส่ * หน้าข้อที่ถูก (หลายข้อ = ให้เลือกหลายข้อ)
  function partRow(p = { type: 'numeric', label: '', points: 1 }, key = {}) {
    const right = new Set(key.values || (key.value !== undefined ? [key.value] : []));
    const lines = p.type === 'text' ? (key.values || []).join('\n') : (p.options || []).map(o => (right.has(o) ? '*' : '') + o).join('\n');
    const el = document.createElement('div');
    el.className = 'item form part';
    el.innerHTML = `
      <div><label class="f">ชนิดคำตอบ</label><select data-f="type">
        <option value="numeric">ตัวเลข</option><option value="choice">ตัวเลือก</option><option value="text">พิมพ์ข้อความ</option></select></div>
      <div><label class="f">คะแนน</label><input data-f="points" type="number" step="0.5" min="0.5" value="${esc(p.points)}"></div>
      <div class="full"><label class="f">ข้อความหน้าช่องคำตอบ</label><input data-f="label" value="${esc(p.label)}"></div>
      <div class="num-only"><label class="f">คำตอบที่ถูก</label><input data-f="value" inputmode="decimal" value="${p.type === 'numeric' ? esc(key.value ?? '') : ''}"></div>
      <div class="num-only"><label class="f">คลาดเคลื่อนได้ ±</label><input data-f="tol" inputmode="decimal" value="${esc(key.tol ?? 0)}"></div>
      <div class="num-only"><label class="f">หน่วย</label><input data-f="unit" value="${esc(p.unit || '')}"></div>
      <div class="full list-only"><label class="f" data-help></label><textarea data-f="lines" rows="5">${esc(lines)}</textarea></div>
      <div class="full"><button type="button" class="btn sm red" data-remove>ลบช่องนี้</button></div>`;
    const type = $('[data-f=type]', el);
    type.value = p.type === 'multi' ? 'choice' : p.type;
    const sync = () => {
      $$('.num-only', el).forEach(x => x.hidden = type.value !== 'numeric');
      $('.list-only', el).hidden = type.value === 'numeric';
      $('[data-help]', el).textContent = type.value === 'text' ? 'คำตอบที่ยอมรับ บรรทัดละแบบ (ไม่สนช่องว่างและตัวพิมพ์)' : 'ตัวเลือก บรรทัดละข้อ ใส่ * หน้าข้อที่ถูก (ถูกหลายข้อ = ให้เลือกหลายข้อ)';
    };
    type.onchange = sync;
    sync();
    $('[data-remove]', el).onclick = () => el.remove();
    return el;
  }

  function readParts(root) {
    const parts = [], key = {};
    $$('.part', root).forEach((row, i) => {
      const f = n => $(`[data-f=${n}]`, row).value.trim();
      const id = letter(i), p = { id, type: f('type'), label: f('label'), points: Number(f('points')) };
      const lines = f('lines').split('\n').map(x => x.trim()).filter(Boolean);
      if (p.type === 'numeric') {
        if (f('value') === '' || isNaN(f('value'))) throw new Error(`ช่องที่ ${i + 1}: ใส่คำตอบตัวเลข`);
        if (f('unit')) p.unit = f('unit');
        key[id] = { value: Number(f('value')), tol: Math.abs(Number(f('tol')) || 0) };
      } else if (p.type === 'text') key[id] = { values: lines };
      else {
        p.options = lines.map(x => x.replace(/^\*\s*/, ''));
        const right = lines.filter(x => x.startsWith('*')).map(x => x.replace(/^\*\s*/, ''));
        if (p.options.length < 2 || !right.length) throw new Error(`ช่องที่ ${i + 1}: ต้องมีตัวเลือกอย่างน้อย 2 ข้อ และใส่ * หน้าข้อที่ถูก`);
        if (right.length > 1) { p.type = 'multi'; p.pick = right.length; key[id] = { values: right }; }
        else key[id] = { value: right[0] };
      }
      parts.push(p);
    });
    return { parts, key };
  }

  function questionForm(q, nextSort) {
    const v = q || { sort: nextSort, title: '', prompt: '', lab: { kind: 'none' }, parts: [], key: {} };
    let unmount = () => {};
    const m = modal(q ? 'แก้คำถาม' : 'คำถามใหม่', `<div class="stack">
      <div class="form">
        <div class="full"><label class="f">ชื่อคำถาม</label><input id="q-title" value="${esc(v.title)}"></div>
        <div class="full"><label class="f">โจทย์ (ใช้ &lt;strong&gt; &lt;sub&gt; &lt;sup&gt; &lt;br&gt; ได้)</label><textarea id="q-prompt" rows="4">${esc(v.prompt)}</textarea></div>
        <div><label class="f">ลำดับข้อ</label><input id="q-sort" type="number" value="${esc(v.sort)}"></div>
        <div><label class="f">แลบ / สื่อจำลอง</label><select id="q-lab">
          <option value="none">ไม่มี</option><option value="html">วางโค้ดเอง (HTML / CSS / JS)</option>
          ${Object.entries(LABS).map(([k, t]) => `<option value="file:${k}">สำเร็จรูป: ${t}</option>`).join('')}</select></div>
      </div>
      <div id="q-config"><label class="f">ค่าตั้งต้นของแลบสำเร็จรูป (JSON)</label><input id="q-cfg" value="${esc(JSON.stringify(v.lab.config || {}))}"></div>
      <div id="q-code" class="stack"><label class="f">โค้ดแลบ</label><textarea id="q-html" class="code" rows="12" spellcheck="false">${esc(v.lab.html || '')}</textarea>
        <div class="row"><button type="button" class="btn sm" id="q-starter">ใส่โค้ดตัวอย่าง</button></div></div>
      <div class="row" id="q-run"><button type="button" class="btn sm" id="q-preview">▶ แสดงตัวอย่างแลบ</button></div>
      <div id="q-box"></div>
      <h3>ช่องคำตอบและเฉลย</h3><div class="list" id="q-parts"></div>
      <div><button type="button" class="btn sm" id="q-add">+ ช่องคำตอบ</button></div></div>`,
      { wide: true, foot: '<button class="btn" data-close>ยกเลิก</button><button class="btn primary" id="q-save">บันทึกคำถาม</button>', onClose: () => unmount() });
    const el = m.el, sel = $('#q-lab', el);
    sel.value = v.lab.kind === 'file' ? 'file:' + v.lab.name : v.lab.kind;
    const labNow = () => {
      if (sel.value === 'html') return { kind: 'html', html: $('#q-html', el).value };
      if (sel.value === 'none') return { kind: 'none' };
      let config;
      try { config = JSON.parse($('#q-cfg', el).value || '{}'); } catch { throw new Error('ค่าตั้งต้นของแลบต้องเป็น JSON'); }
      return { kind: 'file', name: sel.value.slice(5), config };
    };
    const sync = () => {
      $('#q-code', el).hidden = sel.value !== 'html';
      $('#q-config', el).hidden = !sel.value.startsWith('file:');
      $('#q-run', el).hidden = sel.value === 'none';
      unmount(); unmount = () => {}; $('#q-box', el).innerHTML = '';
    };
    sel.onchange = sync;
    sync();
    const list = $('#q-parts', el);
    (v.parts.length ? v.parts : [undefined]).forEach(p => list.appendChild(partRow(p, p ? v.key[p.id] : {})));
    $('#q-add', el).onclick = () => list.appendChild(partRow());
    $('#q-starter', el).onclick = async () => {
      if ($('#q-html', el).value.trim() && !await ask('แทนที่โค้ดที่มีอยู่ด้วยตัวอย่าง')) return;
      $('#q-html', el).value = STARTER;
    };
    $('#q-preview', el).onclick = () => busy(null, async () => { unmount(); unmount = Lab.mount($('#q-box', el), labNow()); });
    $('#q-save', el).onclick = e => busy(e.target, async () => {
      const { parts, key } = readParts(el);
      await Api.rpc('teacher_save_question', { p: { id: v.id || '', quiz_id: openId, sort: Number($('#q-sort', el).value) || 0,
        title: $('#q-title', el).value, prompt: $('#q-prompt', el).value, lab: labNow(), parts, key } });
      m.close(); toast('บันทึกคำถามแล้ว', 'ok'); await c.reload();
    });
  }

  function importModal(count) {
    const m = modal('นำเข้าคำถาม (JSON)', '<textarea id="imp" class="code" rows="12" placeholder="วาง JSON ที่ส่งออกไว้"></textarea>',
      { foot: '<button class="btn" data-close>ยกเลิก</button><button class="btn primary" id="imp-go">เพิ่มเข้าแบบทดสอบนี้</button>' });
    $('#imp-go', m.el).onclick = e => busy(e.target, async () => {
      let list;
      try { list = JSON.parse($('#imp', m.el).value); } catch { throw new Error('รูปแบบ JSON ไม่ถูกต้อง'); }
      if (!Array.isArray(list)) throw new Error('ต้องเป็นรายการคำถาม');
      let done = 0;
      try {
        for (const q of list) {
          await Api.rpc('teacher_save_question', { p: { title: q.title, prompt: q.prompt, lab: q.lab, parts: q.parts, key: q.key, quiz_id: openId, sort: count + done + 1 } });
          done++;
        }
      } finally { if (done) await c.reload(); }
      m.close(); toast(`นำเข้า ${done} ข้อ`, 'ok');
    });
  }

  async function detail(box) {
    const q = quiz();
    const res = await Api.rpc('teacher_quiz', { p_quiz: q.id });
    const students = c.db.students.filter(s => c.enrolled(q.subject_id).has(s.sid));
    const done = res.attempts.filter(a => a.score !== null);
    const byStudent = students.map(s => {
      const mine = res.attempts.filter(a => a.sid === s.sid);
      const sent = mine.filter(a => a.score !== null);
      return { s, mine, best: sent.length ? Math.max(...sent.map(a => Number(a.score))) : null };
    });
    const roomList = [...new Set(students.map(roomOf))].sort((a, b) => a.localeCompare(b, 'th', { numeric: true }));
    const shown = () => {
      const t = fText.trim().toLowerCase();
      return byStudent.filter(r => (!fRoom || roomOf(r.s) === fRoom) && (!t || `${r.s.sid} ${fullName(r.s)} ${r.s.nickname || ''}`.toLowerCase().includes(t) || String(r.s.no ?? '') === t));
    };
    const rowsHtml = list => list.map(r => `<tr><td>${esc(roomOf(r.s))}</td><td class="num">${esc(r.s.no ?? '')}</td><td>${esc(fullName(r.s))}<div class="small dim">${esc(r.s.sid)}</div></td>
          <td>${r.mine.map(a => a.score === null ? '<span class="badge warn">กำลังทำ</span>' : `<span class="badge">${num(a.score)} (${clock(a.seconds)})</span>`).join(' ') || '<span class="dim">ยังไม่ทำ</span>'}</td>
          <td class="num"><b>${num(r.best)}</b></td>
          <td>${r.mine.length ? `<button class="btn sm" data-reset="${esc(r.s.sid)}">ให้ทำใหม่</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">ไม่พบนักเรียน</td></tr>';
    const drawRows = () => {
      const list = shown();
      $('#rb', box).innerHTML = rowsHtml(list);
      $('#f-count', box).textContent = `แสดง ${list.length} จาก ${byStudent.length} คน`;
    };
    box.innerHTML = `<div class="stack">
      <div class="row between"><button class="btn sm" id="back">‹ แบบทดสอบทั้งหมด</button>
        <span class="badge ${q.status === 'open' ? 'ok' : 'warn'}">${STATUS[q.status]}</span></div>
      <div class="card row between"><div class="grow"><h2>${esc(q.title)}</h2><div class="small dim">${res.questions.length} ข้อ · ${num(q.points)} คะแนน · ทำได้ ${q.max_attempts} ครั้ง · ส่งแล้ว ${byStudent.filter(r => r.best !== null).length}/${students.length} คน</div></div>
        <button class="btn" id="settings">ตั้งค่า</button>
        <button class="btn ${q.status === 'open' ? 'red' : 'green'}" id="toggle">${q.status === 'open' ? 'ปิดแบบทดสอบ' : 'เปิดให้นักเรียนทำ'}</button></div>
      ${done.length ? '<div class="small" style="color:var(--warn)">มีนักเรียนส่งแล้ว ถ้าแก้คำถามหรือเฉลย คะแนนที่ส่งไปแล้วจะไม่คิดใหม่</div>' : ''}
      <div class="tabs"><button class="tab ${sub === 'q' ? 'on' : ''}" data-sub="q">คำถาม (${res.questions.length})</button>
        <button class="tab ${sub === 'r' ? 'on' : ''}" data-sub="r">ผลการทำ (${byStudent.filter(r => r.mine.length).length}/${students.length})</button></div>
      ${sub === 'q' ? `
      <div class="row between"><h3>คำถาม</h3><div class="row">
        <button class="btn sm" id="export" ${res.questions.length ? '' : 'disabled'}>ส่งออก JSON</button>
        <button class="btn sm" id="import">นำเข้า JSON</button><button class="btn primary" id="add">+ คำถาม</button></div></div>
      <div class="list">${res.questions.map((x, i) => `<div class="card row between"><div class="grow"><span class="badge">ข้อ ${i + 1}</span>
        <span class="badge">${x.lab.kind === 'file' ? 'แลบ: ' + esc(LABS[x.lab.name] || x.lab.name) : x.lab.kind === 'html' ? 'แลบโค้ดเอง' : 'ไม่มีแลบ'}</span>
        <span class="badge">${num(x.parts.reduce((t, p) => t + Number(p.points), 0))} คะแนน</span><h4>${esc(x.title)}</h4></div>
        <div class="row"><button class="btn sm" data-edit="${esc(x.id)}">แก้</button><button class="btn sm red" data-del="${esc(x.id)}">ลบ</button></div></div>`).join('') || '<div class="card empty">ยังไม่มีคำถาม</div>'}</div>` : `
      <div class="row between"><div class="row">
        <select id="f-room" style="width:auto;max-width:100%" aria-label="ห้อง"><option value="">ทุกห้อง</option>${roomList.map(r => `<option ${r === fRoom ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select>
        <input id="f-text" type="search" placeholder="ค้นหาชื่อ / รหัส / เลขที่" value="${esc(fText)}" style="width:auto;min-width:170px;max-width:100%"></div>
        <button class="btn sm" id="csv">ส่งออก CSV</button></div>
      <div class="small dim" id="f-count"></div>
      <div class="wrap"><table><thead><tr><th>ห้อง</th><th class="num">เลขที่</th><th>ชื่อ</th><th>แต่ละครั้ง (เวลา)</th><th class="num">สูงสุด</th><th></th></tr></thead><tbody id="rb"></tbody></table></div>`}
    </div>`;
    $$('[data-sub]', box).forEach(b => b.onclick = () => { sub = b.dataset.sub; detail(box); });
    $('#back').onclick = () => { openId = null; sub = 'q'; fRoom = ''; fText = ''; c.redraw(); };
    $('#settings').onclick = () => quizForm(q);
    $('#toggle').onclick = e => busy(e.target, async () => {
      await Api.rpc('teacher_save_quiz', { p: { ...q, status: q.status === 'open' ? 'closed' : 'open' } });
      await c.reload();
    });
    const nextSort = res.questions.reduce((m, x) => Math.max(m, x.sort), 0) + 1;
    if (sub === 'r') {
      drawRows();
      $('#f-room').onchange = e => { fRoom = e.target.value; drawRows(); };
      $('#f-text').oninput = e => { fText = e.target.value; drawRows(); };
      $('#rb').onclick = async e => {
        const b = e.target.closest('[data-reset]');
        if (!b) return;
        if (!await ask('ลบผลการทำทุกครั้งของนักเรียนคนนี้ เพื่อให้ทำใหม่', { ok: 'ลบผลสอบ', danger: true })) return;
        await busy(b, async () => { await Api.rpc('teacher_reset_attempts', { p_quiz: q.id, p_sid: b.dataset.reset }); await c.reload(); });
      };
      $('#csv').onclick = () => c.csv(`ผลแบบทดสอบ_${q.title}.csv`, [['ห้อง', 'เลขที่', 'รหัส', 'ชื่อ', 'สูงสุด', 'ครั้งที่ทำ'],
        ...shown().map(r => [roomOf(r.s), r.s.no, r.s.sid, fullName(r.s), r.best ?? '', r.mine.filter(a => a.score !== null).map(a => `${num(a.score)} (${clock(a.seconds)})`).join(' | ')])]);
      return;
    }
    $('#add').onclick = () => questionForm(null, nextSort);
    $('#import').onclick = () => importModal(nextSort - 1);
    $('#export').onclick = () => {
      const data = res.questions.map(x => ({ title: x.title, prompt: x.prompt, lab: x.lab, parts: x.parts, key: x.key }));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = `คำถาม_${q.title}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast('ไฟล์นี้มีเฉลย อย่าส่งให้นักเรียน');
    };
    $$('[data-edit]', box).forEach(b => b.onclick = () => questionForm(res.questions.find(x => x.id === b.dataset.edit)));
    $$('[data-del]', box).forEach(b => b.onclick = () => c.remove('question', b.dataset.del, 'ลบคำถามข้อนี้ (คะแนนที่ส่งแล้วไม่เปลี่ยน)'));
  }

  function tab(box, ctx) {
    c = ctx;
    if (openId && quiz()) return detail(box);
    openId = null;
    box.innerHTML = `<div class="stack"><div><button class="btn primary" id="new" ${c.db.subjects.length ? '' : 'disabled'}>+ แบบทดสอบ</button></div>
      <div class="grid">${c.db.quizzes.map(q => {
        const s = c.db.subjects.find(x => x.id === q.subject_id);
        return `<div class="card stack"><div class="row between"><span class="badge">${esc(s?.code)}</span><span class="badge ${q.status === 'open' ? 'ok' : 'warn'}">${STATUS[q.status]}</span></div>
          <h3>${esc(q.title)}</h3><div class="small dim">${q.questions} ข้อ · ${num(q.points)} คะแนน · ส่งแล้ว ${q.done} คน</div>
          <div class="row"><button class="btn sm primary" data-open="${esc(q.id)}">คำถาม / ผลสอบ</button><button class="btn sm red" data-del="${esc(q.id)}">ลบ</button></div></div>`;
      }).join('') || '<div class="card empty">ยังไม่มีแบบทดสอบ</div>'}</div></div>`;
    $('#new').onclick = () => quizForm();
    $$('[data-open]', box).forEach(b => b.onclick = () => { openId = b.dataset.open; c.redraw(); });
    $$('[data-del]', box).forEach(b => b.onclick = () => c.remove('quiz', b.dataset.del, 'ลบแบบทดสอบ คำถาม และผลการทำของนักเรียนทั้งหมด กู้คืนไม่ได้'));
  }

  return { tab };
})();
