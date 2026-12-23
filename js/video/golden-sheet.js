// คำถามนาทีทอง sheet + result toast (DOM). The state lives in js/lib/golden.js (pure, tested).
// The student page feeds every heartbeat / lesson_load reply into server(payload, sentAt); this module shows the
// sheet above anything else (a normal question sheet stays underneath, untouched), runs the countdown, sends the
// one answer (resending the SAME answer only inside the window after a lost reply), asks the server via `poll`
// while it waits for its word, and shows the outcome as a short toast. It never grades and never reveals a key.
// No DOM access at import time: tests import this file in Node.
import { createGolden, POLL_MS } from './golden.js';

/** How long the result toast stays. */
export const TOAST_MS = 3500;
/** Pause before resending an answer whose reply was lost. */
export const RESEND_MS = 800;

// Static icon markup only (never data).
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2l2.6 5.5 6 .8-4.4 4.1 1.1 5.9L12 16.6l-5.3 2.9 1.1-5.9L3.4 9.5l6-.8z" fill="currentColor"/></svg>';

const pts = (n) => (Number.isInteger(n) ? String(n) : Number(n).toFixed(1).replace(/\.0$/, ''));

/** Thai toast text for an outcome {kind, points}. */
export function outcomeText(o) {
  switch (o && o.kind) {
    case 'right': return `ตอบทัน +${pts(Number(o.points) || 0)} คะแนน`;
    case 'wrong': return 'ตอบผิด ข้อนี้ได้ 0 คะแนน';
    case 'unknown': return 'ส่งคำตอบแล้ว ระบบบันทึกผลไว้ให้';
    default: return 'ไม่ทันเวลา ข้อนี้ได้ 0 คะแนน'; // missed / late
  }
}

const WAIT_TEXT = {
  sending: 'กำลังส่งคำตอบ…',
  lost: 'ส่งไม่สำเร็จ กำลังส่งคำตอบเดิมอีกครั้ง…',
  expired: 'หมดเวลา · กำลังรอผลจากระบบ…',
  waiting: 'ยังไม่ทราบว่าคำตอบถึงระบบหรือไม่ · กำลังรอผลจากระบบ…',
};

/**
 * @param {{ root: HTMLElement, h: Function, api: {goldenAnswer: Function}, session: string,
 *   clock?: () => number, onOpen?: Function, onClose?: (outcome) => void,
 *   stop?: (err) => boolean, poll?: () => Promise<any> }} o
 *   onOpen(replacing): pause the player (replacing = a second question took the open one's place); onClose: resume / continue; stop(err): true when err ended the lesson;
 *   poll: ask the server (a 'paused' heartbeat whose reply comes back through server()).
 */
export function createGoldenUi({ root, h, api, session, clock = () => performance.now(), onOpen, onClose, stop = () => false, poll = () => Promise.resolve() }) {
  const g = createGolden();
  let dead = false;
  let scrim = null;
  let els = null; // { section, secs, fill, answers, fb, inputs: [], hint }
  let tick = null;
  let polling = false;
  let lastPoll = -Infinity;
  let toastEl = null;
  let toastTimer = null;

  const star = (cls) => {
    const s = document.createElement('span');
    s.className = cls;
    s.innerHTML = STAR;
    return s;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function removeSheet() {
    clearInterval(tick);
    tick = null;
    scrim?.remove();
    scrim = null;
    els = null;
    if (!root.querySelector('.sheet-scrim')) document.body.classList.remove('sheet-open');
  }

  function toast(outcome) {
    toastEl?.remove();
    clearTimeout(toastTimer);
    const tone = outcome.kind === 'right' ? 'good' : outcome.kind === 'unknown' ? 'info' : 'bad';
    toastEl = h('div', { class: `gold-toast ${tone}`, attrs: { role: 'status', 'aria-live': 'polite' } },
      star('gold-toast-ic'),
      h('span', { class: 'gold-toast-t', text: 'นาทีทอง' }),
      h('span', { class: 'gold-toast-m', text: outcomeText(outcome) }));
    root.append(toastEl);
    toastTimer = setTimeout(() => {
      toastEl?.remove();
      toastEl = null;
    }, TOAST_MS);
  }

  function render() {
    if (!els) return;
    const v = g.view(clock());
    els.secs.textContent = String(Math.ceil(v.secs - 1e-9));
    els.fill.style.width = `${v.total > 0 ? Math.min(100, (v.secs / v.total) * 100) : 0}%`;
    scrim.classList.toggle('low', v.canAnswer && v.secs <= 5);
    scrim.classList.toggle('waiting', !v.canAnswer);
    for (const i of els.inputs) i.disabled = !v.canAnswer;
    els.answers.classList.toggle('busy', v.state === 'sending' || v.state === 'lost');
    const t = WAIT_TEXT[v.state] ?? els.hint;
    if (els.fb.textContent !== t) els.fb.textContent = t; // role=status: change only when it changes
    if (!v.canAnswer && document.activeElement && els.section.contains(document.activeElement) && document.activeElement.disabled) {
      els.section.focus({ preventScroll: true });
    }
    if (v.poll && !polling && clock() - lastPoll >= POLL_MS) {
      polling = true;
      lastPoll = clock();
      Promise.resolve().then(poll).catch(() => {}).finally(() => {
        polling = false;
      });
    }
  }

  function finish(act, notify) {
    removeSheet();
    toast(act.outcome);
    if (notify) onClose?.(act.outcome);
  }

  function handle(act) {
    if (dead || !act) return;
    if (act.type === 'open') {
      if (act.prev) {
        removeSheet();
        toast(act.prev.outcome);
      }
      openSheet(act.question, !!act.prev);
    } else if (act.type === 'resolved') {
      finish(act, true);
    }
    render();
  }

  async function sendLoop(id, value) {
    for (;;) {
      let act;
      try {
        const r = await api.goldenAnswer(session, id, value);
        if (dead) return;
        act = g.reply(id, r);
      } catch (e) {
        if (dead) return;
        if (stop(e)) return;
        act = g.failed(id, e, clock());
        if (act.type === 'retry') {
          render();
          await sleep(RESEND_MS);
          if (dead) return;
          const again = g.retry(id, clock());
          render();
          if (again) {
            value = again.value; // the SAME answer, never another one
            continue;
          }
          return; // out of the window: the sheet waits for the server (view.poll)
        }
      }
      handle(act);
      return;
    }
  }

  function answer(value, chosen) {
    const q = g.current();
    if (!q || !g.send(q.id, value, clock())) {
      render();
      return;
    }
    chosen?.classList.add('chosen');
    render();
    sendLoop(q.id, value);
  }

  function openSheet(q, replacing = false) {
    const answers = h('div', { class: 'answers' });
    const inputs = [];
    const fb = h('p', { class: 'sheet-feedback', attrs: { role: 'status' } });
    if (q.type === 'mc' || q.type === 'tf') {
      const opts = q.type === 'mc' ? (q.options ?? []).map((t, k) => [t, k]) : [['ถูก', true], ['ผิด', false]];
      const letters = 'กขคงจฉ';
      answers.classList.add(q.type);
      for (const [t, v] of opts) {
        const b = h('button', { class: 'opt', attrs: { type: 'button' } },
          q.type === 'mc' ? h('span', { class: 'opt-key', text: letters[v] ?? String(v + 1) }) : null,
          h('span', { class: 'opt-text', text: t }));
        b.addEventListener('click', () => answer(v, b));
        inputs.push(b);
        answers.append(b);
      }
    } else {
      const inp = h('input', { attrs: { type: 'text', autocomplete: 'off', placeholder: 'พิมพ์คำตอบ', 'aria-label': 'คำตอบ', maxlength: '200' } });
      const send = h('button', { class: 'btn primary', attrs: { type: 'submit' } }, h('span', { text: 'ส่งคำตอบ' }));
      const f = h('form', { class: 'short-form' }, inp, send);
      f.addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (!inp.value.trim()) {
          if (els) els.hint = 'พิมพ์คำตอบก่อนส่ง';
          render();
          return;
        }
        answer(inp.value, null);
      });
      // the 'type first' hint goes away as soon as something is typed
      inp.addEventListener('input', () => {
        if (els && els.hint) {
          els.hint = '';
          render();
        }
      });
      inputs.push(inp, send);
      answers.append(f);
    }
    const secs = h('span', { class: 'gold-secs' });
    const fill = h('span', { class: 'gold-fill' });
    const section = h('section', {
      class: 'sheet gold-sheet',
      attrs: { role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'gold-q', 'aria-describedby': 'gold-hint', tabindex: '-1' },
    },
    h('div', { class: 'sheet-top' },
      h('span', { class: 'badge gold-chip' }, star('gold-star'), h('span', { text: 'นาทีทอง' })),
      h('span', { class: 'badge', text: 'ตอบได้ครั้งเดียว' })),
    h('div', { class: 'gold-clock', attrs: { role: 'timer', 'aria-label': 'เวลาที่เหลือ (วินาที)' } },
      secs, h('span', { class: 'gold-unit', text: 'วินาที' }),
      h('span', { class: 'gold-bar', attrs: { 'aria-hidden': 'true' } }, fill)),
    h('h2', { class: 'sheet-q', attrs: { id: 'gold-q' }, text: q.text }),
    h('p', { class: 'sheet-tries', attrs: { id: 'gold-hint' }, text: 'วิดีโอหยุดรอไว้ ตอบให้ทันเวลา' }),
    answers,
    fb);
    scrim = h('div', { class: 'sheet-scrim gold-scrim' }, section);
    els = { section, secs, fill, answers, fb, inputs, hint: '' };
    root.append(scrim);
    document.body.classList.add('sheet-open');
    onOpen?.(replacing); // replacing: a second golden question took the first one's place (the video is already paused)
    section.focus({ preventScroll: true });
    tick = setInterval(render, 250);
  }

  return {
    /** A heartbeat / lesson_load reply's `golden` (or undefined). sentAt = clock() when its request left. */
    server(payload, sentAt) {
      if (dead) return;
      handle(g.server(payload, sentAt, clock()));
    },
    /** true while a golden question is open or waiting for the server's word: the video must not play. */
    blocking() {
      return !dead && g.active();
    },
    /** Bring the sheet back to the front (play pressed while it is open). */
    focus() {
      els?.section.focus({ preventScroll: true });
    },
    now: clock,
    destroy() {
      dead = true;
      removeSheet();
      clearTimeout(toastTimer);
      toastEl?.remove();
      toastEl = null;
    },
  };
}
