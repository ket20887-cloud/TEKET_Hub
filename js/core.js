// ของใช้ร่วม: ข้อความ หน้าต่าง การเรียกฐานข้อมูล และการเปลี่ยนหน้า
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => v === null || v === undefined || v === '' ? '-' : String(Math.round(Number(v) * 100) / 100);
const PERIODS = ['ก่อนกลางภาค', 'กลางภาค', 'หลังกลางภาค', 'ปลายภาค'];
const PERIOD_MAX = [20, 20, 30, 30];   // คะแนนเต็มแต่ละช่วง (คงที่ ตรงกับ private.period_max)
const QUIZ_MAX = 10;                    // Quiz Live เต็ม 10 รวมทั้งหมด 110
const clock = sec => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const thDate = d => d ? new Date(d).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }) : '';
const fullName = s => `${s.prefix || ''}${s.first_name} ${s.last_name || ''}`.trim();
const roomOf = s => `${s.grade}/${s.room}`;
const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : '';

// ข้อความโจทย์ยอมให้ใช้แท็กจัดรูปแบบง่าย ๆ เท่านั้น
function safeHtml(html) {
  const allow = new Set(['STRONG', 'B', 'EM', 'I', 'U', 'SUB', 'SUP', 'BR', 'P', 'UL', 'OL', 'LI', 'CODE']);
  const walk = node => [...node.childNodes].map(c => {
    if (c.nodeType === 3) return esc(c.textContent);
    if (c.nodeType !== 1 || ['SCRIPT', 'STYLE'].includes(c.tagName)) return '';
    const t = c.tagName.toLowerCase();
    if (!allow.has(c.tagName)) return walk(c);
    return t === 'br' ? '<br>' : `<${t}>${walk(c)}</${t}>`;
  }).join('');
  return walk(new DOMParser().parseFromString(String(html || ''), 'text/html').body);
}

function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), type === 'bad' ? 6000 : 3200);
}

// หน้าต่าง: ปิดด้วย ✕ / ยกเลิก / Esc เท่านั้น (แตะพื้นหลังไม่ปิด กันข้อมูลหาย)
function modal(title, body, { foot = '', wide = false, onClose } = {}) {
  const el = document.createElement('div');
  el.className = 'scrim';
  el.innerHTML = `<div class="dialog ${wide ? 'lg' : ''}" role="dialog" aria-modal="true">
    <div class="dhead"><h3 class="grow">${esc(title)}</h3><button class="x" type="button" data-close aria-label="ปิด">✕</button></div>
    <div class="dbody">${body}</div>${foot ? `<div class="dfoot">${foot}</div>` : ''}</div>`;
  document.body.appendChild(el);
  document.body.classList.add('locked');
  const close = () => {
    el.remove();
    document.removeEventListener('keydown', onKey);
    if (!$('.scrim')) document.body.classList.remove('locked');
    if (onClose) onClose();
  };
  const onKey = e => { if (e.key === 'Escape' && [...$$('.scrim')].pop() === el) close(); };
  document.addEventListener('keydown', onKey);
  el.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
  return { el, close };
}

function ask(text, { ok = 'ยืนยัน', danger = false } = {}) {
  return new Promise(resolve => {
    let answer = false;
    const m = modal('ยืนยัน', `<p style="white-space:pre-line;margin:0">${esc(text)}</p>`, {
      foot: `<button class="btn" data-close>ยกเลิก</button><button class="btn ${danger ? 'red' : 'primary'}" data-ok>${esc(ok)}</button>`,
      onClose: () => resolve(answer)
    });
    $('[data-ok]', m.el).onclick = () => { answer = true; m.close(); };
  });
}

// กดปุ่มแล้วล็อกไว้ระหว่างทำงาน แสดงข้อผิดพลาดเป็นข้อความ
async function busy(button, fn) {
  if (button) button.disabled = true;
  try { return await fn(); }
  catch (e) { toast(e.message || String(e), 'bad'); }
  finally { if (button) button.disabled = false; }
}

const Api = (() => {
  const live = !!CONFIG.url;
  const sb = live ? window.supabase.createClient(CONFIG.url, CONFIG.key) : null;
  const DEV_TEACHER = '00000000-0000-4000-8000-000000000001';

  async function rpc(fn, args = {}) {
    if (live) {
      const { data, error } = await sb.rpc(fn, args);
      if (error) throw Object.assign(new Error(error.message), { code: error.code });
      return data;
    }
    const res = await fetch('rpc/' + fn, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(sessionStorage.getItem('hub-dev') ? { 'x-dev-user': DEV_TEACHER } : {}) },
      body: JSON.stringify(args)
    });
    const body = await res.json();
    if (!res.ok) throw Object.assign(new Error(body.message), { code: body.code });
    return body.data;
  }
  async function teacherSignIn(email, password) {
    if (!live) { sessionStorage.setItem('hub-dev', '1'); return; }
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw new Error('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
  }
  async function teacherSignOut() {
    if (!live) sessionStorage.removeItem('hub-dev');
    else await sb.auth.signOut();
  }
  async function hasTeacherSession() {
    if (!live) return !!sessionStorage.getItem('hub-dev');
    return !!(await sb.auth.getSession()).data.session;
  }
  return { rpc, teacherSignIn, teacherSignOut, hasTeacherSession, live };
})();

const Store = {
  get token() { return sessionStorage.getItem('hub-token'); },
  set token(v) { v ? sessionStorage.setItem('hub-token', v) : sessionStorage.removeItem('hub-token'); }
};

const svg = d => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  home: svg('<path d="M3 11 12 3l9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>'),
  calendar: svg('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  quiz: svg('<path d="M14 4H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-7"/><path d="m18 3 3 3-9 9-4 1 1-4z"/>'),
  logout: svg('<path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4"/><path d="m15 8 4 4-4 4M19 12H9"/>'),
  award: svg('<circle cx="12" cy="9" r="6"/><path d="m9 14-2 7 5-3 5 3-2-7"/>'),
  trophy: svg('<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H4a4 4 0 0 0 4 5M16 6h4a4 4 0 0 1-4 5M12 13v4M8 21h8"/>'),
  live: svg('<circle cx="12" cy="12" r="2"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2"/>'),
  bell: svg('<path d="M6 9a6 6 0 0 1 12 0c0 6 2 7.5 2 7.5H4S6 15 6 9z"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
  sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  moon: svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>'),
  percent: svg('<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>'),
  atom: svg('<circle cx="12" cy="12" r="1.6" fill="currentColor"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(30 12 12)"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(150 12 12)"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(90 12 12)"/>')
};

// badge = ตัวอักษรในวงกลมซ้าย (ค่าเริ่มต้นเป็นรูปอะตอม)
// แถบหัวค้างบนสุด: ปุ่มของหน้า (แจ้งเตือน) → สลับโหมดสว่าง/มืด → ปุ่มท้าย (ออก)
const Theme = {
  get: () => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  icon() { return this.get() === 'dark' ? ICON.sun : ICON.moon; },
  set(t) {
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem('ph-theme', t); } catch (e) { /* ใช้ได้ต่อโดยไม่จำค่า */ }
    const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'dark' ? '#131417' : '#f6f3f9';
    $$('[data-theme-toggle]').forEach(b => { b.innerHTML = this.icon(); b.setAttribute('aria-label', t === 'dark' ? 'เปลี่ยนเป็นโหมดสว่าง' : 'เปลี่ยนเป็นโหมดมืด'); });
  },
  toggle() { this.set(this.get() === 'dark' ? 'light' : 'dark'); }
};
document.addEventListener('click', e => { if (e.target.closest('[data-theme-toggle]')) Theme.toggle(); });

function header(title, sub, actions = '', badge = '', after = '', quiet = false) {
  const label = Theme.get() === 'dark' ? 'เปลี่ยนเป็นโหมดสว่าง' : 'เปลี่ยนเป็นโหมดมืด';
  const theme = `<button class="round" data-theme-toggle aria-label="${label}" title="สว่าง / มืด">${Theme.icon()}</button>`;
  $('#top').innerHTML = `<div class="bar">${title ? `<div class="logo">${badge || ICON.atom}</div>
    ${quiet ? '<div class="grow"></div>' : `<div class="grow"><b>${esc(title)}</b><small>${esc(sub)}</small></div>`}` : '<div class="grow"></div>'}${actions}${theme}${after}</div>`;
}

const App = {
  cleanup: null,
  async render() {
    if (this.cleanup) { this.cleanup(); this.cleanup = null; }
    $$('.scrim').forEach(s => s.remove());
    document.body.classList.remove('locked');
    const [page, arg] = location.hash.replace(/^#\/?/, '').split('/');
    $('#app').className = '';
    try {
      if (page === 't') await Teacher.render(arg);
      else if (Store.token && page === 'quiz') await Quiz.render(arg);
      else if (Store.token && page === 'video' && typeof VideoStudent !== 'undefined') await VideoStudent.render(arg);
      else if (Store.token && page === 'live' && typeof LiveStudent !== 'undefined') await LiveStudent.render(arg);
      else if (Store.token) await Student.home();
      else await Student.landing();
    } catch (e) {
      if (e.code === '28000') { Store.token = null; toast(e.message, 'bad'); return this.go(''); }
      header('');
      $('#app').innerHTML = `<div class="empty">${esc(e.message)}<p><button class="btn" onclick="App.render()">ลองอีกครั้ง</button></p></div>`;
    }
  },
  go(hash) {
    if (location.hash.replace(/^#\/?/, '') === hash) return this.render();
    location.hash = '#/' + hash;
  },
  start() {
    window.addEventListener('hashchange', () => this.render());
    this.render();
  }
};
