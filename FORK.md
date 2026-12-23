# This fork

`amiani/herdr-t3` follows [JinJieBeWater/herdr-t3](https://github.com/JinJieBeWater/herdr-t3) (`upstream`). What it changes:

- **Names.** A `pi.session` label that is a file path isn't a name, and a tab's name goes to its first agent only.
- **`mods/reading-width`.** A tab's only pane keeps a readable width. `cmd-d` and `cmd-shift-d` split through it.
- **`mods/send-home`.** Sending a message to the Pi in view goes Home; `cmd-enter` stays. It needs `extras/pi/hc-sent-label.ts` in `~/.pi/agent/extensions/`.
- **Markdown links** open in [md-view](https://github.com/temet-ai/herdr-md-view), which is installed separately. Apply `extras/patches/md-view-symlink-reload.patch` (made at `3d5d7a4`) after updating it.

Fork changes are listed here, not in the changelogs, READMEs or recipes, so merging upstream doesn't conflict there.

## Install and update

```sh
git fetch upstream && git merge upstream/main
scripts/check.sh
scripts/update.sh
```

Use this checkout's `update.sh`, never upstream's: it would drop these changes. `scripts/sync.sh` also installs into the live app.
