// Takoja's CLI as shared/work.js's facts, the only place that knows its JSON (takoja/docs/unified-inbox.md). No Herdr here: main.js
// gives it the agents, the clock and the command. Watching only hints; the polls alone keep it right.
const LIVE = 4000, IDLE = 60000, UNWATCHED = 15000, RETRY = 1000, SLOWEST = 60000, AT_ONCE = 4;

const str = (x) => typeof x === "string" && x ? x : null;
function need(ok, what) { if (!ok) throw new Error(`Takoja's status has no usable ${what}`); }

function readLinks(json) {
  need(json?.version === 1 && Array.isArray(json.bindings), "version 1 bindings");
  for (const b of json.bindings) need(str(b.project) && str(b.bean) && str(b.session) && str(b.revision), "binding");
  return { watch: str(json.watch), links: json.bindings };
}

function readStatus(json, link) {
  need(json?.version === 1, "version (expected 1)");
  need(json.project === link.project && json.bean === link.bean, "identity");
  const { activity, handoff, delivery, lastResult } = json;
  need(activity === null || (str(activity?.id) && Date.parse(activity.startedAt)), "activity");
  need(handoff === null || str(handoff?.id), "handoff");
  return {
    // Its planner is to report it: until it has, or can't, there's nothing for the person. An unfamiliar state isn't that.
    pending: handoff && delivery?.version === 1 && delivery.result === handoff.id && ["pending", "reporting"].includes(delivery.state) ? "Preparing report" : null,
    knows: [activity?.id, handoff?.attemptId, lastResult?.attemptId].filter(str),
    title: str(json.title) ?? link.title, label: str(json.plannerLabel), degraded: Boolean(json.degraded),
    activity: activity && { id: activity.id, startedAt: Date.parse(activity.startedAt), round: Number(activity.round) || null,
      label: str(activity.label) ?? (Array.isArray(activity.stages) ? activity.stages.map((s) => str(s?.name)).filter(Boolean).join(", ") || null : null) },
    handoff: handoff && { id: handoff.id, label: str(handoff.label) ?? str(handoff.reason)?.slice(0, 80) ?? null, reason: str(handoff.reason),
      tone: ["done", "error"].includes(handoff.tone) ? handoff.tone : "attention", at: Date.parse(handoff.at) || null },
  };
}

/**
 * @param {{ ask: (args: string[]) => Promise<any>, publish: (works: any) => void, now: () => number, cached?: any, tell?: (text: string) => void }} o
 * `cached`: what was published before a restart, shown as unchecked until read again.
 */
export function takojaFeed({ ask, publish, now, cached = {}, tell = () => {} }) {
  /** @type {any[]} */ let links = [];
  /** @type {any[]} */ let agents = [];
  let watch = null, linked = false, seen = false, sessions = "", published = JSON.stringify(cached), told = "";
  const index = { due: 0, busy: false, again: false, fails: 0 };
  const beans = new Map();
  let out = 0;
  const soon = (x) => { x.due = 0; x.again = x.busy; };
  const say = (text) => { if (text !== told) tell(told = text); };
  const backoff = (fails) => now() + Math.min(RETRY * 2 ** (fails - 1), SLOWEST);
  const stale = (w) => ({ ...w, activity: null, pending: null, unsure: "checking", mayRun: Boolean(w.activity || w.mayRun || w.pending) });
  // An address can hold another conversation after a restart.
  const kept = (agent) => { const w = cached[agent.address]; return w?.key && w.session === agent.session ? stale(w) : null; };
  // What each bean was last known to be, across restarts, closed terminals and answers that say less.
  const known = new Map(Object.entries(cached).filter(([, w]) => w?.key).map(([address, w]) => [w.key,
    { handoff: w.handoff ?? null, resumed: Boolean(w.activity || w.mayRun), live: Boolean(w.activity || w.mayRun), takeover: w.takeover && { ...w.takeover, address, session: w.session } }]));
  const knownOf = (link) => { const key = keyOf(link); if (!known.has(key)) known.set(key, { handoff: null, resumed: false, live: false, takeover: null }); return known.get(key); };
  const keyOf = (link) => `takoja:${link.project}/${link.bean}`;
  // Beans with a read out, whichever link asked: one at a time.
  const reading = new Set();

  const matched = (link) => agents.filter((a) => a.session === link.session || link.aliases?.includes(a.session));
  // What's known holds for one terminal on one link: closed and opened again, it's read again before it's believed.
  const beanOf = (link, agent) => {
    let b = beans.get(link.bean);
    if (b?.revision !== link.revision || b.address !== agent.address)
      beans.set(link.bean, b = { revision: link.revision, address: agent.address, due: 0, busy: false, again: false, fails: 0, fact: null });
    return b;
  };

  // The turn the agent had when this attempt began. One that ended after, or can't be placed, stays a reply to read, and so does
  // one given during the attempt before and not put away since.
  function takeover(link, b, agent) {
    // Its Pi says itself which reply is which.
    if (agent.speaks) return knownOf(link).takeover = null;
    const k = knownOf(link), { activity } = b.fact ?? {}, { address, session } = agent;
    if (k.takeover?.address !== address || k.takeover.session !== session) k.takeover = null;
    const was = k.takeover;
    // It was running when Herdr closed: a turn that ended meanwhile is taken as a reply during it.
    if (k.resumed && b.fact) {
      if (was && !agent.busy && agent.turn > was.turn) was.reply = agent.turn;
      k.resumed = false;
    }
    if (activity && was?.id !== activity.id) {
      const placed = agent.busy || (agent.since != null && agent.since <= activity.startedAt);
      const owed = was?.reply === agent.turn && agent.settled < agent.turn;
      k.takeover = { address, session, id: activity.id, turn: owed ? was.turn : placed ? agent.turn : agent.turn - 1, reply: owed ? was.reply : null };
    }
    if (activity && !agent.busy && agent.turn > k.takeover.turn) k.takeover.reply = agent.turn;
    return k.takeover && { id: k.takeover.id, turn: k.takeover.turn, reply: k.takeover.reply };
  }

  function workFor(link, agent) {
    const key = keyOf(link), b = beanOf(link, agent), f = b.fact, k = knownOf(link), { session } = agent, begun = takeover(link, b, agent), baseline = begun?.turn ?? null;
    // One failed read already leaves it unsure; only the words wait for a second.
    const failed = b.fails > 0, unread = b.fails > 1 ? "failed" : "checking";
    const denied = agent.started && !f?.knows.includes(agent.started) && (b.fails > 1 || b.asked === agent.started) ? agent.started : null;
    if (!f) return { denied, key, session, title: link.title, label: null, activity: null, handoff: k.handoff, unsure: unread, mayRun: k.live, baseline, takeover: begun };
    const unsure = failed ? unread : f.degraded ? "failed" : null;
    // Unread, nobody would see the report fail to come: the result shows itself.
    const pending = b.fails > 1 ? null : f.pending;
    return { key, session, title: f.title, label: f.label, handoff: pending ? null : f.handoff, pending, knows: f.knows, denied, baseline, takeover: begun, unsure,
      activity: failed || !f.activity ? null : { label: f.activity.label, round: f.activity.round, startedAt: f.activity.startedAt },
      mayRun: Boolean((failed && f.activity) || (f.degraded && !f.proved)) };
  }

  function send() {
    if (!seen) return;
    const next = {};
    if (!linked) for (const a of agents) { if (kept(a)) next[a.address] = kept(a); }
    for (const link of links) {
      const xs = matched(link);
      for (const a of xs) next[a.address] = xs.length === 1 ? workFor(link, a)
        : { note: `Not followed: session open in ${xs.length} terminals`, unsure: "checking" };
    }
    const text = JSON.stringify(next);
    if (text === published) return;
    published = text;
    publish(next);
  }

  async function readIndex() {
    index.busy = true; index.again = false;
    try {
      ({ links, watch } = readLinks(await ask(["bindings", "--json"])));
      linked = true; index.fails = 0;
      index.due = now() + (watch ? IDLE : UNWATCHED);
      for (const bean of beans.keys()) if (!links.some((l) => l.bean === bean)) beans.delete(bean);
    } catch (e) {
      index.due = backoff(++index.fails);
      if (index.fails > 1) say(`bindings: ${e?.message ?? e}`);
    }
    index.busy = false;
    if (index.again) index.due = 0;
    tick();
  }

  async function readBean(link, b) {
    const { started } = matched(link)[0];
    b.busy = true; b.again = false; out++; reading.add(link.bean);
    try {
      const fact = readStatus(await ask(["status", link.bean, "--json"]), link);
      if (beans.get(link.bean) === b) {
        fact.proved = Boolean(fact.handoff);
        // Unreadable progress doesn't take back a result already known.
        const k = knownOf(link);
        if (fact.degraded && !fact.handoff) fact.handoff = k.handoff;
        k.handoff = fact.handoff;
        k.live = Boolean(fact.activity || (fact.degraded && !fact.proved));
        b.fact = fact; b.fails = 0; b.asked = started;
        b.due = now() + (fact.activity || fact.degraded || fact.pending ? LIVE : watch ? IDLE : UNWATCHED);
      }
    } catch (e) {
      b.due = backoff(++b.fails);
      if (b.fails > 1) say(`${link.bean}: ${e?.message ?? e}`);
    }
    b.busy = false; out--; reading.delete(link.bean);
    if (b.again) b.due = 0;
    tick();
  }

  function tick() {
    if (!index.busy && now() >= index.due) readIndex();
    for (const link of links) {
      const xs = matched(link);
      if (xs.length !== 1) { beans.delete(link.bean); continue; }
      const b = beanOf(link, xs[0]);
      if (!reading.has(link.bean) && out < AT_ONCE && now() >= b.due) readBean(link, b);
    }
    send();
  }

  const refresh = () => { soon(index); for (const b of beans.values()) soon(b); };
  return {
    tick,
    watched: () => watch,
    /** @param {{ address: string, session: string, turn: number, settled: number, since: number | null, busy: boolean, speaks?: boolean, started?: string | null }[]} list
     * `settled`: the last turn put away. `speaks`: its Pi says what its replies are (shared/work.js); `started`: the attempt this one only started. */
    agents(list) {
      agents = list; seen = true;
      const now = JSON.stringify(list.map((a) => [a.address, a.session]));
      if (now !== sessions) {
        sessions = now;
        soon(index);
        for (const link of links) if (matched(link).length !== 1) beans.delete(link.bean);
      }
      // A run it has just started is asked after at once, once.
      for (const link of links) {
        const [a, ...more] = matched(link), b = beans.get(link.bean);
        if (a?.started && !more.length && b && b.hurried !== a.started) { b.hurried = a.started; if (!b.fact?.knows.includes(a.started)) soon(b); }
      }
      send();
    },
    /** Changed paths under the watched folder: a bean's own name, or the index. The folder itself: too many to list. */
    hint(paths) {
      if (paths.some((p) => p.replace(/\/+$/, "") === watch?.replace(/\/+$/, ""))) return refresh();
      for (const p of paths) soon(beans.get(p.split("/").pop()) ?? index);
    },
    refresh,
  };
}
