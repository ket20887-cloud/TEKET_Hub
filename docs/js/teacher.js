// ฝั่งครู: สมุดคะแนน นักเรียน รายวิชา ข่าว/ปฏิทิน ตั้งค่า (แบบทดสอบอยู่ใน editor.js)
const Teacher = (() => {
  const TABS = [['scores', 'สมุดคะแนน'], ['quizzes', 'แบบทดสอบ'], ['videos', 'วิดีโอควิซ'], ['live', 'ควิซสด'], ['attend', 'เช็คชื่อ'], ['students', 'นักเรียน'], ['requests', 'คำร้อง'], ['docs', 'เอกสาร'], ['subjects', 'รายวิชา'], ['posts', 'ข่าว / ปฏิทิน'], ['settings', 'ตั้งค่า']];
  let db = null, tab = 'scores', subjectId = '', room = '', reqCount = 0;
  const setReqBadge = () => { const b = document.querySelector('[data-tab=requests]'); if (b) b.innerHTML = 'คำร้อง' + (reqCount ? ` <span class="badge warn">${reqCount}</span>` : ''); };

  const load = async () => {
    db = await Api.rpc('teacher_data');
    reqCount = await Api.rpc('teacher_request_count').catch(() => 0);
    setReqBadge();
    if (!db.subjects.some(s => s.id === subjectId)) subjectId = db.subjects[0]?.id || '';
  };
  const reload = async () => { await load(); draw(); };
  const rooms = list => [...new Set(list.map(roomOf))].sort((a, b) => a.localeCompare(b, 'th', { numeric: true }));
  const enrolled = sid => new Set(db.enrollments.filter(e => e[0] === sid).map(e => e[1]));
  const subjectOptions = cur => db.subjects.map(s => `<option value="${esc(s.id)}" ${s.id === cur ? 'selected' : ''}>${esc(s.code)} · ${esc(s.name)}</option>`).join('');

  // ฟอร์มในหน้าต่าง: คืนค่าจาก name="" ของแต่ละช่อง
  function formModal(title, html, onSave, opts = {}) {
    const m = modal(title, `<form class="form" id="mf">${html}</form>`, {
      wide: opts.wide, foot: '<button class="btn" data-close>ยกเลิก</button><button class="btn primary" form="mf">บันทึก</button>'
    });
    const form = $('#mf', m.el);
    form.onsubmit = e => {
      e.preventDefault();
      const values = {};
      $$('[name]', form).forEach(f => values[f.name] = f.type === 'checkbox' ? f.checked : f.value);
      busy($('button[form=mf]', m.el), async () => {
        if (await onSave(values) === false) return;
        m.close();
        toast('บันทึกแล้ว', 'ok');
        await reload();
      });
    };
    return m;
  }
  const field = (label, name, value = '', attrs = '', full = false) =>
    `<div class="${full ? 'full' : ''}"><label class="f">${label}</label><input name="${name}" value="${esc(value)}" ${attrs}></div>`;

  async function remove(kind, id, text) {
    if (!await ask(text, { ok: 'ลบ', danger: true })) return;
    await busy(null, async () => { await Api.rpc('teacher_delete', { p_kind: kind, p_id: id }); toast('ลบแล้ว', 'ok'); await reload(); });
  }

  /* ---------------- สมุดคะแนน ---------------- */
  function itemForm(item) {
    const i = item || { period: 1, max_score: 10, visible: true };
    formModal(item ? 'แก้รายการคะแนน' : 'เพิ่มรายการคะแนน', `
      ${field('ชื่อรายการ', 'title', i.title, 'required', true)}
      <div><label class="f">ช่วง (คะแนนเต็มของช่วงตายตัว)</label><select name="period">${PERIODS.map((p, k) => {
        const used = db.items.filter(x => x.subject_id === subjectId && x.period === k + 1 && x.id !== i.id).reduce((t, x) => t + Number(x.max_score), 0);
        return `<option value="${k + 1}" ${i.period === k + 1 ? 'selected' : ''}>${p} · เต็ม ${PERIOD_MAX[k]} (ใช้แล้ว ${num(used)})</option>`;
      }).join('')}</select></div>
      ${field('คะแนนเต็ม', 'max_score', i.max_score, 'type="number" step="any" min="0.5" required')}
      ${field('กำหนดส่ง', 'due', i.due || '', 'type="date"')}
      <fieldset class="full checks"><legend class="f">ดึงคะแนนจากแบบทดสอบ (ติ๊กได้หลายชุด)</legend>
                ${db.quizzes.filter(x => x.subject_id === subjectId).map(x => { const link = (i.quizzes || []).find(l => l.id === x.id); return `<div class="qrow"><label class="check"><input type="checkbox" data-quiz="${esc(x.id)}" ${link ? 'checked' : ''}> ${esc(x.title)}</label><label class="qpts"><input type="number" min="1" max="100" step="1" inputmode="numeric" data-qp="${esc(x.id)}" value="${link ? link.points : 5}" aria-label="คะแนนที่ให้"><span>คะแนน</span></label></div>`; }).join('') || '<div class="small dim">วิชานี้ยังไม่มีแบบทดสอบ</div>'}
        <div class="small dim">ติ๊กแล้วใส่ว่าแบบทดสอบชุดนั้นให้กี่คะแนน (จำนวนเต็ม) เช่น ชุดเต็ม 20 ให้ 5 คะแนน = ทำได้ 20/20 ได้ 5, ทำได้ 10/20 ได้ 3 (ปัดเศษ) · คะแนนเต็มของรายการ = ผลรวมคะแนนที่ให้ · ชุดที่ยังไม่ได้ทำนับ 0 · ไม่ติ๊กเลย = ครูกรอกเอง</div></fieldset>
      <div class="full"><label class="f">รายละเอียด</label><textarea name="description" rows="2">${esc(i.description || '')}</textarea></div>
      <label class="check full"><input type="checkbox" name="visible" ${i.visible ? 'checked' : ''}> ให้นักเรียนเห็น</label>
      ${item ? '<div class="full"><button type="button" class="btn red sm" id="del">ลบรายการนี้</button></div>' : ''}`,
      v => {
        const quizzes = $$('[data-quiz]:checked', $('#mf')).map(c => ({ id: c.dataset.quiz, points: Number($('[data-qp="' + c.dataset.quiz + '"]', $('#mf')).value) }));
        if (quizzes.some(q => !Number.isInteger(q.points) || q.points < 1 || q.points > 100)) { toast('คะแนนของแบบทดสอบแต่ละชุดต้องเป็นจำนวนเต็ม 1–100', 'bad'); return false; }
        return Api.rpc('teacher_save_item', { p: { ...v, quizzes, video_id: '', id: i.id || '', subject_id: subjectId, sort: i.sort || 0 } });
      });
    const sync = () => {
      const on = $$('[data-quiz]:checked', $('#mf')), box = $('#mf [name=max_score]');
      $$('[data-qp]', $('#mf')).forEach(p => { p.disabled = !$('[data-quiz="' + p.dataset.qp + '"]', $('#mf')).checked; });
      box.readOnly = on.length > 0;
      if (on.length) box.value = on.reduce((t, c) => t + (Number($('[data-qp="' + c.dataset.quiz + '"]', $('#mf')).value) || 0), 0);
    };
    $('#mf').addEventListener('input', sync); $('#mf').addEventListener('change', sync); sync();
    if (item) $('#del').onclick = () => remove('item', i.id, `ลบ "${i.title}" และคะแนนที่กรอกไว้ทั้งหมดของรายการนี้`);
  }

  function pasteScores(items) {
    const m = modal('วางคะแนนจาก Excel', `<div class="stack">
      <div><label class="f">รายการคะแนน</label><select id="ps-item">${items.map(i => `<option value="${esc(i.id)}">${PERIODS[i.period - 1]} · ${esc(i.title)} (เต็ม ${num(i.max_score)})</option>`).join('')}</select></div>
      <div><label class="f">บรรทัดละคน: รหัสนักเรียน เว้นวรรคหรือแท็บ แล้วตามด้วยคะแนน</label><textarea id="ps-text" rows="10" placeholder="66101  8&#10;66102  9.5"></textarea></div></div>`,
      { foot: '<button class="btn" data-close>ยกเลิก</button><button class="btn primary" id="ps-save">บันทึก</button>' });
    $('#ps-save', m.el).onclick = e => busy(e.target, async () => {
      const item = $('#ps-item', m.el).value, known = enrolled(subjectId), rows = [], bad = [];
      $('#ps-text', m.el).value.split('\n').map(l => l.trim()).filter(Boolean).forEach(line => {
        const [sid, score] = line.split(/[\s,]+/);
        if (known.has(sid) && score !== undefined && !isNaN(score)) rows.push({ item_id: item, sid, score }); else bad.push(line);
      });
      if (bad.length) return toast(`ยังไม่บันทึก มีบรรทัดผิด ${bad.length} บรรทัด เช่น "${bad[0]}" (รหัสไม่อยู่ในวิชา หรือไม่มีคะแนน)`, 'bad');
      await Api.rpc('teacher_set_scores', { p_rows: rows });
      m.close(); toast(`บันทึก ${rows.length} คน`, 'ok'); draw();
    });
  }

  function csv(name, rows) {
    // กันสูตรใน Excel: ค่าที่ขึ้นต้นด้วย = + - @ ถูกนำหน้าด้วย '
    const cell = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function scoresTab(box) {
    if (!subjectId) { box.innerHTML = '<div class="card empty">ยังไม่มีรายวิชา ไปที่แท็บ "รายวิชา" เพื่อเพิ่ม</div>'; return; }
    const book = await Api.rpc('teacher_gradebook', { p_subject: subjectId });
    const ids = enrolled(subjectId);
    const all = db.students.filter(s => ids.has(s.sid));
    if (room && !rooms(all).includes(room)) room = '';
    const list = all.filter(s => !room || roomOf(s) === room);
    const items = db.items.filter(i => i.subject_id === subjectId);
    const quiz = sid => book[sid]?._quiz || null;
    const total = sid => items.reduce((t, i) => t + Number(book[sid]?.[i.id]?.score || 0), 0) + Number(quiz(sid)?.score || 0);
    const planned = p => items.filter(i => i.period === p).reduce((t, i) => t + Number(i.max_score), 0);
    const plan = PERIODS.map((p, k) => `${p} <b>${num(planned(k + 1))}/${PERIOD_MAX[k]}</b>`).join(' · ');
    box.innerHTML = `<div class="stack">
      <div class="row no-print">
        <select id="sub" style="width:auto;max-width:100%">${subjectOptions(subjectId)}</select>
        <select id="room" style="width:auto"><option value="">ทุกห้อง (${all.length} คน)</option>${rooms(all).map(r => `<option ${r === room ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select>
        <button class="btn" id="add">+ รายการคะแนน</button>
        <button class="btn" id="paste" ${items.length ? '' : 'disabled'}>วางจาก Excel</button>
        <button class="btn" id="csv">ส่งออก CSV</button>
        <button class="btn" id="print">พิมพ์</button>
        <button class="btn primary" id="save" disabled>บันทึกคะแนนที่แก้</button>
      </div>
      <div class="small dim no-print">ตัวเลขสีฟ้า = คะแนนอัตโนมัติจากแบบทดสอบ พิมพ์ทับได้ ลบออกจะกลับไปใช้อัตโนมัติ · กดหัวคอลัมน์เพื่อแก้รายการ</div>
      <div class="small no-print">คะแนนที่วางแผนไว้ในแต่ละช่วง (เต็มตายตัว): ${plan} · Quiz Live <b>10</b> (คะแนนเสริม) · แสดงให้นักเรียนเต็ม <b>100</b> รวมได้ถึง 110</div>
      <div class="wrap"><table><thead><tr><th class="num">เลขที่</th><th class="sticky">ชื่อ</th><th>ห้อง</th>
        ${items.map(i => `<th class="num"><button class="btn sm" data-item="${esc(i.id)}">${esc(i.title)}<br><span class="small dim">${PERIODS[i.period - 1]} · ${num(i.max_score)}${i.visible ? '' : ' · ซ่อน'}</span></button></th>`).join('')}
        <th class="num">Quiz Live<br><span class="small dim">เต็ม 10</span></th><th class="num">รวม<br><span class="small dim">เต็ม 100 (+10)</span></th></tr></thead><tbody>
        ${list.map(s => `<tr><td class="num">${esc(s.no ?? '')}</td><td class="sticky">${esc(fullName(s))}<div class="small dim">${esc(s.sid)}</div></td><td>${esc(roomOf(s))}</td>
          ${items.map(i => {
            const c = book[s.sid]?.[i.id] || {};
            const manual = c.manual ? num(c.score) : '';
            const auto = !c.manual && c.score !== null && c.score !== undefined ? num(c.score) : '';
            return `<td class="num"><input class="cell" inputmode="decimal" data-sid="${esc(s.sid)}" data-id="${esc(i.id)}" data-old="${manual}" value="${manual}" placeholder="${auto}" aria-label="${esc(fullName(s) + ' ' + i.title)}"></td>`;
          }).join('')}
          <td class="num" title="${quiz(s.sid) ? `${num(quiz(s.sid).points)} แต้ม จากสูงสุดในห้อง ${num(quiz(s.sid).top)}` : ''}">${quiz(s.sid) ? num(quiz(s.sid).score) : '-'}</td>
          <td class="num"><b>${num(total(s.sid))}</b></td></tr>`).join('') || `<tr><td colspan="${items.length + 5}" class="empty">ยังไม่มีนักเรียนในวิชานี้ เพิ่มที่แท็บ "นักเรียน"</td></tr>`}
        </tbody></table></div></div>`;
    $('#sub').onchange = e => { subjectId = e.target.value; room = ''; draw(); };
    $('#room').onchange = e => { room = e.target.value; draw(); };
    $('#add').onclick = () => itemForm();
    $('#paste').onclick = () => pasteScores(items);
    $('#print').onclick = () => window.print();
    $$('[data-item]').forEach(b => b.onclick = () => itemForm(items.find(i => i.id === b.dataset.item)));
    const changed = () => $$('input.cell').filter(c => c.value.trim() !== c.dataset.old);
    $('table', box).oninput = e => {
      e.target.classList.toggle('changed', e.target.value.trim() !== e.target.dataset.old);
      $('#save').disabled = !changed().length;
    };
    $('#save').onclick = e => busy(e.target, async () => {
      const rows = changed().map(c => ({ item_id: c.dataset.id, sid: c.dataset.sid, score: c.value.trim() === '' ? null : c.value.trim() }));
      if (rows.some(r => r.score !== null && isNaN(r.score))) return toast('คะแนนต้องเป็นตัวเลข', 'bad');
      await Api.rpc('teacher_set_scores', { p_rows: rows });
      toast(`บันทึก ${rows.length} ช่อง`, 'ok'); draw();
    });
    $('#csv').onclick = () => {
      const s = db.subjects.find(x => x.id === subjectId);
      csv(`คะแนน_${s.code}_${(room || 'ทุกห้อง').replace('/', '-')}.csv`, [
        ['ห้อง', 'เลขที่', 'รหัส', 'ชื่อ', ...items.map(i => `${i.title} (${PERIODS[i.period - 1]} ${num(i.max_score)})`), 'Quiz Live (10)', 'รวม (เต็ม 100 +10)'],
        ...list.map(st => [roomOf(st), st.no, st.sid, fullName(st), ...items.map(i => book[st.sid]?.[i.id]?.score ?? ''), quiz(st.sid)?.score ?? '', total(st.sid)])]);
    };
  }

  /* ---------------- นักเรียน ---------------- */
  const ROSTER = ['sid', 'cid', 'no', 'grade', 'room', 'prefix', 'first_name', 'last_name', 'nickname'];
  function parseRoster(text) {
    const rows = [], bad = [];
    text.split('\n').map(l => l.trim()).filter(Boolean).forEach((line, i) => {
      // คัดลอกจาก Excel คั่นด้วยแท็บ หรือพิมพ์คั่นด้วย -
      const linkM = line.match(/https?:\/\/\S+/);
      const link = linkM ? linkM[0].replace(/[),.;]+$/, '') : '';
      const rest = linkM ? line.replace(linkM[0], '').replace(/[-\t\s]+$/, '') : line;
      const p = (rest.includes('\t') ? rest.split('\t') : rest.split('-')).map(x => x.trim());
      if (p.length < 8 || p.length > 9) bad.push(`บรรทัด ${i + 1}: มี ${p.length} ช่อง (ต้องมี 9)`);
      else if (link && !/^https:\/\//i.test(link)) bad.push(`บรรทัด ${i + 1}: ลิงก์รูปต้องขึ้นต้นด้วย https://`);
      else rows.push({ ...Object.fromEntries(ROSTER.map((k, j) => [k, p[j] || ''])), photo: link ? Photo.drive(link) : '' });
    });
    return { rows, bad };
  }

  function studentForm(s) {
    const v = s || { grade: 'ม.6', room: '1', prefix: '' };
    formModal(s ? 'แก้ข้อมูลนักเรียน' : 'เพิ่มนักเรียน', `
      ${field('รหัสนักเรียน 5 หลัก', 'sid', v.sid, `inputmode="numeric" pattern="[0-9]{5}" maxlength="5" required ${s ? 'readonly' : ''}`)}
      ${field(s ? 'เลขบัตรใหม่ (เว้นว่าง = ไม่เปลี่ยน)' : 'เลขบัตรประชาชน 13 หลัก', 'cid', '', `maxlength="13" autocomplete="off" ${s ? '' : 'required'}`)}
      ${field('ชั้น', 'grade', v.grade, 'required')}${field('ห้อง', 'room', v.room, 'required')}
      ${field('เลขที่', 'no', v.no ?? '', 'inputmode="numeric"')}${field('คำนำหน้า', 'prefix', v.prefix)}
      ${field('ชื่อ', 'first_name', v.first_name, 'required')}${field('สกุล', 'last_name', v.last_name)}
      ${field('ชื่อเล่น', 'nickname', v.nickname)}
      <div class="full"><label class="f">เรียนวิชา</label>${db.subjects.map(sub => `<label class="check"><input type="checkbox" name="sub_${esc(sub.id)}" ${s && enrolled(sub.id).has(s.sid) ? 'checked' : ''}> ${esc(sub.code)} · ${esc(sub.name)}</label>`).join('')}</div>`,
      async values => {
        const res = await Api.rpc('teacher_save_students', { p_rows: [values] });
        if (res.errors.length) { toast(res.errors.join('\n'), 'bad'); return false; }
        for (const sub of db.subjects) await Api.rpc('teacher_enroll', { p_subject: sub.id, p_sids: [values.sid], p_on: values['sub_' + sub.id] });
      });
  }

  function studentsTab(box) {
    const inRoom = db.students.filter(s => !room || roomOf(s) === room);
    box.innerHTML = `<div class="stack">
      <div class="card stack"><h3>เพิ่มนักเรียนแบบวางข้อความ</h3>
        <div class="small dim">บรรทัดละคน: รหัส5หลัก-เลขบัตร13หลัก-เลขที่-ชั้น-ห้อง-คำนำหน้า-ชื่อ-สกุล-ชื่อเล่น-ลิงก์รูป (หรือคัดลอกจาก Excel เรียงคอลัมน์ตามนี้)
          · ลิงก์รูปไม่บังคับ (https หรือลิงก์แชร์ Google Drive ที่ตั้งเป็น "ทุกคนที่มีลิงก์") · วางรหัสเดิมซ้ำ = อัปเดตทับ ช่องที่เว้นว่างคงค่าเดิม คะแนนและงานไม่หาย · เลขบัตรถูกเก็บแบบเข้ารหัส ดูย้อนกลับไม่ได้</div>
        <textarea id="roster" rows="4" placeholder="66101-1100100999001-1-ม.6-1-นาย-สมชาย-รักเรียน-ชาย-https://drive.google.com/file/d/…/view"></textarea>
        <div class="row">${db.subjects.map(s => `<label class="check"><input type="checkbox" class="imp" value="${esc(s.id)}" checked> เข้าวิชา ${esc(s.code)}</label>`).join('')}
          <button class="btn primary" id="import">นำเข้า</button><button class="btn" id="one">เพิ่มทีละคน</button></div></div>
      <div class="row">
        <select id="room" style="width:auto"><option value="">ทุกห้อง (${db.students.length} คน)</option>${rooms(db.students).map(r => `<option ${r === room ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select>
        <input id="find" placeholder="ค้นหารหัสหรือชื่อ" style="max-width:260px">
      </div>
      ${db.subjects.length ? `<div class="card row small"><b>ทั้ง ${inRoom.length} คนที่แสดงตามห้อง:</b>
        <select id="bulk-sub" style="width:auto;max-width:100%">${subjectOptions(subjectId)}</select>
        <button class="btn sm" id="bulk-on">เพิ่มเข้าวิชา</button><button class="btn sm" id="bulk-off">เอาออกจากวิชา</button></div>` : ''}
      <div class="wrap"><table><thead><tr><th>ห้อง</th><th class="num">เลขที่</th><th>รหัส</th><th>ชื่อ</th><th>วิชา</th><th></th></tr></thead>
        <tbody id="rows"></tbody></table></div></div>`;
    const sets = db.subjects.map(s => [s, enrolled(s.id)]);
    const drawRows = () => {
      const q = $('#find').value.trim().toLowerCase();
      const list = inRoom.filter(s => !q || `${s.sid} ${fullName(s)} ${s.nickname}`.toLowerCase().includes(q));
      $('#rows').innerHTML = list.slice(0, 300).map(s => `<tr><td>${esc(roomOf(s))}</td><td class="num">${esc(s.no ?? '')}</td><td>${esc(s.sid)}</td>
        <td>${esc(fullName(s))} <span class="dim">${esc(s.nickname)}</span>${s.photo ? ' <span class="badge">รูป</span>' : ''}</td>
        <td>${sets.filter(x => x[1].has(s.sid)).map(x => `<span class="badge">${esc(x[0].code)}</span>`).join(' ')}</td>
        <td><button class="btn sm" data-edit="${esc(s.sid)}">แก้</button> <button class="btn sm red" data-del="${esc(s.sid)}">ลบ</button></td></tr>`).join('')
        || '<tr><td colspan="6" class="empty">ไม่พบนักเรียน</td></tr>';
      if (list.length > 300) $('#rows').innerHTML += `<tr><td colspan="6" class="dim center">แสดง 300 จาก ${list.length} คน ใช้ช่องค้นหาหรือเลือกห้อง</td></tr>`;
    };
    drawRows();
    $('#find').oninput = drawRows;
    $('#room').onchange = e => { room = e.target.value; draw(); };
    $('#one').onclick = () => studentForm();
    $('#rows').onclick = e => {
      const sid = e.target.dataset.edit || e.target.dataset.del;
      if (!sid) return;
      const s = db.students.find(x => x.sid === sid);
      if (e.target.dataset.edit) studentForm(s);
      else remove('student', sid, `ลบ ${fullName(s)} (${sid}) พร้อมคะแนนและผลแบบทดสอบทั้งหมด กู้คืนไม่ได้`);
    };
    $('#import').onclick = e => busy(e.target, async () => {
      const { rows, bad } = parseRoster($('#roster').value);
      if (bad.length) return toast(`ยังไม่นำเข้า\n${bad.slice(0, 3).join(' · ')}`, 'bad');
      if (!rows.length) return toast('ยังไม่ได้วางรายชื่อ', 'bad');
      const res = await Api.rpc('teacher_save_students', { p_rows: rows.map(({ photo, ...r }) => r) });
      const pics = rows.filter(r => r.photo).map(r => ({ sid: r.sid, url: r.photo }));
      if (pics.length) { const pr = await Api.rpc('teacher_save_photos', { p_rows: pics }); res.errors.push(...pr.errors); }
      const sids = rows.map(r => r.sid);
      for (const c of $$('.imp:checked')) await Api.rpc('teacher_enroll', { p_subject: c.value, p_sids: sids, p_on: true });
      toast(`เพิ่มใหม่ ${res.added} · แก้ ${res.updated} · ผิด ${res.errors.length}`, res.errors.length ? 'bad' : 'ok');
      await load(); draw();
      if (res.errors.length) modal('แถวที่ไม่ได้นำเข้า', res.errors.map(esc).join('<br>'));
    });
    const bulk = on => async e => {
      const sub = $('#bulk-sub').value;
      if (!await ask(`${on ? 'เพิ่ม' : 'เอา'}นักเรียน ${inRoom.length} คน (${room || 'ทุกห้อง'}) ${on ? 'เข้า' : 'ออกจาก'}วิชานี้`)) return;
      await busy(e.target, async () => { await Api.rpc('teacher_enroll', { p_subject: sub, p_sids: inRoom.map(s => s.sid), p_on: on }); toast('บันทึกแล้ว', 'ok'); await reload(); });
    };
    if ($('#bulk-on')) { $('#bulk-on').onclick = bulk(true); $('#bulk-off').onclick = bulk(false); }
  }

  /* ---------------- คำร้องจากนักเรียน ---------------- */
  const REQ_FIELDS = [['prefix', 'คำนำหน้า'], ['first_name', 'ชื่อ'], ['last_name', 'สกุล'], ['nickname', 'ชื่อเล่น'], ['grade', 'ชั้น'], ['room', 'ห้อง'], ['no', 'เลขที่']];
  async function requestsTab(box) {
    box.innerHTML = '<div class="card empty">กำลังโหลด…</div>';
    const list = await Api.rpc('teacher_requests');
    reqCount = list.filter(r => r.status === 'pending').length; setReqBadge();
    const card = r => {
      const cur = r.current || {};
      const rows = REQ_FIELDS.filter(([k]) => r.data[k] !== undefined || r.kind === 'new').map(([k, label]) => {
        const nv = r.data[k] ?? '', ov = cur[k] ?? '', diff = r.kind === 'fix' && String(nv) !== String(ov);
        return `<tr><td>${label}</td>${r.kind === 'fix' ? `<td class="dim">${esc(ov) || '-'}</td>` : ''}<td ${diff ? 'style="font-weight:700;color:var(--ok)"' : ''}>${esc(nv) || '-'}</td></tr>`;
      }).join('');
      return `<div class="card stack"><div class="row between"><div><span class="badge ${r.kind === 'new' ? 'warn' : ''}">${r.kind === 'new' ? 'ลงทะเบียนใหม่' : 'ขอแก้ข้อมูล'}</span>
          <b>รหัส ${esc(r.sid)}</b> <span class="small dim">${esc(new Date(r.created_at).toLocaleString('th-TH'))}${r.source === 'student' ? ' · ส่งหลังเข้าสู่ระบบ' : ''}</span></div>
          <span class="badge ${r.status === 'approved' ? 'ok' : r.status === 'rejected' ? 'bad' : 'warn'}">${{ pending: 'รออนุมัติ', approved: 'อนุมัติแล้ว', rejected: 'ไม่อนุมัติ' }[r.status]}</span></div>
        <div class="wrap"><table><thead><tr><th>ข้อมูล</th>${r.kind === 'fix' ? '<th>ในระบบตอนนี้</th>' : ''}<th>${r.kind === 'fix' ? 'ที่ขอแก้เป็น' : 'ที่กรอก'}</th></tr></thead><tbody>${rows}</tbody></table></div>
        ${r.cid ? '<div class="small">มีการกรอกเลขบัตรประชาชนใหม่ (เก็บแบบเข้ารหัส เมื่ออนุมัติจะใช้เป็นรหัสเข้าสู่ระบบ)</div>' : ''}
        ${r.note ? `<div class="small">หมายเหตุ: ${esc(r.note)}</div>` : ''}
        ${r.decision_note ? `<div class="small dim">เหตุผลของครู: ${esc(r.decision_note)}</div>` : ''}
        ${r.status === 'pending' ? `<div class="row"><button class="btn green" data-ok="${esc(r.id)}">อนุมัติ</button><button class="btn red" data-no="${esc(r.id)}">ไม่อนุมัติ</button></div>` : ''}</div>`;
    };
    box.innerHTML = `<div class="stack"><div class="small dim">นักเรียนส่งคำร้องจากหน้าแรกก่อนเข้าสู่ระบบ หรือจากปุ่ม "ขอแก้ไข" ในหน้าของตัวเอง ตรวจสอบกับทะเบียนจริงก่อนอนุมัติ</div>
      ${list.map(card).join('') || '<div class="card empty">ยังไม่มีคำร้อง</div>'}</div>`;
    $$('[data-ok]', box).forEach(b => b.onclick = async () => {
      const r = list.find(x => x.id === b.dataset.ok);
      if (r.kind === 'fix') {
        if (!await ask(`อนุมัติแก้ข้อมูลรหัส ${r.sid}`, { ok: 'อนุมัติ' })) return;
        return busy(b, async () => { await Api.rpc('teacher_decide_request', { p_id: r.id, p_approve: true, p_note: '', p_subjects: [] }); toast('อนุมัติแล้ว', 'ok'); await reload(); });
      }
      const same = db.students.filter(s => s.grade === r.data.grade && s.room === r.data.room).map(s => s.sid);
      const pre = new Set(db.subjects.filter(sub => same.length && same.filter(id => enrolled(sub.id).has(id)).length * 2 >= same.length).map(sub => sub.id));
      const m = modal('อนุมัติลงทะเบียน รหัส ' + r.sid, `<div class="stack"><div>เลือกวิชาที่นักเรียนคนนี้เรียน (เลือกให้ตามเพื่อนห้อง ${esc(r.data.grade)}/${esc(r.data.room)} แล้ว)</div>
        ${db.subjects.map(sub => `<label class="check"><input type="checkbox" data-sub="${esc(sub.id)}" ${pre.has(sub.id) ? 'checked' : ''}> ${esc(sub.code)} · ${esc(sub.name)}</label>`).join('') || '<div class="dim">ยังไม่มีรายวิชา</div>'}</div>`,
        { foot: '<button class="btn" data-close>ยกเลิก</button><button class="btn green" id="do-ok">อนุมัติ</button>' });
      $('#do-ok', m.el).onclick = e => busy(e.target, async () => {
        await Api.rpc('teacher_decide_request', { p_id: r.id, p_approve: true, p_note: '', p_subjects: $$('[data-sub]:checked', m.el).map(c => c.dataset.sub) });
        m.close(); toast('อนุมัติและเพิ่มนักเรียนแล้ว', 'ok'); await reload();
      });
    });
    $$('[data-no]', box).forEach(b => b.onclick = () => {
      const r = list.find(x => x.id === b.dataset.no);
      const m = modal('ไม่อนุมัติคำร้อง รหัส ' + r.sid, '<div class="stack"><label class="f">เหตุผล (นักเรียนจะเห็นเมื่อตรวจรหัส)</label><input id="rj" maxlength="300"></div>',
        { foot: '<button class="btn" data-close>ยกเลิก</button><button class="btn red" id="do-no">ไม่อนุมัติ</button>' });
      $('#do-no', m.el).onclick = e => busy(e.target, async () => {
        await Api.rpc('teacher_decide_request', { p_id: r.id, p_approve: false, p_note: $('#rj', m.el).value, p_subjects: [] });
        m.close(); toast('บันทึกแล้ว', 'ok'); await reload();
      });
    });
  }

  /* ---------------- เอกสารการเรียน (แนบเป็นลิงก์) ---------------- */
  function docForm(d) {
    const v = d || { subject_id: subjectId };
    formModal(d ? 'แก้เอกสาร' : 'เพิ่มเอกสารการเรียน', `
      ${field('ชื่อเอกสาร', 'title', v.title, 'required maxlength="200"', true)}
      ${field('ลิงก์ไฟล์ หรือโฟลเดอร์ Google Drive (https://…)', 'url', v.url, 'required type="url" placeholder="https://drive.google.com/drive/folders/…"', true)}
      <div class="full"><label class="f">รายวิชา</label><select name="subject_id">${subjectOptions(v.subject_id)}</select></div>
      ${field('หมายเหตุ (ไม่บังคับ)', 'note', v.note, 'maxlength="500"', true)}
      <label class="check full"><input type="checkbox" name="visible" ${v.visible === false ? '' : 'checked'}> เปิดให้นักเรียนเห็น</label>
      <div class="full small dim"><b>ใส่ลิงก์โฟลเดอร์ Drive ไว้ครั้งเดียว</b> แล้วลากไฟล์ไปวางในโฟลเดอร์นั้นใน Drive ของคุณได้เลย นักเรียนเปิดลิงก์จะเห็นไฟล์ใหม่ทันที ไม่ต้องมาแก้ที่นี่อีก<br>ต้องตั้งแชร์โฟลเดอร์เป็น "ทุกคนที่มีลิงก์ → ผู้ดู" นักเรียนที่ลงวิชานี้จะเห็นในหน้าคะแนน</div>`,
      values => Api.rpc('teacher_save_doc', { p: { ...values, id: v.id || '' } }));
  }
  function docsTab(box) {
    const docs = (db.documents || []).filter(d => d.subject_id === subjectId);
    box.innerHTML = `<div class="stack"><div class="row">
        <select id="sub" style="width:auto;max-width:100%" aria-label="รายวิชา">${subjectOptions(subjectId)}</select>
        <button class="btn primary" id="adoc" ${subjectId ? '' : 'disabled'}>+ เพิ่มเอกสาร</button></div>
      <div class="grid">${docs.map(d => `<div class="card stack" ${d.visible === false ? 'style="opacity:.7"' : ''}><div class="row between"><h3>${/drive\.google\.com\/drive\/(u\/\d+\/)?folders\//.test(d.url) ? '📁 ' : ''}${esc(d.title)}</h3><span class="badge ${d.visible === false ? 'warn' : 'ok'}">${d.visible === false ? 'ซ่อนอยู่' : 'นักเรียนเห็น'}</span></div>
        <a class="small" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer" style="word-break:break-all">${esc(d.url)}</a>
        ${d.note ? `<div class="small dim">${esc(d.note)}</div>` : ''}
        <div class="row"><button class="btn sm ${d.visible === false ? 'green' : ''}" data-vis="${esc(d.id)}">${d.visible === false ? 'เปิดให้นักเรียนเห็น' : 'ซ่อนจากนักเรียน'}</button><button class="btn sm" data-edit="${esc(d.id)}">แก้</button><button class="btn red sm" data-del="${esc(d.id)}">ลบ</button></div></div>`).join('')
        || '<div class="card empty">ยังไม่มีเอกสารในวิชานี้</div>'}</div></div>`;
    $$('[data-vis]', box).forEach(b => b.onclick = () => busy(b, async () => {
      const d = docs.find(x => x.id === b.dataset.vis);
      await Api.rpc('teacher_save_doc', { p: { id: d.id, subject_id: d.subject_id, title: d.title, url: d.url, note: d.note, sort: d.sort, visible: d.visible === false } });
      await reload();
    }));
    $('#sub', box).onchange = e => { subjectId = e.target.value; draw(); };
    $('#adoc', box).onclick = () => docForm(null);
    $$('[data-edit]', box).forEach(b => b.onclick = () => docForm(docs.find(x => x.id === b.dataset.edit)));
    $$('[data-del]', box).forEach(b => b.onclick = () => remove('doc', b.dataset.del, 'ลบเอกสารนี้ นักเรียนจะไม่เห็นอีก'));
  }

  /* ---------------- รายวิชา ---------------- */
  function subjectForm(s) {
    const v = s || { color: '#4f93d9', show_grade: false, show_rank: false };
    const copyOpt = s || !db.subjects.length ? '' : `<div class="full"><label class="f">คัดลอกโครงสร้างคะแนนจากวิชา</label>
        <select name="copy_from"><option value="">ไม่คัดลอก (วิชาว่าง)</option>${db.subjects.map(x => `<option value="${esc(x.id)}">${esc(x.code)} ${esc(x.name)}</option>`).join('')}</select>
        <div class="small dim">ได้รายการคะแนนและน้ำหนักเหมือนวิชาเดิม ส่วนงาน วิดีโอ แบบทดสอบ และนักเรียน ใส่ใหม่เอง</div></div>`;
    const have = s ? enrolled(s.id) : new Set();
    const roomList = rooms(db.students).map(r => {
      const sids = db.students.filter(x => roomOf(x) === r).map(x => x.sid);
      return { r, sids, was: !!s && sids.length > 0 && sids.every(id => have.has(id)) };
    });
    const roomOpt = roomList.length ? `<div class="full"><label class="f">ใช้กับห้องไหน (ติ๊กห้องที่เรียนวิชานี้)</label>
        <div class="row">${roomList.map((x, i) => `<label class="check"><input type="checkbox" name="rm_${i}" ${x.was ? 'checked' : ''}> ${esc(x.r)} <span class="dim small">(${x.sids.length})</span></label>`).join('')}</div>
        <div class="small dim">เพิ่มห้องทีหลังได้ที่แท็บนักเรียน</div></div>` : '';
    formModal(s ? 'แก้รายวิชา' : 'เพิ่มรายวิชา', `
      ${copyOpt}${field('รหัสวิชา', 'code', v.code, 'required')}${field('หน่วยกิต / คาบ', 'credit', v.credit)}
      ${field('ชื่อวิชา', 'name', v.name, 'required', true)}
      ${field('สีประจำวิชา', 'color', v.color, 'type="color"')}${field('ลำดับการแสดง', 'sort', v.sort ?? 0, 'type="number"')}
      <label class="check full"><input type="checkbox" name="show_grade" ${v.show_grade ? 'checked' : ''}> ประกาศเกรดให้นักเรียนเห็น</label>
      <label class="check full"><input type="checkbox" name="show_rank" ${v.show_rank ? 'checked' : ''}> แสดงอันดับและสถิติห้อง</label>${roomOpt}`,
      async values => {
        const { copy_from, ...rest } = values;
        roomList.forEach((x, i) => delete rest['rm_' + i]);
        const id = copy_from ? await Api.rpc('teacher_copy_subject', { p_from: copy_from, p: rest })
          : await Api.rpc('teacher_save_subject', { p: { ...rest, id: v.id || '' } });
        for (const [i, x] of roomList.entries()) {
          if (values['rm_' + i] !== x.was) await Api.rpc('teacher_enroll', { p_subject: id, p_sids: x.sids, p_on: values['rm_' + i] });
        }
      });
  }
  function subjectsTab(box) {
    box.innerHTML = `<div class="stack"><div><button class="btn primary" id="add">+ รายวิชา</button></div><div class="grid">
      ${db.subjects.map(s => `<div class="card stack" style="border-top:5px solid ${esc(s.color)}">
        <div><span class="badge">${esc(s.code)}</span><h3>${esc(s.name)}</h3><div class="small dim">${esc(s.credit)} · นักเรียน ${enrolled(s.id).size} คน</div></div>
        <div class="row"><span class="badge ${s.show_grade ? 'ok' : ''}">เกรด: ${s.show_grade ? 'ประกาศแล้ว' : 'ยังไม่ประกาศ'}</span><span class="badge">อันดับ: ${s.show_rank ? 'แสดง' : 'ซ่อน'}</span></div>
        <div class="row"><button class="btn sm" data-edit="${esc(s.id)}">แก้</button><button class="btn sm red" data-del="${esc(s.id)}">ลบ</button></div></div>`).join('')}
      </div></div>`;
    $('#add').onclick = () => subjectForm();
    $$('[data-edit]', box).forEach(b => b.onclick = () => subjectForm(db.subjects.find(s => s.id === b.dataset.edit)));
    $$('[data-del]', box).forEach(b => b.onclick = () => {
      const s = db.subjects.find(x => x.id === b.dataset.del);
      remove('subject', s.id, `ลบวิชา ${s.code} พร้อมรายการคะแนน คะแนน แบบทดสอบ และผลสอบทั้งหมดของวิชา กู้คืนไม่ได้`);
    });
  }

  /* ---------------- ข่าว / ปฏิทิน ---------------- */
  function postForm(p) {
    const v = p || { kind: 'news' };
    formModal(p ? 'แก้ประกาศ' : 'ประกาศใหม่', `
      <div><label class="f">ชนิด</label><select name="kind"><option value="news">ข่าว / ประกาศ</option><option value="event" ${v.kind === 'event' ? 'selected' : ''}>กิจกรรมในปฏิทิน</option></select></div>
      <div><label class="f">ให้ใครเห็น</label><select name="subject_id"><option value="">ทุกคน (รวมหน้าแรก)</option>${subjectOptions(v.subject_id)}</select></div>
      ${field('หัวข้อ', 'title', v.title, 'required', true)}
      <div class="full"><label class="f">รายละเอียด</label><textarea name="body" rows="4">${esc(v.body || '')}</textarea></div>
      ${field('วันที่ (สำหรับปฏิทิน)', 'event_date', v.event_date || '', 'type="date"')}
      ${field('ลิงก์ (https://…)', 'link', v.link, 'type="url"')}`,
      values => {
        if (values.kind === 'event' && !values.event_date) { toast('กิจกรรมต้องมีวันที่', 'bad'); return false; }
        return Api.rpc('teacher_save_post', { p: { ...values, id: v.id || '' } });
      });
  }
  function postsTab(box) {
    box.innerHTML = `<div class="stack"><div><button class="btn primary" id="add">+ ประกาศ / กิจกรรม</button></div>
      <div class="list">${db.posts.map(p => {
        const s = db.subjects.find(x => x.id === p.subject_id);
        return `<div class="card row between"><div class="grow"><span class="badge">${p.kind === 'news' ? 'ข่าว' : 'ปฏิทิน ' + esc(thDate(p.event_date))}</span>
          <span class="badge">${s ? esc(s.code) : 'ทุกคน'}</span><h4>${esc(p.title)}</h4><div class="small dim" style="white-space:pre-line">${esc(p.body)}</div></div>
          <div class="row"><button class="btn sm" data-edit="${esc(p.id)}">แก้</button><button class="btn sm red" data-del="${esc(p.id)}">ลบ</button></div></div>`;
      }).join('') || '<div class="card empty">ยังไม่มีประกาศ</div>'}</div></div>`;
    $('#add').onclick = () => postForm();
    $$('[data-edit]', box).forEach(b => b.onclick = () => postForm(db.posts.find(p => p.id === b.dataset.edit)));
    $$('[data-del]', box).forEach(b => b.onclick = () => remove('post', b.dataset.del, 'ลบประกาศนี้'));
  }

  function settingsTab(box) {
    const s = db.settings;
    box.innerHTML = `<form class="card form" id="set" style="max-width:640px">
      ${field('ชื่อเว็บ', 'site', s.site, 'required', true)}${field('ชื่อครูผู้สอน', 'teacher', s.teacher)}${field('LINE', 'line', s.line)}
      ${field('ภาคเรียน', 'term', s.term, 'maxlength="20" placeholder="เช่น 2"')}${field('ปีการศึกษา', 'year', s.year, 'maxlength="20" placeholder="เช่น 2569"')}
      ${field('คำคมหน้าแรก', 'quote', s.quote, '', true)}<div class="full"><button class="btn primary">บันทึก</button></div></form>`;
    $('#set').onsubmit = e => {
      e.preventDefault();
      busy($('#set button'), async () => {
        await Api.rpc('teacher_save_settings', { p: Object.fromEntries($$('#set [name]').map(f => [f.name, f.value.trim()])) });
        toast('บันทึกแล้ว', 'ok'); await reload();
      });
    };
  }

  function draw() {
    if (App.cleanup) { App.cleanup(); App.cleanup = null; }   // หยุดตัวจับเวลาของแท็บก่อนหน้า
    const box = $('#tbody');
    if (!box) return;
    $$('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    const views = { scores: scoresTab, quizzes: el => Editor.tab(el, ctx), videos: el => VideoTeacher.tab(el, ctx), live: el => LiveTeacher.tab(el, ctx), attend: el => LiveTeacher.attendanceTab(el, ctx), students: studentsTab, requests: requestsTab, docs: docsTab, subjects: subjectsTab, posts: postsTab, settings: settingsTab };
    Promise.resolve(views[tab](box)).catch(e => toast(e.message, 'bad'));
  }

  const ctx = {
    get db() { return db; }, get subjectId() { return subjectId; }, set subjectId(v) { subjectId = v; },
    subjectOptions, enrolled, formModal, field, remove, reload, redraw: () => draw(), csv
  };

  function loginView() {
    header('');
    $('#app').innerHTML = `<form class="card stack" id="tl" style="max-width:420px;margin:60px auto">
      <h2 class="center">ครูผู้สอน</h2>
      <div><label class="f">อีเมล</label><input id="em" type="email" autocomplete="username" required></div>
      <div><label class="f">รหัสผ่าน</label><input id="pw" type="password" autocomplete="current-password" required></div>
      <button class="btn primary">เข้าสู่ระบบ</button>
      ${Api.live ? '' : '<div class="small center" style="color:var(--warn);font-weight:600">โหมดทดลองในเครื่อง ใส่อะไรก็ได้</div>'}
      <a href="#/" class="small dim center">กลับหน้าแรก</a></form>`;
    $('#tl').onsubmit = e => {
      e.preventDefault();
      busy($('#tl button'), async () => { await Api.teacherSignIn($('#em').value, $('#pw').value); App.render(); });
    };
  }

  async function render() {
    if (!await Api.hasTeacherSession()) return loginView();
    try { await load(); }
    catch (e) {
      if (e.code !== '42501') throw e;
      await Api.teacherSignOut();
      toast('บัญชีนี้ไม่ได้รับสิทธิ์ครู', 'bad');
      return loginView();
    }
    header(db.settings.site, 'ฝั่งครูผู้สอน', '', '', `<button class="round" id="out" aria-label="ออกจากระบบ" title="ออกจากระบบ">${ICON.logout}</button>`);
    $('#out').onclick = async () => { await Api.teacherSignOut(); db = null; App.go(''); };
    $('#app').innerHTML = `<div class="stack"><div class="tabs all no-print">${TABS.map(t => `<button class="tab" data-tab="${t[0]}">${t[1]}</button>`).join('')}</div><div id="tbody"></div></div>`;
    $$('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); });
    setReqBadge();
    draw();
  }

  return { render, parseRoster };
})();
