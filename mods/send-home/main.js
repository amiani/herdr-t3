// Sending a message to the agent in view goes on to the next card waiting in the Inbox, or Home with none left.
// The message is seen by its `pi.sent` label (~/.pi/agent/extensions/hc-sent-label.ts), so Enter itself is never bound.
// Cmd+Enter (`send-home.stay`) sends and stays.
// Lives in layouts/herdr-t3.json `floating`, so it runs only there.
import { View, div } from "gpui-kit";
import { agents, checking, focused, layout, nextCommand, run, shared, terminals } from "herdr";
import { nextWaiting } from "./next.js";

const STAY_MS = 3000;
const find = (node, id) => node?.id === id ? node : (node?.children ?? []).reduce((hit, c) => hit ?? find(c, id), null);
const inView = () => { const f = focused(); return f?.shown ?? f?.terminal ?? null; };

export default class SendHome extends View {
  init(_props, cx) {
    this.sent = new Map();
    this.stay = null;
    if (checking()) return;
    cx.spawn(async () => {
      for (;;) {
        if (await nextCommand() !== "stay") continue;
        const terminal = inView();
        if (!terminal) continue;
        this.stay = { terminal, until: Date.now() + STAY_MS };
        run("terminal.send_key", { keys: "enter", terminal });
      }
    });
  }

  watch() {
    const here = inView();
    let answered = null;
    for (const { address, labels } of terminals()) {
      const sent = labels?.["pi.sent"] ?? null, known = this.sent.has(address), was = this.sent.get(address);
      this.sent.set(address, sent);
      if (!known || !sent || sent === was) continue;
      const stay = this.stay?.terminal === address && Date.now() < this.stay.until;
      if (stay) this.stay = null;
      else if (address === here) answered = address;
    }
    if (answered) this.goNext(answered);
  }

  goNext(answered) {
    if (find(layout(), "sidebar-lists")?.active !== "inbox") run("layout.select", { stack: "sidebar-lists", child: "inbox" });
    const pane = nextWaiting(answered, { agents, terminals, shared });
    run(pane ? `t3-tabs.go-pane:${pane}` : "t3-tabs.home");
  }

  render() {
    if (!checking()) this.watch();
    return div();
  }
}
