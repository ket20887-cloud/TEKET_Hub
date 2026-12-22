// ตรรกะหน้าเรียนวิดีโอ (ไม่แตะ DOM): กรอข้ามไม่ได้ คำถามเด้งตามเวลา และเช็กคำตอบที่ส่งไม่ถึง
import { clampSeek } from './guard.js';

const NONE = Object.freeze({ type: 'none' });

/** The page trusts its own watched time up to this many seconds ahead of the database (heartbeat timing). */
// Above one heartbeat interval + margin: after a pause the server's allowance can trail the page by ~10 s.
export const BEHIND_SLACK = 15;
/** After this many failed heartbeats in a row the video is paused (the database is not counting). */
export const HB_FAIL_PAUSE = 3;
/**
 * The lesson state machine. Feed it player events; it answers with what to do.
 * onTime(pos)  -> { type: 'none' } | { type: 'seek', to } | { type: 'question', question }  ('question' = pause + show it)
 * onState(s)   -> { type: 'none' } | { type: 'pause' }  (pause = a question is still open)
 * answered(id, result) records an answer result ({ correct, attempt, finished }).
 * @param {{ questions: Array, duration: number, maxWatched?: number, previous?: Array }} opts
 */
export function createFlow({ questions, duration, maxWatched = 0, previous = [] }) {
  let qs = [...(questions ?? [])].sort((a, b) => a.at_second - b.at_second);
  const done = new Set(
    (previous ?? []).filter((a) => a.correct || a.attempt >= 2).map((a) => a.question_id),
  );
  const shown = new Set();
  let max = Math.max(0, Math.min(Number(maxWatched) || 0, duration));
  let state = 'paused';
  let open = null;

  return {
    onTime(pos) {
      if (state === 'ad') return NONE; // an ad's clock is not the lesson's clock
      const p = Number(pos) || 0;
      const back = clampSeek(p, max);
      if (back !== null) return { type: 'seek', to: back };
      if (p > max) max = Math.min(p, duration);
      if (open) return NONE;
      const q = qs.find((x) => !done.has(x.id) && !shown.has(x.id) && x.at_second <= p);
      if (!q) return NONE;
      open = q;
      shown.add(q.id);
      return { type: 'question', question: q };
    },
    onState(s) {
      state = s;
      if (s === 'playing' && open) return { type: 'pause' };
      return NONE;
    },
    answered(id, result) {
      if (result && result.finished) {
        done.add(id);
        if (open && open.id === id) open = null;
      }
    },
    /**
     * The video ended: a question the clock never reached (stored duration longer than the real clip, or
     * added by the owner during the round) opens now, one at a time. -> NONE | { type: 'question', question }
     */
    atEnd() {
      if (open) return NONE;
      const q = qs.find((x) => !done.has(x.id) && !shown.has(x.id));
      if (!q) return NONE;
      open = q;
      shown.add(q.id);
      return { type: 'question', question: q };
    },
    /**
     * The database's max_watched (heartbeat / lesson_load reply). `at` = the position the page reported,
     * `sent` = the state the heartbeat was sent with. Only a beat the server counts ('playing' / 'ended')
     * can show lost time: a 'paused' beat (or a lesson reload) leaves max_watched at the last playing beat.
     * When such a beat finds the database more than BEHIND_SLACK s behind (heartbeats lost while playing),
     * the page's watched time drops to the database's, an open question it cannot accept yet
     * (at_second > max + 2) closes and pops again when reached. -> NONE | { type: 'seek', to }
     */
    server(serverMax, at, sent) {
      const m = Number(serverMax);
      if (!Number.isFinite(m)) return NONE;
      if (sent !== 'playing' && sent !== 'ended') return NONE;
      const a = Math.max(0, Number(at) || 0);
      if (Math.min(a, max) - m <= BEHIND_SLACK) return NONE;
      max = Math.max(0, Math.min(m, duration));
      if (open && open.at_second > max + 2) {
        shown.delete(open.id);
        open = null;
      }
      const back = clampSeek(a, max);
      return back !== null ? { type: 'seek', to: back } : NONE;
    },
    /**
     * The lesson's questions changed while watching (owner edited during the round): use the new list.
     * An open question that no longer exists closes. -> { closedOpen }
     */
    setQuestions(list) {
      qs = [...(list ?? [])].sort((a, b) => a.at_second - b.at_second);
      const ids = new Set(qs.map((x) => x.id));
      let closedOpen = false;
      if (open && !ids.has(open.id)) {
        open = null;
        closedOpen = true;
      }
      return { closedOpen };
    },
    /** Server truth (lesson_load's `answered`): finished questions become done, an open one closes. */
    sync(answered) {
      for (const a of answered ?? []) {
        if (a && (a.correct || a.attempt >= 2)) this.answered(a.question_id, { finished: true });
      }
    },
    nextQuestion() {
      return open ?? qs.find((x) => !done.has(x.id)) ?? null;
    },
    canResume() {
      return open === null;
    },
    maxWatched() {
      return max;
    },
    isDone(id) {
      return done.has(id);
    },
    openQuestion() {
      return open;
    },
  };
}

/**
 * After an answer whose reply was lost (net / timeout / a second 'bad'), the server may or may
 * not have recorded it, and answer_question is not idempotent. Decide from the server's
 * `answered` rows (lesson_load) instead of resending blindly.
 * @param {Array} answered  lesson_load().answered
 * @param {string} id  the question
 * @param {number} before  attempts this page knew of before the lost send
 * @returns {{kind: 'none'|'retry'|'finished', recorded: boolean, attempt: number, result?: object}}
 *   none = no attempt on the server (resend is safe); retry = 1 attempt used, one left;
 *   finished = correct or 2 attempts (close the sheet with `result`). recorded = the lost send counted.
 */
export function reconcileAnswer(answered, id, before = 0) {
  const a = (answered ?? []).find((x) => x && x.question_id === id);
  if (!a || !(Number(a.attempt) > 0)) return { kind: 'none', recorded: false, attempt: 0 };
  const attempt = Number(a.attempt);
  const finished = !!a.correct || attempt >= 2;
  const result = {
    correct: !!a.correct, attempt, points: Number(a.points) || 0, finished,
    reveal: finished ? (a.reveal ?? null) : null, explanation: null,
  };
  return { kind: finished ? 'finished' : 'retry', recorded: attempt > (Number(before) || 0), attempt, result };
}

/** Wait before the second server check when the first one found nothing new (see recheck). */
export const RECHECK_MS = 1500;

/**
 * An aborted answer request can still land on the server a moment after the first check said
 * "nothing recorded"; the student would then answer again and use 2 attempts. So a first check
 * that found nothing new is checked once more after RECHECK_MS before the student may resend.
 * @param {{kind: string, recorded: boolean}} rc  reconcileAnswer() result
 * @param {number} checks  how many server checks were made so far (1 after the first)
 * @returns {boolean} true = wait and check again
 */
export function recheck(rc, checks) {
  return !!rc && rc.kind !== 'finished' && !rc.recorded && checks < 2;
}

