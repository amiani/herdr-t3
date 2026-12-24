// Work an agent has under way elsewhere, a factory's build say, as one row with the agent itself: whether the person is wanted,
// and what settling it acknowledges. An adapter writes KEY.work; what any of it means to a given factory stays in the adapter.
import { shared, setShared } from "herdr";
import { KEY } from "./store.js";
import { ownStatus, stillSettled, subAgents, terminalByAddress, treeStatus } from "./tree.js";

/**
 * @typedef {{ key?: string, session?: string, title?: string, label?: string | null, note?: string | null,
 *   activity?: { label: string | null, round: number | null, startedAt: number } | null,
 *   handoff?: { id: string, label: string | null, reason: string | null, tone: string, at: number | null } | null,
 *   unsure?: "checking" | "failed" | null, mayRun?: boolean, baseline?: number | null, takeover?: any,
 *   pending?: string | null, knows?: string[], denied?: string | null }} Work
 * `baseline`: the agent's turn as the work took over; a later one is a reply. `mayRun`: last known running, and can't tell now.
 * `pending`: a result is out and the agent is to tell the person of it; how that reads. `knows`: the runs these facts take in.
 * `denied`: a run the agent says it started and the adapter can't find. `note`: why it isn't followed. `takeover`: the adapter's own, for after a restart.
 */

// What an agent's own program says of the reply it rests on, on its terminal, in place before its status changes.
// With PROTOCOL there these are kept, and nothing is worked out from turns.
const PROTOCOL = "work.protocol", DELEGATED = "work.delegated", REPORTED = "work.reported", OWED = "work.owed";

const ACKS = 500;
/** @returns {Record<string, Work>} */
export const works = () => /** @type {any} */ (shared(KEY.work)) ?? {};
/** @returns {Record<string, { id?: string | null, nap?: string, at: number }>} */
export const workAcks = () => /** @type {any} */ (shared(KEY.workAcks)) ?? {};

/**
 * Where the row goes and why. `state`: the agent's with what's under it (tree.js); `busy`, `settled`, `turn`: its own turn alone;
 * `under`: a sub-agent is at work. `speaks`: its program says what its replies are: `quiet`, that this one only started work;
 * `reports`, the result this one tells of; `owed`, that one before it is still to be read.
 * @param {{ work: Work, ack?: { id?: string | null, nap?: string }, state: string, busy: boolean, settled: boolean, turn: number, under?: boolean,
 *   speaks?: boolean, quiet?: boolean, reports?: string | null, owed?: boolean }} o
 */
export function attention({ work, ack, state, busy, settled, turn, under = false, speaks = false, quiet = false, reports = null, owed = false }) {
  const { activity, handoff, unsure } = work, base = speaks ? null : work.baseline ?? null;
  settled ||= quiet || Boolean(reports && ack?.id === reports);
  const fresh = handoff && ack?.id !== handoff.id ? handoff : null;
  const live = Boolean(activity || work.mayRun || work.pending), blocked = state === "blocked", working = state === "working";
  // With work under way a reply counts whatever its sub-agents do, or reading it would send it back to Working.
  const idle = !blocked && !busy && !settled && (live ? turn > 0 && turn > (base ?? -1) : !working);
  const waiting = busy && owed;
  const replied = waiting || (idle && turn > 0 && (speaks ? !(fresh && reports) : base == null ? !fresh : turn > base));
  const section = blocked || fresh || idle || waiting ? "inbox" : live || working || under ? "working" : "settled";
  const doing = activity ? [activity.label, activity.round ? `Round ${activity.round}` : null]
    : unsure === "failed" ? ["Status unavailable"] : work.pending ? [work.pending] : work.mayRun ? ["Checking status"]
    : work.note ? [work.note] : working ? [work.label] : section === "settled" ? [handoff?.label] : [];
  const detail = [fresh && (fresh.label ?? "Needs attention"), replied && "Replied", ...doing].filter(Boolean).join(" · ");
  return {
    key: work.key, section, detail: detail || null, live, fresh, blocked,
    state: blocked ? "blocked" : fresh ? (fresh.tone === "done" ? "done" : "blocked") : section === "working" ? "working" : state === "done" ? "done" : "idle",
    failed: !blocked && fresh?.tone === "error",
    // Settling can put away a result, a reply or both, never work alone or a question.
    canSettle: section === "inbox" && !blocked && Boolean(fresh || !busy),
    // The result settling it puts away. A report can be read before the facts say what it was of.
    puts: fresh?.id ?? (busy ? null : reports),
    // The agent's own turn can be put away too: busy, its label would come straight off.
    ownTurn: !busy,
    clean: section === "settled" && !unsure,
    // A result newer than the snooze shows through it.
    napEnds: Boolean(fresh && ack?.nap !== fresh.id),
    started: activity?.startedAt ?? 0,
  };
}

/** The same for one agent from Herdr's lists, null when it has no such work. `label`: its settled label, if one is being written. */
export function attentionOf(address, every, all, { kids = subAgents(every, all)(address), label = undefined, from = works(), acks = workAcks() } = {}) {
  const work = from[address], k = terminalByAddress(all).get(address), a = every.find((x) => x.address === address);
  if (!work || !k || !a) return null;
  const own = ownStatus(a.status, address, all), settledLabel = label ?? k.labels?.settled;
  // The terminal has just moved to another conversation, and the adapter has yet to say what that one's on.
  const moved = Boolean(work.session) && k.labels?.["pi.session"] !== work.session;
  // Its own turn alone: a sub-agent at work doesn't undo a reply put away.
  const says = (name) => (!moved && k.labels?.[PROTOCOL] && k.labels[name]) || null, started = says(DELEGATED);
  const quiet = Boolean(started && started !== work.denied);
  // It has started a run these facts don't take in yet: neither the result before it nor "nothing running" holds.
  const behind = quiet && !work.knows?.includes(started);
  const row = attention({ work: moved ? { unsure: "checking" } : behind ? { ...work, activity: null, handoff: null, pending: null, mayRun: true } : work,
    speaks: Boolean(says(PROTOCOL)), quiet, reports: says(REPORTED), owed: Boolean(says(OWED)), ack: acks[work.key], state: treeStatus(own, kids), turn: k.turn ?? 0,
    under: kids.includes("working"),
    busy: own === "working" || own === "blocked",
    settled: stillSettled({ labels: { settled: settledLabel }, turn: k.turn }, own, []) });
  return moved ? { ...row, canSettle: false } : row;
}

function writeAck(key, change) {
  const all = workAcks(), next = { ...all, [key]: { ...all[key], ...change, at: Date.now() } };
  const keys = Object.keys(next);
  if (keys.length > ACKS) for (const old of keys.sort((x, y) => next[x].at - next[y].at).slice(0, keys.length - ACKS)) delete next[old];
  setShared(KEY.workAcks, next);
}

/** Puts away the one result shown (its id), and returns what brings it back, leaving any put away since. */
export function acknowledge(key, id) {
  const before = workAcks()[key]?.id ?? null;
  writeAck(key, { id });
  return () => { if (workAcks()[key]?.id === id) writeAck(key, { id: before }); };
}
/** Un-settle: the result put away counts again. */
export const unacknowledge = (key) => { if (workAcks()[key]?.id) writeAck(key, { id: null }); };
/** A snooze covers the result it was made on, not one after it. */
export const napResult = (work) => { if (work?.key && work.handoff) writeAck(work.key, { nap: work.handoff.id }); };
