// คำถามนาทีทอง (golden question) on the student page: pure state, no DOM, no wall clock.
// Times are ms of a monotonic clock (performance.now() in the page). The server's `secs_left` sets the local
// deadline when a reply arrives and can only bring it closer, never push it back. The page never grades: the
// outcome is golden_answer's reply, or "the server no longer offers it" (a reply to a request sent after the
// sheet opened that carries no golden): missed when nothing was sent, unknown when a sent answer's reply was lost.
//
// server(payload, sentAt, at) -> none | update | open {question, prev?} | resolved {id, outcome}
// send / reply / failed / retry drive the one attempt; view(at) says what the sheet shows.
// outcome.kind: right | wrong | missed (no answer in time) | late (refused) | unknown (answer sent, reply lost).

/** A lost answer may be resent with the same value until the local deadline + this (the server allows 3 s). */
export const RETRY_MS = 2000;
/** While the sheet waits for the server's word, ask it this often. */
export const POLL_MS = 1500;

const NONE = Object.freeze({ type: 'none' });

export function createGolden() {
  let cur = null; // { q, deadline, total, openedAt, state: 'open'|'sending'|'lost', value, sends }
  const gone = new Set(); // ids this page has resolved: a stale reply that still carries one is ignored

  function resolve(kind, points = 0) {
    const out = { type: 'resolved', id: cur.q.id, outcome: { kind, points: Number(points) || 0 } };
    gone.add(cur.q.id);
    cur = null;
    return out;
  }

  const remaining = (at) => (cur ? Math.max(0, (cur.deadline - at) / 1000) : 0);
  const mine = (id) => !!cur && cur.q.id === id;

  return {
    /** Every heartbeat / lesson_load reply. sentAt = when its request left, at = now. */
    server(payload, sentAt, at) {
      if (payload && payload.id) {
        if (gone.has(payload.id)) return NONE;
        const secs = Math.max(0, Number(payload.secs_left) || 0);
        // the server counted secs_left about half a round trip before the reply arrived
        const half = Math.max(0, (at - (Number.isFinite(sentAt) ? sentAt : at)) / 2);
        const deadline = at + Math.max(0, secs * 1000 - half);
        if (mine(payload.id)) {
          if (deadline < cur.deadline) cur.deadline = deadline;
          return { type: 'update' };
        }
        // another question from a request sent before the current one opened is stale
        if (cur && sentAt < cur.openedAt) return NONE;
        // the server moved on (only one golden question is open at a time): the old one is over
        const prev = cur ? resolve(cur.state === 'open' ? 'missed' : 'unknown') : null;
        cur = { q: payload, deadline, total: secs, openedAt: at, state: 'open', value: undefined, sends: 0 };
        return prev ? { type: 'open', question: payload, prev } : { type: 'open', question: payload };
      }
      if (!cur || sentAt < cur.openedAt) return NONE;
      if (cur.state === 'sending') return NONE; // the answer's own reply decides
      // a lost answer may still be accepted inside the server's grace: keep retrying meanwhile
      if (cur.state === 'lost' && at <= cur.deadline + RETRY_MS) return NONE;
      return resolve(cur.state === 'open' ? 'missed' : 'unknown');
    },

    remaining,

    /** state: none | open | expired (time out, waiting) | sending | lost (resending) | waiting (lost, out of time) */
    view(at) {
      if (!cur) return { state: 'none', secs: 0, total: 0, canAnswer: false, poll: false, question: null };
      const secs = remaining(at);
      let state = cur.state;
      if (state === 'open' && secs <= 0) state = 'expired';
      else if (state === 'lost' && at > cur.deadline + RETRY_MS) state = 'waiting';
      return {
        state, secs, total: cur.total, question: cur.q, value: cur.value,
        canAnswer: state === 'open', poll: state === 'expired' || state === 'waiting',
      };
    },

    /** One attempt: true when the answer may go out now (open and time left). */
    send(id, value, at) {
      if (!mine(id) || cur.state !== 'open' || remaining(at) <= 0) return false;
      cur.state = 'sending';
      cur.value = value;
      cur.sends = 1;
      return true;
    },

    /** golden_answer replied {correct, points}. */
    reply(id, r) {
      if (!mine(id) || cur.state !== 'sending') return NONE;
      return r && r.correct ? resolve('right', r.points) : resolve('wrong');
    },

    /** golden_answer failed. bad on the first send = refused (late); bad on a resend = unknown (the first may
     *  have landed); anything else = the reply was lost -> retry (inside the window) | wait (ask the server). */
    failed(id, err, at) {
      if (!mine(id) || cur.state !== 'sending') return NONE;
      if (err && err.code === 'bad') return resolve(cur.sends > 1 ? 'unknown' : 'late');
      cur.state = 'lost';
      return at <= cur.deadline + RETRY_MS ? { type: 'retry' } : { type: 'wait' };
    },

    /** Resend the SAME answer after a lost reply: {value} while inside the window, else null. */
    retry(id, at) {
      if (!mine(id) || cur.state !== 'lost' || at > cur.deadline + RETRY_MS) return null;
      cur.state = 'sending';
      cur.sends += 1;
      return { value: cur.value };
    },

    active() {
      return cur !== null;
    },
    current() {
      return cur ? cur.q : null;
    },
  };
}

/**
 * The done card's numbers: normal questions (best points each) plus, when the server sent it, golden_result
 * {got, total} (points of the golden questions, only once the student is complete) — the same sum as the
 * owner's round_results: pct = round(100 * got / total), 100 when there is nothing to score.
 * @returns {{got: number, total: number, pct: number, right: number, count: number}}
 */
export function doneScore(questions, results, goldenResult) {
  const qs = questions ?? [];
  let total = qs.reduce((s, q) => s + (Number(q.points) || 0), 0);
  let got = qs.reduce((s, q) => s + (Number(results?.get(q.id)?.points) || 0), 0);
  const right = qs.filter((q) => results?.get(q.id)?.correct).length;
  const gr = goldenResult;
  const gGot = Number(gr?.got);
  const gTotal = Number(gr?.total);
  if (gr && Number.isFinite(gGot) && Number.isFinite(gTotal) && gTotal > 0 && gGot >= 0 && gGot <= gTotal) {
    got += gGot;
    total += gTotal;
  }
  // (100 * got) / total, not (got / total) * 100: the latter lands just under .5 (11.5/20 -> 57.49…) where the
  // owner's exact numeric round() gives 58
  const pct = total > 0 ? Math.round((100 * got) / total) : 100;
  return { got, total, pct, right, count: qs.length };
}

/**
 * After a golden question the page restarts the video without a user gesture; a phone may refuse. Show
 * "กดเล่นเพื่อดูต่อ" only when the player is plainly paused (not an ad's text, not the clip's end), the student
 * may play, and no normal question sheet is open.
 */
export function playHint(srcState, canPlay, sheetOpen) {
  return srcState === 'paused' && !!canPlay && !sheetOpen;
}
