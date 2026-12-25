import { focused, run, shared, props, notify, openOverlay, terminals } from "herdr";
import { focusAgent, focusPane } from "./zoom.js";
import { detailsFor } from "./details.js";
import { t3Options } from "./layout-options.js";
import { KEY } from "./store.js";
import { pinList, unpin, putBack } from "./pins.js";
import { acknowledge, napResult, unacknowledge } from "./work.js";

export function inboxActions(view, model) {
  const { every, viewing, term, napUntil, wake, state, working, settledAt, busy, pinned, out, busyRows, job, works } = model;
  // A row moving away from under the pointer reports no leave.
  const away = (a, cx) => {
    if (view.hovered !== a.address) return;
    view.hovered = null;
    detailsFor(view, null, cx);
  };
  // Undo puts back only the pins it took, where they were: pins made since stay (pins.js).
  const repin = putBack;
  const unpinRow = (address, cx) => {
    const before = [...pinList()], took = [address];
    if (!before.includes(address)) return;
    unpin(took);
    view.remember("Unpinned", 1, () => repin(before, took), cx);
  };
  // Brought back, it's news again: the top of the list.
  const unsettle = (a, cx) => {
    away(a, cx);
    if (job(a)) unacknowledge(job(a).key);
    view.setLabel("settled", a.address, "", cx);
    view.changed[a.address] = { ...view.changed[a.address], at: Date.now(), start: null };
    localStorage.setItem("changes", JSON.stringify(view.changed));
  };
  const go = (a) => a.mod ? focusPane(a.pane) : focusAgent(a.address);
  // From the top, not from `from`'s place: its card may already have left for Working. Pinned cards can be working too.
  const next = (from) => {
    const to = [...pinned, ...out].find((a) => a.address !== from && !working(a));
    if (to) go(to);
    else if (props()?.home) run(props().home);
  };
  // Putting away the agent in view moves on to the next card down the list, from the top past the end, as T3 does;
  // one in the background moves nothing.
  const moveOn = (xs) => {
    const cards = [...pinned, ...out, ...busyRows], i = cards.findIndex(viewing);
    if (i < 0 || !xs.includes(cards[i])) return false;
    // With a Home in the layout, that's where it lands: what to look at next stays the person's to say; unless they chose
    // the next card (the layout's after_away option), and Home once none is left. Review goes back the tab bar's way.
    const home = props()?.home;
    if (home && cards[i].mod) return false;
    const next = home && t3Options().afterAway !== "next" ? null : [...cards.slice(i + 1), ...cards.slice(0, i)].find((a) => !xs.includes(a));
    if (next) go(next);
    else if (home) run(home);
    return Boolean(next || home);
  };
  // Undoing what took an agent off the screen brings it back, while Home is still where that left the person.
  const bringBack = (a) => { if (a && props()?.home && focused()?.space === shared(KEY.home)) go(a); };
  // Settling ends a snooze and a pin, as T3's. A mod pane closes, once the view has moved on from it.
  // `by`: what the rows said as the press began. Work's results that came since then stay.
  const shown = { job, turn: (a) => term.get(a.address)?.turn ?? 0, on: (a) => job(a) ? `${job(a).key} ${works[a.address].session}` : "" };
  const settle = (pressed, cx, by = shown) => {
    // The terminal may have moved to another conversation under the press.
    const xs = pressed.filter((a) => by.on(a) === shown.on(a));
    if (!xs.length) return false;
    const panes = xs.filter((a) => a.mod), kept = xs.filter((a) => !a.mod), seen = kept.find(viewing);
    for (const a of xs) away(a, cx);
    const naps = new Map(kept.map((a) => [a, napUntil(a)]));
    const before = [...pinList()];
    const took = kept.map((a) => a.address);
    unpin(took);
    const results = new Map(kept.filter((a) => job(a) && by.job(a)?.puts).map((a) => [a, acknowledge(works[a.address].key, by.job(a).puts)]));
    const labelled = kept.filter((a) => job(a)?.ownTurn ?? true);
    const labelOf = (a) => view.pending.settled[a.address] ?? terminals().find((k) => k.address === a.address)?.labels?.settled ?? "";
    const priorLabel = new Map(labelled.map((a) => [a, labelOf(a)])), wrote = new Map();
    // Undone, they're back where they were: no news, as T3 restores a thread, with its pin and a snooze that hasn't
    // run out.
    if (kept.length) {
      let undone = false;
      const failed = new Set();
      const note = view.remember("Settled", kept.length, () => {
        undone = true;
        const settled = kept.filter((a) => !failed.has(a.address));
        repin(before, settled.map((a) => a.address));
        for (const a of settled) {
          results.get(a)?.();
          // With work, an earlier reply already put away stays so, and one since cleared by a new turn isn't written over.
          if (!job(a)) view.setLabel("settled", a.address, "", cx);
          else if (labelled.includes(a) && labelOf(a) === wrote.get(a)) view.setLabel("settled", a.address, priorLabel.get(a), cx);
          if (naps.get(a) > Date.now()) view.setLabel("snoozed", a.address, String(naps.get(a)), cx);
        }
        bringBack(seen && !failed.has(seen.address) ? seen : null);
      }, cx);
      for (const a of kept) {
        wrote.set(a, `${Date.now()}:${(job(a) ? by : shown).turn(a)}`);
        if (labelled.includes(a)) view.setLabel("settled", a.address, wrote.get(a), cx, () => {
          failed.add(a.address);
          results.get(a)?.();
          if (!undone && before.includes(a.address)) repin(before, [a.address]);
          note.drop(1, cx);
        });
        if (naps.get(a)) wake(a, cx);
      }
    }
    const moved = moveOn(xs);
    for (const a of panes) run(props()?.home ? `t3-tabs.close-pane:${a.pane}` : "pane.close", props()?.home ? undefined : { pane: a.pane });
    return moved;
  };
  const snooze = (a, at, cx) => {
    const seen = viewing(a);
    const note = view.remember("Snoozed", 1, () => { wake(a, cx); if (seen) bringBack(a); }, cx);
    napResult(works[a.address]);
    view.setLabel("snoozed", a.address, String(at), cx, () => note.drop(1, cx));
    // The card moves away without a pointer-leave event, for it or for the clock under the pointer.
    view.napMenu = view.hovered = view.hot = null;
    detailsFor(view, null, cx);
    moveOn([a]);
  };
  // As T3's pick: a duration counts from the click; a time that passed since the menu was drawn is refused.
  const pick = (a, p, cx) => {
    if (p.custom) {
      // A dialog covers the card, and nothing reports leaving it until the pointer moves.
      view.napMenu = view.hovered = view.hot = null;
      detailsFor(view, null, cx);
      openOverlay({ mod: "t3-inbox", kind: "dialog", frame: "none", width: 384, props: { customSnooze: a.address } });
      return;
    }
    const at = p.hours ? Date.now() + p.hours * 3600000 : p.at;
    if (at > Date.now()) return snooze(a, at, cx);
    view.napAt = -1;
    notify({ title: "Couldn't snooze the agent", body: "That time has passed. Choose another.", level: "warning" });
  };
  // Called with a fresh model when the Custom dialog answers. Its tree may now need the person.
  const customSnooze = (answer, cx) => {
    const i = answer.lastIndexOf(":"), at = Number(answer.slice(i + 1)), a = every.find((x) => x.address === answer.slice(0, i));
    if (a && term.has(a.address) && state(a) !== "blocked" && at > Date.now()) snooze(a, at, cx);
  };

  // The settle key: the agent in view, as its card's Settle (finished) or its settled row's undo.
  const settleInView = (cx) => {
    const a = every.find(viewing);
    if (!a) return;
    if (settledAt(a)) unsettle(a, cx);
    else if (!busy(a)) settle([a], cx);
  };

  return { shown, away, unpinRow, unsettle, go, next, settle, pick, customSnooze, settleInView };
}
