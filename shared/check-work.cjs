// Attention, from an agent's own turn and the work it has elsewhere (work.js).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const kit = require("./check-kit.js");

const data = {};
const context = vm.createContext({ shared: (k) => data[k] ?? null, setShared: (k, v) => { data[k] = v; }, Date });
vm.runInContext(kit.bundle((name) => fs.readFileSync(path.join(__dirname, name), "utf8"), "work.js") + "\nglobalThis.work = { attention, acknowledge, unacknowledge, napResult, workAcks };", context);
const { attention, acknowledge, unacknowledge, napResult, workAcks } = context.work;

const activity = { label: "Reviewing", round: 1, startedAt: 1000 };
const result = (id, tone = "done", label = "Build passed") => ({ id, tone, label, reason: "why", at: 2000 });
// Sub-agents at work under an agent whose own turn has ended.
const kids = { state: "working", busy: false };
const at = (work, { state = "idle", busy = state === "working" || state === "blocked", settled = false, turn = 4, ack = undefined, under = false, ...says } = {}) =>
  attention({ work: { key: "w", baseline: 4, ...work }, state, busy, settled, turn, ack, under, ...says });
const reads = (row, section, detail, message) => assert.deepEqual([row.section, row.detail], [section, detail], message);

reads(at({ activity }), "working", "Reviewing · Round 1", "work under an idle agent is Working");
assert.equal(at({ activity }).canSettle, false, "work alone can't be settled");
reads(at({ activity }, { turn: 5 }), "inbox", "Replied · Reviewing · Round 1", "a turn ended since the work began is a reply");
reads(at({ activity }, { turn: 5, state: "done" }), "inbox", "Replied · Reviewing · Round 1", "read or not");
reads(at({ activity }, { turn: 5, settled: true }), "working", "Reviewing · Round 1", "the reply settled, the work is still under way");
reads(at({ activity }, { turn: 0 }), "working", "Reviewing · Round 1", "a resumed agent that has said nothing has no reply");
reads(at({ activity, baseline: null }, { turn: 2 }), "inbox", "Replied · Reviewing · Round 1", "an unplaced turn stays to read");
assert.deepEqual([at({ activity }, { state: "blocked" }).section, at({ activity }, { state: "blocked" }).canSettle], ["inbox", false], "a question isn't dismissed");

reads(at({ activity }, { ...kids, turn: 5 }), "inbox", "Replied · Reviewing · Round 1", "reading a reply doesn't lose it while a sub-agent works");
assert.equal(at({ activity }, { ...kids, turn: 5 }).canSettle, true);
reads(at({ activity }, { ...kids, turn: 5, settled: true }), "working", "Reviewing · Round 1");
const settledOver = at({ handoff: result("a") }, { state: "done", busy: false, settled: true, under: true, ack: { id: "a" } });
assert.deepEqual([settledOver.section, settledOver.clean], ["working", false], "a sub-agent at work keeps the tab, whatever has been put away");
reads(at({}, kids), "working", null, "with no work under way it waits on them, as any agent");
assert.deepEqual([at({ note: "Not followed", unsure: "checking" }, { settled: true }).clean, at({ note: "Not followed", unsure: "checking" }).detail], [false, "Not followed"]);

reads(at({ handoff: result("a") }), "inbox", "Build passed");
reads(at({ handoff: result("a") }, { turn: 5 }), "inbox", "Build passed · Replied", "two reasons, one row");
reads(at({ handoff: result("a") }, { state: "working" }), "inbox", "Build passed", "a result isn't hidden by a busy agent");
assert.deepEqual([at({ handoff: result("a") }, { state: "working" }).canSettle, at({ handoff: result("a") }, { state: "working" }).ownTurn], [true, false]);
reads(at({ handoff: result("a") }, { state: "working", ack: { id: "a" } }), "working", null, "that result put away, the agent's own work is left");
reads(at({ handoff: result("a") }, { settled: true, ack: { id: "a" } }), "settled", "Build passed");
reads(at({ handoff: result("b", "error", "Failed · Implement") }, { settled: true, ack: { id: "a" } }), "inbox", "Failed · Implement", "same words or not, a new result is news");
assert.equal(at({ handoff: result("b", "error") }).failed, true);
reads(at({ handoff: { ...result("c", "attention"), label: null } }), "inbox", "Needs attention", "a result with no words still shows");
reads(at({}, { settled: true, ack: { id: "a" } }), "settled", null);
reads(at({ label: "Writing tests" }, { state: "working" }), "working", "Writing tests");

const lost = at({ mayRun: true, unsure: "failed" }, { settled: true });
reads(lost, "working", "Status unavailable");
assert.deepEqual([lost.started, lost.clean], [0, false], "no clock runs on work that can't be read, and its tab isn't cleaned up");
assert.equal(at({ unsure: "checking" }, { settled: true }).clean, false);
assert.equal(at({ handoff: result("a") }, { settled: true, ack: { id: "a" } }).clean, true);
assert.equal(at({ activity }, { settled: true }).clean, false);

assert.equal(at({ handoff: result("a") }, { ack: { nap: "a" } }).napEnds, false, "a snooze holds the result it was made on");
assert.equal(at({ handoff: result("b") }, { ack: { nap: "a" } }).napEnds, true, "and not the next");

// A program that says what its replies are.
const says = { speaks: true };
reads(at({ activity }, says), "inbox", "Replied · Reviewing · Round 1", "any reply is one to read, whenever the work began");
reads(at({ activity }, { ...says, quiet: true }), "working", "Reviewing · Round 1", "but for the one that only started the work");
reads(at({ activity }, { ...says, quiet: true, state: "blocked" }), "inbox", "Reviewing · Round 1", "a question or an error isn't quiet");
reads(at({ handoff: result("a") }, { ...says, quiet: true }), "inbox", "Build passed", "nor is a result nobody reported");
reads(at({ pending: "Preparing report" }, { ...says, quiet: true }), "working", "Preparing report");
assert.deepEqual([at({ pending: "Preparing report" }, says).started, at({ pending: "Preparing report" }, { ...says, settled: true }).clean], [0, false], "no clock, and the tab stays");
const writing = { ...says, state: "working", owed: true };
reads(at({ pending: "Preparing report" }, writing), "inbox", "Replied · Preparing report", "an answer still to be read waits in place");
assert.equal(at({ pending: "Preparing report" }, writing).canSettle, false);
const told = { ...says, reports: "a" };
reads(at({ handoff: result("a") }, told), "inbox", "Build passed", "the report and its result are one reason");
assert.equal(at({ activity }, told).puts, "a", "settled before the facts have caught up, it's still that result");
reads(at({ handoff: result("a") }, { ...told, ack: { id: "a" } }), "settled", "Build passed", "one that comes after the result was put away brings nothing back");
reads(at({ handoff: result("b") }, { ...told, ack: { id: "a" } }), "inbox", "Build passed", "the next result does");

const undo = acknowledge("w", "a");
assert.equal(workAcks().w.id, "a");
undo();
assert.equal(workAcks().w.id, null);
const first = acknowledge("w", "a");
acknowledge("w", "b");
first();
assert.equal(workAcks().w.id, "b", "undo doesn't take back a later one");
unacknowledge("w");
assert.equal(workAcks().w.id, null);
napResult({ key: "w", handoff: result("b") });
assert.equal(workAcks().w.nap, "b");
for (let i = 0; i < 600; i++) acknowledge("k" + i, "x");
assert.equal(Object.keys(workAcks()).length, 500, "what was put away doesn't pile up");
console.log("ok: attention from an agent and its work elsewhere");
