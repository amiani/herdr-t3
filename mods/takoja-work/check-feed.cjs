// The adapter against a fake clock and Takoja's JSON: only what it consumes, never a stage list.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = vm.createContext({ Date });
vm.runInContext(fs.readFileSync(path.join(__dirname, "feed.js"), "utf8").replace(/^export /gm, "") + "\nglobalThis.takojaFeed = takojaFeed;", context);
const plain = (x) => JSON.parse(JSON.stringify(x));
const settle = () => new Promise(setImmediate);
const T0 = Date.parse("2026-12-24T10:00:00Z"), iso = (s) => new Date(T0 + s * 1000).toISOString();
const link = (bean, session, more = {}) => ({ project: "alpha", bean, title: "Title " + bean, session, aliases: [], revision: bean + session, ...more });
const status = (bean, more = {}) => ({ version: 1, project: "alpha", bean, title: "Title " + bean, activity: null, handoff: null, ...more });
const live = (more = {}) => ({ id: "a1", startedAt: iso(0), round: null, stages: [], ...more });
const agent = (address, session, more = {}) => ({ address, session, turn: 3, settled: -1, since: T0 - 1000, busy: false, ...more });

function fixture(cached) {
  const f = { now: T0, asked: [], sent: [], told: [], index: { version: 1, watch: "/w", bindings: [] }, beans: {}, held: null };
  const answer = (args) => {
    const x = args[0] === "bindings" ? f.index : f.beans[args[1]];
    if (x instanceof Error || x === undefined) throw x ?? new Error("no bean");
    return plain(x);
  };
  f.feed = context.takojaFeed({ now: () => f.now, cached, tell: (t) => f.told.push(t), publish: (w) => f.sent.push(plain(w)),
    ask: async (args) => {
      f.asked.push(args.join(" "));
      if (f.held && args[0] === "status") { const x = answer(args); await new Promise((r) => f.held.push(r)); return x; }
      return answer(args);
    } });
  f.go = async (seconds = 0) => {
    for (let i = 0; i <= seconds; i++) { if (i) f.now += 1000; f.feed.tick(); await settle(); await settle(); await settle(); }
    return f.sent.at(-1);
  };
  f.count = (what) => f.asked.filter((x) => x.startsWith(what)).length;
  return f;
}
const tests = {
  async "only the bound sessions are followed, by path"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1"), link("two", "/s/2", { aliases: ["/link/2"] }), link("gone", "/s/9")];
    f.beans = { one: status("one"), two: status("two") };
    f.feed.agents([agent("t1", "/s/1"), agent("t2", "/link/2"), agent("t3", "/s/3")]);
    const works = await f.go();
    assert.deepEqual(Object.keys(works).sort(), ["t1", "t2"]);
    assert.equal(works.t2.key, "takoja:alpha/two");
    assert.equal(f.count("status gone"), 0, "a bean nobody has open isn't read");
    f.feed.agents([agent("t1", "/s/2"), agent("t3", "/s/3")]);
    assert.deepEqual(Object.values(f.sent.at(-1)).map((w) => w.title), ["Title two"], "a terminal that changes session changes work at once");
  },
  async "unfamiliar, merged and missing stages are the same attempt"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one", { activity: live({ stages: [{ name: "zap" }, { name: "zip" }] }), phase: "brand-new", extra: { x: 1 } });
    f.feed.agents([agent("t1", "/s/1")]);
    const seen = [(await f.go()).t1.activity];
    f.beans.one = status("one", { activity: live({ stages: [{ name: "all" }], label: "Checking", round: 2 }) });
    seen.push((await f.go(5)).t1.activity);
    f.beans.one = status("one", { activity: live() });
    seen.push((await f.go(5)).t1.activity);
    assert.deepEqual(seen.map((a) => a.label), ["zap, zip", "Checking", null]);
    assert.deepEqual(seen.map((a) => a.startedAt), [T0, T0, T0]);
  },
  async "an unfamiliar result is one for the person; a planner-only one isn't"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one", { lastResult: { result: "fixes" } });
    f.feed.agents([agent("t1", "/s/1")]);
    assert.equal((await f.go()).t1.handoff, null);
    f.beans.one = status("one", { handoff: { id: "x1", kind: "sign-off", reason: "Sign off the copy" } });
    f.feed.hint(["/w/one"]);
    const { handoff } = (await f.go(1)).t1;
    assert.deepEqual([handoff.id, handoff.label, handoff.tone], ["x1", "Sign off the copy", "attention"]);
  },
  async "a change is seen in two seconds with its hint, a silent death in ten without one"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one");
    f.feed.agents([agent("t1", "/s/1")]);
    await f.go(3);
    f.beans.one = status("one", { activity: live() });
    f.feed.hint(["/w/one"]);
    assert.ok((await f.go(2)).t1.activity);
    f.beans.one = status("one", { handoff: { id: "d", reason: "died", tone: "error" } });
    assert.equal((await f.go(10)).t1.handoff.id, "d");
  },
  async "idle work is read rarely and nothing is published twice"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one");
    f.feed.agents([agent("t1", "/s/1")]);
    await f.go();
    const sent = f.sent.length;
    await f.go(59);
    assert.equal(f.count("status"), 1);
    assert.equal(f.sent.length, sent);
  },
  async "one read of a bean at a time; a hint during it asks again"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one", { activity: live() });
    f.held = [];
    f.feed.agents([agent("t1", "/s/1")]);
    await f.go();
    f.beans.one = status("one", { handoff: { id: "p", reason: "passed", tone: "done" } });
    for (let i = 0; i < 5; i++) { f.feed.hint(["/w/one"]); await f.go(1); }
    assert.equal(f.count("status"), 1);
    const [first] = f.held; f.held = null; first();
    assert.equal((await f.go()).t1.handoff?.id, "p");
    assert.equal(f.count("status"), 2);
  },
  async "at most four reads at once"() {
    const f = fixture();
    f.held = [];
    f.index.bindings = Array.from({ length: 10 }, (_, i) => link("b" + i, "/s/" + i));
    for (const b of f.index.bindings) f.beans[b.bean] = status(b.bean);
    f.feed.agents(f.index.bindings.map((b, i) => agent("t" + i, b.session)));
    await f.go(3);
    assert.equal(f.count("status"), 4);
    while (f.held.length) { f.held.splice(0).forEach((r) => r()); await f.go(); }
    assert.equal(f.count("status"), 10);
  },
  async "an answer for a link that has moved is dropped"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one", { activity: live() });
    f.held = [];
    f.feed.agents([agent("t1", "/s/1"), agent("t2", "/s/2")]);
    await f.go();
    f.index.bindings = [link("one", "/s/2")];
    f.beans.one = status("one");
    f.feed.hint(["/w/index"]);
    await f.go(1);
    assert.deepEqual(Object.keys(f.sent.at(-1)), ["t2"]);
    const old = f.held; f.held = null; old.forEach((r) => r());
    const works = await f.go(1);
    assert.deepEqual([Object.keys(works), works.t2.activity], [["t2"], null]);
  },
  async "what can't be read isn't idle, keeps its result and stops its clock"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1"), link("two", "/s/2")];
    f.beans = { one: status("one", { activity: live() }), two: status("two", { handoff: { id: "h", reason: "stopped" } }) };
    f.feed.agents([agent("t1", "/s/1"), agent("t2", "/s/2")]);
    await f.go();
    f.beans = { one: { ...status("one"), version: 2 }, two: new Error("boom") };
    f.feed.refresh();
    const works = await f.go(3);
    assert.deepEqual([works.t1.activity, works.t1.mayRun, works.t1.unsure], [null, true, "failed"]);
    assert.deepEqual([works.t2.handoff.id, works.t2.mayRun, works.t2.unsure], ["h", false, "failed"]);
    assert.ok(f.told.length, "and says why");
    f.beans = { one: status("one", { activity: live() }), two: status("two") };
    const back = await f.go(10);
    assert.deepEqual([back.t1.unsure, back.t1.activity.startedAt, back.t2.handoff], [null, T0, null]);
  },
  async "missing facts are refused, not read as idle"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = { version: 1, project: "alpha", bean: "one", title: "x" };
    f.feed.agents([agent("t1", "/s/1")]);
    assert.equal((await f.go(3)).t1.unsure, "failed");
  },
  async "degraded progress: a proved result shows, otherwise it may be running"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one", { degraded: "unreadable-activity" });
    f.feed.agents([agent("t1", "/s/1")]);
    assert.deepEqual([(await f.go()).t1.mayRun, f.sent.at(-1).t1.unsure], [true, "failed"]);
    f.beans.one = status("one", { degraded: "unreadable-activity", handoff: { id: "p", tone: "done", reason: "passed" } });
    const { t1 } = await f.go(5);
    assert.deepEqual([t1.handoff.id, t1.mayRun], ["p", false]);
  },
  async "the turn there when work began isn't a reply; one after it, or one that can't be placed, is"() {
    const base = async (more) => {
      const f = fixture();
      f.index.bindings = [link("one", "/s/1")];
      f.beans.one = status("one", { activity: live() });
      f.feed.agents([agent("t1", "/s/1", more)]);
      return (await f.go()).t1.baseline;
    };
    assert.equal(await base({ since: T0 - 1 }), 3);
    assert.equal(await base({ since: T0 + 1 }), 2);
    assert.equal(await base({ since: null }), 2);
    assert.equal(await base({ since: T0 + 1, busy: true }), 3, "still in the turn that began it");
  },
  async "after a restart nothing is live until it has been read"() {
    const was = { t1: { key: "takoja:alpha/one", session: "/s/1", title: "Title one", activity: { label: "Reviewing", round: 1, startedAt: T0 }, handoff: null, unsure: null, mayRun: false, baseline: 3 } };
    const f = fixture(was);
    f.index = new Error("no takoja");
    f.feed.agents([agent("t1", "/s/1")]);
    const { t1 } = await f.go();
    assert.deepEqual([t1.activity, t1.mayRun, t1.unsure], [null, true, "checking"]);
    f.index = { version: 1, watch: null, bindings: [link("one", "/s/1")] };
    f.beans.one = status("one");
    const after = (await f.go(5)).t1;
    assert.deepEqual([after.mayRun, after.unsure], [false, null]);
  },
  async "a reply given during a build outlives its retry, until it's put away or answered"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one", { activity: live() });
    f.feed.agents([agent("t1", "/s/1")]);
    await f.go();
    const replied = { turn: 4, since: T0 + 2000 };
    const retry = async (id, at, more) => {
      f.beans.one = status("one", { handoff: { id: "s" + id, reason: "stopped" } });
      await f.go(5);
      f.feed.agents([agent("t1", "/s/1", { ...replied, ...more })]);
      f.beans.one = status("one", { activity: live({ id, startedAt: iso(at) }) });
      return (await f.go(70)).t1.baseline;
    };
    f.feed.agents([agent("t1", "/s/1", replied)]);
    assert.equal(await retry("a2", 60), 3);
    assert.equal(await retry("a3", 120), 3, "however many retries");
    assert.equal(await retry("a4", 180, { settled: 4 }), 4);
    assert.equal(await retry("a5", 400, { turn: 5, since: T0 + 200000 }), 5, "one answered since, and the turn there as it began, aren't owed");
  },
  async "a session closed and opened again is read again before it's believed"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one");
    f.feed.agents([agent("t1", "/s/1")]);
    await f.go();
    for (const address of ["t2", "t2"]) {
      f.feed.agents([]);
      f.held = [];
      f.feed.agents([agent(address, "/s/1")]);
      f.beans.one = status("one", { activity: live() });
      assert.equal((await f.go(1))[address].unsure, "checking");
      const out = f.held; f.held = null; out.forEach((r) => r());
      assert.ok((await f.go(1))[address].activity);
      f.beans.one = status("one");
      await f.go(5);
    }
  },
  async "an answer asked for a closed terminal isn't its replacement's"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one");
    f.held = [];
    f.feed.agents([agent("t1", "/s/1")]);
    await f.go();
    f.beans.one = status("one", { activity: live() });
    f.feed.agents([agent("t2", "/s/1")]);
    await f.go(1);
    assert.equal(f.count("status"), 1, "nor asked twice at once");
    const [first] = f.held; f.held = []; first();
    assert.equal((await f.go()).t2.unsure, "checking");
    f.held.forEach((r) => r()); f.held = null;
    assert.ok((await f.go(1)).t2.activity);
  },
  async "one failed read already stops the clock and the clean-up"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one", { activity: live() });
    f.feed.agents([agent("t1", "/s/1")]);
    await f.go();
    f.beans.one = new Error("boom");
    f.feed.refresh();
    const { t1 } = await f.go();
    assert.deepEqual([t1.activity, t1.mayRun, t1.unsure, f.told], [null, true, "checking", []]);
  },
  async "a restart into degraded progress keeps the result still to be seen"() {
    const was = { t1: { key: "takoja:alpha/one", session: "/s/1", title: "Title one", activity: null, handoff: { id: "h", label: "Failed", reason: "x", tone: "error", at: null }, unsure: null, mayRun: false, baseline: null } };
    const f = fixture(was);
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one", { degraded: "unreadable-activity" });
    f.feed.agents([agent("t1", "/s/1")]);
    const { t1 } = await f.go(5);
    assert.deepEqual([t1.handoff.id, t1.mayRun], ["h", true]);
    const other = fixture(was);
    other.index = new Error("no takoja");
    other.feed.agents([agent("t1", "/s/other")]);
    assert.deepEqual(await other.go(5), {}, "another session at that address gets none of it");
  },
  async "an owed reply outlives a restart too"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one", { activity: live() });
    f.feed.agents([agent("t1", "/s/1")]);
    await f.go();
    f.feed.agents([agent("t1", "/s/1", { turn: 4, since: T0 + 2000 })]);
    f.beans.one = status("one", { handoff: { id: "s", reason: "stopped" } });
    await f.go(5);
    for (const [session, baseline] of [["/s/1", 3], ["/s/2", 4]]) {
      const g = fixture(f.sent.at(-1));
      g.index.bindings = [link("one", session)];
      g.beans.one = status("one", { activity: live({ id: "a2", startedAt: iso(60) }) });
      g.feed.agents([agent("t1", session, { turn: 4, since: T0 + 2000 })]);
      assert.equal((await g.go(1)).t1.baseline, baseline, session);
    }
  },
  async "so does one given while Herdr was closed"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one", { activity: live() });
    f.feed.agents([agent("t1", "/s/1")]);
    const was = await f.go();
    for (const [settled, baseline] of [[-1, 3], [4, 4]]) {
      const g = fixture(was), now = [agent("t1", "/s/1", { turn: 4, settled, since: T0 + 2000 })];
      g.index.bindings = [link("one", "/s/1")];
      g.beans.one = status("one", { handoff: { id: "s", reason: "failed" } });
      g.feed.agents(now);
      await g.go(1);
      g.beans.one = status("one", { activity: live({ id: "a2", startedAt: iso(60) }) });
      g.feed.hint(["/w/one"]);
      assert.equal((await g.go(2)).t1.baseline, baseline);
    }
  },
  async "a result known stays through a doubled session and unreadable progress, and goes once superseded"() {
    const f = fixture(), one = [agent("t1", "/s/1")];
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one", { handoff: { id: "h", reason: "stopped" } });
    f.feed.agents(one);
    await f.go();
    f.feed.agents([...one, agent("t2", "/s/1")]);
    await f.go(1);
    f.beans.one = status("one", { degraded: "x" });
    f.feed.agents(one);
    assert.equal((await f.go(2)).t1.handoff.id, "h");
    f.beans.one = status("one", { activity: live() });
    assert.equal((await f.go(5)).t1.handoff, null);
    f.beans.one = status("one", { degraded: "x" });
    const after = (await f.go(5)).t1;
    assert.deepEqual([after.handoff, after.mayRun], [null, true]);
    const g = fixture({ t1: { key: "takoja:alpha/one", session: "/s/1", title: "x", activity: null, handoff: { id: "h" }, mayRun: false } });
    g.index = f.index; g.beans.one = status("one", { activity: live() });
    g.feed.agents(one);
    await g.go(1);
    g.beans.one = status("one", { degraded: "x" });
    assert.equal((await g.go(5)).t1.handoff, null, "nor back from before a restart");
  },
  async "nothing is taken back before the agents are known"() {
    const f = fixture({ t1: { key: "takoja:alpha/one", session: "/s/1", title: "x" } });
    f.index.bindings = [link("one", "/s/1")];
    await f.go(3);
    assert.deepEqual(f.sent, []);
  },
  async "a run just started is asked after at once, and believed only when it's found"() {
    const f = fixture(), started = { speaks: true, started: "a1" };
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one");
    f.feed.agents([agent("t1", "/s/1", { speaks: true })]);
    await f.go(2);
    f.held = [];
    f.beans.one = status("one", { activity: live() });
    f.feed.agents([agent("t1", "/s/1", started)]);
    const late = (await f.go(1)).t1;
    assert.deepEqual([f.count("status"), late.knows, late.denied], [2, [], null], "still being read, it's neither known nor denied");
    const out = f.held; f.held = null; out.forEach((r) => r());
    const { t1 } = await f.go();
    assert.deepEqual([t1.knows, t1.denied, t1.baseline], [["a1"], null, null]);
    f.feed.agents([agent("t1", "/s/1", { ...started, started: "never" })]);
    assert.equal((await f.go(1)).t1.denied, "never");
  },
  async "a result waits for its report, and shows itself when that can't come or can't be seen to"() {
    const handoff = { id: "a1:passed", attemptId: "a1", label: "Build passed", tone: "done", reason: "ok" };
    const by = (state, more) => status("one", { handoff, delivery: { version: 1, result: handoff.id, state, ...more } });
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.feed.agents([agent("t1", "/s/1", { speaks: true, started: "a1" })]);
    const shown = async (s, seconds = 5) => { f.beans.one = s; f.feed.refresh(); const { t1 } = await f.go(seconds); return [t1.pending, t1.handoff?.id ?? null]; };
    for (const state of ["pending", "reporting"]) assert.deepEqual(await shown(by(state)), ["Preparing report", null], state);
    for (const s of [by("reported"), by("fallback"), by("direct"), by("brand-new"), by("pending", { version: 2 }), by("pending", { result: "another" }), status("one", { handoff })])
      assert.deepEqual(await shown(s), [null, "a1:passed"], JSON.stringify(s.delivery));
    await shown(by("pending"));
    assert.deepEqual(await shown(new Error("boom"), 10), [null, "a1:passed"], "no reads, no waiting");
  },
  async "too many changes to list: everything is read again"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one");
    f.feed.agents([agent("t1", "/s/1")]);
    await f.go();
    f.beans.one = status("one", { activity: live() });
    f.feed.hint(["/w"]);
    assert.ok((await f.go(1)).t1.activity);
  },
  async "two terminals on one session: neither is guessed"() {
    const f = fixture();
    f.index.bindings = [link("one", "/s/1")];
    f.beans.one = status("one");
    f.feed.agents([agent("t1", "/s/1"), agent("t2", "/s/1")]);
    const works = await f.go();
    assert.ok(works.t1.note && works.t2.note && !works.t1.key && works.t1.unsure, "and neither tab is cleaned up");
    f.feed.agents([agent("t2", "/s/1")]);
    assert.equal((await f.go(1)).t2.key, "takoja:alpha/one");
  },
};
(async () => {
  for (const [name, run] of Object.entries(tests)) await run().catch((e) => { e.message = name + ": " + e.message; throw e; });
  console.log("ok: Takoja's work followed for its planners");
})().catch((e) => { console.error(e); process.exit(1); });
