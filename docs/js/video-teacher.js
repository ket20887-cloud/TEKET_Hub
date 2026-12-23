// วิดีโอควิซฝั่งครู: บทเรียน คำถาม (ปกติ / นาทีทอง) และผลนักเรียน
const VideoTeacher = (() => {
  let view = 'list', lessonId = '', roomFilter = '', turn = 0, previewAt = 0;

  const LETTERS = 'กขคง';
  const TYPE = { mc: 'เลือกตอบ', tf: 'ถูก / ผิด', short: 'ตอบสั้น' };
  const STATE = { draft: ['', 'ฉบับร่าง'], open: ['ok', 'เปิดอยู่'], closed: ['warn', 'ปิดรับ'] };
  const mmss = sec => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  // "1:15" หรือ "75" -> วินาที, รูปแบบอื่น = null
  const toSec = text => {
    const m = String(text).trim().match(/^(?:(\d{1,3}):)?(\d{1,5})$/);
    if (!m || (m[1] !== undefined && Number(m[2]) > 59)) return null;
    return Number(m[1] || 0) * 60 + Number(m[2]);
  };
  const localInput = iso => {
    if (!iso) return '';
    const d = new Date(iso);
    return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  // ลิงก์ "demo…" เป็นวิดีโอจำลอง ใช้ได้เฉพาะโหมดทดสอบในเครื่อง
  const isFake = id => !Api.live && /^demo[A-Za-z0-9_-]{2,16}$/.test(id);

  // ใส่เครื่องเล่นตัวอย่างลงกล่อง คืนตัวเครื่องเล่น และทำลายเองเมื่อกล่องถูกถอดออกจากหน้า
  const PENDING = 'PENDING_ID';   // ยังไม่ได้ใส่ลิงก์ (สร้างจากรายการหลายคลิป)
  async function preview(el, youtubeId) {
    if (youtubeId === PENDING) return null;
    const m = await import('./video/preview.js');
    if (!el.isConnected) return null;
    const p = isFake(youtubeId) ? m.createFakePreview(el, { duration: 40 }) : m.createPreview(el, youtubeId);
    const watch = setInterval(() => { if (!el.isConnected) { clearInterval(watch); p.destroy(); } }, 1000);
    return p;
  }

  async function tab(box, ctx) {
    const mine = ++turn;
    App.cleanup = () => { turn++; };
    if (view !== 'list' && !ctx.db.videos.some(v => v.id === lessonId)) view = 'list';
    if (view === 'list') return list(box, ctx);
    if (!box.children.length) box.innerHTML = '<div class="card empty">กำลังโหลด…</div>';
    const data = await Api.rpc('teacher_video_lesson', { p_lesson: lessonId });
    if (mine !== turn || !box.isConnected) return;
    if (view === 'editor') editor(box, ctx, data);
    else results(box, ctx, data);
  }

  function go(ctx, next, id = lessonId) {
    if (id !== lessonId) { previewAt = 0; roomFilter = ''; }
    view = next; lessonId = id;
    ctx.redraw();
  }

  /* ---------------- รายการบทเรียน ---------------- */
  function list(box, ctx) {
    const lessons = ctx.db.videos.filter(v => v.subject_id === ctx.subjectId);
    const linked = id => (ctx.db.items || []).find(i => i.video_id === id);
    box.innerHTML = `<div class="stack vq">
      <div class="row no-print">
        <select id="vt-sub" style="width:auto;max-width:100%" aria-label="รายวิชา">${ctx.subjectOptions(ctx.subjectId)}</select>
        <button class="btn primary" id="vt-add" ${ctx.subjectId ? '' : 'disabled'}>+ บทเรียนวิดีโอ</button>
        <button class="btn" id="vt-bulk" ${ctx.subjectId ? '' : 'disabled'}>+ เพิ่มหลายคลิปพร้อมกัน</button>
      </div>
      <div class="grid">${lessons.map(l => `<div class="card stack" data-lesson="${esc(l.id)}">
        <div class="row between"><h3 class="grow">${esc(l.title)}</h3><span class="badge ${STATE[l.state][0]}">${STATE[l.state][1]}</span>${l.youtube_id === PENDING ? ' <span class="badge warn">ยังไม่ใส่ลิงก์</span>' : ''}</div>
        <div class="small dim">${mmss(l.duration)} นาที · ${num(l.questions)} คำถาม · ${num(l.points)} คะแนน · เริ่มเรียน ${num(l.started)} คน · ครบ ${num(l.done)} คน${
          l.closes_at && l.state === 'open' ? ` · ปิดรับ ${esc(new Date(l.closes_at).toLocaleString('th-TH'))}` : ''}</div>
        <div class="small ${linked(l.id) ? 'ok' : 'dim'}">${linked(l.id) ? `เข้าสมุดคะแนน: ${esc(linked(l.id).title)}` : 'ยังไม่เข้าสมุดคะแนน (เพิ่มได้ที่แท็บสมุดคะแนน → ดึงคะแนนจาก)'}</div>
        <div class="row">
          <button class="btn primary sm" data-act="editor">คำถาม</button>
          <button class="btn sm" data-act="results">ผลนักเรียน</button>
          <button class="btn sm ${l.state === 'open' ? '' : 'green'}" data-act="toggle">${l.state === 'open' ? 'ปิดรับ' : 'เปิดให้นักเรียน'}</button>
          <button class="btn sm" data-act="edit">แก้</button>
          <button class="btn red sm" data-act="delete">ลบ</button>
        </div></div>`).join('') || '<div class="card empty">ยังไม่มีบทเรียนวิดีโอในวิชานี้</div>'}</div></div>`;
    $('#vt-sub', box).onchange = e => { ctx.subjectId = e.target.value; ctx.redraw(); };
    $('#vt-add', box).onclick = () => lessonForm(ctx, null);
    $('#vt-bulk', box).onclick = () => bulkForm(ctx);
    $$('[data-lesson]', box).forEach(card => {
      const l = lessons.find(x => x.id === card.dataset.lesson);
      $$('[data-act]', card).forEach(b => b.onclick = () => ({
        editor: () => go(ctx, 'editor', l.id),
        results: () => go(ctx, 'results', l.id),
        toggle: () => toggle(ctx, l, b),
        edit: () => lessonForm(ctx, l),
        delete: async () => {
          if (!await ask(`ลบบทเรียน "${l.title}" พร้อมคำถามและผลของนักเรียนทั้งหมด`, { ok: 'ลบ', danger: true })) return;
          await busy(b, async () => { await Api.rpc('teacher_video_delete', { p_kind: 'lesson', p_id: l.id }); toast('ลบแล้ว', 'ok'); await ctx.reload(); });
        }
      }[b.dataset.act]()));
    });
  }

  async function toggle(ctx, l, button) {
    const open = l.state !== 'open';
    if (open && !l.questions && !await ask('บทเรียนนี้ยังไม่มีคำถาม จะเปิดให้นักเรียนเลยหรือไม่', { ok: 'เปิด' })) return;
    if (!open && !await ask(`ปิดรับ "${l.title}" · คนที่เริ่มดูแล้วยังส่งต่อได้อีก 3 ชั่วโมง`, { ok: 'ปิดรับ' })) return;
    await busy(button, async () => {
      await Api.rpc('teacher_video_status', { p_lesson: l.id, p_status: open ? 'open' : 'closed' });
      toast(open ? 'เปิดแล้ว' : 'ปิดรับแล้ว', 'ok');
      await ctx.reload();
    });
  }

  function lessonForm(ctx, lesson) {
    const l = lesson || { subject_id: ctx.subjectId };
    const link = !l.youtube_id || l.youtube_id === PENDING ? '' : /^demo/.test(l.youtube_id) ? l.youtube_id : `https://youtu.be/${l.youtube_id}`;
    let videoId = l.youtube_id === PENDING ? '' : (l.youtube_id || '');
    let readSeconds = 0;   // ความยาวที่เครื่องเล่นอ่านได้จริง
    const m = ctx.formModal(lesson ? 'แก้บทเรียนวิดีโอ' : 'บทเรียนวิดีโอใหม่', `
      ${ctx.field('ลิงก์ YouTube', 'link', link, 'required autocomplete="off" placeholder="https://youtu.be/…"', true)}
      <div class="full"><div class="vt-video" id="vt-prev" hidden></div><div class="small dim" id="vt-note" role="status"></div></div>
      ${ctx.field('ชื่อบทเรียน', 'title', l.title, 'required maxlength="200"', true)}
      <div><label class="f">รายวิชา</label><select name="subject_id">${ctx.subjectOptions(l.subject_id)}</select></div>
      ${ctx.field('ความยาวคลิป (นาที:วินาที)', 'duration', l.duration ? mmss(l.duration) : '', 'required inputmode="numeric" placeholder="เช่น 12:30"')}
      ${ctx.field('ปิดรับ (เว้นว่าง = ไม่กำหนด)', 'closes_at', localInput(l.closes_at), 'type="datetime-local"', true)}
      ${lesson ? '' : '<div class="full small dim">บันทึกแล้วจะเป็นฉบับร่าง ใส่คำถามให้เสร็จแล้วจึงกดเปิดให้นักเรียน</div>'}`,
      async v => {
        if (!videoId) return toast('ลิงก์วิดีโอไม่ถูกต้อง', 'bad'), false;
        const duration = toSec(v.duration);
        if (duration === null) return toast('ความยาวคลิปใช้รูปแบบ นาที:วินาที', 'bad'), false;
        // ถ้าต่างจากคลิปจริง หน้านักเรียนจะมองว่าเป็นโฆษณาและไม่นับเวลาเลย
        if (readSeconds && Math.abs(duration - readSeconds) > 2) return toast(`ความยาวไม่ตรงกับคลิปจริง (${mmss(readSeconds)})`, 'bad'), false;
        const id = await Api.rpc('teacher_video_save_lesson', { p: {
          id: lesson?.id || '', subject_id: v.subject_id, title: v.title, youtube_id: videoId, duration,
          closes_at: v.closes_at ? new Date(v.closes_at).toISOString() : '' } });
        ctx.subjectId = v.subject_id;
        if (!lesson) { view = 'editor'; lessonId = id; previewAt = 0; }
      }, { wide: true });

    const input = $('[name=link]', m.el), box = $('#vt-prev', m.el), note = $('#vt-note', m.el);
    let current = null, seq = 0;
    async function read() {
      const mine = ++seq;
      const text = input.value.trim();
      const { parseYoutubeId } = await import('./video/guard.js');
      if (mine !== seq) return;
      const id = isFake(text) ? text : parseYoutubeId(text) || '';
      if (current) { current.destroy(); current = null; }
      box.hidden = !id;
      videoId = id;
      readSeconds = 0;
      note.textContent = !text || id ? '' : 'ใช้ลิงก์ youtube.com หรือ youtu.be';
      if (!id) return;
      note.textContent = 'กำลังอ่านความยาวคลิป…';
      const p = await preview(box, id);
      if (mine !== seq || !p) return p?.destroy();
      current = p;
      try {
        const seconds = Math.floor(await p.duration);
        if (mine !== seq) return;
        readSeconds = seconds;
        note.textContent = seconds ? `ความยาวคลิป ${mmss(seconds)} นาที` : 'อ่านความยาวไม่ได้ กรอกเอง';
        if (seconds) $('[name=duration]', m.el).value = mmss(seconds);
      } catch {
        if (mine === seq) note.textContent = 'คลิปนี้เล่นในเว็บอื่นไม่ได้ (ตั้งเป็นส่วนตัว ห้ามฝัง หรือถูกลบ)';
      }
    }
    input.onchange = read;
    if (link) read();
  }

  /* ---------------- คำถาม ---------------- */
  const answerText = q => q.type === 'mc' ? q.options[q.accepted] : q.type === 'tf' ? (q.accepted ? 'ถูก' : 'ผิด') : q.accepted.join(' / ');
  const whenText = q => q.kind === 'golden' ? `นาทีทอง ${mmss(q.golden_from)}–${mmss(q.golden_to)} · ตอบใน ${q.golden_secs} วิ` : `นาที ${mmss(q.at_second)}`;

  function head(l, extra = '') {
    return `<div class="row no-print vt-head"><button class="btn sm" id="vt-back">‹ บทเรียนทั้งหมด</button>
      <h3 class="grow">${esc(l.title)}</h3><span class="badge ${STATE[l.state][0]}">${STATE[l.state][1]}</span>${extra}</div>`;
  }

  function editor(box, ctx, data) {
    const l = data.lesson;
    box.innerHTML = `<div class="stack vq">${head(l, '<button class="btn sm" id="vt-res">ผลนักเรียน</button>')}
      <div class="card stack"><div class="vt-video" id="vt-prev"></div>
        <div class="row"><button class="btn primary sm" id="vt-q">+ คำถาม ณ เวลานี้</button>
          <button class="btn sm" id="vt-g">+ คำถามนาทีทอง</button>
          <span class="small dim">ความยาว ${mmss(l.duration)} · รวม ${num(data.points)} คะแนน</span></div></div>
      ${data.questions.map((q, i) => `<div class="card vt-q ${q.kind === 'golden' ? 'vt-gold' : ''}" data-q="${esc(q.id)}">
        <div class="grow">
          <div class="small dim">${esc(whenText(q))} · ${TYPE[q.type]} · ${num(q.points)} คะแนน${q.wrong_percent !== null ? ` · ตอบผิดครั้งแรก ${num(q.wrong_percent)}%` : ''}</div>
          <div style="white-space:pre-line">${esc(q.text)}</div>
          <div class="small ok">เฉลย: ${esc(answerText(q))}</div>
          ${q.explanation ? `<div class="small dim">${esc(q.explanation)}</div>` : ''}
        </div>
        <button class="btn sm" data-edit>แก้</button><button class="btn red sm" data-del>ลบ</button></div>`).join('')
        || '<div class="card empty">ยังไม่มีคำถาม เลื่อนวิดีโอไปยังจุดที่ต้องการแล้วกด "+ คำถาม ณ เวลานี้"</div>'}</div>`;

    $('#vt-back', box).onclick = () => go(ctx, 'list');
    $('#vt-res', box).onclick = () => go(ctx, 'results');
    let player = null;
    preview($('#vt-prev', box), l.youtube_id).then(async p => {
      player = p;
      if (!p || !previewAt) return;
      await p.duration;
      p.seek(previewAt);
      p.pause();
    }).catch(() => {});
    App.cleanup = () => { turn++; previewAt = player ? Math.floor(player.time()) : previewAt; player?.destroy(); player = null; };

    const now = () => Math.floor(player?.time() || 0);
    $('#vt-q', box).onclick = () => { player?.pause(); questionForm(ctx, l, null, 'normal', now()); };
    $('#vt-g', box).onclick = () => { player?.pause(); questionForm(ctx, l, null, 'golden', now()); };
    $$('[data-q]', box).forEach(row => {
      const q = data.questions.find(x => x.id === row.dataset.q);
      $('[data-edit]', row).onclick = () => { player?.pause(); questionForm(ctx, l, q, q.kind, q.at_second); };
      $('[data-del]', row).onclick = async () => {
        if (!await ask(`ลบคำถาม "${q.text}" พร้อมคำตอบของนักเรียนข้อนี้`, { ok: 'ลบ', danger: true })) return;
        await busy($('[data-del]', row), async () => { await Api.rpc('teacher_video_delete', { p_kind: 'question', p_id: q.id }); toast('ลบแล้ว', 'ok'); await ctx.reload(); });
      };
    });
  }

  function questionForm(ctx, lesson, q, kind, at) {
    const gold = kind === 'golden';
    const v = q || { type: 'mc', options: [], accepted: null, points: 1, at_second: at };
    const opt = (value, label, cur) => `<option value="${value}" ${String(cur) === String(value) ? 'selected' : ''}>${label}</option>`;
    const from = q?.golden_from ?? at;
    const to = q?.golden_to ?? Math.min(Math.max(0, lesson.duration - 5), at + 60);
    const m = ctx.formModal(`${q ? 'แก้' : 'เพิ่ม'}${gold ? 'คำถามนาทีทอง' : 'คำถาม'}`, `
      ${gold ? `<div class="full small dim">สุ่มเวลาเด้งให้นักเรียนแต่ละคนภายในช่วงนี้ ตอบได้ครั้งเดียว ไม่เฉลย</div>
        ${ctx.field('เริ่มช่วง (นาที:วินาที)', 'golden_from', mmss(from), 'required')}
        ${ctx.field('จบช่วง (นาที:วินาที)', 'golden_to', mmss(to), 'required')}
        ${ctx.field('เวลาตอบ (วินาที 5–120)', 'golden_secs', q?.golden_secs ?? 20, 'type="number" min="5" max="120" required')}`
        : ctx.field('เด้งที่เวลา (นาที:วินาที)', 'at_second', mmss(v.at_second), 'required')}
      <div><label class="f">ชนิด</label><select name="type">${Object.entries(TYPE).map(([k, t]) => opt(k, t, v.type)).join('')}</select></div>
      ${ctx.field('คะแนน', 'points', v.points, 'type="number" min="1" max="100" required')}
      <div class="full"><label class="f">คำถาม</label><textarea name="text" rows="3" maxlength="1000" required>${esc(v.text || '')}</textarea></div>
      <div class="full stack" data-for="mc">${[0, 1, 2, 3, 4, 5].filter(i => i < Math.max(4, v.options?.length || 0)).map(i =>
        `<input name="opt${i}" value="${esc(v.type === 'mc' ? v.options[i] ?? '' : '')}" placeholder="ตัวเลือก ${LETTERS[i] || i + 1}" aria-label="ตัวเลือก ${i + 1}" maxlength="300">`).join('')}
        <div><label class="f">ข้อที่ถูก</label><select name="correct"><option value="">เลือกข้อที่ถูก</option>${[0, 1, 2, 3].map(i => opt(i, LETTERS[i], v.type === 'mc' ? v.accepted : '')).join('')}</select></div></div>
      <div class="full" data-for="tf"><label class="f">เฉลย</label><select name="tf">${opt('', 'เลือกเฉลย', v.type === 'tf' ? v.accepted : '')}${opt('true', 'ถูก', v.type === 'tf' ? v.accepted : '')}${opt('false', 'ผิด', v.type === 'tf' ? v.accepted : '')}</select></div>
      <div class="full" data-for="short"><label class="f">คำตอบที่ยอมรับ (บรรทัดละ 1 แบบ ไม่สนตัวพิมพ์ใหญ่เล็ก)</label><textarea name="accepted" rows="3">${esc(v.type === 'short' ? v.accepted.join('\n') : '')}</textarea></div>
      ${gold ? '' : `<div class="full"><label class="f">คำอธิบายหลังตอบ (ไม่บังคับ)</label><textarea name="explanation" rows="2" maxlength="1000">${esc(v.explanation || '')}</textarea></div>`}`,
      async f => {
        const p = { id: q?.id || '', lesson_id: lesson.id, kind, type: f.type, text: f.text, points: Number(f.points), explanation: f.explanation || '' };
        if (gold) {
          p.golden_from = toSec(f.golden_from); p.golden_to = toSec(f.golden_to); p.golden_secs = Number(f.golden_secs);
          if (p.golden_from === null || p.golden_to === null) return toast('เวลาใช้รูปแบบ นาที:วินาที', 'bad'), false;
        } else {
          p.at_second = toSec(f.at_second);
          if (p.at_second === null) return toast('เวลาใช้รูปแบบ นาที:วินาที', 'bad'), false;
        }
        if (f.type === 'mc') {
          const filled = Object.keys(f).filter(k => /^opt\d$/.test(k)).map(k => ({ i: Number(k.slice(3)), text: f[k].trim() })).filter(o => o.text);
          p.options = filled.map(o => o.text);
          p.accepted = f.correct === '' ? null : filled.findIndex(o => o.i === Number(f.correct));
          if (p.accepted === null || p.accepted < 0) return toast('เลือกข้อที่ถูก (ต้องเป็นตัวเลือกที่พิมพ์ไว้)', 'bad'), false;
        } else if (f.type === 'tf') {
          if (!f.tf) return toast('เลือกเฉลย', 'bad'), false;
          p.accepted = f.tf === 'true';
        } else {
          p.accepted = f.accepted.split('\n').map(s => s.trim()).filter(Boolean);
        }
        await Api.rpc('teacher_video_save_question', { p });
      }, { wide: true });

    const type = $('[name=type]', m.el);
    const sync = () => $$('[data-for]', m.el).forEach(el => { el.hidden = el.dataset.for !== type.value; });
    type.onchange = sync;
    sync();
  }

  /* ---------------- ผลนักเรียน ---------------- */
  function results(box, ctx, data) {
    const l = data.lesson, max = Number(data.points);
    const rooms = [...new Set(data.students.map(roomOf))];
    if (!rooms.includes(roomFilter)) roomFilter = '';
    const rows = data.students.filter(s => !roomFilter || roomOf(s) === roomFilter);
    const pct = s => s.earned === null || !max ? null : Math.round((100 * Number(s.earned)) / max);
    const status = s => !s.started ? 'ยังไม่เริ่ม' : s.done ? 'ครบ' : 'กำลังเรียน';
    const hasGold = data.questions.some(q => q.kind === 'golden');
    const shortQs = data.questions.filter(q => q.type === 'short' && q.kind === 'normal');

    box.innerHTML = `<div class="stack vq">${head(l, '<button class="btn sm" id="vt-ed">คำถาม</button>')}
      <div class="row no-print">
        <select id="vt-room" style="width:auto" aria-label="ห้อง"><option value="">ทุกห้อง (${data.students.length} คน)</option>${rooms.map(r => `<option ${r === roomFilter ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select>
        <button class="btn" id="vt-csv" ${rows.length ? '' : 'disabled'}>ส่งออก CSV</button>
        <button class="btn" id="vt-reload">โหลดใหม่</button>
        <span class="small dim">เริ่ม ${rows.filter(s => s.started).length} · ครบ ${rows.filter(s => s.done).length} จาก ${rows.length} คน · เต็ม ${num(max)}</span>
      </div>
      <div class="wrap"><table><thead><tr><th>ห้อง</th><th class="num">เลขที่</th><th>ชื่อ</th><th class="num">ดูแล้ว</th><th>สถานะ</th><th class="num">คะแนน</th><th class="num">%</th>
        ${hasGold ? '<th class="num">นาทีทอง ถูก/ผิด/พลาด</th>' : ''}<th></th></tr></thead><tbody>
        ${rows.map(s => `<tr data-sid="${esc(s.sid)}"><td>${esc(roomOf(s))}</td><td class="num">${esc(s.no ?? '-')}</td><td>${esc(fullName(s))}</td>
          <td class="num">${num(s.watched)}%</td><td><span class="badge ${s.done ? 'ok' : s.started ? 'warn' : ''}">${status(s)}</span></td>
          <td class="num"><b>${num(s.earned)}</b></td><td class="num">${pct(s) === null ? '-' : pct(s)}</td>
          ${hasGold ? `<td class="num">${num(s.golden_right)}/${num(s.golden_wrong)}/${num(s.golden_missed)}</td>` : ''}
          <td>${s.short.length ? '<button class="btn sm" data-short>ตอบสั้น</button> ' : ''}${s.started ? '<button class="btn red sm" data-reset>รีเซ็ต</button>' : ''}</td></tr>`).join('')
          || `<tr><td colspan="${hasGold ? 9 : 8}" class="center dim">ยังไม่มีนักเรียนในวิชานี้</td></tr>`}
      </tbody></table></div></div>`;

    $('#vt-back', box).onclick = () => go(ctx, 'list');
    $('#vt-ed', box).onclick = () => go(ctx, 'editor');
    $('#vt-reload', box).onclick = () => ctx.redraw();
    $('#vt-room', box).onchange = e => { roomFilter = e.target.value; results(box, ctx, data); };
    $('#vt-csv', box).onclick = () => ctx.csv(`video-${l.title.replace(/[\\/:*?"<>|]/g, '-')}.csv`, [
      ['ห้อง', 'เลขที่', 'รหัส', 'ชื่อ', 'ดูแล้ว (%)', 'สถานะ', 'คะแนน', 'เต็ม', 'ร้อยละ', 'นาทีทองถูก', 'นาทีทองผิด', 'นาทีทองพลาด'],
      ...rows.map(s => [roomOf(s), s.no ?? '', s.sid, fullName(s), s.watched, status(s), s.earned ?? '', max, pct(s) ?? '', s.golden_right, s.golden_wrong, s.golden_missed])]);

    $$('[data-sid]', box).forEach(tr => {
      const s = rows.find(x => x.sid === tr.dataset.sid);
      const reset = $('[data-reset]', tr), short = $('[data-short]', tr);
      if (reset) reset.onclick = async () => {
        if (!await ask(`ล้างผลของ ${fullName(s)} ให้เริ่มบทเรียนนี้ใหม่ (คำตอบและคะแนนจะหาย)`, { ok: 'รีเซ็ต', danger: true })) return;
        await busy(reset, async () => { await Api.rpc('teacher_video_reset', { p_lesson: l.id, p_sid: s.sid }); toast('ล้างแล้ว', 'ok'); await ctx.reload(); });
      };
      if (short) short.onclick = () => shortDialog(ctx, s, shortQs);
    });
  }

  function shortDialog(ctx, s, questions) {
    const rows = questions.map(q => ({ q, tries: s.short.filter(a => a.q === q.id) })).filter(x => x.tries.length);
    const m = modal(`คำตอบสั้น · ${fullName(s)}`, `<div class="list">${rows.map(({ q, tries }) => {
      const last = tries[tries.length - 1];
      return `<div class="item" data-short-q="${esc(q.id)}">
        <div><b>${esc(q.text)}</b></div><div class="small dim">เฉลย: ${esc(answerText(q))}</div>
        ${tries.map(a => `<div class="small">ครั้งที่ ${num(a.attempt)}: <b class="${a.correct ? 'ok' : 'bad'}">${esc(a.answer)}</b>${a.override ? ' (ครูแก้ผล)' : ''}</div>`).join('')}
        <div class="row" style="margin-top:8px"><button class="btn sm ${last.correct ? 'red' : 'green'}" data-set="${last.correct ? '0' : '1'}">${last.correct ? 'แก้เป็นผิด' : 'แก้เป็นถูก (ได้เต็ม)'}</button></div></div>`;
    }).join('')}</div>`, { foot: '<button class="btn" data-close>ปิด</button>' });
    $$('[data-short-q]', m.el).forEach(item => {
      const b = $('[data-set]', item);
      b.onclick = () => busy(b, async () => {
        await Api.rpc('teacher_video_override', { p_sid: s.sid, p_question: item.dataset.shortQ, p_correct: b.dataset.set === '1' });
        m.close();
        toast('บันทึกแล้ว', 'ok');
        await ctx.reload();
      });
    });
  }


  /* ---------------- เพิ่มหลายคลิปพร้อมกัน ---------------- */
  // รับรายการทีละบรรทัด: ชื่อ + ความยาว (นาที.วินาที เช่น 13.56 นาที) + ลิงก์ YouTube (ไม่มีลิงก์ก็ได้ ใส่ทีหลัง)
  function parseBulk(text, parseId, prefix = '') {
    const rows = [];
    for (const raw of String(text).split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      const linkM = line.match(/https?:\/\/\S+/);
      const id = linkM ? (parseId(linkM[0]) || '') : '';
      let rest = linkM ? line.replace(linkM[0], ' ') : line;
      const all = [...rest.matchAll(/(\d{1,3})\s*[.:]\s*(\d{2})(?!\d)\s*(นาที)?/g)];
      const dm = all.find(m => m[3]) || all[all.length - 1];
      if (!dm) { rows.push({ line, error: 'ไม่พบความยาว (เช่น 13.56 นาที)' }); continue; }
      const mins = Number(dm[1]), secs = Number(dm[2]);
      if (secs > 59) { rows.push({ line, error: 'วินาทีต้องไม่เกิน 59' }); continue; }
      const duration = mins * 60 + secs;
      rest = rest.replace(dm[0], ' ');
      const title = (prefix + rest.replace(/^\s*(?:[•·*\-–—]|\d+[.)])\s*/, '').replace(/[\s()（）[\]:|–—-]+$/g, '').replace(/^[\s()（）[\]:|–—-]+/g, '').replace(/\s+/g, ' ').trim()).slice(0, 200);
      if (!title) { rows.push({ line, error: 'ไม่พบชื่อบทเรียน' }); continue; }
      if (duration < 5 || duration > 36000) { rows.push({ line, error: 'ความยาวไม่ถูกต้อง' }); continue; }
      rows.push({ line, title, duration, id: linkM && !id ? '' : id, badLink: !!linkM && !id });
    }
    return rows;
  }

  function bulkForm(ctx) {
    const sub = ctx.db.subjects.find(s => s.id === ctx.subjectId);
    const dlg = modal('เพิ่มหลายคลิปพร้อมกัน' + (sub ? ' · ' + sub.code : ''),
      '<div class="stack"><div class="small dim">วางรายการทีละบรรทัด ชื่อ + ความยาว (เช่น 13.56 นาที) + ลิงก์ YouTube ถ้ามี ไม่มีลิงก์ก็เพิ่มได้ แล้วกด "แก้" ใส่ลิงก์ทีหลัง บรรทัดที่ไม่มีความยาว (เช่นหัวข้อบท) จะถูกข้าม ทุกคลิปเป็นฉบับร่าง ยังไม่เปิดให้นักเรียน</div>' +
      '<div><label class="f">ใส่คำนำหน้าชื่อทุกคลิป (ไม่บังคับ)</label><input id="bk-prefix" maxlength="60" placeholder="เช่น บทที่ 19 · "></div>' +
      '<textarea id="bk-text" rows="9" placeholder="• แรงนิวเคลียร์ — 13.56 นาที&#10;• พลังงานยึดเหนี่ยว ตอนที่ 1 — 31.16 นาที https://youtu.be/xxxxxxxxxxx"></textarea>' +
      '<div id="bk-out" class="small"></div></div>',
      { foot: '<button class="btn" data-close>ปิด</button><button class="btn primary" id="bk-go" disabled>เพิ่มบทเรียน</button>' });
    let rows = [];
    const out = $('#bk-out', dlg.el), go = $('#bk-go', dlg.el);
    const refresh = async () => {
      const { parseYoutubeId } = await import('./video/guard.js');
      rows = parseBulk($('#bk-text', dlg.el).value, parseYoutubeId, $('#bk-prefix', dlg.el).value);
      const ok = rows.filter(r => !r.error);
      out.innerHTML = rows.map(r => r.error
        ? '<div class="bad">ข้าม: ' + esc(r.line.slice(0, 80)) + ' (' + esc(r.error) + ')</div>'
        : '<div>' + esc(r.title) + ' · ' + mmss(r.duration) + (r.badLink ? ' <span class="bad">ลิงก์ใช้ไม่ได้ จะเพิ่มโดยไม่มีลิงก์</span>' : r.id ? ' · มีลิงก์' : ' · ยังไม่มีลิงก์') + '</div>').join('');
      go.disabled = !ok.length;
      go.textContent = ok.length ? 'เพิ่ม ' + ok.length + ' บทเรียน' : 'เพิ่มบทเรียน';
    };
    $('#bk-text', dlg.el).oninput = refresh;
    $('#bk-prefix', dlg.el).oninput = refresh;
    go.onclick = () => busy(go, async () => {
      const ok = rows.filter(r => !r.error);
      let n = 0;
      for (const r of ok) {
        await Api.rpc('teacher_video_save_lesson', { p: { id: '', subject_id: ctx.subjectId, title: r.title, youtube_id: r.id || PENDING, duration: r.duration, closes_at: '' } });
        n++;
      }
      dlg.close(); toast('เพิ่ม ' + n + ' บทเรียนแล้ว (ฉบับร่าง)', 'ok'); await ctx.reload();
    });
  }

  return { tab, parseBulk };
})();
