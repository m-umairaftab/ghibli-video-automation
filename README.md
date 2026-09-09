# ghibli-video-automation

Local, developer-friendly AI video production system. One persistent project
under `projects/<id>/` maps to one persistent Google Flow workspace, driven by
Playwright browser automation (never a paid API).

See [CLAUDE.md](CLAUDE.md) for the full architecture, hard constraints, and
empirical findings about Flow's behavior. This file is the **command
reference** — every `ghibli` CLI command, what it's for, its full syntax, and
a copy-pasteable example.

All commands are run as `pnpm ghibli <command> ...` from the project root.

---

## First-time setup: logging into Google Flow

Every browser-touching command reuses one persistent Chrome profile
(`.browser-profile` in the project root — see `-b, --browser` in each
command below) so you only sign into Google once. Before running
`references`, `scenes`, `run`, `character`, `location`, `test-flow`, or
`test-video` for the first time, open that exact profile in an ordinary
Chrome window and sign in by hand:

```bash
open -na "Google Chrome" --args --user-data-dir="$(pwd)/.browser-profile" "https://labs.google/fx/tools/flow"
```

This is a plain, non-automated Chrome window (not Playwright/CDP), so it
won't trip Google's "this browser may not be secure" block. Log into your
Google account in that window, **then close it** — every `ghibli` command
below will now reuse that same signed-in session automatically. You only
need to repeat this if the session is ever logged out.

If you forget to close it, any browser-touching command fails immediately
with `Opening in existing browser session. This usually means that the
profile is already in use by another instance of Chromium.` — Chrome won't
let two processes share one profile directory. Just close the manual window
and re-run the command.

---

## Command index

| Command | Purpose |
|---|---|
| [`init`](#init) | Scaffold a new project directory |
| [`validate`](#validate) | Schema + content-safety lint check |
| [`compile`](#compile) | Recompute hashes, write Flow prompt files |
| [`references`](#references) | Generate character/location reference images |
| [`scenes`](#scenes) | Generate per-scene keyframe images + videos |
| [`run`](#run) | Full pipeline: compile → references → scenes → compose |
| [`compose`](#compose) | Assemble scene clips into the final video(s) |
| [`status`](#status) | Print pipeline state as a table |
| [`projects`](#projects) | List every project with a scene/film-completion summary |
| [`character`](#character) | Re-sync one character after editing it |
| [`location`](#location) | Re-sync one location after editing it |
| [`share-character`](#share-character) | Promote a character into the cross-project shared library |
| [`share-location`](#share-location) | Promote a location into the cross-project shared library |
| [`test-flow`](#test-flow) | Standalone Flow image smoke test |
| [`test-video`](#test-video) | Standalone Flow image-to-video smoke test |
| [`import-video`](#import-video) | Register a manually-downloaded scene video |

---

### `init`

**Purpose:** Scaffold a new persistent production project (creates the
`projects/<id>/` directory structure). Does **not** create `story.json` —
that is authored directly (by Claude, in the coding session) right after.

**Command:**
```bash
pnpm ghibli init <project-id> [-t, --theme <theme>]
```

**Example:**
```bash
pnpm ghibli init sakura-village --theme "a quiet spring festival in a mountain village"
```

---

### `validate`

**Purpose:** Schema validation + structural/content-safety lint of
`story.json`. No browser, no credits. Always run this after editing
`story.json` by hand.

**Command:**
```bash
pnpm ghibli validate <project-id>
```

**Example:**
```bash
pnpm ghibli validate sakura-village
```

---

### `compile`

**Purpose:** Recomputes character/location/scene hashes, marks anything
whose authored content changed as `STALE`, and writes the per-scene Flow
prompt files. No browser, no credits. Run this after any `story.json` edit,
before `references`/`scenes`/`run`.

**Command:**
```bash
pnpm ghibli compile <project-id>
```

**Example:**
```bash
pnpm ghibli compile sakura-village
```

---

### `references`

**Purpose:** Generates (or validates existing) master reference images for
every character and location. **Must complete before `scenes` can run** —
`ScenePipelineRunner` hard-gates on every character/location referenced by a
scene having `status: GENERATED`.

**Command:**
```bash
pnpm ghibli references -p, --project <projectId> \
  [--only <ids>] \
  [-f, --force] \
  [-d, --debug] \
  [-b, --browser <chrome|safari>]
```

**Example:**
```bash
pnpm ghibli references --project sakura-village
# Only regenerate two specific entities:
pnpm ghibli references --project sakura-village --only char_grandmother,loc_cottage_interior --force
```

---

### `scenes`

**Purpose:** Generates each scene's keyframe image, then animates it into a
video clip — one scene at a time, sequentially. Requires `references` to
already be `GENERATED` for everything the scenes need.

**Command:**
```bash
pnpm ghibli scenes -p, --project <projectId> \
  [--only <sceneNumbers>] \
  [--from <sceneNumber>] \
  [-f, --force] \
  [--video-timeout <seconds>] \
  [-d, --debug] \
  [-b, --browser <chrome|safari>]
```

**Example:**
```bash
# Run every scene in order:
pnpm ghibli scenes --project sakura-village
# Retry just scene 5 with a longer video wait:
pnpm ghibli scenes --project sakura-village --only 5 --video-timeout 900
# Resume from scene 7 onward:
pnpm ghibli scenes --project sakura-village --from 7
```

---

### `run`

**Purpose:** The **all-in-one orchestrator** — this is the command that
generates every scene automatically, one after another, in a single browser
session: `compile` → `references` → `scenes` → `compose`. Idempotent and
resumable: re-running it skips anything already `COMPLETED` and picks up
where a previous run left off.

**Command:**
```bash
pnpm ghibli run -p, --project <projectId> \
  [--skip-compose] \
  [--video-timeout <seconds>] \
  [-d, --debug] \
  [-b, --browser <chrome|safari>]
```

**Example:**
```bash
pnpm ghibli run --project sakura-village
# Stop after scene generation, skip final film assembly:
pnpm ghibli run --project sakura-village --skip-compose
```

---

### `compose`

**Purpose:** Assembles the already-generated per-scene `video.mp4` clips
into a final video — transitions, colour grade, audio loudness levelling,
optional dialogue/music. **100% local FFmpeg, no browser, no Google Flow, no
credits.** Safe to run any time without asking.

Behavior depends on `story.config.compose.mode`:
- **`joined`** (default): every scene is crossfaded/cut together into one
  `projects/<id>/final/film.mp4`.
- **`per-scene`**: each scene composes independently to its own
  `projects/<id>/final/scene-<NN>.mp4` — no join/crossfade between scenes.
  For an anthology-style project where every scene is its own standalone
  output (e.g. a recurring "daily joke" project where a new scene is
  appended over time and an already-posted earlier scene must never be
  re-touched). `-o, --only` is meaningful only in this mode.

**Command:**
```bash
pnpm ghibli compose -p, --project <projectId> \
  [-f, --force] \
  [--dry-run] \
  [-o, --only <sceneNumbers>]
```

**Example:**
```bash
pnpm ghibli compose --project sakura-village
# Preview the ffmpeg command without running it:
pnpm ghibli compose --project sakura-village --dry-run
# mode: 'per-scene' project — compose only the newly-added scene:
pnpm ghibli compose --project jokes --only 5
```

---

### `status`

**Purpose:** Prints `pipeline-state.json` as a readable table — which
characters/locations/scenes are `GENERATED`/`COMPLETED`/`STALE`/`FAILED`. No
browser, no credits. The first thing to run when picking a project back up.

**Command:**
```bash
pnpm ghibli status <project-id>
```

**Example:**
```bash
pnpm ghibli status sakura-village
```

---

### `projects`

**Purpose:** Lists every project under `projects/` with a one-line
scene/film-completion summary (title, `N/M scenes complete`, whether the
final film is composed). No browser, no credits. Use this to get a
cross-project overview before drilling into one project's full detail with
`status`; especially useful once several small daily-short projects exist
alongside the longer weekly ones.

**Command:**
```bash
pnpm ghibli projects
```

**Example:**
```bash
pnpm ghibli projects
```

---

### `character`

**Purpose:** After hand-editing one character in `story.json`, recompiles
and regenerates **just that character's** reference image — no need to
re-run all of `references`.

**Command:**
```bash
pnpm ghibli character <character-id> -p, --project <projectId> \
  [-f, --force] \
  [-d, --debug] \
  [-b, --browser <chrome|safari>]
```

**Example:**
```bash
pnpm ghibli character char_grandmother --project sakura-village
```

---

### `location`

**Purpose:** Same as `character`, but for one location — recompiles and
regenerates just that location's reference image after an edit.

**Command:**
```bash
pnpm ghibli location <location-id> -p, --project <projectId> \
  [-f, --force] \
  [-d, --debug] \
  [-b, --browser <chrome|safari>]
```

**Example:**
```bash
pnpm ghibli location loc_cottage_interior --project sakura-village
```

---

### `share-character`

**Purpose:** Promotes an already-generated, approved character from one
project into the cross-project `shared-characters/` library (see
[CLAUDE.md](CLAUDE.md) "Shared character library"), so a recurring cast
member (e.g. a family that appears across many independent stories) keeps
the exact same look — and voice, if set — everywhere. Reuse elsewhere is a
plain local-file copy the next time `references`/`run` runs in another
project, never a fresh Flow generation. Requires the character to already
be `GENERATED` in the source project (run `references` there first).
Refuses to overwrite an existing shared entry unless `--force` is passed.

**Command:**
```bash
pnpm ghibli share-character <character-id> -p, --project <projectId> \
  [--as <sharedId>] \
  [-f, --force]
```

**Example:**
```bash
pnpm ghibli share-character char_dad --project weekly-story-01 --as char_dad
```

---

### `share-location`

**Purpose:** Same as `share-character`, but for locations — promotes an
already-generated, approved location from one project into the
cross-project `shared-locations/` library (see [CLAUDE.md](CLAUDE.md)
"Shared character & location library"), so a recurring place (e.g. a
family's own house) keeps the exact same look everywhere it's used. Reuse
elsewhere is a plain local-file copy the next time `references`/`run` runs
in another project, never a fresh Flow generation. Requires the location to
already be `GENERATED` in the source project (run `references` there
first). Refuses to overwrite an existing shared entry unless `--force` is
passed.

**Command:**
```bash
pnpm ghibli share-location <location-id> -p, --project <projectId> \
  [--as <sharedId>] \
  [-f, --force]
```

**Example:**
```bash
pnpm ghibli share-location loc_house_exterior --project weekly-story-01 --as loc_house_exterior
```

---

### `test-flow`

**Purpose:** Standalone smoke test — sends one image prompt to Google Flow
and confirms the driver can still generate/extract an image. Independent of
any project; useful for checking the automation still works after a Flow UI
change, without touching real project state.

**Command:**
```bash
pnpm ghibli test-flow [prompt] \
  [-d, --debug] \
  [-b, --browser <chrome|safari>]
```

**Example:**
```bash
pnpm ghibli test-flow "a small orange cat sitting on a windowsill, studio ghibli style"
```

---

### `test-video`

**Purpose:** Standalone smoke test for image-to-video generation (Veo/Omni).
Independent of any project — useful for confirming the video-download flow
still works after a Flow UI change.

**Command:**
```bash
pnpm ghibli test-video \
  [-p, --prompt <prompt>] \
  [-i, --image <imagePath>] \
  [-d, --debug] \
  [-b, --browser <chrome|safari>]
```

**Example:**
```bash
pnpm ghibli test-video --image ./scratch/test-frame.png --prompt "gentle wind moves the curtains"
```

---

### `import-video`

**Purpose:** Fallback/escape hatch for when a scene's video render outlasted
the run's wait window and was downloaded by hand from Flow's own UI instead
of by the automation. Validates the file and updates `pipeline-state.json` —
no browser, no new generation, no credits spent.

**Command:**
```bash
pnpm ghibli import-video <scene-number> -p, --project <projectId> \
  [-f, --file <path>]
```

**Example:**
```bash
# File already saved at scenes/scene-05/video.mp4:
pnpm ghibli import-video 5 --project sakura-village
# File downloaded somewhere else:
pnpm ghibli import-video 5 --project sakura-village --file ~/Downloads/flow-clip.mp4
```

---

## Typical end-to-end flow

```bash
pnpm ghibli init sakura-village --theme "a quiet spring festival"
# ... Claude authors projects/sakura-village/story.json ...
pnpm ghibli validate sakura-village
pnpm ghibli run --project sakura-village
pnpm ghibli status sakura-village
```
