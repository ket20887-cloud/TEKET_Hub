// Quiz Live: ของใช้ร่วมสองฝั่ง และหน้าจอนักเรียน (ฝั่งครูอยู่ live-teacher.js)
// ทำตามต้นแบบ QuizLive: นักเรียนเห็นแค่ปุ่มสี/รูปทรง ครูฉายโจทย์จากสไลด์เอง
const LiveUI = (() => {
  const COLORS = [
    { name: 'แดง', shape: '<polygon points="50,12 90,84 10,84"/>' },
    { name: 'น้ำเงิน', shape: '<polygon points="50,8 92,50 50,92 8,50"/>' },
    { name: 'เหลือง', shape: '<circle cx="50" cy="50" r="40"/>' },
    { name: 'เขียว', shape: '<rect x="12" y="12" width="76" height="76" rx="14"/>' },
    { name: 'ม่วง', shape: '<polygon points="50,6 62,37 95,38 69,58 78,91 50,72 22,91 31,58 5,38 38,37"/>' }
  ];
  const TYPES = {
    quiz4: '4 สี (เลือก 1)', quiz5_multi2: '5 สี (เลือก 2)', true_false: 'จริง / เท็จ', type_answer: 'พิมพ์คำตอบ',
    numeric: 'ตัวเลข', poll: 'โพล (โหวต)', scale: 'มาตราส่วน'
  };
  const shape = i => `<svg class="lv-shape" viewBox="0 0 100 100" fill="currentColor" aria-hidden="true">${COLORS[i].shape}</svg>`;
  const scored = q => !!q.key && !['poll', 'scale'].includes(q.type);
  const colorName = i => 'สี' + COLORS[i].name;

  // คำตอบหนึ่งคำตอบเป็นข้อความ
  function answerText(q, v) {
    if (v === null || v === undefined) return '-';
    if (q.type === 'quiz5_multi2') return v.map(colorName).join(' + ');
    if (q.type === 'quiz4' || q.type === 'poll') return colorName(Number(v));
    if (q.type === 'true_false') return Number(v) === 0 ? 'จริง' : 'เท็จ';
    return String(v);
  }
  function keyText(q) {
    const k = q.key;
    if (q.type === 'poll' || q.type === 'scale') return 'ไม่มีถูกผิด';
    if (!k) return 'ยังไม่ตั้งเฉลย';
    if (q.type === 'quiz4' || q.type === 'true_false') return k.choice === -1 ? 'ถูกทุกคำตอบ' : answerText(q, k.choice);
    if (q.type === 'quiz5_multi2') return k.choices.length ? answerText(q, k.choices) : 'ถูกทุกคำตอบ';
    if (q.type === 'type_answer') return k.all ? 'ถูกทุกคำตอบ' : k.values.join(', ');
    return String(k.value) + (Number(k.tol) > 0 ? ` (±${k.tol})` : '');
  }
  // ตัวเลือกที่เป็นเฉลย (ใช้ไฮไลต์)
  function isRight(q, i) {
    const k = q.key;
    if (!k || !scored(q)) return false;
    if (q.type === 'quiz5_multi2') return !k.choices.length || k.choices.includes(i);
    return k.choice === -1 || k.choice === i;
  }
  // เวลาที่เหลือ (วินาที) ตามนาฬิกาเซิร์ฟเวอร์ ไม่จำกัดเวลา = null
  const left = (s, offset) => s.end_at ? (s.end_at - (Date.now() + offset)) / 1000 : null;

  // เสียงสังเคราะห์ (ไม่มีไฟล์เสียง) เปิด/ปิดได้ จำค่าไว้ในเครื่อง
  const Sound = (() => {
    const NOTES = { pop: [523], join: [659, 784], open: [523, 659, 784], reveal: [392, 494, 587, 784], alert: [440, 330, 440] };
    let ctx = null, on = true;
    try { on = localStorage.getItem('ph-live-sound') !== '0'; } catch (e) { /* ไม่มี localStorage */ }
    function play(kind) {
      if (!on) return;
      try {
        ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') ctx.resume();
        NOTES[kind].forEach((f, i) => {
          const o = ctx.createOscillator(), g = ctx.createGain(), at = ctx.currentTime + i * .1;
          o.type = 'triangle'; o.frequency.value = f;
          g.gain.setValueAtTime(.14, at); g.gain.exponentialRampToValueAtTime(.001, at + .22);
          o.connect(g).connect(ctx.destination); o.start(at); o.stop(at + .25);
        });
      } catch (e) { /* เครื่องไม่มีเสียง */ }
    }
    const toggle = () => { on = !on; try { localStorage.setItem('ph-live-sound', on ? '1' : '0'); } catch (e) { /* ข้าม */ } return on; };
    return { play, toggle, get on() { return on; } };
  })();
  const soundBtn = () => `<button class="round" id="lv-snd" aria-label="เปิด/ปิดเสียง" title="เสียง">${Sound.on ? '🔊' : '🔇'}</button>`;
  const bindSound = root => { const b = $('#lv-snd', root); if (b) b.onclick = () => { Sound.toggle(); b.textContent = Sound.on ? '🔊' : '🔇'; Sound.play('pop'); }; };

  return { COLORS, TYPES, shape, scored, colorName, answerText, keyText, isRight, left, Sound, soundBtn, bindSound };
})();

const LiveStudent = (() => {
  const { COLORS, TYPES, shape, colorName, answerText, Sound, soundBtn, bindSound } = LiveUI;
  const GROUP_COLORS = ['#ef3e5c', '#2f6bff', '#e09e00', '#19b36b', '#8a4df5', '#e1691f', '#0e9db7', '#d6338a', '#5b6bd6', '#4a8a2c'];

  function card(l) {
    return `<div class="card stack lv-card">
      <div class="row between"><h3 class="grow">${esc(l.title)}</h3><span class="badge lv-onair">● สด</span></div>
      <div class="small dim">Quiz Live ครูเปิดทีละข้อ</div>
      <button class="btn primary" data-route="live/${esc(l.id)}">${l.joined ? 'กลับเข้าห้อง' : 'เข้าห้อง'}</button>
    </div>`;
  }

  // หน้าเล่นคาบเดียว: back = ทำอะไรเมื่อกดออก / จบคาบ (ห้องรอ หรือหน้าหลัก)
  async function play(id, back, label) {
    let alive = true, timer = null, tick = null, data = null, version = '', offset = 0, joinedOnce = false;
    let draft = { key: '', text: '', picks: new Set(), int: '', dec: '', dot: false };
    let prevState = null, alerted = '', timedOut = false;
    const stop = () => { alive = false; clearTimeout(timer); clearInterval(tick); };
    App.cleanup = stop;

    header('Quiz Live', 'กำลังเชื่อมต่อ…');
    $('#app').innerHTML = '<div class="stack column lv-play" id="lv"><div class="card empty">กำลังเข้าห้อง…</div></div>';
    const root = $('#lv');

    const fail = e => {
      if (e.code === '28000') { stop(); Store.token = null; toast(e.message, 'bad'); App.go(''); return true; }
      return false;
    };
    async function poll() {
      clearTimeout(timer);
      try {
        if (!joinedOnce) { await Api.rpc('live_join', { p_token: Store.token, p_session: id }); joinedOnce = true; }
        const r = await Api.rpc('live_state', { p_token: Store.token, p_session: id, p_known: version });
        if (!alive) return;
        offset = r.now - Date.now();
        if (!r.same) { data = r; version = r.v; draw(); }
      } catch (e) {
        if (!alive || fail(e)) return;
        if (!data) {   // เข้าไม่ได้ตั้งแต่แรก (ห้องถูกลบ หรือไม่ได้อยู่ในวิชา)
          stop();
          root.innerHTML = `<div class="card empty">${esc(e.message)}<p><button class="btn" id="lv-back">${label}</button></p></div>`;
          $('#lv-back').onclick = () => back();
          return;
        }
      }
      if (alive && data?.session.status !== 'ended') {
        clearTimeout(timer);
        timer = setTimeout(poll, document.hidden ? 6000 : 1500);
      }
    }

    async function send(value) {
      $$('[data-answer], [data-multi], [data-key], #lv-send, #lv-clear', root).forEach(b => b.disabled = true);
      Sound.play('pop');
      try { await Api.rpc('live_answer', { p_token: Store.token, p_session: id, p_q: data.session.current, p_answer: { v: value } }); }
      catch (e) { if (fail(e)) return; toast(e.message, 'bad'); }
      version = '';
      await poll();
    }
    async function pick(no) {
      Sound.play('pop');
      try {
        const r = await Api.rpc('live_pick_group', { p_token: Store.token, p_session: id, p_group: no });
        toast(r.ok ? `เข้ากลุ่ม ${no} แล้ว` : r.reason === 'full' ? `กลุ่ม ${no} เต็มแล้ว เลือกกลุ่มอื่นได้เลย` : `คุณอยู่กลุ่ม ${r.group} แล้ว`, r.ok ? 'ok' : 'bad');
      } catch (e) { if (fail(e)) return; toast(e.message, 'bad'); }
      version = '';
      await poll();
    }

    const numPreview = () => `${draft.int.padStart(4, '0')}.${draft.dec.padEnd(2, '0')}`;

    function inputHtml(q) {
      if (q.type === 'quiz4' || q.type === 'poll') {
        return `<div class="lv-grid g4">${[0, 1, 2, 3].map(i => `<button class="lv-pick lv-c${i}" data-answer="${i}" aria-label="${colorName(i)}">${shape(i)}</button>`).join('')}</div>`;
      }
      if (q.type === 'true_false') {
        return `<div class="lv-grid g2"><button class="lv-pick lv-c1" data-answer="0"><b class="lv-mark">✓</b><span>จริง (True)</span></button>
          <button class="lv-pick lv-c0" data-answer="1"><b class="lv-mark">✕</b><span>เท็จ (False)</span></button></div>`;
      }
      if (q.type === 'quiz5_multi2') {
        const n = draft.picks.size;
        return `<div class="lv-banner">🎨 แตะเลือกคำตอบที่ถูกต้อง 2 สี แล้วกดปุ่มยืนยันด้านล่าง</div>
          <div class="lv-grid g5">${[0, 1, 2, 3, 4].map(i => `<button class="lv-pick lv-c${i} ${draft.picks.has(i) ? 'on' : ''}" data-multi="${i}" aria-pressed="${draft.picks.has(i)}" aria-label="${colorName(i)}">${shape(i)}${draft.picks.has(i) ? '<i class="lv-tick">✓</i>' : ''}</button>`).join('')}</div>
          <button class="btn primary lv-submit" id="lv-send" ${n === 2 ? '' : 'disabled'}>${n === 2 ? 'ส่งคำตอบ 2 สีที่เลือก 🚀' : `เลือกให้ครบ 2 สี (${n}/2)`}</button>`;
      }
      if (q.type === 'scale') {
        const list = Array.from({ length: q.max - q.min + 1 }, (_, i) => q.min + i);
        return `<div class="lv-banner">📏 เลือกระดับคะแนน (${q.min} – ${q.max})</div>
          <div class="lv-scale">${list.map(v => `<button class="lv-num" data-answer="${v}">${v}</button>`).join('')}</div>
          ${q.min_label || q.max_label ? `<div class="row between small dim"><span>${esc(q.min_label)}</span><span>${esc(q.max_label)}</span></div>` : ''}`;
      }
      if (q.type === 'numeric') {
        const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];
        return `<div class="lv-banner">🔢 กดตัวเลขคำตอบ (จำนวนเต็ม 4 หลัก ทศนิยม 2 ตำแหน่ง)</div>
          <div class="lv-preview">คำตอบของคุณ: <b>${numPreview()}</b></div>
          <div class="lv-keys">${keys.map(k => `<button class="lv-key" data-key="${k}">${k === 'del' ? 'ลบ' : k}</button>`).join('')}</div>
          <div class="row lv-two"><button class="btn grow" id="lv-clear">ล้าง</button><button class="btn primary grow" id="lv-send">ส่งคำตอบ</button></div>`;
      }
      return `<form class="stack" id="lv-form"><label class="f" for="lv-text">พิมพ์คำตอบของคุณ</label>
        <div class="small dim">ดูโจทย์จากสไลด์หรือกระดานของคุณครู แล้วพิมพ์คำตอบสั้นๆ</div>
        <input id="lv-text" autocomplete="off" maxlength="120" value="${esc(draft.text)}" placeholder="พิมพ์คำตอบที่นี่..." aria-label="คำตอบ">
        <button class="btn primary lv-submit" id="lv-send">ส่งคำตอบ 📨</button></form>`;
    }

    // แถบข้อมูลนักเรียน + อันดับ
    function strip() {
      const d = data, m = d.me || {};
      const tile = (title, text, sub) => `<div class="lv-tile"><small>${title}</small><b>${text}</b>${sub ? `<em>${sub}</em>` : ''}</div>`;
      const mineRank = d.rank && d.score > 0 ? tile('คาบนี้', `อันดับ ${d.rank.rank}`, `จาก ${d.rank.of} คน`) : tile('คาบนี้', 'ยังไม่มีคะแนน', '');
      const allRank = d.total && d.total.score > 0 ? tile('สะสมทั้งเทอม', `อันดับ ${d.total.rank}`, `จาก ${d.total.of} คน`) : tile('สะสมทั้งเทอม', 'ยังไม่มีคะแนน', '');
      return `<div class="card lv-strip">
        <div class="row between"><div class="grow"><b class="lv-name">${esc(m.name || '')}</b>
          <div class="small dim">รหัส ${esc(m.sid || '')} | ชั้น ${esc(m.room || '')} | เลขที่ ${esc(m.no ?? '')}${d.group ? ` | กลุ่ม ${d.group}` : ''}</div></div>
          <div class="lv-chips2"><span class="lv-score">คาบนี้ <b>${num(d.score)}</b></span><span class="lv-score dark">สะสมรวม <b>${num(d.total?.score ?? 0)}</b></span></div></div>
        <div class="lv-ranks">${mineRank}${allRank}</div></div>`;
    }

    function groupLine() {
      const d = data, s = d.session, mine = d.groups?.find(g => g.no === d.group);
      if (!mine) return '';
      const playing = d.groups.filter(g => g.members);
      const tied = playing.some(g => g.no !== mine.no && g.avg === mine.avg);
      const top = Math.max(...playing.map(g => g.avg));
      const gap = mine.rank === 1 ? '🏆' : `ตามที่ 1 อยู่ ${num(top - mine.avg)}`;
      const won = s.group_winners && s.group_winners.includes(d.group);
      return `${won ? `<div class="lv-win">🏆 กลุ่ม ${d.group} ชนะ! ได้โบนัส +${s.group_bonus} คะแนน</div>` : ''}
        <div class="lv-gline">กลุ่ม ${d.group} • อันดับ ${mine.rank} จาก ${playing.length}${tied ? ' (เสมอ)' : ''} • ตอบถูกเฉลี่ย ${Number(mine.avg).toFixed(2)} ข้อ/คน • ${gap}</div>`;
    }

    // กล่องบอกคำตอบที่ส่งแล้ว (กล่องสีเข้ม)
    function doneBox(q, a) {
      const noSpeed = q.type === 'poll' || q.type === 'scale';
      let icon = '', text = 'ส่งคำตอบเรียบร้อยแล้ว!', chip = '';
      if (q.type === 'quiz4' || q.type === 'poll') {
        icon = `<span class="lv-bigshape lv-c${a.v}">${shape(a.v)}</span>`;
        text = q.type === 'poll' ? `โหวต "${colorName(a.v)}" เรียบร้อยแล้ว!` : `เลือก "${colorName(a.v)}" เรียบร้อยแล้ว!`;
      } else if (q.type === 'true_false') {
        icon = `<span class="lv-bigshape ${a.v === 0 ? 'lv-c1' : 'lv-c0'}"><b class="lv-mark">${a.v === 0 ? '✓' : '✕'}</b></span>`;
        text = `เลือก "${a.v === 0 ? 'จริง' : 'เท็จ'}" เรียบร้อยแล้ว!`;
      } else if (q.type === 'quiz5_multi2') {
        icon = a.v.map(i => `<span class="lv-bigshape sm lv-c${i}">${shape(i)}</span>`).join('');
        chip = answerText(q, a.v);
      } else if (q.type === 'scale') {
        text = `ให้ระดับคะแนน ${a.v} / ${q.max} เรียบร้อยแล้ว!`;
      } else chip = String(a.v);
      return `<div class="lv-done"><div class="lv-doneicons">${icon}</div><h2>${esc(text)}</h2>${chip ? `<div class="lv-chip2">${esc(chip)}</div>` : ''}
        ${noSpeed ? '' : `<div class="lv-speed">⚡ ตอบใน ${(a.ms / 1000).toFixed(2)} วินาที</div>`}
        <div class="small">ระบบบันทึกการมีส่วนร่วมของคุณแล้ว รอคุณครูสรุปผลบนกระดาน...</div></div>`;
    }

    function revealCard(q, a) {
      const wait = '<div class="lv-chip2 soft">รอคุณครูเลือกข้อถัดไป...</div>';
      const card = (cls, icon, title, sub) => `<div class="lv-res ${cls}"><div class="lv-resicon">${icon}</div><h2>${title}</h2>${sub ? `<div class="lv-ressub">${sub}</div>` : ''}${wait}</div>`;
      if (!a) return card('slate', '⏰', 'หมดเวลาตอบข้อนี้', 'ข้อหน้าเตรียมตอบให้ทันนะ!');
      if (q.type === 'poll') return card('indigo', '📊', 'ขอบคุณที่ร่วมโหวต!', `+${a.points} คะแนนความร่วมมือ`);
      if (q.type === 'scale') return card('indigo', '⭐', 'ขอบคุณที่ให้คะแนนประเมิน!', `+${a.points} คะแนนความร่วมมือ`);
      const secs = (a.ms / 1000).toFixed(2);
      if (a.correct) return card('emerald', '🎉', 'ยอดเยี่ยม! ตอบถูกต้อง', `+${a.points} คะแนน (ร่วมมือ + โบนัส • กดไว ${secs} วิ)`);
      const k = q.key;
      const partial = q.type === 'quiz5_multi2' && k && k.choices?.length && a.v.filter(x => k.choices.includes(x)).length === 1;
      if (partial) return card('indigo', '✨', 'ถูกบางส่วน! เยี่ยมมาก', `+${a.points} (ร่วมมือ + โบนัสบางส่วน)`);
      const ans = q.type === 'numeric' && k ? ` • เฉลย ${k.value}` : '';
      return card('indigo', '👏', 'ขอบคุณที่ร่วมตอบคำถาม!', `+${a.points} คะแนนความร่วมมือ${ans}`);
    }

    function groupPicker() {
      const d = data, s = d.session;
      return `<div class="lv-over"><div class="card stack lv-pickbox"><h2 class="center">เลือกกลุ่มของคุณ</h2>
        <div class="small dim center">${s.group_count} กลุ่ม${s.group_capacity ? ` กลุ่มละไม่เกิน ${s.group_capacity} คน` : ''} ใครกดก่อนได้ก่อน</div>
        <div class="lv-groups">${d.groups.map(g => {
          const full = s.group_capacity > 0 && g.members >= s.group_capacity;
          return `<button class="lv-gbtn" style="--g:${GROUP_COLORS[(g.no - 1) % 10]}" data-group="${g.no}" ${full ? 'disabled' : ''}><b>กลุ่ม ${g.no}</b>
            <small>${full ? 'เต็มแล้ว' : `${g.members} / ${s.group_capacity || '∞'} คน`}</small></button>`;
        }).join('')}</div>
        <div class="small dim center">เลือกแล้วเปลี่ยนเองไม่ได้ หากเลือกผิดให้แจ้งคุณครู</div></div></div>`;
    }

    function body() {
      const d = data, s = d.session, q = d.question;
      if (s.status === 'ended') {
        return `<div class="card stack center lv-end"><h2>จบคาบเรียนแล้ว!</h2>
          <div>${esc(d.me?.name || '')} ได้รับคะแนนในคาบนี้ <b class="big">${num(d.score)}</b> คะแนน <span class="dim small">(รวมเข้าสมุดพกสะสมเรียบร้อยแล้ว)</span></div>
          ${attendLine(d.attend)}
          ${groupLine()}
          ${quizBox(d.quiz, s.counts === false)}
          <button class="btn primary" id="lv-home">${label}</button></div>`;
      }
      if (s.group_count > 0 && !d.group) return groupPicker();
      const lab = TYPES[q.type];
      if (s.state === 'waiting') {
        return `<div class="card stack center lv-waitq"><div class="lv-pulse" aria-hidden="true"></div>
          <span class="badge lv-qbadge">เตรียมพร้อมสำหรับข้อที่ ${s.current} (${lab})</span>
          <h3>ดูโจทย์และตัวเลือกบนสไลด์ / กระดาน</h3>
          <div class="dim small">เมื่อคุณครูกดเปิดรับคำตอบ ปุ่มหรือช่องตอบคำถามจะปรากฏขึ้นบนหน้าจอของคุณทันที</div>
          <span class="lv-okpill">เชื่อมต่อห้องเรียนเรียบร้อยแล้ว</span></div>${groupLine()}`;
      }
      if (s.state === 'open') {
        const top = `<div class="row between lv-qhead"><span class="badge lv-qbadge">ข้อที่ ${s.current} — ${lab}</span><span class="lv-pill" id="lv-time" role="timer"></span></div>`;
        if (d.answer) return `<div class="stack">${top}${doneBox(q, d.answer)}</div>${groupLine()}`;
        if (timedOut) return `<div class="stack">${top}<div class="lv-res slate"><div class="lv-resicon">⏰</div><h2>หมดเวลาตอบข้อนี้แล้ว</h2><div class="lv-ressub">รอคุณครูเฉลยบนกระดานหรือเพิ่มเวลา...</div></div></div>${groupLine()}`;
        return `<div class="stack">${top}<div class="stack" id="lv-input">${inputHtml(q)}</div></div>`;
      }
      return `<div class="stack">${revealCard(q, d.answer)}</div>${groupLine()}`;
    }

    function draw() {
      const s = data.session;
      header('Quiz Live', s.title + (s.status === 'ended' ? ' · จบคาบแล้ว' : ''), soundBtn(), '', '<button class="btn sm" id="lv-out">ออก</button>');
      bindSound($('#top'));
      $('#lv-out').onclick = () => back(true);
      const key = `${s.current}:${s.state}`;
      if (draft.key !== key) { draft = { key, text: '', picks: new Set(), int: '', dec: '', dot: false }; timedOut = false; alerted = ''; }
      // เสียงตามการเปลี่ยนสถานะ
      const sig = s.status === 'ended' ? 'ended' : key;
      if (prevState === null) Sound.play('join');
      else if (prevState !== sig) { if (s.state === 'open' && s.status === 'live') Sound.play('open'); else if (sig === 'ended' || s.state === 'revealed') Sound.play('reveal'); }
      prevState = sig;
      const typing = document.activeElement?.id === 'lv-text';
      root.innerHTML = strip() + body();
      if (typing) $('#lv-text')?.focus();
      showTime();
    }

    function showTime() {
      const el = $('#lv-time', root);
      if (!el || !data) return;
      const s = data.session, rest = LiveUI.left(s, offset);
      if (rest === null) { el.textContent = '⏱ ไม่จำกัดเวลา'; el.classList.remove('low'); return; }
      const late = rest <= 0;
      el.textContent = late ? '⏰ หมดเวลา' : `⏱ ${Math.ceil(rest)} วิ`;
      el.classList.toggle('low', !late && rest <= 5);
      if (!late && rest <= 5 && alerted !== draft.key) { alerted = draft.key; if (!data.answer) Sound.play('alert'); }
      if (late && !data.answer && !timedOut) {
        timedOut = true;
        draw();
      }
    }

    const redrawInput = () => { $('#lv-input').innerHTML = inputHtml(data.question); showTime(); };
    root.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.id === 'lv-home') return back();
      if (b.dataset.group) { b.disabled = true; return pick(Number(b.dataset.group)); }
      if (b.dataset.answer !== undefined) return send(Number(b.dataset.answer));
      if (b.dataset.multi !== undefined) {
        const i = Number(b.dataset.multi);
        if (draft.picks.has(i)) draft.picks.delete(i);
        else if (draft.picks.size >= 2) { toast('เลือกครบ 2 สีแล้ว แตะสีที่เลือกเพื่อยกเลิกก่อนเปลี่ยน'); return; }
        else draft.picks.add(i);
        Sound.play('pop');
        return redrawInput();
      }
      if (b.dataset.key !== undefined) {
        const k = b.dataset.key;
        Sound.play('pop');
        if (k === 'del') { if (draft.dot && draft.dec) draft.dec = draft.dec.slice(0, -1); else if (draft.dot) draft.dot = false; else draft.int = draft.int.slice(0, -1); }
        else if (k === '.') draft.dot = true;
        else if (draft.dot) { if (draft.dec.length < 2) draft.dec += k; }
        else if (draft.int.length < 4) draft.int += k;
        return redrawInput();
      }
      if (b.id === 'lv-clear') { draft.int = ''; draft.dec = ''; draft.dot = false; return redrawInput(); }
      if (b.id === 'lv-send') {
        const t = data.question.type;
        if (t === 'quiz5_multi2') return send([...draft.picks]);
        if (t === 'numeric') {
          if (!draft.int && !draft.dec) return toast('กดตัวเลขคำตอบก่อนส่ง', 'bad');
          return send(numPreview());
        }
      }
    });
    root.addEventListener('input', e => { if (e.target.id === 'lv-text') draft.text = e.target.value; });
    root.addEventListener('submit', e => {
      e.preventDefault();
      const v = $('#lv-text').value.trim();
      if (!v) return toast('กรุณาพิมพ์คำตอบก่อนกดส่ง', 'bad');
      send(v);
    });

    tick = setInterval(showTime, 200);
    await poll();
  }

  // สรุปการมาเรียนของคาบนี้ (ตอบอย่างน้อยครึ่งหนึ่งของข้อที่ถามจริง)
  function attendLine(a) {
    if (!a) return '';
    const need = Math.ceil(a.asked / 2);
    return a.present
      ? `<div class="lv-att ok">✅ คาบนี้นับว่ามาเรียน (ตอบ ${a.n} จาก ${a.asked} ข้อ)</div>`
      : `<div class="lv-att bad">❌ คาบนี้ยังไม่นับว่ามาเรียน (ตอบ ${a.n} จาก ${a.asked} ข้อ ต้องอย่างน้อย ${need} ข้อ)</div>`;
  }

  // ชดเชยการขาดด้วยวิดีโอ: บอกว่าชดเชยแล้วกี่คาบ และต้องดูอีกกี่นาที
  function makeupLine(mk) {
    if (!mk || !mk.per || !mk.absent) return '';
    const need = mk.covered >= mk.absent ? 0 : Math.max(0, Math.ceil((mk.covered + 1) * mk.per - mk.minutes));
    return `<div class="small ${need ? '' : 'ok'}">ขาด ${mk.absent} คาบ · ชดเชยด้วยวิดีโอแล้ว ${mk.covered} คาบ (ดูครบแล้ว ${mk.minutes} นาที)${need ? ` · ดูคลิปที่ครูเปิดให้อีกประมาณ ${need} นาที ชดเชยได้อีก 1 คาบ` : ''}</div>`;
  }

  // หน้า "การมาเรียน" ของนักเรียน: แยกรายวิชา ดูว่าคาบไหนมา คาบไหนขาด
  function attendanceHtml(list) {
    if (!list || !list.length) return '<div class="card empty">ยังไม่ได้ลงวิชาใด</div>';
    return list.map(sb => {
      const mk = sb.makeup || {}, cov = new Set(mk.ids || []);
      const done = sb.sessions.filter(x => x.present !== null);
      const n = done.filter(x => x.present || cov.has(x.id)).length, pct = done.length ? Math.round(n / done.length * 100) : null;
      return `<div class="card stack lv-attcard"><div class="row between"><h3 class="grow">${esc(sb.name)}</h3>
          <span class="badge ${pct !== null && pct < 80 ? 'lv-onair' : 'ok'}">${pct === null ? 'ยังไม่มีคาบ' : pct + '%'}</span></div>
        <div class="small dim">${esc(sb.code)} · มาเรียน ${n} จาก ${done.length} คาบ</div>${makeupLine(mk)}
        ${sb.sessions.map(x => `<div class="row between lv-attrow ${x.present === null ? '' : x.present || cov.has(x.id) ? 'yes' : 'no'}">
          <span class="grow"><b>${esc(thDate(x.date))}</b> ${esc(x.title)}<div class="small dim">${x.manual ? 'ครูเช็คชื่อให้' : `ตอบ ${x.n} จาก ${x.asked} ข้อ`}</div></span>
          <span class="lv-st ${x.present === null || x.present || cov.has(x.id) ? 'in' : 'out'}">${x.present === null ? 'กำลังเรียน' : x.present ? '✓ มา' : cov.has(x.id) ? '✓ ชดเชยด้วยวิดีโอ' : 'ขาด'}</span></div>`).join('') || '<div class="dim small">ยังไม่มีคาบ</div>'}</div>`;
    }).join('');
  }
  async function attendancePage() {
    App.cleanup = null;
    header('การมาเรียน', 'Quiz Live', '<button class="round" id="at-home" aria-label="กลับหน้าหลัก" title="กลับหน้าหลัก">‹</button>');
    $('#at-home').onclick = () => App.go('');
    $('#app').innerHTML = '<div class="stack column lv-play" id="lv"><div class="card empty">กำลังโหลด…</div></div>';
    try {
      const d = await Api.rpc('live_my_attendance', { p_token: Store.token });
      $('#lv').innerHTML = attendanceHtml(d);
    } catch (e) {
      if (e.code === '28000') { Store.token = null; toast(e.message, 'bad'); return App.go(''); }
      $('#lv').innerHTML = `<div class="card empty">${esc(e.message)}</div>`;
    }
  }

  // กล่องคะแนน Quiz ของวิชา (เต็ม 10) ใช้ทั้งหลังจบคาบและในห้องรอ
  function quizBox(qz, off) {
    if (!qz) return `<div class="small dim">${off ? 'คาบนี้ไม่นับเข้าคะแนน Quiz' : 'ยังไม่มีคะแนน Quiz ของวิชานี้'}</div>`;
    return `<div class="lv-quiz"><div class="small dim">คะแนน Quiz ตอนนี้${off ? ' (คาบนี้ไม่นับ)' : ''}</div>
      <div class="big">${num(qz.score)}<span class="small dim"> / ${qz.max}</span></div>
      <div class="small dim">อันดับที่ ${qz.rank} จาก ${qz.of} คนในห้อง · คะแนนเกมสะสม ${num(qz.points)} (สูงสุดของห้อง ${num(qz.top)})</div></div>`;
  }

  // ห้องรอแบบ QuizLive: เปิดหน้านี้ค้างไว้ ครูเปิดห้องเมื่อไรเข้าให้เอง
  const skip = new Set();   // คาบที่นักเรียนกดออกเอง ไม่พาเข้าซ้ำ
  async function lobby() {
    let alive = true, timer = null, version = '', data = null, quiz = null, wantQuiz = true;
    const stop = () => { alive = false; clearTimeout(timer); };
    App.cleanup = stop;
    header('Quiz Live', 'ห้องรอ', soundBtn() + '<button class="round" id="lv-home" aria-label="กลับหน้าหลัก" title="กลับหน้าหลัก">‹</button>');
    bindSound($('#top'));
    $('#lv-home').onclick = () => { stop(); App.go(''); };
    $('#app').innerHTML = '<div class="stack column lv-play" id="lv"><div class="card empty">กำลังเชื่อมต่อ…</div></div>';
    const root = $('#lv');
    const enter = sid => {
      stop();
      play(sid, out => { if (out) skip.add(sid); lobby(); }, 'กลับห้องรอ');
    };

    function draw() {
      const d = data, subs = d.subjects || [];
      const list = d.sessions.filter(x => !skip.has(x.id));
      const quizzes = subs.map(sb => ({ sb, q: quiz?.[sb.id] })).filter(x => x.q);
      root.innerHTML = `<div class="card stack center">
          <h2>${esc(d.me?.name || '')}</h2>
          <div>คุณอยู่ห้อง <b>${esc(d.me?.room || '-')}</b> · วิชา ${subs.length ? subs.map(x => `<b>${esc(x.name)}</b>`).join(', ') : '<span class="dim">ยังไม่ได้ลงวิชา</span>'}</div></div>
        ${list.length ? `<div class="stack"><h3>ห้องที่เปิดอยู่ตอนนี้</h3>${list.map(x => `<div class="card row between lv-card">
            <div class="grow"><span class="badge lv-onair">● สด</span><h3>${esc(x.title)}</h3><div class="small dim">${esc(x.subject)}</div></div>
            <button class="btn primary" data-join="${esc(x.id)}">เข้าห้อง</button></div>`).join('')}</div>`
          : `<div class="card stack center lv-wait"><div class="lv-pulse" aria-hidden="true"></div><h3>รออาจารย์เปิดห้อง…</h3>
              <div class="small dim">เปิดหน้านี้ค้างไว้ ระบบจะพาเข้าห้องให้เอง</div></div>`}
        ${quizzes.map(({ sb, q }) => `<div class="card stack center"><h3>${esc(sb.name)}</h3>${quizBox(q, false)}</div>`).join('')}`;
    }

    async function poll() {
      clearTimeout(timer);
      try {
        const r = await Api.rpc('live_find', { p_token: Store.token, p_known: wantQuiz ? '' : version, p_quiz: wantQuiz });
        if (!alive) return;
        if (!r.same) {
          if (r.quiz) quiz = r.quiz;
          version = r.v; wantQuiz = false; data = r;
          const open = r.sessions.filter(x => !skip.has(x.id));
          if (open.length === 1) return enter(open[0].id);   // มีห้องเดียว เข้าเลย
          draw();
        }
      } catch (e) {
        if (!alive) return;
        if (e.code === '28000') { stop(); Store.token = null; toast(e.message, 'bad'); App.go(''); return; }
        if (!data) { root.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; }
      }
      if (alive) timer = setTimeout(poll, document.hidden ? 6000 : 2000);
    }
    root.addEventListener('click', e => {
      const b = e.target.closest('[data-join]');
      if (b) enter(b.dataset.join);
    });
    await poll();
  }

  function render(id) { return id ? play(id, () => App.go(''), 'กลับหน้าหลัก') : lobby(); }

  return { card, render, attendanceHtml, attendancePage };
})();
