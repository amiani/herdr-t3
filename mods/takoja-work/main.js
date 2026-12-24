// Follows Takoja's builds for the Pi agents planning them, so the Inbox shows each on its planner's row (shared/work.js).
// Draws nothing. Lives in layouts/herdr-t3.json `floating`, so it runs only there.
import { View, div } from "gpui-kit";
import { agents, checking, exec, home, setShared, shared, terminals, watchFolder, window } from "herdr";
import { takojaFeed } from "./feed.js";
import { isSubAgent } from "./name.js";
import { KEY } from "./store.js";

async function ask(args) {
  const r = await exec("takoja", args, { cwd: home(), timeout: 10000 });
  if (r.code !== 0) throw new Error(r.stderr.trim() || `takoja ${args[0]} exited ${r.code}`);
  return JSON.parse(r.stdout);
}

// This machine's top-level Pis with a session on disk. A session is only ever matched by its path.
function planners() {
  const all = terminals(), at = new Map(all.map((k) => [k.address, k])), listed = new Map(agents().map((a) => [a.address, a]));
  return all.filter((k) => k.state === "live" && !k.address.includes("/") && k.program?.key === "pi"
    && k.labels?.["pi.session"]?.startsWith("/") && listed.has(k.address) && !isSubAgent(k.address, at)).map((k) => {
    const a = listed.get(k.address);
    return { address: k.address, session: k.labels["pi.session"], turn: k.turn ?? 0,
      settled: Number(k.labels.settled?.split(":")[1] ?? -1), since: a.since ?? null, busy: a.status === "working" || a.status === "blocked",
      speaks: Boolean(k.labels["work.protocol"]), started: k.labels["work.delegated"] ?? null };
  });
}

export default class TakojaWork extends View {
  init(_props, cx) {
    if (checking()) return;
    this.feed = takojaFeed({ ask, now: Date.now, cached: shared(KEY.work) ?? {},
      publish: (works) => setShared(KEY.work, works), tell: (text) => console.log(`takoja: ${text}`) });
    this.look();
    cx.timer.every(1000, () => { this.look(); this.feed.tick(); });
    cx.spawn(async (cx) => {
      for (;;) {
        const folder = this.feed.watched();
        const paths = folder ? await watchFolder(folder).catch(() => []) : [];
        if (paths.length) this.feed.hint(paths);
        await cx.sleep(paths.length ? 100 : 5000);
      }
    });
  }

  // On the timer too: Herdr doesn't draw a mod that shows nothing again after it reloads.
  look() {
    const active = window()?.active;
    if (active && !this.active) this.feed.refresh();
    this.active = active;
    this.feed.agents(planners());
  }

  render() {
    if (this.feed) this.look();
    return div();
  }
}
