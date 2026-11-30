# devsweep

devsweep finds the gigabytes that Xcode, Android Studio, Docker and package managers leave on your Mac. It tells you what each item is, and it deletes only what you pick.

**Landing page:** https://devsweep.jalaj.fyi/ · **Why I built it:** [devsweep: finding the 108 GB my dev tools left behind](https://jalaj.fyi/blog/devsweep-finding-108-gb-my-dev-tools-left-behind/)

```
devsweep  pick what to delete

Caches
❯ ◉  14.2 GB  safe    macOS Aerial wallpaper videos
  ◉  10.4 GB  safe    Yarn cache
  ◉   9.8 GB  safe    Xcode DerivedData
Xcode and simulators
  ○  19.3 GB  review  iOS 18.6 simulator runtime (22G86)  last used 4 months ago
  ○  10.6 GB  review  iOS 26.5 simulator runtime (23F77)  newest
Android
  ○   2.9 GB  review  Android NDK 23.1.7779620  not pinned in scanned projects
  ○   2.4 GB  review  Android NDK 27.0.12077973  pinned by shop-app
```

The sizes above are an invented example.

## Install

Pick one. Every option except Homebrew needs Node.js 18.15 or later.

```sh
npx @jalajcodes/devsweep                                 # run without installing
brew install jalajcodes/tap/devsweep                     # Homebrew
npm install -g @jalajcodes/devsweep                      # npm
yarn global add @jalajcodes/devsweep                     # Yarn
curl -fsSL https://devsweep.jalaj.fyi/install.sh | bash  # no package manager
```

## Use

Run `devsweep` with no arguments. It scans your Mac, opens a checklist, and asks before it deletes anything.

| Key | Action |
| --- | --- |
| `↑` `↓` | Move |
| `space` | Tick or untick the item |
| `s` | Tick only the safe items |
| `a` / `n` | Tick all, or none |
| `enter` | Continue to the confirmation |
| `q` | Quit and delete nothing |

Every item is marked **safe** or **review**. A safe item is a cache that its tool rebuilds on demand, so devsweep ticks it for you. A review item is something you might still want, such as a simulator runtime or a `node_modules` folder, so you decide. devsweep also marks what it thinks you still use: the NDK a project pins in `ndkVersion`, the system image an emulator boots, the newest simulator runtime, and the Xcode that `xcode-select` points at.

Review items that devsweep removes itself go to the Trash, in a folder named `devsweep` and the date, so you can drag back anything you picked by mistake. Their space comes back when you empty the Trash. Pass `--no-trash` to delete them right away. Safe items, and items that a tool deletes through its own command, are always deleted.

You can also run it without the checklist:

```sh
devsweep scan                     # print the report and delete nothing
devsweep scan --json              # the same report as JSON
devsweep clean --safe             # delete every safe item
devsweep clean 'ndk:*' --dry-run  # show what would be deleted
devsweep clean xcode-derived-data --yes
devsweep clean 'node-modules:*' --no-trash --yes  # delete instead of using the Trash
```

`devsweep` looks for `node_modules` and NDK pins in `~/projects`, `~/code`, `~/dev`, `~/src`, `~/Developer`, `~/workspace`, `~/repos`, `~/git` and `~/Sites`. If your code lives elsewhere, pass `--projects <dir>` once for each folder.

## What it never does

devsweep never runs `sudo`. It deletes files only inside your home folder and a few folders it names: your Android SDK, the temporary folder for Metro caches, and `/Applications` for extra Xcode apps. It refuses to delete the Docker Desktop disk image while Docker Desktop is running. Where a tool has its own delete command, devsweep uses it: `xcrun simctl runtime delete`, `docker system prune -af` (which keeps volumes), `colima delete`, `ollama rm` and `brew cleanup`. It has no dependencies and sends nothing over the network.

It is built for macOS. It runs elsewhere but finds little.

## Change it

```sh
git clone https://github.com/jalajcodes/devsweep.git
cd devsweep
npm test
node bin/devsweep.js scan
```

Each kind of item is one finder function in [`src/targets.js`](src/targets.js). The tests in [`test/`](test) build a fake home folder and run the real scanner and CLI against it.

To release, bump `version` in `package.json`, commit, and push a tag such as `v0.2.0`. The [release workflow](.github/workflows/release.yml) creates the GitHub release, publishes to npm through npm trusted publishing (no token needed), and updates the Homebrew tap if the `TAP_GITHUB_TOKEN` secret exists.

The landing page at https://devsweep.jalaj.fyi deploys on its own when a push to `main` changes `site/`, `install.sh` or `wrangler.jsonc`. The [deploy workflow](.github/workflows/deploy-site.yml) needs the `CLOUDFLARE_API_TOKEN` secret. To deploy from your machine, run `npm run deploy:site`.

## License

MIT
