// หน้าแรก (ก่อนเข้าระบบ) และหน้านักเรียน: คะแนน / แบบทดสอบ / ปฏิทิน
const Student = (() => {
  let data = null, subjectId = null, view = 'home';

  const WEEK = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
  const isoOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  function calendarHtml(posts, month) {
    const y = month.getFullYear(), m = month.getMonth();
    const events = posts.filter(p => p.kind === 'event' && p.event_date);
    const today = isoOf(new Date());
    let cells = WEEK.map(d => `<span class="h">${d}</span>`).join('');
    cells += '<span></span>'.repeat(new Date(y, m, 1).getDay());
    for (let d = 1; d <= new Date(y, m + 1, 0).getDate(); d++) {
      const iso = isoOf(new Date(y, m, d));
      cells += `<span class="${iso === today ? 'today' : events.some(e => e.event_date === iso) ? 'ev' : ''}">${d}</span>`;
    }
    const prefix = isoOf(month).slice(0, 7);
    const list = events.filter(e => e.event_date.startsWith(prefix)).sort((a, b) => a.event_date.localeCompare(b.event_date));
    return `<div class="row between"><button class="btn sm" data-month="-1" aria-label="เดือนก่อน">‹</button>
        <h4>${esc(month.toLocaleDateString('th-TH', { month: 'long', year: 'numeric' }))}</h4>
        <button class="btn sm" data-month="1" aria-label="เดือนถัดไป">›</button></div>
      <div class="cal" style="margin-top:12px">${cells}</div>
      <div class="list" style="margin-top:12px">${list.map(e => `<div class="item"><b>${esc(thDate(e.event_date))}</b> · ${esc(e.title)}
        ${e.body ? `<div class="small dim">${esc(e.body)}</div>` : ''}</div>`).join('') || '<div class="small dim center">เดือนนี้ไม่มีกิจกรรม</div>'}</div>`;
  }

  function bindCalendar(box, posts) {
    let month = new Date(); month.setDate(1);
    const draw = () => {
      box.innerHTML = calendarHtml(posts, month);
      $$('[data-month]', box).forEach(b => b.onclick = () => { month.setMonth(month.getMonth() + Number(b.dataset.month)); draw(); });
    };
    draw();
  }

  const newsHtml = posts => posts.filter(p => p.kind === 'news').map(p => `<div class="item">
      <div class="row between"><b>${esc(p.title)}</b><span class="small dim">${esc(thDate(p.created_at))}</span></div>
      <div class="small" style="white-space:pre-line">${esc(p.body)}</div>
      ${safeUrl(p.link) ? `<a class="small" href="${esc(p.link)}" target="_blank" rel="noopener">เปิดลิงก์</a>` : ''}
    </div>`).join('') || '<div class="dim center small">ยังไม่มีประกาศ</div>';

  const atomArt = `<svg viewBox="0 0 200 200" fill="none" aria-hidden="true">
    <g class="spin" stroke="#2f6cb3" stroke-width="2.5">
      <ellipse cx="100" cy="100" rx="86" ry="32" transform="rotate(30 100 100)"/>
      <ellipse cx="100" cy="100" rx="86" ry="32" transform="rotate(90 100 100)" stroke="#4f93d9"/>
      <ellipse cx="100" cy="100" rx="86" ry="32" transform="rotate(150 100 100)" stroke="#fff"/>
      <circle cx="174" cy="143" r="7" fill="#2f6cb3" stroke="none"/>
      <circle cx="100" cy="14" r="7" fill="#4f93d9" stroke="none"/>
      <circle cx="26" cy="143" r="7" fill="#fff" stroke="none"/>
    </g>
    <circle cx="100" cy="100" r="17" fill="#2f6cb3"/><circle cx="94" cy="94" r="5" fill="#fff" opacity=".7"/></svg>`;

  // ฟอร์มคำร้อง: kind = new (ลงทะเบียนใหม่) | fix (แก้ข้อมูลที่ผิด) ใช้ทั้งก่อนและหลังเข้าสู่ระบบ
  function requestForm(kind, v, send) {
    const isNew = kind === 'new';
    const inp = (label, name, val = '', attrs = '', full = false) =>
      `<div class="${full ? 'full' : ''}"><label class="f">${label}</label><input name="${name}" value="${esc(val)}" ${attrs}></div>`;
    const m = modal(isNew ? 'ส่งคำร้องลงทะเบียนนักเรียน' : 'ขอแก้ไขข้อมูล', `<form class="form" id="rf">
      <div class="full small dim">${isNew ? 'กรอกข้อมูลให้ถูกต้อง ครูจะตรวจสอบและอนุมัติก่อน แล้วจึงเข้าสู่ระบบได้' : 'กรอกเฉพาะข้อมูลที่ถูกต้อง ครูจะตรวจสอบก่อนแก้ให้'}</div>
      ${inp('รหัสนักเรียน 5 หลัก', 'sid', v.sid || '', 'readonly')}
      ${inp(isNew ? 'เลขบัตรประชาชน 13 หลัก' : 'เลขบัตรประชาชนที่ถูกต้อง (กรอกเมื่อข้อมูลเดิมผิดเท่านั้น)', 'cid', '', `maxlength="13" autocomplete="off" inputmode="numeric" ${isNew ? 'required minlength="13"' : ''}`)}
      <div><label class="f">ชั้น</label><select name="grade" required>${['ม.1','ม.2','ม.3','ม.4','ม.5','ม.6'].map(g => `<option ${g === (v.grade || 'ม.6') ? 'selected' : ''}>${g}</option>`).join('')}</select></div>
      ${inp('ห้อง', 'room', v.room || '', 'required maxlength="5" inputmode="numeric"')}
      ${inp('เลขที่', 'no', v.no ?? '', 'inputmode="numeric" maxlength="3"')}${inp('คำนำหน้า', 'prefix', v.prefix || '', 'maxlength="20" placeholder="เช่น นาย / นางสาว / ด.ช."')}
      ${inp('ชื่อ', 'first_name', v.first_name || '', 'required maxlength="60"')}${inp('สกุล', 'last_name', v.last_name || '', 'maxlength="60"')}
      ${inp('ชื่อเล่น', 'nickname', v.nickname || '', 'maxlength="30"')}
      ${inp('หมายเหตุถึงครู (ถ้ามี)', 'note', '', 'maxlength="300"', true)}</form>`,
      { foot: '<button class="btn" data-close>ยกเลิก</button><button class="btn primary" form="rf">ส่งคำร้อง</button>' });
    $('#rf', m.el).onsubmit = e => {
      e.preventDefault();
      const p = Object.fromEntries([...new FormData(e.target)].map(([k, x]) => [k, String(x).trim()]));
      busy($('button[form=rf]', m.el), async () => { await send({ ...p, kind }); m.close(); toast('ส่งคำร้องแล้ว รอครูอนุมัติ', 'ok'); });
    };
  }

  function checkBox(box) {
    box.innerHTML = `<h3>ยังไม่มีข้อมูล หรือข้อมูลไม่ถูกต้อง?</h3>
      <div class="small dim">ใส่รหัสนักเรียนเพื่อตรวจว่ามีข้อมูลในระบบไหม ถ้าไม่มีหรือผิดส่งคำร้องให้ครูได้</div>
      <form class="row" id="chk"><input id="csid" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" placeholder="รหัส 5 หลัก" required autocomplete="off" style="flex:1;min-width:120px">
        <button class="btn">ตรวจสอบ</button></form><div id="chk-res" class="stack"></div>`;
    $('#chk', box).onsubmit = e => {
      e.preventDefault();
      busy($('#chk button', box), async () => {
        const sid = $('#csid', box).value.trim();
        const r = await Api.rpc('public_check_sid', { p_sid: sid });
        const out = $('#chk-res', box);
        const send = p => Api.rpc('public_request_submit', { p });
        if (r.request === 'pending') { out.innerHTML = '<div class="card ok-note">คำร้องของรหัสนี้ส่งแล้ว กำลังรอครูอนุมัติ</div>'; return; }
        const rej = r.request === 'rejected' ? `<div class="small" style="color:var(--bad)">คำร้องครั้งก่อนไม่ได้รับอนุมัติ${r.note ? ': ' + esc(r.note) : ''}</div>` : '';
        out.innerHTML = r.exists
          ? `${rej}<div>✓ มีข้อมูลของรหัส ${esc(sid)} ในระบบแล้ว เข้าสู่ระบบด้านบนได้เลย</div><button class="btn" id="go-fix">ข้อมูลไม่ถูกต้อง ขอแก้ไข</button>`
          : `${rej}<div>ไม่พบรหัส ${esc(sid)} ในระบบ</div><button class="btn primary" id="go-new">ส่งคำร้องลงทะเบียน</button>`;
        if (r.exists) $('#go-fix', out).onclick = () => requestForm('fix', { sid }, send);
        else $('#go-new', out).onclick = () => requestForm('new', { sid }, send);
      });
    };
  }

  async function landing() {
    const home = await Api.rpc('public_home');
    const s = home.settings;
    document.title = s.site || 'Physics Hub';
    header('');
    $('#app').className = '';
    $('#app').innerHTML = `<div class="split">
      <div class="stack">
        <div class="art">${atomArt}
          <h2>${esc(s.site || 'Physics Hub')}</h2>
          <div class="small">${esc(s.teacher)}${s.line ? ` · LINE: ${esc(s.line)}` : ''}</div>
          ${s.quote ? `<div>“${esc(s.quote)}”</div>` : ''}
        </div>
        <form class="card stack" id="login">
          <h3>เข้าสู่ระบบนักเรียน</h3>
          <div><label class="f" for="sid">เลขประจำตัวนักเรียน 5 หลัก</label>
            <input id="sid" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" required autocomplete="off"></div>
          <div><label class="f" for="cid">เลขประจำตัวประชาชน 13 หลัก</label>
            <input id="cid" type="password" maxlength="13" minlength="13" required autocomplete="off"></div>
          <button class="btn primary">เข้าสู่ระบบ</button>
          <a href="#/t" class="small center">สำหรับครูผู้สอน</a>
        </form>
        <div class="card stack" id="reqbox"></div>
      </div>
      <div class="stack">
        <div class="card"><h3 style="margin-bottom:12px">ประกาศ</h3><div class="list">${newsHtml(home.posts)}</div></div>
        <div class="card" id="cal"></div>
      </div></div>`;
    bindCalendar($('#cal'), home.posts);
    checkBox($('#reqbox'));
    $('#login').onsubmit = e => {
      e.preventDefault();
      busy($('#login button'), async () => {
        const res = await Api.rpc('student_login', { p_sid: $('#sid').value.trim(), p_cid: $('#cid').value.trim() });
        if (res.error) return toast(res.error === 'locked' ? 'ใส่ผิดหลายครั้ง กรุณารอ 15 นาที หรือแจ้งครู' : 'รหัสนักเรียนหรือเลขบัตรไม่ถูกต้อง', 'bad');
        Store.token = res.token;
        view = 'home';
        App.render();
      });
    };
  }

  const subjectPosts = () => data.posts.map(p => {
    const sub = data.subjects.find(s => s.id === p.subject_id);
    return sub ? { ...p, title: `[${sub.code}] ${p.title}` } : p;
  });
  const canDo = q => q.status === 'open' && q.questions > 0 && (q.resume || q.attempts.length < q.max_attempts);
  // ยังไม่เคยส่งหรือค้างอยู่ = งานที่รอทำ
  const waiting = () => data.subjects.flatMap(s => s.quizzes).filter(q => canDo(q) && (q.resume || !q.attempts.length)).length
    + data.subjects.flatMap(s => s.videos).filter(v => v.status === 'open' && !v.done).length;
  // ห้อง Quiz Live ที่ครูเปิดอยู่ (ยังไม่จบ)
  const liveOpen = () => data.subjects.flatMap(s => s.lives || []).filter(l => l.status !== 'ended').length;

  // วิดีโอ แล้วแบบทดสอบ (Quiz Live อยู่ในหน้าของตัวเอง)
  const activities = s => [
    ...(typeof VideoStudent !== 'undefined' ? s.videos.map(v => VideoStudent.card(v)) : []),
    ...s.quizzes.map(quizCard)].join('') || '<div class="card empty">ยังไม่มีกิจกรรมที่เปิดให้ทำ</div>';

  function dots(got, max) {
    const total = 20, on = max > 0 ? Math.round(got / max * total) : 0;
    return `<div class="dots" role="img" aria-label="ได้ ${num(got)} จาก ${num(max)}">${Array.from({ length: total }, (_, i) => `<i class="${i < on ? 'on' : ''}"></i>`).join('')}</div>`;
  }

  function itemsModal(subject, period) {
    const items = subject.items.filter(i => i.period === period);
    const sum = key => items.reduce((t, i) => t + Number(i[key] || 0), 0);
    modal(`คะแนน${PERIODS[period - 1]} · ${subject.code}`, items.length ? `<div class="wrap"><table>
      <thead><tr><th>รายการ</th><th class="num">เต็ม</th><th class="num">ได้</th></tr></thead><tbody>
      ${items.map(i => `<tr><td style="white-space:normal">${esc(i.title)}
        ${i.description ? `<div class="small dim">${esc(i.description)}</div>` : ''}
        ${i.due ? `<div class="small dim">กำหนดส่ง ${esc(thDate(i.due))}</div>` : ''}</td>
        <td class="num">${num(i.max)}</td><td class="num"><b>${i.score === null ? '-' : num(i.score)}</b></td></tr>`).join('')}
      <tr><td><b>รวม (เต็มของช่วงนี้ ${PERIOD_MAX[period - 1]})</b></td><td class="num">${num(sum('max'))}</td><td class="num"><b>${num(sum('score'))}</b></td></tr>
      </tbody></table></div>` : '<div class="empty">ครูยังไม่ได้เพิ่มรายการคะแนนช่วงนี้</div>');
  }

  // วงกลมซ้ายบน: รูปโปรไฟล์จากลิงก์ที่ครูวางไว้ (โหลดไม่ได้ / ไม่มีรูป = อักษรแรกของชื่อ)
  function topAvatar(u) {
    const ch = esc((u.nickname || u.first_name || '?').trim().charAt(0));
    return u.photo ? `<img src="${esc(u.photo)}" alt="" referrerpolicy="no-referrer" data-ch="${ch}">` : ch;
  }

  // เอกสารการเรียนของวิชานี้ (ครูแนบเป็นลิงก์)
  function docsModal(subject) {
    const docs = (data.docs || []).filter(d => d.subject_id === subject.id);
    modal(`เอกสารการเรียน · ${subject.code}`, docs.length ? `<div class="list">${docs.map(d => `<div class="news-item">
      <b>${/drive\.google\.com\/drive\/(u\/\d+\/)?folders\//.test(d.url) ? '📁 ' : ''}${esc(d.title)}</b>${d.note ? `<div class="small dim">${esc(d.note)}</div>` : ''}
      <div style="margin-top:8px"><a class="btn sm primary" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">${/\/folders\//.test(d.url) ? 'เปิดโฟลเดอร์' : 'เปิดเอกสาร'}</a></div></div>`).join('')}</div>`
      : '<div class="empty">ครูยังไม่ได้แนบเอกสารในวิชานี้</div>');
  }

  // อันดับ Quiz Live ในห้อง: 10 อันดับแรก + อันดับของตัวเอง
  async function rankModal(subject) {
    const m = modal(`อันดับ Quiz · ${subject.code}`, '<div class="empty">กำลังโหลด…</div>');
    try {
      const d = await Api.rpc('live_leaderboard', { p_token: Store.token, p_subject: subject.id });
      const body = $('.dbody', m.el) || m.el;
      if (!d) { body.innerHTML = '<div class="empty">ยังไม่มีรอบที่นับคะแนน</div>'; return; }
      const me = d.me ? `<div class="card" style="margin-top:10px"><b>อันดับของคุณ ${num(d.me.rank)} จาก ${num(d.of)} คนในห้อง</b><div class="small dim">${num(d.me.points)} แต้ม · คะแนน Quiz ${num(d.me.score)} / ${QUIZ_MAX}</div></div>` : '';
      body.innerHTML = `<div class="list">${d.top.map(x => `<div class="row between rank-row ${x.me ? 'me-row' : ''}">
        <span class="rk">${x.rank <= 3 ? ['🥇', '🥈', '🥉'][x.rank - 1] : x.rank}</span><span class="grow">${esc(x.name)}${x.me ? ' (คุณ)' : ''}</span>
        <b>${num(x.points)}</b><span class="small dim"> แต้ม</span></div>`).join('')}</div>${me}`;
    } catch (e) { m.close(); toast(e.message, 'bad'); }
  }

  // การ์ดต้อนรับ: คำทักทายตามเวลา ชื่อ ชั้น เลขที่ เลขประจำตัว ภาคเรียน / ปีการศึกษา (ไม่มีข้อมูล = -)
  function greetCard(u) {
    const h = new Date().getHours();
    const [hello, icon] = h >= 4 && h < 11 ? ['สวัสดีตอนเช้า', 'sun'] : h < 13 && h >= 11 ? ['สวัสดีตอนเที่ยง', 'sun'] : h >= 13 && h < 17 ? ['สวัสดีตอนบ่าย', 'sun'] : h >= 17 && h < 22 ? ['สวัสดีตอนเย็น', 'moon'] : ['สวัสดีตอนดึก', 'moon'];
    const st = data.settings || {};
    const dash = v => (v === null || v === undefined || String(v).trim() === '') ? '-' : esc(String(v).trim());
    return `<div class="greet" aria-label="ข้อมูลส่วนตัว">
      <div class="g1">${ICON[icon]}<span>${hello}</span></div>
      <div class="g2">${esc(fullName(u))}${u.nickname ? ` <span class="nick">(${esc(u.nickname)})</span>` : ''}</div>
      <div class="g3"><span>${ICON.calendar}ชั้น ${dash(roomOf(u))} · เลขที่ ${dash(u.no)} · เลขประจำตัว ${dash(u.sid)}</span></div>
      <div class="g3"><span>${ICON.award}ภาคเรียน ${dash(st.term)} · ปีการศึกษา ${dash(st.year)}</span></div>
      <div class="g3"><button class="greetlink" data-fixreq>ข้อมูลไม่ถูกต้อง? ขอแก้ไข</button></div></div>`;
  }

  function homeView(s, subjectBar = '') {
    const st = s.stats;
    const open = s.quizzes.filter(canDo).length + s.videos.filter(v => v.status === 'open' && !v.done).length;
    const pct = s.max > 0 ? Math.round(s.total * 100 / s.max) : 0;
    const stat = (icon, label, value) => `<div class="card stat">${ICON[icon]}<div class="small dim">${label}</div><div class="v">${value}</div></div>`;
    const q = s.quiz;
    const u = data.student, C = 2 * Math.PI * 45, arc = Math.max(0, Math.min(1, Number(s.total) / (Number(s.max) || 100))) * C;
    return `<div class="card hub">${greetCard(u)}${subjectBar}
      <div class="ring" role="img" aria-label="คะแนนรวม ${num(s.total)} จาก ${num(s.max)}">
        <svg viewBox="0 0 100 100" fill="none"><defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style="stop-color:var(--ring-a)"/><stop offset=".55" style="stop-color:var(--ring-b)"/><stop offset="1" style="stop-color:var(--ring-c)"/></linearGradient></defs>
          <circle class="trk" cx="50" cy="50" r="45" stroke-width="7"/>
          <circle cx="50" cy="50" r="45" stroke="url(#rg)" stroke-width="7" stroke-linecap="round" stroke-dasharray="${arc.toFixed(1)} ${C.toFixed(1)}" ${arc < 1 ? 'opacity="0"' : ''}/></svg>
        <div class="in"><div class="n">${num(s.total)}</div><div class="of">/ ${num(s.max)} คะแนนรวม</div></div></div>
      <div class="grades">
        <div class="g"><div class="k">เกรดปัจจุบัน</div><div class="v">${esc(s.grade ?? '-')}</div><div class="small dim">คิดเป็น ${num(s.total)}%</div></div>
        <div class="g"><div class="k">เกรดที่คาดว่าจะได้</div><div class="v">${esc(s.expected_grade ?? '-')}</div><div class="small dim">${s.expected_pct != null ? 'ถ้าได้อัตราเดิมต่อไป ≈ ' + num(s.expected_pct) + '%' : 'ยังไม่มีคะแนนให้คำนวณ'}</div></div></div>
      <button class="card click" data-attendance style="width:100%"><div class="row between"><div><b>การมาเรียนของฉัน</b><div class="small dim">ดูว่าคาบไหนมา คาบไหนขาด (จาก Quiz Live และที่ครูเช็คให้)</div></div><span>›</span></div></button>
      <div class="two">
        <button class="card click" data-docs><b>เอกสารการเรียน</b><div class="small dim">${(data.docs || []).filter(d => d.subject_id === s.id).length} รายการ</div></button>
        <button class="card click" data-rank><b>อันดับ Quiz ในห้อง</b><div class="small dim">ดูอันดับ แข่งกับเพื่อน</div></button>
      </div>
      <div class="two">
        ${stat('percent', 'คะแนน Quiz Live เสริม', s.quiz ? `${num(s.quiz.score)} / ${QUIZ_MAX}` : '-')}
        ${st && st.rank ? stat('trophy', 'อันดับในห้อง', `${st.rank} / ${st.of}`) : stat('quiz', 'กิจกรรมที่รอทำ', open)}
      </div>
      <h3 style="margin-top:6px">คะแนนแต่ละช่วง</h3>
      <div class="two">${PERIODS.map((p, i) => {
        const items = s.items.filter(x => x.period === i + 1);
        const got = items.filter(x => x.score !== null);
        const sum = got.reduce((t, x) => t + Number(x.score), 0), cap = PERIOD_MAX[i];
        return `<button class="card click" data-period="${i + 1}"><div class="small">${p}</div>
          <div class="big">${got.length ? num(sum) : '-'}<span class="small dim"> / ${cap}</span></div>${dots(sum, cap)}</button>`;
      }).join('')}
        <button class="card click" data-route="live" style="grid-column:1/-1"><div class="small">Quiz Live</div>
          <div class="big">${q ? num(q.score) : '-'}<span class="small dim"> / ${QUIZ_MAX}</span></div>${dots(q ? Number(q.score) : 0, QUIZ_MAX)}
          <div class="small dim">${q ? `${num(q.points)} แต้ม · อันดับ ${q.rank}/${q.of} ในห้อง` : 'ยังไม่มีรอบที่นับคะแนน'}</div></button></div>
      ${st && st.of ? `<div class="card"><h4>สถิติห้อง</h4><div class="row between" style="margin-top:8px">
        ${[['สูงสุด', st.max], ['ต่ำสุด', st.min], ['เฉลี่ย', st.mean], ['S.D.', st.sd]].map(x => `<div class="center"><div class="small dim">${x[0]}</div><b>${num(x[1])}</b></div>`).join('')}</div></div>` : ''}</div>`;
  }

  const ansText = a => a === null || a === undefined || a === '' ? '(ไม่ได้ตอบ)' : Array.isArray(a) ? a.join(', ') : String(a);
  async function reviewModal(q, no) {
    const r = await Api.rpc('quiz_review', { p_token: Store.token, p_quiz: q.id, p_no: no });
    modal(`ผลการทำ · ${q.title} · ครั้งที่ ${no}`, `<div class="stack">
      <div class="small dim">เห็นเฉพาะว่าถูกหรือผิด ไม่แสดงเฉลย</div>
      ${r.map(x => `<div class="card stack"><h4>ข้อ ${x.n}. ${esc(x.title)}</h4>${x.parts.map(p => {
        const full = Number(p.got) >= Number(p.points), none = Number(p.got) <= 0;
        return `<div class="item"><div class="row between"><span>${esc(p.label || 'คำตอบ')}</span>
          <span class="badge ${full ? 'ok' : none ? 'bad' : 'warn'}">${full ? '✓ ถูก' : none ? '✗ ผิด' : 'ได้บางส่วน'} · ${num(p.got)}/${num(p.points)}</span></div>
          <div class="small dim">คำตอบของคุณ: ${esc(ansText(p.answer))}</div></div>`;
      }).join('')}</div>`).join('') || '<div class="card empty">ไม่มีข้อมูล</div>'}</div>`, { wide: true });
  }

  function quizCard(q) {
    const done = q.attempts.length;
    const best = done ? Math.max(...q.attempts.map(a => Number(a.score))) : null;
    return `<div class="card stack">
      <div class="row between"><h3 class="grow">${esc(q.title)}</h3>
        <span class="badge ${done ? 'ok' : 'warn'}">ทำแล้ว ${done}/${q.max_attempts} ครั้ง</span></div>
      ${q.description ? `<div class="small dim">${esc(q.description)}</div>` : ''}
      <div class="small dim">${q.questions} ข้อ · ${num(q.points)} คะแนน</div>
      ${best !== null ? `<div><div class="small">ได้สูงสุด</div><div class="big">${num(best)}<span class="small dim"> / ${num(q.points)}</span></div>${dots(best, Number(q.points))}</div>` : ''}
      ${q.attempts.map(a => `<div class="item small row between"><span>ครั้งที่ ${a.no}: <b>${num(a.score)}/${num(a.max)}</b> · ใช้เวลา ${clock(a.seconds)}</span><button class="btn sm" data-review="${esc(q.id)}" data-no="${a.no}">ดูว่าผิดข้อไหน</button></div>`).join('')}
      <button class="btn primary" data-quiz="${esc(q.id)}" ${canDo(q) ? '' : 'disabled'}>
        ${q.status !== 'open' ? 'ปิดแล้ว' : q.resume ? 'ทำต่อ' : done >= q.max_attempts ? 'ครบจำนวนครั้งแล้ว' : 'เริ่มทำ'}</button>
    </div>`;
  }

  function draw() {
    const s = data.subjects.find(x => x.id === subjectId);
    const posts = subjectPosts();
    const picker = view === 'news' || data.subjects.length < 1 ? '' : `<div class="tabs">${data.subjects.map(x =>
      `<button class="tab ${x.id === subjectId ? 'on' : ''}" data-subject="${esc(x.id)}"><span class="pin" style="background:${esc(x.color)}"></span>${esc(x.code)}</button>`).join('')}</div>`;
    let body;
    if (view === 'news') body = `<div class="card" id="cal"></div><div class="card"><h3 style="margin-bottom:12px">ประกาศ</h3><div class="list">${newsHtml(posts)}</div></div>`;
    else if (!s) body = '<div class="card empty">ยังไม่ได้ลงทะเบียนในรายวิชาใด กรุณาแจ้งครูผู้สอน</div>';
    else if (view === 'quiz') body = `<h2 class="center">${esc(s.name)}</h2>${activities(s)}`;
    else body = homeView(s, `<div class="hubsub">${picker}<div class="center small dim">${esc(s.name)}${s.credit ? ' · ' + esc(s.credit) : ''}</div></div>`);

    const n = waiting(), nl = liveOpen();
    const navBtn = (id, icon, label, count) => `<button data-nav="${id}" class="${view === id ? 'on' : ''}" ${view === id ? 'aria-current="page"' : ''}>${ICON[icon]}${label}${count ? `<span class="count">${count}</span>` : ''}</button>`;
    const liveBtn = `<button data-route="live">${ICON.live}Quiz Live${nl ? `<span class="count">${nl}</span>` : ''}</button>`;
    $('#app').className = 'has-nav';
    $('#app').innerHTML = `<div class="stack column">${view === 'home' && s ? '' : picker}${body}</div>
      <nav class="nav">${navBtn('news', 'calendar', 'ปฏิทิน')}${navBtn('home', 'home', 'คะแนน')}${navBtn('quiz', 'quiz', 'กิจกรรม', n)}${liveBtn}</nav>`;

    const go = v => { view = v; draw(); window.scrollTo(0, 0); };
    $$('[data-nav]').forEach(b => b.onclick = () => go(b.dataset.nav));
    $$('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
    $$('[data-attendance]').forEach(b => b.onclick = () => LiveStudent.attendancePage());
    $$('[data-docs]').forEach(b => b.onclick = () => docsModal(s));
    $$('[data-rank]').forEach(b => b.onclick = () => rankModal(s));
    $$('[data-route]').forEach(b => b.onclick = () => App.go(b.dataset.route));
    $$('[data-subject]').forEach(b => b.onclick = () => { subjectId = b.dataset.subject; draw(); });
    $$('[data-period]').forEach(b => b.onclick = () => itemsModal(s, Number(b.dataset.period)));
    $$('[data-quiz]').forEach(b => b.onclick = () => Quiz.intro(s.quizzes.find(q => q.id === b.dataset.quiz)));
    $$('[data-fixreq]').forEach(b => b.onclick = () => requestForm('fix', data.student, p => Api.rpc('student_request_fix', { p_token: Store.token, p })));
    $$('[data-review]').forEach(b => b.onclick = () => busy(b, () => reviewModal(s.quizzes.find(q => q.id === b.dataset.review), Number(b.dataset.no))));
    if (view === 'news') bindCalendar($('#cal'), posts);
  }

  async function home() {
    data = await Api.rpc('student_home', { p_token: Store.token });
    const u = data.student;
    if (!data.subjects.some(s => s.id === subjectId)) subjectId = data.subjects[0]?.id || null;
    document.title = data.settings.site || 'Physics Hub';
    const seenKey = 'ph-news-seen';
    const newsPosts = () => data.posts.filter(p => p.kind === 'news');
    const unread = () => { const seen = localStorage.getItem(seenKey) || ''; return newsPosts().filter(p => p.created_at > seen).length; };
    const bellDot = () => { const n = unread(); return n ? `<span class="dot">${n > 9 ? '9+' : n}</span>` : ''; };
    header(fullName(u), `ชั้น ${roomOf(u)} เลขที่ ${u.no ?? '-'} · ${u.sid}`,
      `<button class="round" id="bell" aria-label="แจ้งเตือนข่าวสาร" title="ข่าวสาร">${ICON.bell}${bellDot()}</button>`,
      topAvatar(u),
      `<button class="round" id="out" aria-label="ออกจากระบบ" title="ออกจากระบบ">${ICON.logout}</button>`, true);
    $$('#top .logo img').forEach(i => { i.onerror = () => i.replaceWith(document.createTextNode(i.dataset.ch || '?')); });
    $('#bell').onclick = () => {
      modal('ข่าวสาร', newsPosts().length ? `<div>${newsPosts().map(p => `<div class="news-item"><div class="row between"><b>${esc(p.title)}</b><span class="small dim">${esc(thDate(p.created_at))}</span></div>
        <div class="small" style="white-space:pre-line">${esc(p.body)}</div>${safeUrl(p.link) ? `<a class="small" href="${esc(p.link)}" target="_blank" rel="noopener">เปิดลิงก์</a>` : ''}</div>`).join('')}</div>` : '<div class="empty">ยังไม่มีข่าวสาร</div>');
      const latest = newsPosts().map(p => p.created_at).sort().pop();
      if (latest) localStorage.setItem(seenKey, latest);
      $('#bell .dot')?.remove();
    };
    $('#out').onclick = () => busy($('#out'), async () => {
      await Api.rpc('student_logout', { p_token: Store.token });
      Store.token = null; subjectId = null; view = 'home';
      App.go('');
    });
    draw();
  }

  return { landing, home };
})();
