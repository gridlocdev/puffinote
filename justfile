# Puffinote — run `just` to list recipes.
set shell := ["bash", "-cu"]

app_name := "Puffinote"
nas_data := justfile_directory() / ".nas-data"
release := "apps/desktop/release"

default:
    @just --list --unsorted

# ── Run (dev) ─────────────────────────────────────────────────────────────

# The web app as gridloc.dev serves it: no server, notes in a picked folder or the browser (http://localhost:5173).
[group('run')]
run-web:
    pnpm --filter @puffinote/web dev

# The web app on a NAS: the dev client (http://localhost:5173) plus the NAS server serving ./.nas-data as
# "Sample". Ctrl-C stops both.
[group('run')]
run-nas:
    mkdir -p "{{ nas_data }}"
    PUFFINOTE_NAS_DEV=1 pnpm --parallel --filter @puffinote/server --filter @puffinote/web run dev

# NAS server only (http://localhost:8790), serving ./.nas-data; restarts when its source changes.
[group('run')]
run-server:
    mkdir -p "{{ nas_data }}"
    pnpm --filter @puffinote/server dev

# Desktop app in dev mode (builds the web client first).
[group('run')]
run-desktop: build-web
    pnpm --filter @puffinote/desktop start

# The built web app as gridloc.dev serves it: static files, no server (http://localhost:4173).
[group('run')]
preview-web: build-web
    pnpm --filter @puffinote/web exec vite preview --strictPort

# The built web app served by the NAS server, as it runs on a NAS (http://localhost:8790).
[group('run')]
preview-nas: build-web
    mkdir -p "{{ nas_data }}"
    PUFFINOTE_HOST=127.0.0.1 PUFFINOTE_ROOTS="Sample={{ nas_data }}" PUFFINOTE_STATIC="{{ justfile_directory() }}/apps/web/dist" node apps/server/src/main.ts

# The live-preview editor on its own, with no shell around it (http://localhost:5199).
[group('run')]
run-editor-demo:
    pnpm --filter @puffinote/ui demo

# Run the puffinote CLI from source (paths resolve from where you run it; quoting is kept).
[group('run')]
[no-cd]
[positional-arguments]
cli *args:
    node "{{ justfile_directory() }}/apps/cli/src/main.ts" "$@"

# ── Build and package ─────────────────────────────────────────────────────

# Build everything: the web client and the desktop app.
[group('build')]
build:
    pnpm build

# Build the web client into apps/web/dist (one build serves the browser, the NAS and the desktop).
[group('build')]
build-web:
    pnpm --filter @puffinote/web build

# Build the desktop app for testing, with the web client inside (a debug build, not packaged).
[group('build')]
build-desktop: build-web
    pnpm --filter @puffinote/desktop build:debug

# Package the desktop app for this OS into apps/desktop/release (.dmg and .zip on macOS).
[group('build')]
package-desktop: build-web
    pnpm --filter @puffinote/desktop package

# Package the .app only (macOS, faster; for local testing).
[group('build')]
package-desktop-dir: build-web
    pnpm --filter @puffinote/desktop package --dir

# Package and install into /Applications (macOS). The old copy goes to the Trash.
[group('build')]
[macos]
install-desktop: package-desktop-dir
    #!/usr/bin/env bash
    set -euo pipefail
    target="/Applications/{{ app_name }}.app"
    built=$(ls -d "{{ release }}"/mac*/"{{ app_name }}.app" | head -1)
    # Anchored, so a shell command that merely mentions the path does not count.
    running() { pgrep -f "^$target/Contents/MacOS/" >/dev/null; }
    restart=""
    if running; then
      # Ask in a native dialog; Cancel (or Escape) makes osascript fail, and the install stops.
      if ! osascript >/dev/null 2>&1 <<'APPLESCRIPT'
    display dialog "{{ app_name }} is running. Quit it, install the new version and open it again? Your notes are saved first." with title "Install {{ app_name }}" buttons {"Cancel", "Install and Restart"} default button "Install and Restart" cancel button "Cancel" with icon caution
    APPLESCRIPT
      then
        echo "Not installed: {{ app_name }} is still running." >&2
        exit 1
      fi
      # A normal quit, so every window saves before it closes (the same as ⌘Q).
      osascript -e "tell application \"$target\" to quit" >/dev/null
      for _ in $(seq 60); do running || break; sleep 0.5; done
      if running; then
        echo "{{ app_name }} didn't quit (a window may be asking something). Quit it, then run this again." >&2
        exit 1
      fi
      echo "Quit {{ app_name }}."
      restart=1
    fi
    trashed=""
    if [ -d "$target" ]; then
      trashed="$HOME/.Trash/{{ app_name }} $(date '+%Y-%m-%d %H.%M.%S').app"
      mv "$target" "$trashed"
      echo "Moved the old app to the Trash."
    fi
    ditto "$built" "$target"
    lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
    # Only the installed copy should answer `open -a Puffinote` (what the CLI runs).
    "$lsregister" -u "$PWD/$built" 2>/dev/null || true
    if [ -n "$trashed" ]; then "$lsregister" -u "$trashed" 2>/dev/null || true; fi
    "$lsregister" -f "$target"
    echo "Installed $target"
    if [ -n "$restart" ]; then
      open "$target"
      echo "Reopened {{ app_name }}."
    fi

# `puffinote Note.md` then opens the note in a window of its own. Whatever was there before goes to the Trash.
# Put the `puffinote` CLI on PATH as ~/.local/bin/puffinote, a link to this checkout's source (needs Node 22.18+).
[group('build')]
[macos]
install-cli:
    #!/usr/bin/env bash
    set -euo pipefail
    target="$HOME/.local/bin/puffinote"
    source="{{ justfile_directory() }}/apps/cli/bin/puffinote.mjs"
    mkdir -p "$HOME/.local/bin"
    if [ -L "$target" ]; then
      rm "$target"
    elif [ -e "$target" ]; then
      trashed="$HOME/.Trash/puffinote $(date '+%Y-%m-%d %H.%M.%S')"
      mv "$target" "$trashed"
      echo "Moved the old $target to the Trash."
    fi
    chmod +x "$source"
    ln -s "$source" "$target"
    echo "Linked $target -> $source"

# Build the iOS app's web content and copy it into the Xcode project (apps/ios/ios).
[group('build')]
[macos]
build-ios: build-web
    pnpm --filter @puffinote/ios build
    cd apps/ios && pnpm exec cap sync ios

# Build, then open the Xcode project: pick your iPhone or a simulator and press Run.
[group('build')]
[macos]
open-ios: build-ios
    cd apps/ios && pnpm exec cap open ios

# Build and install the iOS app on every iPhone and iPad paired with this Mac, over Wi-Fi or a cable.
[group('build')]
[macos]
install-ios: build-ios
    @node apps/ios/scripts/devices.ts install

# Remove the iOS app from every paired iPhone and iPad, with its own notes folder on each (asks first; --yes skips).
[group('build')]
[macos]
[positional-arguments]
uninstall-ios *args:
    @node apps/ios/scripts/devices.ts uninstall "$@"

# Render the app icon (apps/desktop/assets/icon.svg) into apps/desktop/build. Needs Inkscape; commit the results.
[group('build')]
icons:
    apps/desktop/scripts/make-icons.sh

# Build the NAS Docker image.
[group('build')]
build-docker tag="puffinote:latest":
    docker build -t {{ tag }} .

# Run the NAS Docker image against ./.nas-data (http://localhost:8790, this machine only, no token).
[group('build')]
run-docker tag="puffinote:latest":
    mkdir -p "{{ nas_data }}"
    docker run --rm -p 127.0.0.1:8790:8790 -e PUFFINOTE_ALLOW_NO_TOKEN=1 -v "{{ nas_data }}:/data" {{ tag }}

# ── Quality ───────────────────────────────────────────────────────────────

# Everything CI checks: format, lint, typecheck, tests, build, and the desktop app's Rust code.
[group('quality')]
check:
    pnpm check

# Run the tests once (pass a file or -t "name" to narrow them).
[group('quality')]
test *args:
    pnpm vitest run {{ args }}

# Run the random-operation tests (every test named "random …") for more seeds: `just fuzz 5000`. A failure prints
# FUZZ_SEED=<n>; `FUZZ_SEED=<n> just test -t random` replays it with every step.
[group('quality')]
fuzz runs="500":
    FUZZ_RUNS={{ runs }} pnpm vitest run -t random --testTimeout=0

# Redraw the save diagram in docs/architecture.md from the table in saveChart.ts.
[group('quality')]
diagram:
    WRITE_DIAGRAM=1 pnpm vitest run packages/ui/test/saveChart.test.ts -t "is drawn"

# Browser scenarios against the built client and the NAS server, on the fixture notebook in ./.e2e-data.
[group('quality')]
[positional-arguments]
e2e *args: build-web
    pnpm exec playwright test -c e2e/playwright.config.ts --project=web "$@"

# The same scenarios on WebKit, the engine of Safari, of the desktop app on macOS and Linux, and of the iOS app.
[group('quality')]
[positional-arguments]
e2e-webkit *args: build-web
    pnpm exec playwright test -c e2e/playwright.config.ts --project=webkit "$@"

# Accept the current screenshots as the new baseline (macOS; look at the diff in .e2e-results first).
[group('quality')]
[positional-arguments]
e2e-update *args: build-web
    pnpm exec playwright test -c e2e/playwright.config.ts --project=web --project=webkit --update-snapshots "$@"

# Drive the app headlessly for a quick look: just drive cmd:"New Note" type:"hello" key:ControlOrMeta+KeyS shot:after aria
[group('quality')]
[positional-arguments]
drive *steps: build-web
    node e2e/drive.ts "$@"

# The desktop app's scenarios: the debug build, headless, on throwaway profiles and copies of the fixture notebook.
[group('quality')]
e2e-desktop: build-desktop
    pnpm exec playwright test -c e2e/playwright.config.ts --project=desktop

# Every random-operation test tries `runs` seeds and random use tries 25, starting from a seed taken from the
# clock. A failure prints FUZZ_SEED=<n> to replay it; both halves run even when the first fails.
# Long random runs on new seeds, on this machine: before a release, after a big change to saving, or while away.
[group('quality')]
soak runs="1000": build-web
    #!/usr/bin/env bash
    set -uo pipefail
    base=$(date +%s)
    echo "Seeds start at $base (FUZZ_SEED=<n> replays one)."
    status=0
    FUZZ_RUNS={{ runs }} FUZZ_SEED_BASE=$base pnpm vitest run -t random --testTimeout=0 --silent=passed-only || status=1
    # Its own folder: a replay or the next soak clears .e2e-results, not this run's screenshots and traces.
    echo "Random-use failures keep their screenshots and traces in .e2e-soak/$base."
    FUZZ_RUNS=25 FUZZ_SEED_BASE=$base pnpm exec playwright test -c e2e/playwright.config.ts --project=web -g random --output=".e2e-soak/$base" || status=1
    exit $status

# Run the tests in watch mode.
[group('quality')]
test-watch *args:
    pnpm vitest {{ args }}

# Lint with ESLint.
[group('quality')]
lint:
    pnpm lint

# Typecheck every package.
[group('quality')]
typecheck:
    pnpm typecheck

# Format every file.
[group('quality')]
fmt:
    pnpm format

# Check formatting without changing anything.
[group('quality')]
fmt-check:
    pnpm format:check

# Compile the iOS app's Swift with warnings as errors, as `check` does last on a Mac (needs the build first).
[group('quality')]
[macos]
check-swift:
    pnpm --filter @puffinote/ios check:swift

# Architecture rules only: layers, entry points, platform APIs, swallowed errors, file size. Part of `check`.
[group('quality')]
check-arch:
    pnpm vitest run test/architecture.test.ts

# Record today's architecture violations and exceptions (once, when adopting the rules; refuses after that).
[group('quality')]
arch-baseline:
    ARCH_BASELINE=write pnpm vitest run test/architecture.test.ts

# ── Housekeeping ──────────────────────────────────────────────────────────

# Install dependencies (pnpm via corepack).
[group('housekeeping')]
setup:
    corepack enable
    pnpm install

# Remove build output.
[group('housekeeping')]
clean:
    rm -rf packages/*/dist apps/web/dist apps/ios/dist apps/ios/www apps/desktop/src-tauri/target apps/desktop/src-tauri/gen "{{ release }}"
    rm -rf .e2e-data .e2e-results .e2e-report .e2e-soak .types-e2e
    find . -name '*.tsbuildinfo' -not -path '*/node_modules/*' -delete

# Remove build output and every node_modules (run `just setup` after).
[group('housekeeping')]
clean-all: clean
    find . -name node_modules -type d -prune -exec rm -rf {} +

alias web := run-web
alias nas := run-nas
alias server := run-server
alias desktop := run-desktop
alias package := package-desktop
alias docker := build-docker
