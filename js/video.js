// วิดีโอควิซฝั่งนักเรียน: การ์ดในหน้ากิจกรรม และหน้าเรียน #/video/<id>
const VideoStudent = (() => {
  const mmss = sec => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  const when = d => new Date(d).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  function card(v) {
    const closed = v.status === 'closed';
    const badge = v.done ? ['ok', 'ดูครบแล้ว'] : v.started ? ['warn', `ดูแล้ว ${num(v.percent)}%`] : ['', 'ยังไม่ได้ดู'];
    const label = closed && !v.writable ? 'ดูผล' : v.done ? 'ดูผล / ดูซ้ำ' : v.started ? 'ดูต่อ' : 'เริ่มดู';
    return `<div class="card stack">
      <div class="row between"><h3 class="grow">${esc(v.title)}</h3><span class="badge ${badge[0]}">${badge[1]}</span></div>
      <div class="small dim">วิดีโอ ${mmss(v.duration)} นาที · ${num(v.questions)} คำถาม · ${num(v.points)} คะแนน${
        closed ? ' · ปิดรับแล้ว' : v.closes_at ? ` · ปิดรับ ${esc(when(v.closes_at))}` : ''}</div>
      ${v.score === null || v.score === undefined ? '' : `<div class="small">ได้แล้ว <b>${num(v.score)}</b> / ${num(v.points)} คะแนน</div>`}
      <button class="btn primary" data-route="video/${esc(v.id)}">${label}</button>
    </div>`;
  }

  // เรียกฐานข้อมูลแล้วแปลงข้อผิดพลาดเป็นรหัสที่หน้าเรียนเข้าใจ
  async function call(fn, args) {
    try {
      return await Api.rpc(fn, args);
    } catch (e) {
      const code = e.code === '28000' ? 'expired'
        : e.message === 'bad' ? 'bad'
        : e.message === 'closed' ? 'closed'
        : e.code === 'P0001' ? 'gone'
        : 'net';
      throw Object.assign(new Error(e.message), { code, db: e.code });
    }
  }

  async function render(id) {
    let alive = true, destroy = null;
    const token = Store.token;
    App.cleanup = () => { alive = false; if (destroy) destroy(); destroy = null; };

    const back = () => App.go('');
    header('วิดีโอควิซ', 'บทเรียนจากวิดีโอ', '<button class="round" id="vq-back" aria-label="กลับ" title="กลับ">‹</button>');
    $('#vq-back').onclick = back;
    $('#app').innerHTML = '<div class="vq"><div class="card empty">กำลังโหลดบทเรียน…</div></div>';
    const root = $('#app .vq');

    const base = { p_token: token, p_lesson: id };
    const api = {
      load: () => call('video_load', base),
      heartbeat: (pos, state) => call('video_beat', { ...base, p_pos: Math.round((Number(pos) || 0) * 100) / 100, p_state: state }),
      answer: (question, value) => call('video_answer', { ...base, p_question: question, p_answer: String(value) }),
      goldenAnswer: (question, value) => call('video_golden_answer', { ...base, p_question: question, p_answer: String(value) })
    };
    const stop = e => {
      if (!alive) return;
      if (e.code === 'expired') Store.token = null;
      toast(e.code === 'closed' ? 'บทเรียนนี้ปิดรับแล้ว' : e.message, 'bad');
      App.go('');
    };

    const sent = performance.now();
    let data, lesson, source;
    try {
      data = await api.load();
      // แหล่งวิดีโอจำลองใช้ได้เฉพาะโหมดทดสอบในเครื่อง (ไม่มีฐานข้อมูลจริง)
      const fake = !Api.live && data.lesson.youtube_id.startsWith('demo');
      [lesson, source] = await Promise.all([
        import('./video/lesson.js'),
        fake ? import('./video/fake.js') : import('./video/youtube.js')
      ]);
    } catch (e) {
      if (!alive) return;
      if (e.db) e.code = e.db;   // ให้ App จัดการ session หมดอายุ (28000) ตามปกติ
      throw e;
    }
    if (!alive) return;
    header(data.lesson.title, 'วิดีโอควิซ', '<button class="round" id="vq-back" aria-label="กลับ" title="กลับ">‹</button>');
    $('#vq-back').onclick = back;
    destroy = lesson.mount(root, { api, createSource: source.createSource, data, loadSent: sent, onBack: back, onStop: stop });
  }

  return { card, render };
})();
