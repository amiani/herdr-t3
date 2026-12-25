# This fork

`amiani/herdr-t3` follows [JinJieBeWater/herdr-t3](https://github.com/JinJieBeWater/herdr-t3) (`upstream`). What it changes:

- **Names.** A `pi.session` label that is a file path isn't a name, and a tab's name goes to its first agent only.
- **`mods/reading-width`.** A tab's only pane keeps a readable width. `cmd-d` and `cmd-shift-d` split through it.
- **`mods/send-home`.** Sending a message to the Pi in view goes on to the first Inbox card waiting on you, or Home with none left; `cmd-enter` stays. It needs `extras/pi/hc-sent-label.ts` in `~/.pi/agent/extensions/`.
- **`mods/quiet-toast`.** No notification when an agent finishes; ones that need you or failed, and errors, still show. A copy of Herdr's `toast` otherwise.
- **Work elsewhere.** An agent whose build runs outside its terminal is one Inbox row for both (`shared/work.js`): Working while it runs,
  back in the Inbox for a reply or a result, settled result by result. A program that keeps `work.*` labels on its terminal says which reply
  only started the work and which one reports its result; Takoja's Pi extension does (`~/code/takoja/docs/planner-handoff.md`). `mods/takoja-work` is the only part that knows Takoja; it reads
  `takoja bindings --json` and `takoja status <bean> --json`. Which Takoja changes need one here:
  `~/code/takoja/docs/unified-inbox.md`, "Changing the factory without changing T3".
- **Markdown links** open in [md-view](https://github.com/temet-ai/herdr-md-view), which is installed separately. Apply `extras/patches/md-view-symlink-reload.patch` (made at `3d5d7a4`) after updating it.

Fork changes are listed here, not in the changelogs, READMEs or recipes, so merging upstream doesn't conflict there.

## Install and update

```sh
git fetch upstream && git merge upstream/main
scripts/check.sh
scripts/update.sh
```

Use this checkout's `update.sh`, never upstream's: it would drop these changes. `scripts/sync.sh` also installs into the live app.
