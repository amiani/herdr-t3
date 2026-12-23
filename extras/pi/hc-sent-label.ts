/**
 * Label this pi's herdr-core terminal (pi.sent=<ms>) when the person submits a message, so the
 * send-home mod (~/.config/herdr-app/mods/send-home) can go Home. Pi's input event covers steering and
 * leaves out built-in commands, pickers and an empty Enter.
 */
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const terminal = process.env.HC_TERMINAL_ID;
const hc = process.env.HC_BIN || join(homedir(), ".local/bin/hc");
const TYPED_MS = 1000;

export default function (pi: ExtensionAPI) {
	if (!terminal) return;
	let typedAt = 0;
	let stop: (() => void) | undefined;

	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		stop?.();
		stop = ctx.ui.onTerminalInput(() => {
			typedAt = Date.now();
			return undefined;
		});
	});
	pi.on("session_shutdown", () => {
		stop?.();
		stop = undefined;
	});

	pi.on("input", (event) => {
		// A task given at launch and messages queued during compaction also arrive as "interactive", with no key just pressed.
		if (event.source !== "interactive" || Date.now() - typedAt > TYPED_MS) return;
		// herdr-core types its notes and other agents' messages in as if they were keys.
		if (event.text.trimStart().startsWith("<hc")) return;
		execFile(hc, ["label", terminal, `pi.sent=${Date.now()}`], () => {});
	});
}
