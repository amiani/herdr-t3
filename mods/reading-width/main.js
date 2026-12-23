// Keeps a tab's only (or zoomed) pane at a readable width against the sidebar, by sizing the empty
// `reading-margin` node to its right. At "half" that is the left pane of an even split less one column,
// so opening something beside it barely moves it. Setting: Settings > Look > Reading width.
import { View, div } from "gpui-kit";
import { checking, focused, layout, layoutOptions, nextCommand, panes, run, settings } from "herdr";

const SHARE = { half: 1 / 2, two_thirds: 2 / 3 };
const PADDING = 16, GAP = 8; // work-body's side padding and gap in layouts/herdr-t3.json
// One column: a split squeezes the pane for a frame before the margin goes. If it then came back to the size it
// had, Pi would see no resize and leave its text cut off.
const COLUMN = 10;
const find = (node, id) => node?.id === id ? node : (node?.children ?? []).reduce((hit, c) => hit ?? find(c, id), null);

export default class ReadingWidth extends View {
  init(_props, cx) {
    this.width = 0;
    if (checking()) return;
    // Splits from these keys drop the margin in the same frame, so the pane isn't squeezed first.
    cx.spawn(async () => {
      for (;;) {
        const [name, program] = (await nextCommand()).split(":");
        if (name !== "split") continue;
        const pane = focused()?.pane, margin = find(layout(), "reading-margin");
        if (!pane) continue;
        if (margin && !margin.hidden) run("layout.hide", { id: "reading-margin" });
        run("pane.split", { direction: "right", pane, ...(program ? { argv: [program] } : {}) });
      }
    });
  }

  fit() {
    const root = layout(), margin = find(root, "reading-margin"), panel = find(root, "panel");
    if (checking() || !margin || !this.width) return;
    const tab = focused()?.tab, shown = panes().filter((p) => p.tab === tab);
    const share = SHARE[layoutOptions().reading_width];
    const lone = shown.length === 1 || shown.some((p) => p.zoomed);
    // The side panel opens over the empty margin, so the pane keeps its width.
    const panelPx = panel && !panel.hidden ? (panel.size?.px ?? 0) + 1 : 0;
    const room = this.width - PADDING - GAP;
    const px = lone && share ? Math.floor(room - (room + panelPx) * share) + COLUMN : 0;
    const hidden = px <= 0;
    if (Boolean(margin.hidden) !== hidden) run(hidden ? "layout.hide" : "layout.show", { id: "reading-margin" });
    if (!hidden && margin.size?.px !== px) run("layout.resize", { id: "reading-margin", px });
  }

  render() {
    this.fit();
    // on_size_change reports zoomed pixels; the layout's are logical.
    return div().id("reading-width").size_full().on_size_change((size) => {
      this.width = size.width / (Number(settings()?.zoom) || 1);
      this.fit();
    });
  }
}
