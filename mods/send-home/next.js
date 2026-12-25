import { KEY } from "./store.js";
import { ownStatus, stillSettled, subAgents, terminalByAddress, treeStatus } from "./tree.js";
import { attentionOf } from "./work.js";

// Worked out here because a hidden Inbox hears no command, and one never shown hasn't started: its rows, which may then be old,
// only say the order.
export function nextWaiting(from, { agents, terminals, shared, now = Date.now() }) {
  const every = agents(), all = terminals(), at = terminalByAddress(all), under = subAgents(every, all);
  const pins = shared(KEY.pins) ?? [], rows = shared(KEY.inboxRows)?.order ?? [];
  const place = (list, address) => { const i = list.indexOf(address); return i < 0 ? list.length : i; };
  const waiting = every.flatMap((a) => {
    const k = at.get(a.address);
    if (!k || !a.pane || a.address === from) return [];
    const kids = under(a.address), own = ownStatus(a.status, a.address, all), job = attentionOf(a.address, every, all, { kids });
    const state = job?.state ?? treeStatus(own, kids), blocked = state === "blocked";
    const settled = job ? job.section === "settled" : stillSettled(k, own, kids);
    const snoozed = Number(k.labels?.snoozed) > now && !blocked && !job?.napEnds;
    return state === "working" || settled || snoozed ? [] : [{ pane: a.pane, blocked, pin: place(pins, a.address), row: place(rows, a.address) }];
  });
  return waiting.sort((x, y) => x.pin - y.pin || Number(y.blocked) - Number(x.blocked) || x.row - y.row)[0]?.pane ?? null;
}
