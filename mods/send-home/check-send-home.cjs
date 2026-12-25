const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const kit = require("../../shared/check-kit.js");

const read = (name) => fs.readFileSync(path.join(__dirname, name), "utf8");
function fixture(agents, { hidden = true, mode = "inbox", state = {} } = {}) {
  const calls = [], terms = agents.map(({ address, status, labels = {}, turn = 1, parent = null }) => ({ address, status, labels: { ...labels }, turn, parent, state: "live" }));
  const context = vm.createContext({
    View: class {}, div: () => null, checking: () => false, nextCommand: () => new Promise(() => {}),
    agents: () => agents.map((a) => ({ pane: `p${a.address}`, ...a })), terminals: () => [...terms],
    focused: () => ({ terminal: "A" }), shared: (key) => state[key] ?? null, setShared() {},
    layout: () => ({ id: "root", children: [{ id: "sidebar", hidden, children: [{ id: "sidebar-lists", active: mode }] }] }),
    run: (name, args) => calls.push(args ? [name, kit.plain(args)] : [name]),
  });
  vm.runInContext(kit.bundle(read), context);
  const mod = new context.Mod();
  mod.init({}, { spawn: (job) => job() });
  mod.render();
  return { calls, send(address = "A") { terms.find((k) => k.address === address).labels["pi.sent"] = String(Date.now()); mod.render(); return calls.splice(0); } };
}
const A = { address: "A", status: "idle" };

// A hidden sidebar stays hidden, and nothing is asked of the Inbox: hidden, it hears no command.
for (const hidden of [true, false]) {
  const f = fixture([A, { address: "B", status: "idle" }], { hidden });
  assert.deepEqual(f.send(), [["t3-tabs.go-pane:pB"]]);
}
assert.deepEqual(fixture([A, { address: "B", status: "idle" }], { mode: "lists" }).send(),
  [["layout.select", { stack: "sidebar-lists", child: "inbox" }], ["t3-tabs.go-pane:pB"]]);

const later = String(Date.now() + 3600000);
const busy = [
  { address: "W", status: "working" },
  { address: "S", status: "idle", labels: { settled: "1:1" } },
  { address: "Z", status: "idle", labels: { snoozed: later } },
];
// Old rows naming agents that no longer wait don't bring them back.
assert.deepEqual(fixture([A, ...busy], { state: { "t3-inbox.rows": { order: ["W", "S", "Z", "A"] }, "t3.pins": ["W"] } }).send(), [["t3-tabs.home"]]);

const waiting = [A, ...busy, { address: "B", status: "idle" }, { address: "C", status: "done" }, { address: "Q", status: "blocked", labels: { snoozed: later } }];
const rows = { "t3-inbox.rows": { order: ["A", "C", "B"] } };
assert.deepEqual(fixture(waiting, { state: rows }).send(), [["t3-tabs.go-pane:pQ"]], "blocked first, though snoozed or not in the rows yet");
assert.deepEqual(fixture(waiting.slice(0, -1), { state: rows }).send(), [["t3-tabs.go-pane:pC"]], "then the Inbox's order");
assert.deepEqual(fixture(waiting, { state: { ...rows, "t3.pins": ["B"] } }).send(), [["t3-tabs.go-pane:pB"]], "a pin leads");
assert.deepEqual(fixture([A, { address: "B", status: "idle" }]).send("B"), [], "a send out of view moves nothing");
