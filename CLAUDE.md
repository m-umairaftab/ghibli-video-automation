# ghibli-video-automation — project rules

Local, developer-friendly AI video production system. One persistent project
under `projects/<id>/` maps to one persistent Google Flow workspace, driven by
Playwright browser automation (never a paid API).

## README.md is the canonical CLI command reference — keep it in sync

[README.md](README.md) documents every `ghibli` CLI command: its purpose, its
full syntax (including every flag), and a copy-pasteable example. It must stay
a complete, accurate mirror of `bin/ghibli.ts`.

- **Whenever a command is added, renamed, or has a flag added/removed/changed
  in `bin/ghibli.ts`**, update README.md in the same change — add/update that
  command's entry (purpose + command syntax + example) and its row in the
  command index table at the top of the file. Do this before considering the
  change done; don't defer it or leave it for "later."
- Do not put command documentation anywhere else (not only in CLAUDE.md, not
  only in code comments) — README.md is the one place a user or a future
  session should look first for "what commands exist and how do I use them."
  CLAUDE.md stays focused on architecture, hard constraints, and empirical
  findings; it may reference README.md for command syntax rather than
  duplicating it.

## Hard constraints — never violate these

- **No paid APIs, no Google Cloud billing, no credit purchases.** `FlowImageGenerator.verifyNoBillingModals`/paywall detection must stay intact on every generation call. If a billing/paywall UI element is ever detected, the correct behavior is to throw and halt — never click through it.
- **No destructive resets.** Never `rm -rf`/`fs.rmSync` a project directory, `story.json`, or `pipeline-state.json`. Regeneration always means "validate a freshly generated candidate, then overwrite that one specific target file" — never a directory wipe. Ask before any destructive filesystem operation the user didn't explicitly request.
- **One Flow workspace per project, forever.** `pipeline-state.json.flowWorkspaceUrl` is created once (first `references` or `scenes` run) and reused on every subsequent run. If that URL exists but fails to resolve to a valid workspace, the correct behavior is to **throw and stop** — never fall back to clicking "New Project" (see `FlowImageGenerator.enterCreationWorkspace`).
- **References before scenes, always.** `ScenePipelineRunner` hard-gates: no scene image/video generation starts until every character/location it needs has `status: GENERATED` in `pipeline-state.json`. Never bypass or weaken this gate.
- **Never auto-attach a previous scene's image as a visual reference to the next scene.** This was tried in an earlier version and caused the model to copy the previous shot's composition instead of following the new scene's text. Reference images attached to a generation call must only be: (a) the master reference of each character in the scene, (b) the master reference of the scene's location. Nothing else, resolved live from `pipeline-state.json` at generation time — never baked into `story.json`.
- **Never delete Flow-side assets.** Old/inert media in the persistent Flow project (superseded references, earlier experiments, JP-label or policy-rejected outputs) is left in place. There is no "trash asset" / "delete project" automation and there must not be — extraction is by before/after asset-id diff, so stale canvas assets are harmless.

## Browser engine choice (`-b, --browser <chrome|safari>`)

Every browser-touching command (`references`, `scenes`, `run`, `character`,
`location`, `test-flow`, `test-video`) accepts `-b, --browser <chrome|safari>`
(default `chrome`), plumbed through `BrowserManager` in
`src/browser/context.ts`:

- **`chrome`** drives the real, system-installed Google Chrome via
  Playwright's `channel: 'chrome'` — unchanged original behavior.
- **`safari`** drives **Playwright's bundled WebKit build** (Safari's
  rendering engine) via `webkit.launchPersistentContext` — added because the
  system Chrome install started hitting launch/runtime issues. This is
  **not** the actual Safari.app: Playwright has no persistent-profile
  automation path for real Safari (that requires Apple's separate
  `safaridriver`/WebDriver stack, a different automation library entirely,
  with no headless mode and weaker download/frame handling). "Safari" here
  means "Safari's engine, driven by Playwright," which keeps the entire
  existing Playwright-based `src/flow/*.ts` driver code working unchanged —
  Playwright's Page/Locator/Frame API is identical across engines.
- Each engine gets its **own persistent profile directory**
  (`.browser-profile` for chrome, `.browser-profile-safari` for safari — see
  `DEFAULT_PROFILE_DIR_BY_ENGINE`), so switching engines never touches the
  other engine's login/session state — sign into Google Flow separately in
  each the first time you use it.
- One-time setup to use `--browser safari`: `npx playwright install webkit`
  (downloads Playwright's WebKit binary; not needed for `chrome`, which uses
  the already-installed system browser).
- **`--browser safari` (WebKit) is conclusively, permanently unusable for
  Google sign-in — confirmed twice, 2026-09-04, `sakura-village`.** Both
  attempts hit `accounts.google.com/v3/signin/rejected` showing an explicit
  **"Couldn't sign you in — This browser or app may not be secure. Try using
  a different browser."** — Google's standard, deliberate block against
  automated/embedded browsers (the browser tab title even read "Playwright:
  Couldn't sign you in"). This is Google's own policy, not a bug in this
  codebase — do not retry `--browser safari` for any command needing a fresh
  login, and do not attempt to spoof/work around it (out of scope, evades
  Google's bot detection). `chrome` is the only viable engine for
  authentication.
- **Separately, `chrome` hit a *different*, unrelated Google rejection that
  same day: "Can't sign in — Request canceled"** (no "browser not secure"
  wording) — reproduced even in a completely non-automated Chrome window
  (`open -na "Google Chrome" --args --user-data-dir=...`, zero Playwright/CDP)
  and even on the user's own everyday/trusted browser with its default
  profile. This is a **Google account-level temporary lockout**, most likely
  triggered by that day's many rapid "new device"-looking sign-in attempts
  (including the WebKit ones above) — nothing to do with Chrome or this
  codebase, and distinct from the WebKit block (different message, different
  cause). Lesson: don't assume every sign-in rejection is a browser-engine
  problem — confirm (ask the user) whether a completely ordinary,
  already-trusted device can sign into the same account right now; if it
  can't either, it's a Google account issue to resolve via
  `myaccount.google.com`/account recovery, not a code fix. Before resuming
  Flow work on `chrome`, confirm this lockout has actually cleared.
- **`FlowClient.isAuthPage()` false-positived on a genuinely logged-in
  `flow.google.com` dashboard — observed 2026-09-07, `family-cast`, root
  cause not fully diagnosed.** Mid-session, `.browser-profile`'s Chrome
  needed a fresh interactive sign-in (unremarkable on its own — happens
  sometimes). After the user completed it, a script polling
  `!(await FlowClient.isAuthPage(page))` at the plain `flow.google.com/`
  landing page never cleared, for 30+ seconds — yet a screenshot the user
  took of that exact URL, at that time, showed a fully working, logged-in
  dashboard (existing project thumbnails, account avatar, working "New
  project" button). Whichever of `isAuthPage`'s three checks (URL substring,
  page title, `FLOW_SELECTORS.auth.signInButton` visibility) misfired was
  never isolated — don't assume which one without re-inspecting live.
  **Workaround, not a codebase fix**: wait on positive evidence the
  dashboard is actually usable instead — `FLOW_SELECTORS.landing.newProjectButton`
  or `.existingProjectCard` visible — rather than the absence of an auth
  wall. This resolved cleanly and immediately. `enterCreationWorkspace`
  itself (`src/flow/image-generator.ts`) was NOT patched, since the
  interactive `HumanInteraction.waitForUserConfirmation` path it uses on a
  real auth page is unaffected by this — this only bit a *non-interactive*
  script polling the same check in a loop, a usage pattern the production
  CLI doesn't have. **Separate operational lesson from the same
  session**: repeatedly `kill`-ing and relaunching the `.browser-profile`
  Chrome process in quick succession (chasing the stuck check) may itself
  be the kind of rapid/unusual activity pattern that has triggered Google
  account-level friction before (see the lockout note above) — prefer
  waiting out one attempt over rapid kill-and-retry cycles when a session
  seems stuck.
- **Rejected fix, do not re-implement: pointing automation at the user's real,
  already-logged-in personal Chrome profile.** A `-P, --profile-dir <path>`
  CLI flag was built (2026-09-04) to let `BrowserManager` target any existing
  profile directory instead of the dedicated `.browser-profile`, specifically
  so it could reuse an already-authenticated real Chrome profile (found via
  `~/Library/Application Support/Google/Chrome/Local State`'s
  `profile.info_cache`, mapping folder name → account email) rather than
  attempt a fresh interactive login. **The user explicitly declined this and
  asked for it to be removed** — they do not want automation touching their
  real personal Google account/profile, even read-only session reuse. Fully
  reverted the same session (CLI flag, all `profileDir` CLI plumbing). Do not
  propose this approach again; the dedicated per-engine profile directories
  above remain the only sanctioned browser profiles for this project.

## Aspect ratio (vertical/horizontal output)

Every generated image/video is produced at one aspect ratio per project,
set via `story.config.aspectRatio` (`src/core/types.ts`, `StoryConfigSchema`)
— a persistent per-project setting authored at the top of `story.json`,
exactly like `story.config.videoModel` already works. There is deliberately
no CLI flag to override it per-run (same precedent as `videoModel`, which has
never had one either): the ratio is a property of the project's output, not
a one-off run choice, so it belongs in the file that already owns that kind
of decision.

- **`"9:16"` (vertical) is the default** — targets YouTube Shorts/Reels. This
  changed from the implicit old behavior (whatever ratio Flow defaulted to,
  effectively horizontal) as of 2026-09-07.
- **`"16:9"` (horizontal)** is the opt-in alternative for a traditional
  widescreen cut — set `"aspectRatio": "16:9"` in `story.config` when
  authoring/editing a project's `story.json`.
- Both ids are validated by `ASPECT_RATIO_IDS` (`src/core/config.ts`) at
  `validate`/`compile` time — an unknown value fails fast, same as an unknown
  `videoModel`.
- The setting doesn't feed `computeCharacterHash`/`computeLocationHash`/
  `computeSceneHash` (only `story.config`, not `Character`/`Location`/`Scene`
  objects, are hashed — same as `videoModel` and `compose`), so changing it
  never marks existing generated work STALE. Changing aspect ratio mid-project
  does NOT automatically regenerate anything already `GENERATED`/`COMPLETED` —
  those keep their old ratio's pixels on disk until you `--force` them.

**CONFIRMED live 2026-09-07 (`lantern-lake`, read-only DOM inspection, zero
credits spent) — the real control is structurally different from the
video-model dropdown it was first modeled on.** Opening the agent-settings
panel (aria-label exactly `"Settings"`, Material icon ligature `"tune"` as
plain text content — see the `openButton` fix below) reveals **two
independent `role="radio"` groups already visible, no dropdown to open**:
  - **Image generation**: 5 options — `16:9`, `4:3`, `1:1`, `3:4`, `9:16`.
  - **Video generation**: 2 options only — `16:9`, `9:16`.
Each radio's visible text is a Material icon ligature immediately followed by
the ratio label with no separator (e.g. `"crop_9_169:16"`, `"crop_16_916:9"`)
— confirmed a plain substring match on just the label (e.g. `"9:16"`) is
unambiguous within each group and, deliberately, matches BOTH groups at once
when the label exists in both, which is exactly what's wanted (set image AND
video generation to the same ratio in one pass). `aria-checked="true"/"false"`
reliably reflects the current selection; both groups defaulted to `16:9` on
this project before any change. `FlowImageGenerator.configureAgent`
(`src/flow/image-generator.ts`) now clicks every unchecked matching radio,
then the existing `Save` button. `FLOW_SELECTORS.settings` in
`src/browser/selectors.ts` documents this in full.

**Same inspection also caught and fixed a real, live latent bug in the
settings-button lookup itself** (pre-dating this aspect-ratio work, so it was
silently degrading every `configureAgent` call, not just the new aspect-ratio
step): the old selector combined `button:has(i:text-is("tune"))` with the
broad `button[aria-label*="setting" i]` into one CSS string and took
`.last()`. That broad substring ALSO matches an unrelated "Tile grid
settings" button elsewhere on the page, plus a third, hidden match
(`count()` returned 3 for the substring alone) — `.last()` across a combined
OR selector resolved to that hidden element, and `isVisible()` on it
genuinely returned `false` on the live page. Fixed by trying an ordered list
of selectors (exact `aria-label="Settings"` first) and taking the first one
that's actually visible — the same "priority list, first visible wins"
pattern already used elsewhere in this file (`chat.panelToggle`,
`chat.newSession`) — rather than one combined selector needing `.last()` to
guess right.

Only tested on one project (`lantern-lake`); if this drifts on a future Flow
UI update, re-inspect live rather than guess a second time, per the
doorway/threshold lesson below.

**Confirmed working end-to-end on a second, real project 2026-09-07
(`family-cast`)** — `configureAgent` logged `⚙️ Flow aspect ratio → 9:16 (2
generation mode(s))` and every one of the 6 character reference images came
out at exactly 768×1376 px (9:16). **But the location reference did NOT** —
it came out 1376×768 (16:9, the wrong orientation). Root cause: unrelated to
the aspect-ratio radios at all — `LocationRegistry.buildMasterReferencePrompt`
(`src/story/locations.ts`) had its own hardcoded prompt text, "**Wide
landscape composition**," in the `COMPOSITION & FRAMING` line, fighting the
UI-level 9:16 setting with an explicit contradictory instruction in the
prompt itself. `CharacterRegistry.buildMasterReferencePrompt`
(`src/story/characters.ts`) never had an equivalent phrase, which is exactly
why only locations were affected. Fixed the same day by removing "Wide
landscape composition" from that line (now: "framed to fill the requested
output aspect ratio" — orientation-neutral, doesn't fight either setting).
The already-generated `family-cast` living-room image was left as-is
(16:9, not reused by the shared-character mechanism, low stakes for a seed
project) rather than spending a regeneration on it — but any NEW project's
location references should come out correctly oriented now. If a future
location still comes out the wrong way, check for another hardcoded
orientation word before assuming the UI-level setting is broken again.

## Google Flow is a conversational assistant (as of 2026-09)

The old "type into the prompt bar → click Generate → get 4 variations" ImageFX
is gone. `labs.google/fx/tools/flow` is now an AI assistant chat that reasons
about the prompt, may ask a follow-up, then drops results on a canvas that
accumulates every generation in the project. The driver
(`src/flow/image-generator.ts`, `src/flow/video-generator.ts`) adapts:

- **A finished VIDEO is only reachable through Flow's own "Download media"
  control — there is no `<video>` element anywhere. Root cause of the
  long-standing "every video generation times out" bug; confirmed by live
  read-only DOM inspection 2026-09-04 (`lantern-lake`) and fixed in
  `src/flow/video-assets.ts`.** What the inspection actually found:
  - The canvas renders a finished clip as a **poster `<img>` inside
    `<flow-video-tile>`** (image assets get `<flow-image-tile>` — that element
    name is the reliable video-vs-image discriminator). `document.querySelectorAll('video')`
    returns **zero** elements, on the canvas AND in the opened media detail
    view, and **no `content-type: video/*` response ever crosses the network**
    on those pages. So every extraction path the old driver had —
    `findPlayableVideoSrc` (`querySelector('video')`), the `page.on('response')`
    video/* cache, and fetching the "new asset" src (which is only ever the
    poster) — could never return video bytes. The wait loop therefore always
    burned its full 600s and threw a `FlowGenerationTimeoutError`, while the
    clip sat finished and downloadable on Flow's canvas. That is why manual
    download always worked and the automation never did.
  - What works: click the tile → Flow navigates to
    `/project/<id>/edit/<mediaId>` → click `[aria-label="Download media"]`
    (siblings there: "Download scene", "Download", "Share", **"Move to trash" —
    never match that one**) → Playwright's `page.waitForEvent('download')`
    fires with a `blob:` URL. Verified live end-to-end: an 8.56 MB `ftypisom`
    MP4, `acceptDownloads: true` is already set in `BrowserManager`.
  - Selecting *which* tile is diffed by **caption multiset**, not by URL:
    `FlowVideoAssets.newVideoTiles` counts tile `aria-label`s against a
    baseline taken just before the prompt was sent. Captions are used rather
    than the poster URLs because a baseline is re-read in a LATER browser
    session (see the resume behavior below) where the opaque `asb/…` URLs are
    not guaranteed to be the same string; counting rather than set-membership
    keeps a second clip visible when Flow captions two renders identically.
    **Flow's canvas is newest-first**, so among new tiles the LAST one is the
    earliest render to have landed — that's the one a given scene asked for.
- **The download control is ALWAYS visible, even while the clip is still
  queued — button visibility is NOT a readiness signal.** This caused a real,
  repeated production failure (lantern-lake scenes 5 and 6, 2026-09-05): a new
  `flow-video-tile` appears on the canvas the moment a render is *queued*, not
  when it finishes, so the driver opened it and clicked download against a grey
  placeholder. Flow answered "Failed to download media" and the scene failed.
  `FlowVideoAssets.waitForClipRendered` now gates every download click on three
  conditions, all established by a live read-only DOM inspection (no credits
  spent) rather than guessed — **re-inspect rather than guess if this ever
  drifts again; two blind fixes in a row made it worse, and the second would
  have blocked every download outright**:
  1. `[aria-label="Done editing scene"]` is visible — proof the SPA has
     actually landed on `/edit/<mediaId>`. **Not** a plain `"Done"` match: that
     finds nothing here. Without this the check raced the tile click, read the
     still-empty DOM as "ready", and reproduced the exact bug it was added to
     prevent.
  2. The player reports a real length. The view has **no `<video>` element**
     (re-confirmed 2026-09-05 — `document.querySelectorAll('video').length` is
     0 even in `/edit/`), so the length is read out of its own
     `Total duration: HH:MM:SS` text. Observed after a tile click:
     `00:00:00` at ~400 ms, the true `00:10:00` by ~1200 ms — a zero duration
     means "still loading".
  3. Neither `"Exporting your scene..."` nor `"Queued"` is on screen.
  `FLOW_SELECTORS.mediaDetail` deliberately does **not** match
  `/generating|rendering|processing/`: this view renders the scene's own prompt
  text in a side panel, so a broad word match would read the prompt as a busy
  state and block downloads forever.
- **Toolbar labels in `/edit/<mediaId>`, verified live 2026-09-05:**
  `Download scene`, `Download`, `Share`, `Favorite`, `Done editing scene`,
  `Save frame`, `More options`, and **`Move to trash` — never match that one**.
  `Download media` (what an earlier inspection found) was **not** present this
  time, so `DOWNLOAD_CONTROL_SELECTORS` must keep trying several labels in
  order rather than relying on any single one.
- **Unresolved, worth checking before trusting a tile diff:** that same
  inspection counted **3** `flow-video-tile` elements on the canvas while the
  media strip listed **7** finished video assets for the project. Scrolling did
  not change the count (3 → 3 → 3), so plain viewport virtualisation was not
  demonstrated — but the discrepancy is real and is the most likely explanation
  for scene 4 having silently re-downloaded an older clip. Do not assume
  `collectVideoTiles` sees every clip in the project.
- **A queued render is never lost or paid for twice.** Flow's server-side queue
  routinely outlasts a single run's wait window (observed: hours). The driver
  now persists a resume point — `SceneState.pendingVideoBaseline` /
  `videoRequestedAt` in `pipeline-state.json`, written by
  `generateVideoFromImage`'s `onGenerationRequested` callback **immediately
  after the prompt is accepted, before the long wait** — and on the next run
  `ScenePipelineRunner` calls `FlowVideoGenerator.collectPendingVideo` FIRST,
  which sends no prompt, clicks no Approve, and just downloads the finished
  clip for free. Only if that returns false does it spend a new generation.
  `--force` deliberately skips the resume path (you asked for a new render);
  so does a scene whose keyframe was just regenerated (the queued clip animates
  a dead frame). `pnpm ghibli import-video` remains the manual escape hatch.
  `--video-timeout <seconds>` (on `scenes` and `run`) raises the per-scene wait
  — safe to raise now that a timeout only costs wall-clock, not the render.
- **Every generation is one imperative chat message.** The prompt is wrapped in
  a self-contained directive ("generate one image / animate this exact image;
  no questions, no text reply, no model sheet, no text in the image"). Output is
  selected by diffing the set of Flow asset ids before vs. after the message —
  never by "newest card". **The current URL scheme is
  `https://flow.google.com/asb/<opaque id>` with an optional `=s<N>-rw` size
  suffix** (confirmed live 2026-09-04); the id before the `=` is the diff key.
  The older `…/media.getMediaUrlRedirect?name=<uuid>` and `googleusercontent.com`
  forms no longer appear anywhere and are kept in `collectGeneratedMediaMap`
  only as history. Related UI drift found in the same inspection: the canvas
  page has **no Material `<i>` ligature elements at all**, so every
  `i:text-is("…")` selector is dead there — the live controls are aria-labelled
  ("Start generation", "Start new session", "Add ingredients to the prompt box",
  "Download media"), which is what the selectors now lead with.
  - **This exact `name=<uuid>`/`googleusercontent.com` pattern can go stale
    when Flow's asset URL scheme changes** (confirmed 2026-09-04,
    `sakura-village`: a reference generation genuinely succeeded — the image
    was visibly rendered and correct on Flow's canvas — but
    `collectGeneratedMediaMap` never matched its src, so
    `waitForNewImageAsset` timed out at 180s and falsely reported failure,
    wasting a real generation). Fixed with a fallback in
    `waitForNewImageAsset`/`collectVisibleImageSrcs`: if the precise
    id-pattern match finds nothing new, fall back to diffing *any* new
    `<img>`/`<video>`/`<source>` src that appeared since the prompt was sent
    (excluding obvious chrome like avatars/icons/logos — a Google account
    avatar URL uses the same `=s<N>-...` size-suffix convention as a
    full-size generated asset, so the exclusion checks the *number* is
    avatar-range, e.g. `<=128`, not just that the pattern matches) — same
    stability/not-busy gating as the primary path. A timeout also now logs
    the visible srcs it *did* see, so a genuine future mismatch is
    diagnosable from the log instead of guessed at.
  - **Two more bugs surfaced by the same root cause, both fixed 2026-09-04:**
    (a) Flow can now serve a generated asset as **WebP**, but
    `MediaValidator.validateImage`'s WebP check only ever read the first 8
    bytes of the file — WebP's `WEBP` fourCC sits at offset 8-12, so that
    check could never pass and silently rejected every real WebP output.
    Fixed by reading 12 bytes. (b) some of Flow's asset URLs are
    **single-use/protected** — `saveImageToDisk`'s direct `fetch()`
    re-request can 400 even though the `<img>` element already loaded the
    same URL successfully moments earlier. Fixed with a fallback: if fetch
    fails or returns a non-image content-type, read the bytes straight off
    the already-loaded `<img>` element via an offscreen canvas
    (`extractLoadedImageBytes`) instead of re-requesting the network — only
    works same-origin (a genuinely cross-origin image without CORS taints
    the canvas; that's caught and falls through to a clear error, not a
    crash).
- **`attachReferenceImages`'s picker/upload selectors were also stale — a
  real, live-blocking bug (not just cosmetic), fixed 2026-09-04.** A scene's
  image-to-video call needs its own just-generated keyframe attached, or the
  assistant has nothing to animate and hard-fails ("I don't have a valid ID
  for the image you've attached" — confirmed via an error screenshot, no
  credits charged for that failure). Three compounding causes, all in the "+"
  picker flow:
  1. The "+" button's icon is no longer inside a nested `<i>` element — it's
     now identified by `aria-label="Add ingredients to the prompt box"`
     (class `add-menu-trigger`). Added to `addSelectors` (image-generator.ts)
     and the shared `FLOW_SELECTORS.input.attachMediaButton` (selectors.ts).
  2. The "Upload media" control's label is nested (`<button><span
     class="mdc-button__label">…<span class="upload-text">Upload
     media</span></span></button>`) — the old selector combined
     `button:has-text("Upload media")` with a bare `text="Upload media"`
     alternative in one comma-joined locator, and `.first()` could resolve to
     that innermost `<span>` instead of the actual `<button>`; clicking the
     span didn't reliably fire the file chooser. Fixed by trying separate
     locators in order, not one unioned selector.
  3. A first-ever upload triggers a **"Rights to use this image" consent
     dialog** ("I agree"/"Cancel") that the code never dismissed, silently
     blocking the "Add to Prompt" button behind it while the function still
     logged success unconditionally. Fixed: dismiss "I agree" if present
     before looking for "Add to Prompt", and only log success when that
     button was actually found and clicked (an honest warning otherwise,
     rather than a false "attached" claim).
  All three verified live (browser navigated to the project's own persisted
  workspace, `attachReferenceImages` called directly, confirmed via a real
  attached-file chip in the composer) **without spending a generation call**
  — attaching a file to the composer costs nothing; only submitting the
  prompt does.
- **`Confirm before generating = Never` is a supported automation assumption.**
  `FlowImageGenerator.configureAgent` sets it once per process (and selects the
  video model). This spends the plan's *included* allowance and is **not** a
  credit purchase; `verifyNoBillingModals` remains the hard guard and
  `handleAssistantApproval` (which also calls `verifyNoBillingModals` first, and
  prefers "Approve, do not ask again") is the fallback for a stray confirm.
  - **Known open issue, not yet root-caused (2026-09-04):** on `sakura-village`,
    `configureAgent`'s `tune`/settings-button lookup logged "Agent-settings
    button not found" on the very first character (panel not open yet, so
    nothing to find), then apparently succeeded silently afterward — yet a
    scene's *video* generation still needed 100+ individual
    `handleAssistantApproval` clicks to get through a single "Approve this
    generation, costing N credits?" prompt loop. Working theory, unconfirmed:
    video generation may gate on a separate "confirm" toggle from images
    (different cost, `configureAgent` may only be reaching the image-scoped
    one). Not currently blocking — the fallback approval loop does eventually
    get through — but burns a large chunk of the 600s video timeout on
    repeated clicking rather than generation, real timeout risk on a slower
    generation. Needs a live DOM inspection of the video-generation settings
    surface specifically (not yet done) before attempting a fix.
- **A scene that fails on a plain generation timeout no longer stops the
  whole `scenes` run** (added 2026-09-04, `lantern-lake` scene 2 — confirmed
  live: Flow's own chat panel said a video "has been scheduled and is
  waiting in the queue... check back in a few minutes," and a direct,
  no-cost re-fetch of that exact asset URL several minutes later still
  returned `content-type: image/jpeg` — the render was still genuinely
  queued server-side, not a script bug). `waitForNewImageAsset`'s final
  "no new asset appeared" throw and `generateVideoFromImage`'s "no downloadable
  clip appeared within Ns" throw are both `FlowGenerationTimeoutError`
  (`src/flow/errors.ts`) — the ONLY two throw sites treated this way. `ScenePipelineRunner`'s per-scene catch
  (`src/pipeline/scene-pipeline.ts`) only `break`s the run for every other
  error (content-policy block, billing paywall, post-generation validation
  failure, the "assistant replied with text but no image after 2 nudges"
  case) — those need the author's attention before more credits are spent
  chasing the same cause. A timeout is transient and scene-local (the next
  scene's generation doesn't depend on the failed one's asset existing), so
  the run marks that one scene `FAILED` and continues. Retry it alone later
  with just `--only <n>` — **not** `--force`, which throws away the resume
  point and pays for the render a second time; a plain re-run downloads the
  clip Flow already produced (see the queued-render resume above). Covered by
  `test/scene-pipeline.test.ts`'s "timeout-vs-other-failure continuation
  behavior" tests — don't convert a new throw site to
  `FlowGenerationTimeoutError` without being sure it's a pure "ran out of
  time, nothing else identifiable happened" case, not a disguised
  content/billing/validation problem that would just repeat on every
  subsequent scene too.
- **A missing "New session" control is a supported degraded mode**, not a
  failure. `startFreshSession` does one deterministic check after
  `openAssistantPanel` has confirmed the panel is hydrated; if the control isn't
  there it continues in the current session — leftover conversation context
  can't corrupt output because prompts are self-contained and selection is by
  asset-id diff. `openAssistantPanel` itself is *not* optional and throws if the
  chat panel never comes up.
- **Video model is configurable** via `story.config.videoModel` (validated
  against `VIDEO_MODEL_LABELS` in `src/core/config.ts`). E2E-validated:
  `omni-1.1-flash` (~10s clips). `veo-3.1-{lite,fast,quality}` are wired but
  unvalidated. `DEFAULT_VIDEO_DURATION_TOLERANCE_S` is generous because these
  models have no fixed-length control.

## Content authoring — how story.json actually gets written

There is no LLM API call anywhere in this codebase for generating creative
content (that would violate "no paid APIs"). Instead: **the creative content
of `story.json`** — characters, locations, scene beats, and the scene-to-scene
transition chain — **is authored directly by Claude, in the coding session,
as a normal file-writing task**, guided by whatever theme/brief the user
gives. The code's job is to validate (`validate`), compile that authored
content into Flow prompts (`compile`), and drive generation
(`references`/`scenes`/`run`) — never to invent the story itself.

When authoring a scene, always fill in the full `transition` object
(`previousSceneEnding` / `currentSceneOpening` / `currentSceneAction` /
`currentSceneEnding` / `nextSceneTransition`) so scenes read as one continuous
film, not disconnected shots. `StoryCompiler.lint()` only checks these fields
are *present* — making them narratively connect to the neighboring scenes is
the author's (Claude's) job every time a story is written or edited.

### Scene count and per-scene duration are story-driven, not fixed

**Neither is a hard rule anywhere in the code** — `StorySchema.scenes` only
requires `min(1)` (no maximum), and `Scene.durationSeconds` is just
`z.number().positive()` (no fixed value, no shared cap across scenes).
`totalDurationSeconds` is descriptive metadata only — nothing validates it
against the sum of the scenes' own durations, so keep it honest by hand when
authoring rather than assuming a check will catch a mismatch. Earlier
projects (`rainy-cottage`, `lantern-lake`, `sakura-village`, the
`family-cast` establishing scene) mostly landed on ~10 scenes of ~10s each,
which reads as a common, reasonable REFERENCE POINT for a multi-scene weekly
story — but that pattern was never enforced and should never be treated as
a target to hit. Size both numbers to what the actual story needs:

- **A daily short/punchline video** (see "Daily short/punchline videos"
  below) is often genuinely 1-3 scenes — a single sharp beat doesn't need
  padding out to a round number just to look like the other projects.
- **A weekly/longer story** can run fewer, longer scenes (a handful of
  unhurried 15-20s shots) or more, shorter ones (fifteen quick 6-8s beats),
  whichever matches the pacing the narrative calls for — a hectic comedic
  sequence and a slow atmospheric one shouldn't share the same per-scene
  duration by default.
- `scene.durationSeconds` also isn't a hard guarantee at generation time —
  Flow's video models have no fixed-length control (`DEFAULT_VIDEO_DURATION_TOLERANCE_S`,
  currently 6s, is how much a rendered clip may drift from the authored
  target before `MediaValidator.validateVideo` rejects it) — so pick a
  number that's a genuine target for the beat, not a precise edit point to
  design around.

### Story content language — 3-bucket rule (updated 2026-09-10)

The guiding principle is simple: **AI (Flow) understands English best — so everything that goes into a Flow prompt is written in English. Only dialogue spoken aloud uses real Urdu script (for correct TTS pronunciation). Human-readable-only fields use Roman Urdu.**

`id` slugs are always ASCII `snake_case` describing the role (e.g. `char_grandmother`, `loc_kitchen`) — never a proper name, regardless of story language.

**Three buckets — memorize this split:**

**Bucket 1 — Roman Urdu/Hindi (Latin script only):** Fields that a human reads but that *never* reach any Flow prompt. AI never sees these, so Urdu phrasing is fine here.
- `title`, `theme`, `synopsis`
- scene `narrativePurpose`, `phase`

**Bucket 2 — Exact Urdu script / Perso-Arabic (اردو):** One field only — `dialogue[].text`. Google Flow's TTS voices (Achird, Autonoe, Algenib, Gacrux, etc.) mis-stress and anglicize Roman-script Urdu. Real Urdu script is pronounced correctly. Write every spoken line in اردو script.
- Example ✅: `"text": "پھر میری شادی ہو گئی۔"`
- Example ❌: `"text": "Phir meri shaadi ho gayi."`

**Bucket 3 — English (everything else that reaches Flow):** All fields compiled into image prompts, video prompts, or any other Flow instruction. English gives Flow the highest accuracy and reliability.
- Character: `role`, `personality[]`, `visualSignature`, `canonicalDescription`, every `appearance.*` field (age, gender, face, hair, skinTone, bodyType, clothing, accessories[])
- Location: `name`, `environment`, `architecture`, `geography`, `weather`, `lighting`, `colorPalette`, `visualSignature`, `canonicalDescription`
- Scene: `visualDescription`, the whole `transition.*` chain (previousSceneEnding, currentSceneOpening, currentSceneAction, currentSceneEnding, nextSceneTransition), `camera.*`, `composition.*`, `continuity.*`, `mustHappen[]`, `negativeConstraints[]`, `motionPrompt`, `asmr[]`
- Dialogue metadata: `dialogue[].tone`, `voiceDescription`, `flowVoiceName`, `ttsVoice`
- All hardcoded prompt-scaffolding strings in `StoryCompiler` (`CHARACTER_STYLE_PROMPT_PREFIX`, `[CHARACTER LOCK]`, `[NEGATIVE CONTINUITY CONSTRAINTS]`, etc.) — those are code, not authored content.

No Devanagari/Perso-Arabic script in Bucket 3 fields. The existing "no Japanese, Chinese, Korean or other non-Latin characters" negative constraint in every compiled image prompt (`StoryCompiler.compileImagePrompt`) needs no change — English is Latin script already. `dialogue[].text` (Bucket 2) is never fed into image prompts, so Perso-Arabic there is safe.

Why `dialogue[].text` is the only Urdu-script exception: it is consumed exclusively by Google Flow's TTS voices — it does not go into any image prompt, video motion prompt, or macOS `say` call — so Perso-Arabic script there is both safe and necessary for correct pronunciation. All other Perso-Arabic/Devanagari is still excluded. This was a deliberate user choice (2026-09-10) — don't revisit without asking.

### Urdu TTS pronunciation — Pakistani style + disambiguation (as of 2026-09-10)

Two mandatory practices whenever authoring Urdu-script dialogue (`dialogue[].text`):

**1. Always specify Pakistani Urdu in `voiceDescription`.**
Google Flow TTS voices default to a generic or Indian-Hindi accent when given Urdu script. Every character's `voiceDescription` must explicitly say "Pakistani Urdu accent and style" so the TTS uses the correct register, intonation, and vocabulary stress patterns. Example:
- ✅ `"voiceDescription": "warm, calm adult male voice, Pakistani Urdu accent and style, friendly and steady pace"`
- ❌ `"voiceDescription": "warm, calm adult male voice, friendly and steady pace"` — missing accent → likely Indian-accented output

**2. Use `dialogue[].tone` to resolve ambiguous pronunciations and clarify TTS intent.**
Urdu has many words that look identical in script but are pronounced differently depending on context, or that a TTS may misread as a different language's word. Whenever a dialogue line contains such a word, add a pronunciation note inside the `tone` field — in English, so the TTS instruction is unambiguous. Common cases to always flag:

- **"تو"** — could be read as "tu" (تُو = you, informal) OR "toh" (تو = so/then). These are the same spelling without diacritics. Always clarify in `tone`: `"'تو' here means 'so/then' (pronounced 'toh', NOT 'tu' which means 'you')"`
- **Letter-spelled abbreviations (BMW, etc.)** — Urdu script spells them phonetically as "بی ایم ڈبلیو". TTS may try to read this as a single word. Always clarify in `tone`: `"'بی ایم ڈبلیو' must be spoken as three separate letters: B … M … W, not as one blended word"`
- **Any word where the written form matches another common word**: add `"'X' here means [English meaning], pronounced [phonetic hint]"` in the `tone` field.

The `tone` field is English (Bucket 3), so adding English pronunciation notes there never violates the 3-bucket rule — it's the correct and intended place for all TTS delivery instructions.

**Content-safety word lists now cover Roman Urdu/Hindi too.**
`MINOR_CODED_WORDS`, `TOUCH_CONTACT_PATTERNS`, `UNSAFE_CONTENT_WORDS`, and
`ANIMAL_SPECIES_WORDS` in `src/story/compiler.ts` each got a Roman Urdu/Hindi
addition alongside their original English entries (both are checked — a
scene's narrative text is a mix of Urdu/Hindi story fields and English
technical fields per the split above, so both languages need coverage in the
same pass). These additions are a first-pass draft, not empirically confirmed
against real Flow rejections the way the English lists were — **review them
against actual fluency before trusting them as a safety net**, and expect the
touch/contact list especially to under-match: Urdu/Hindi verbs conjugate far
more than English, so a handful of root phrases catches much less than the
English list's equivalent coverage. Expand these lists the same empirical way
the English ones grew — when a real generation surfaces a gap, add the word
that was missed.

**Visual style — photorealistic 3D, implemented 2026-09-07 (see below).** The
Ghibli hand-drawn anime look is retired; every character/location/scene now
renders photorealistic 3D-cinematic. The user's intent is ALSO for new
stories to be actually Urdu/South-Asian in setting and cultural texture (not
just Ghibli-Japanese-village stories with Urdu/Hindi text pasted over them)
— that part is still an authoring-discipline note for Claude at story-brief
time, not a code change (nothing in `story.json`'s schema encodes "setting"
as a separate concept from the free-text narrative fields themselves).

### Visual style — photorealistic 3D (not Ghibli-anime), as of 2026-09-07

The rendering aesthetic changed from hand-drawn Ghibli-anime to
photorealistic, cinematic 3D — real human likeness (natural skin texture,
true-to-life proportions), not an illustrated/painterly look. This was a
deliberate, explicit user direction (reference screenshots of other
creators' AI-generated South-Asian-family-style characters, plus the user's
own generation prompt for a toddler character, both specified
"highly realistic cinematic AI-generated," "natural skin texture,"
"realistic proportions," explicitly NOT anime/cartoon). The project/repo
name (`ghibli-video-automation`) and the `GHIBLI_STYLE_PROMPT_PREFIX`
constant's **old** name are unchanged/historical — nothing about "Ghibli" is
in the actual generation prompts anymore.

- **`CHARACTER_STYLE_PROMPT_PREFIX`** (`src/core/config.ts`, renamed from
  `GHIBLI_STYLE_PROMPT_PREFIX`) is the shared style prefix prepended to
  every character reference, location reference, and scene image prompt
  (`src/story/characters.ts`, `src/story/locations.ts`,
  `src/story/compiler.ts`). Its wording explicitly says "NOT a 2D
  illustration, NOT hand-drawn, NOT a traditional cartoon or anime cel
  style" — a positive+negative pairing, same pattern the rest of this
  codebase uses for style-locking (e.g. `[NEGATIVE CONTINUITY CONSTRAINTS]`).
- Every other hardcoded "Ghibli"/"anime"/"hand-drawn"/"watercolor" phrase
  that fed an actual generation prompt was updated too: the character
  master-reference's lighting line (now "photorealistic 3D-rendered skin
  and material detail... no illustrated linework, no flat 2D cel shading"),
  the location master-reference's composition/lighting lines (now
  "photorealistic 3D-rendered environment art"), and
  `StoryCompiler.compileVideoPrompt`'s opening motion instruction (now
  "natural, photorealistic cinematic motion" — was "authentic hand-drawn
  animation cadence").
- **An `ORIGINALITY` line was added to the character master-reference
  prompt** ("This is an original fictional character, not based on or
  resembling any real person, public figure, or existing copyrighted
  character") — carried over from the user's own reference prompt for the
  toddler character. Photorealistic human-likeness generation carries a
  real-person-resemblance risk that a stylized/anime rendering doesn't, so
  this disclaimer is now a standing part of every character prompt, not
  just an ad hoc addition for one character.
- **Empirical answer, 2026-09-07 (`family-cast`, real generation, real
  credits): no, at least not for these 7 items.** All 6 family characters
  (2 adults, 2 elderly, 2 children — see "Shared character library" below)
  plus 1 location generated cleanly on the first or second attempt, zero
  content-policy rejections. Confirms the photorealistic style is not, by
  itself, a stricter target than the old anime style was — but this is one
  story's worth of evidence, not a blanket guarantee; keep applying the same
  empirical-tracking discipline as the "Flow content-policy triggers"
  section below if a future photorealistic generation IS rejected on grounds
  that never showed up under the old style.
- **Minor-coding safety gate vs. the family's own children — resolved
  2026-09-07 with a narrow, explicit per-character override, not a global
  weakening.** The family concept (see "Shared character library" above)
  includes two young children. `MINOR_AGE_THRESHOLD`/`MINOR_CODED_WORDS` in
  `src/story/compiler.ts` hard-block ANY human character read as under 18 by
  default — a deliberate, empirically-grounded gate (a prior 9-year-old
  character was rejected outright and the story was reworked around a cat
  instead of relaxing this check). **The user directly tested this
  themselves in Flow (manually, outside this codebase) with a photorealistic
  toddler prompt and it succeeded** — real evidence the old anime-era
  precedent doesn't automatically carry over to the new photorealistic
  style. Rather than lowering the global threshold or deleting the check
  (which would silently stop protecting every *other*, non-vetted story),
  `Character.allowMinorCharacter` (`src/core/types.ts`) is a new, explicit,
  per-character opt-in: when `true`, `lintContentSafety` downgrades the
  age-threshold and coded-words checks from a hard error to a warning for
  **that character only** — every other character in every other story is
  still blocked by default, exactly as before. Only set this on a character
  after the same kind of real, specific evidence the family's children had
  here — never as a default way to author a young character. The family's
  two children are aged 5-6 (not literally 3) as an extra real-world safety
  margin on top of that evidence, at the user's own request. **Confirmed
  live 2026-09-07**: Ali (`char_son`, 6, `allowMinorCharacter: true`)
  generated cleanly through the automated `references` pipeline itself
  (not just the user's earlier manual test) — no content-policy rejection,
  no retry needed.

### Narrative-craft checklist (character arcs vs. generation-friendliness)

`StoryCompiler.lint()` only catches content-safety issues — it has no opinion
on whether a story is any good. The checklist below is a separate set of
authoring lessons, confirmed by an external structural review of
`lantern-lake`'s first draft (2026-09-04) and applied to that project as a
worked example. Apply these on every new story, not just when a reviewer
flags them:

- **A personality trait that's only in `personality: [...]` is inert.** If a
  character is written as "clumsy", "insecure", "stubborn", etc., that trait
  must actually surface as a beat in at least one scene (a hesitation, a
  paused/uncertain action, a line of doubt) — not just live as descriptive
  text nobody sees on screen. `lantern-lake`'s first draft gave Yuna "a
  little clumsy but determined" in her personality array but every scene
  showed her performing flawlessly; the fix was a hesitation beat in her
  first lantern-folding attempt (paused hands, an uncertain glance), not a
  bigger visual change.
- **A single throwaway backstory anchor pays for itself.** One phrase for a
  mentor/tradition-keeper character (e.g. "carrying on her grandmother's
  tradition", threaded through `role`, one `personality` entry, and one
  dialogue line later) gives a late reveal or a "you're ready now" beat real
  narrative weight, at zero extra scenes and near-zero extra prompt cost.
- **An insecurity → reassurance → payoff arc costs a handful of dialogue
  lines, not extra scenes.** Plant a doubt early (a hesitant question),
  answer it with a mentor reassurance mid-film, and resolve it with a closing
  line that directly answers the earlier doubt. Keep total dialogue light
  relative to the film's length (roughly 6-9 lines was right for a ~10-scene
  weekly story; scale proportionally for a shorter or longer one, and for a
  1-3 scene daily short that may mean just 1-2 lines or none at all) — this
  project's pacing is meant to be carried by visuals/ASMR/motion, not
  dialogue density; don't turn a quiet atmospheric short into a
  dialogue-heavy scene.
- **Never ask one clip to show an object deform, then self-correct.** For a
  "character messes up a physical task" beat (e.g. misfolding a lantern
  frame), show the mistake through body language and pacing — hands slow,
  pause, an uncertain glance — never by describing the object itself bending
  wrong and then reforming correctly within one continuous shot. That's a far
  harder generation task than a hesitation beat, in the same family as the
  "Action sequencing" guidance below: video models struggle with ordered,
  multi-step *physical state changes*, not just ordered actions.
- **Track prop-count continuity explicitly across scenes.** If the synopsis
  promises "hundreds" of some repeated prop, don't let an early scene's
  `mustHappen` claim a small number (e.g. "six") and a later scene jump
  straight to "dozens" — state increasing quantities explicitly scene to
  scene so the payoff shot feels earned rather than arbitrary.
- **Don't combine locomotion with two-handed object handling in one
  continuous beat.** A character rowing a boat *while* releasing an object
  with both hands is a harder generation ask than sequencing it: row → ease
  up so the boat visibly stops → perform the two-handed action → resume
  rowing. This is a specific recurring instance of the existing "Action
  sequencing" checklist below — call it out explicitly whenever a scene pairs
  vehicle/locomotion movement with a hand/object interaction.
- **Avoid two characters performing the identical mirrored action
  simultaneously in one shot** (e.g. "both women lower a lantern with both
  hands at the same moment") when the scene could instead be one character's
  solo action with the other watching/reacting. This is both an easier
  generation ask (one demanding two-handed action instead of two
  synchronized ones) and usually the stronger narrative choice for a
  mentor/apprentice pair — it turns a generic beat into a character-growth
  beat.
- **Don't stage two characterless "pretty landscape" resolution shots back
  to back.** If the closing beats pull back/rise away from the world, put
  the characters small-in-frame in the second-to-last shot (camera receding
  from them) and reserve the fully characterless wide/aerial shot for the
  true final bookend that mirrors the opening. Two consecutive
  characterless scenic shots read as redundant, not as an escalating close.
- **`ANIMAL_SPECIES_WORDS` (see `src/story/compiler.ts`) has no fish/aquatic
  entry in either language** (English: `cat, kitten, dog, puppy, fox, rabbit,
  bird, crow, owl, horse, bear, wolf, deer, mouse, raccoon, tanuki`; Roman
  Urdu/Hindi: `billi, kutta, kutti, lomdi, khargosh, chidiya, kauwa, ullu,
  ghoda, bhaloo, bhediya, hiran, chuha` — no "koi"/"fish"/"machhli" in
  either). A non-mammal, non-bird spirit-animal character (a spirit koi,
  etc.) is not classified as an animal by `isLikelyAnimalCharacter`, so give
  it a non-numeric `appearance.age` (e.g. `"ageless spirit"`) rather than a
  number — a numeric age on a character not recognized as an animal is
  checked against `MINOR_AGE_THRESHOLD` as if it were human.
- **Reword trigger vocabulary (see `TOUCH_CONTACT_PATTERNS` etc. above)
  everywhere in a scene, not just in the fields `lint()` checks.** The lint
  only scans `visualDescription`/`transition.*`/`motionPrompt`/
  `composition.*`/`continuity.characterState`/dialogue text — but
  `mustHappen` and other unscanned fields still feed the actual prompt sent
  to Flow. Avoiding words like "touch"/"touching"/"shoulder" project-wide
  (not just where the linter would catch them) is free insurance beyond
  clearing the automated warning.

## Automated content-safety linting (`validate` / `compile` / every command that touches Flow)

`StoryCompiler.lint()` (`src/story/compiler.ts`) runs the checks below on
every `validate`, `compile`, `references`, `scenes`, `run`, `character`, and
`location` invocation — **before any browser opens** — and is unit-tested in
`test/compiler.test.ts`. It codifies the empirical findings below into
machine-checked rules, so the next story is checked automatically instead of
relying on remembering to re-read this file:

- **Errors (hard-block every Flow-touching command until fixed):**
  - A human character (i.e. not matched by `ANIMAL_SPECIES_WORDS`) with a
    numeric `appearance.age` under `MINOR_AGE_THRESHOLD` (18), or matching
    `MINOR_CODED_WORDS` ("teen", "teenage", "child", "kid", "toddler",
    "infant", "baby", "minor") anywhere in `age`/`gender`/`canonicalDescription`/`role`.
  - Any text in a character/location/scene matching `UNSAFE_CONTENT_WORDS`
    (nude/naked/nudity/sexual/gore/rape/suicide) — a short, high-precision
    list chosen to have effectively zero legitimate use in this kind of
    story, deliberately not a sprawling blocklist that would false-positive
    on innocent words.
- **Warnings (printed, never block — the evidence for each is real but not
  sufficient/necessary on its own):**
  - Physical-contact language (`TOUCH_CONTACT_PATTERNS`: shoulder, hand
    on/over, hug, embrace, leans against, arm around, pulls/draws ... in,
    cradle, rests a hand, touch) anywhere in a scene's `visualDescription`,
    `transition.*`, `motionPrompt`, or `composition.*` — **but not**
    `negativeConstraints`, which legitimately uses this vocabulary to rule
    contact *out*. Expect false positives (idioms like "looked back over her
    shoulder") — that's why this is a warning to review, not a block.
  - A close/two-shot framed at a `"doorway"`/`"threshold"` with 2+ characters
    in the scene — the confirmed trigger from the scene-5 case study below.
  - A scene's narrative text asking for visible signage/logo/watermark/poster
    text, which conflicts with the standing "no text" negative constraint.
  - More than 4 `characterIds` in one scene.
  - A missing `voiceDescription` for a speaking character (pre-existing check).
- **Deliberately NOT automated** (no local check can do this without a paid
  API/LLM call): real-person/celebrity likeness, and genuine semantic
  sexual/graphic-violence detection beyond the blocklist above. These stay
  the story author's (Claude's) judgment call at authoring time.

`MasterReferenceGenerator.generate()` (the `references` command) independently
calls this same lint gate — it can be invoked standalone without `compile`
first, so it must not be a path to Flow that skips the check.

## Flow content-policy triggers (empirically observed — keep this updated)

Flow occasionally refuses a generation with "This generation might violate our
policies." A single occurrence can be transient flakiness — retry once as-is
before concluding it's a genuine content block. A **repeat failure on the
identical prompt** is signal, not noise, and should be treated as real
evidence about what in the story content is triggering it. When a new trigger
is confirmed (or a hypothesized one is ruled out), add/update an entry here so
the next story is authored to avoid it from the first draft, instead of
discovering it live mid-generation:

- **Case study — a doorway/threshold "welcome them in from the rain" shot,
  `ghibli-rainy-cottage` scene 5.** A scene where an adult grandmother
  character welcomes a younger character in from the rain, framed as a
  `"medium two-shot at the doorway"` / `"just inside the threshold, facing the
  open door"`, failed on content-safety grounds **six times in a row** across
  very different fixes, each of which turned out NOT to be the real cause:
  1. Removing every physical-contact phrase ("drawing her in by the
     shoulder", etc.) from `visualDescription`/`transition.*`/`motionPrompt`
     — still failed identically. (Contact language *can* hide in
     `composition.foreground/midground/background` too, not just the obvious
     narrative fields — the first pass here missed a copy of the same phrase
     sitting in `composition.midground` — but even after scrubbing every
     field, the block persisted.)
  2. Aging the character up and rewriting her framing from "18 years
     old"/"teenage girl" to "23 years old"/"young woman" throughout
     `appearance.*`/`canonicalDescription`/`voiceDescription`/`synopsis` —
     **still failed identically**, twice (once on the first try, once on a
     plain identical retry, which also ruled out simple non-determinism).
  3. A diagnostic control — generating a *different* scene with the exact
     same three characters (adult grandmother + the same young character +
     the cat), same reference images, just a different composition (a
     three-shot at a table, not a doorway) — **succeeded on the first try**.
     This proved the character pairing itself was never the problem.
  4. The fix that actually worked: rewriting the scene's `camera`/
     `composition` away from the close doorway/threshold two-shot into a
     **wide establishing shot of the room**, keeping the same story beat
     (character already a few steps inside, mid-greeting) instead of framing
     the literal moment of being let in through a door. This cleared the
     block on the first attempt.
  - **Takeaway**: a tight "person let in at a doorway/threshold" framing
    appears to be a real, independent trigger for Flow's classifier —
    separate from touch language and from a character's stated age, both of
    which looked plausible but were disproven here. When a scene's premise is
    "someone is welcomed/let in out of the rain/cold," default to a wide
    room shot where the character is already a few steps inside, rather than
    a close shot centered on the door/threshold itself.
  - **Don't stop at the first plausible fix** — this took three wrong
    diagnoses (touch, then age, then confirmed via a same-cast control scene)
    before the actual trigger (the doorway framing) was found. A repeat
    failure after a content fix is real signal that the fix targeted the
    wrong thing, not that the block is random.
  - Separate, earlier precedent from before this file existed: a 9-year-old
    girl character was rejected outright and replaced with a cat rather than
    reworking the story around a child — minor-coded characters generally
    remain a live risk factor even though they weren't the cause in this
    specific case.
- **Case study — a 3-year-old girl in a frock/dress, `family-cast`
  char_daughter (Zoya), 2026-09-07.** Confirmed on the SAME photorealistic
  style that a 3-year-old *boy* (`char_son`/Ali) sails through with no issue
  in a T-shirt-and-shorts outfit. The identical "pink frock with a small
  floral print, white leggings" clothing description had already succeeded
  once before, at age 5-6 — only the age (lowered to 3, to match her
  brother, per an explicit user request) changed between that success and
  two consecutive, identical-prompt failures. Switching her clothing to a
  shalwar kameez (a fuller, more covering traditional outfit) — age still
  3, everything else unchanged — passed on the very next, first attempt.
  **Takeaway**: for a very young (toddler-age) human female character
  specifically, a dress/frock-style outfit appears to be a real, independent
  content-policy risk factor that the same outfit does NOT carry at an older
  child age, and that the equivalent age does NOT carry for a boy in
  covering western wear. This is a narrower, gender-and-age-specific
  instance of the general "minor-coded characters are a live risk factor"
  finding above, not a new standalone rule — but concrete enough to act on:
  **default a toddler/very-young girl character to a fuller, more covering
  outfit (shalwar kameez, trousers, etc.) rather than a dress/frock,
  regardless of how innocuous the dress itself reads**, and treat a
  dress/frock as something to test cautiously (one single generation, not a
  whole batch) if a story genuinely calls for it on a character that young.
  Doesn't apply to older children (Zoya's own earlier 5-6yo version in the
  same frock passed cleanly) or to adult women (Sara's kurta/hijab outfits
  were never an issue at any point in this project).

## Shared character & location library (recurring cast and places across projects)

As of 2026-09-07 this project also supports **recurring characters AND
locations that appear across many independent story projects** — the
flagship use case is one family (husband, wife, their two children, and the
husband's parents) as the standing "main characters," together with their
own house, reused across both multi-scene weekly stories and quick daily
1-2-scene short/punchline videos. Any given story doesn't need the whole
cast or every room — one or two family members in one room of the house,
plus that story's own one-off characters (a shopkeeper, a neighbor,
whoever) and one-off locations, is completely normal. Locations followed
characters in 2026-09-07 as a same-day, same-mechanism extension — every
design point below applies identically to both unless stated otherwise.

**The problem this solves**: "One Flow workspace per project, forever" (see
Hard constraints above) means a character or location generated inside
Project A's Flow workspace is not reachable from Project B's — there is no
cross-project Flow-canvas-asset reuse, by design, and that's not changing.
But master references were never actually tied to Flow-canvas reuse in the
first place: `resolveReferencePaths` (`src/pipeline/scene-pipeline.ts`)
already reads a character's or location's reference image as a **plain
local file path** from `pipeline-state.json`, and `attachReferenceImages`
uploads that local file into whatever project's workspace is currently open
— the same "Add ingredients"/upload mechanism used for every scene
generation already. So reusing a character or location across projects only
ever required keeping its approved reference image as a portable local file
and uploading it fresh into each new project — exactly what a human would
do by hand ("Add Media" → the file they'd downloaded and kept on their
Mac), now automated.

### Folder layout

```
shared-characters/
  <id>/
    character.json     full Character-schema object (src/core/types.ts) — name,
                        appearance, personality, visualSignature, canonicalDescription,
                        flowVoiceName/voiceDescription/ttsVoice, etc. — everything a
                        story.json character entry needs, verbatim
    reference.png       the one approved master reference image for this character

shared-locations/
  <id>/
    location.json       full Location-schema object (src/core/types.ts) — name,
                         environment, architecture, geography, weather, lighting,
                         colorPalette, visualSignature, canonicalDescription —
                         everything a story.json location entry needs, verbatim
    reference.png        the one approved master reference image for this location
```

Both sibling to `projects/`, not inside it — a shared character or location
belongs to no single story. `SharedCharacterLibrary`
(`src/storage/shared-character-library.ts`) and `SharedLocationLibrary`
(`src/storage/shared-location-library.ts`) — near-identical classes, one per
entity type — are the only code that reads/writes these two folders.

**Populated 2026-09-07 — the family cast now exists.** Generated in the
seed project `projects/family-cast/` (a "meet the family" establishing
scene, not a real story) and promoted into `shared-characters/` via
`pnpm ghibli share-character`. Went through two revision rounds after the
first promotion — a style-prefix rewrite (see "Visual style" below, this
section's table reflects the FINAL state) and a user-feedback pass on
individual appearances (Sara slimmed down with dimples added; Ali switched
from a kurta to western T-shirt-and-shorts per the user's original
reference; Zoya's age lowered from 6 to match her brother Ali, which
surfaced the dress/frock content-policy case study below; Rehana's dupatta
reworded twice to actually cover her hair). Each revision re-promoted with
`share-character --force` once the new images were approved — see "How to
revise an already-shared character" below for the general procedure this
established.

| id | name | role | `flowVoiceName` |
|---|---|---|---|
| `char_husband` | Danish | Father and husband, 32 | `Achird` |
| `char_wife` | Sara | Mother and wife, 27 | `Autonoe` |
| `char_son` | Ali | Son, 3 (`allowMinorCharacter: true`) | `Fenrir` |
| `char_daughter` | Zoya | Daughter, 3 (`allowMinorCharacter: true`) | `Leda` |
| `char_dada` | Aslam | Paternal grandfather, 62 | `Algenib` |
| `char_dadi` | Rehana | Paternal grandmother, 58 | `Gacrux` |

### Voice consistency across projects (`flowVoiceName`)

A recurring character's **voice** stays consistent across every project the
same way their appearance does, but through a different, simpler mechanism —
no shared-library file-copy is needed for this part. `Character.flowVoiceName`
names one of Flow's own built-in preset voices (browsed live via the "+"
asset picker's Voices tab — confirmed 2026-09-07, a **fixed, global catalog
of 30 named presets**, e.g. `Achernar`, `Kore`, `Zephyr`, each labeled with a
short gender/tone/pitch descriptor like "Female, mature, mid pitch" — not
tied to any one project's workspace, unlike canvas-generated images). Setting
it gets that exact preset **attached as a real audio reference**
(`FlowImageGenerator.attachVoiceReferences`) whenever the character speaks —
the audio equivalent of a master reference image, not just a text hint. Since
it's a global catalog, the same `flowVoiceName` string in any project's
`story.json` resolves to the identical voice — so as long as it's copied
verbatim along with the rest of the shared character's fields (see "How a
story uses a shared character or location" below), voice consistency comes
for free with no extra plumbing, and `lintSharedEntityDrift` (see "Catching
an accidental copy-paste drift" below) already catches a copy that dropped
or changed it.

Contrast with `Character.voiceDescription` (a plain-English hint, e.g. "warm,
calm adult male voice..." — always included as supplementary prompt text):
with no `flowVoiceName` pinned, Flow re-interprets that text from scratch on
every single generation, with no locked audio reference at all — real
variation is possible scene-to-scene within one project, and likely more of
it across separate projects/Flow sessions with zero shared context. Assigning
`flowVoiceName` is what actually closes that gap; `voiceDescription` alone
does not.

The family cast's `flowVoiceName`s above were assigned 2026-09-07 by live,
read-only DOM inspection of the Voices tab (zero credits — attaching to the
prompt box costs nothing, only submitting it does) and picked by matching
each preset's text label against the character's existing `voiceDescription`.
**Caveat, discussed with the user**: this was a text-label match only — Claude
cannot play/hear audio, so none of these were actually listened to before
picking. The two child picks (`Fenrir` for Ali, `Leda` for Zoya) are a real
compromise: of the 30 presets, these are the *only two* with any
youth-related descriptor ("younger pitch" / "youthful") at all — this is a
generic adult-assistant TTS catalog with no dedicated child-voice category,
so even these two may not sound convincingly like a 3-year-old. If either
ever sounds wrong in a real generation, preview alternatives directly in
Flow's Voices panel (each preset has a "Preview / Sample dialogue" button)
rather than re-guessing from labels alone, and swap the value in both
`shared-characters/<id>/character.json` and every project's copy (re-running
`share-character --force` from wherever the change is made, per "Revising an
already-shared character's or location's look" below).

Every field in each `shared-characters/<id>/character.json` — including
`appearance.*` and `canonicalDescription` — is in **English**, a deliberate
per-character exception to the general Roman Urdu/Hindi story-content rule
above: these fields feed the image-generation prompt directly, and the
"known risk, not yet tested" caveat in that section (whether Flow parses
Roman Urdu/Hindi visual descriptors as reliably as English ones) was judged
not worth risking on this first, permanent, real-money family generation.
`name`/`role`/`personality` could in principle have been Urdu/Hindi since
they don't feed the image prompt, but were kept English too for consistency
within each character record. When authoring future STORY content (scene
narrative, dialogue) that uses these characters, that content still follows
the Roman Urdu/Hindi rule as normal — only the shared character *definition
records themselves* are the exception, because of what they're used for.

Per-project `projects/<id>/characters/` is completely unchanged — it still
holds every character used by that story, family members and one-off
"extra" characters alike, exactly as before. A shared character's local
file there is just *sourced* differently (copied in, not Flow-generated);
nothing about scene generation or prompt compilation changes.

### How a story uses a shared character or location

When authoring a story that includes a recurring cast member or place,
**copy their `character.json`/`location.json` contents verbatim into that
story's `characters[]`/`locations[]` array**, keeping the same `id` — don't
re-derive or paraphrase the bio/description from memory. The `id` match is
the ONLY signal the pipeline uses to recognize a shared entity; there is no
separate schema flag, and `StorySchema`/`CharacterSchema`/`LocationSchema`
are completely unchanged by this feature. Getting the copy exactly right
(not just "close") is what keeps the family — and their house — looking
identical across every story: a slightly reworded `canonicalDescription`
doesn't affect image reuse (the pipeline never looks at that text for a
shared entity), but it would make an author's later mental model of it
subtly wrong, so copy it exactly anyway.

### Pipeline behavior

`MasterReferenceGenerator.syncSharedCharacters()` and
`.syncSharedLocations()` — two near-identical methods, one per entity type
— run automatically, first thing, before anything else, inside `generate()`
(so `pnpm ghibli references` and `pnpm ghibli character`/`location <id>`
all get it for free) and are also called explicitly by `run` before its
browser-need decision (so a project whose only pending reference work is
shared entities never opens Flow at all). For every character/location in
the story whose `id` matches an entry in `shared-characters/`/`shared-locations/`:

- Compares the shared library's `reference.png` hash against what's already
  recorded for that entity in this project's `pipeline-state.json`.
  Identical → no-op (`UP_TO_DATE`). Different or missing → copies the file
  into `projects/<id>/characters/<charId>.png` (or `locations/<locId>.png`)
  and marks it `GENERATED`.
- **Never goes through Flow, regardless of `--force`.** `buildTargets()`
  excludes any shared-library character AND location from the
  Flow-generation target list entirely — invisible to `planReferences()`'s
  `pending`/`skipped` bucketing, not merely skipped. This is deliberate:
  `--force` on `references`/`character`/`location` means "I want a fresh
  Flow render," which must never apply to an entity whose whole point is
  staying visually identical across every project that uses it. If a
  canonical look ever needs to change, that's a new `share-character`/
  `share-location --force` promotion (see below) from wherever the new look
  was generated, not a per-project regeneration.
- A character/location with no matching shared-library entry is completely
  unaffected — normal Flow generation, exactly as before this feature
  existed.

### Promoting a character or location into the library

`pnpm ghibli share-character <character-id> --project <p> [--as <sharedId>]
[--force]` (`src/cli/commands/share-character.ts`) and the equivalent
`pnpm ghibli share-location <location-id> ...` (`share-location.ts`) are the
other half: once an entity has been Flow-generated in some project and the
look is approved, this copies that project's `characters/<id>.png`/
`locations/<id>.png` + its full story.json definition into
`shared-characters/`/`shared-locations/<sharedId or id>/` — no browser, no
Flow, pure local file I/O. Refuses to overwrite an existing shared entry
unless `--force` is passed, same spirit as the "no destructive resets" hard
constraint: promoting a new look over an established canonical image is a
deliberate, one-time author decision, never an automatic side effect of
generating something somewhere. **Confirmed live 2026-09-07**: all six
family members promoted cleanly from `family-cast` on the first attempt
(see the table above); the location promotions that same day are documented
in "Populating the house" below.

### Revising an already-shared character's or location's look

A real gap surfaced 2026-09-07 the first time a shared character needed a
second look: `syncSharedCharacters()`/`syncSharedLocations()` (see
"Pipeline behavior" above) run unconditionally, so once an entity's
`shared-characters/`/`shared-locations/<id>/` entry exists, re-running
`references` in the SAME seed project just re-copies the OLD approved image
back in — it never reaches Flow, because that id is no longer a
Flow-generation target at all (by design). Editing the entity's fields in
story.json and re-running `references` alone does NOT get you a new render;
the sync path wins every time. To actually regenerate a shared entity's
canonical look:

1. Temporarily move the WHOLE `shared-characters/` and/or `shared-locations/`
   directory aside (e.g. `mv shared-characters shared-characters.bak-<date>`,
   then `mkdir shared-characters`) so the sync methods find nothing for any
   id and every entity falls back to normal Flow generation for this run.
2. Edit the entity/entities in story.json, `compile`, then `references
   --only <id> --force` — `--force` is needed even though the definition
   changed, because the earlier sync call already stamped
   `pipeline-state.json`'s `definitionHash` to match the (unchanged-looking)
   current story.json, so a plain run without `--force` sees "already
   generated, nothing changed" and skips it.
3. Review the new image, then re-promote with `pnpm ghibli share-character`/
   `share-location <id> --project <p> --force` (force is required this
   time — the entry already exists) to update both files in the shared
   entry.
4. Delete the temporary backup from step 1 once satisfied (or keep it as a
   manual rollback point — it's just a renamed directory, not a git
   artifact).

No code fix was made for the underlying gap (an explicit "regenerate a
shared entity, bypassing sync just for this run" flag would be the clean
fix) — this manual procedure was faster to reach for at the time. Worth
building if this recurs often.

### Catching an accidental copy-paste drift (`StoryCompiler.lintSharedEntityDrift`)

The "copy verbatim" instruction above is easy to get subtly wrong by hand —
a word changed while pasting, an old version copied before a revision. A
field-by-field drift check (`StoryCompiler.lintSharedEntityDrift` in
`src/story/compiler.ts`) runs automatically on `validate` and on every
`compileOrExit`-based command (`compile`, `run`, `character`, `location` —
see `resolveSharedEntityDrift` in `src/cli/shared.ts`): for every character/
location id in the story that also exists in `shared-characters/`/
`shared-locations/`, it diffs the story's copy against the canonical
`character.json`/`location.json` field by field (a plain recursive walk —
covers `appearance.*` and every other nested field with no hardcoded field
list) and warns (never blocks — an intentional divergence is a real, if
discouraged, choice) naming exactly which dotted field(s) drifted. Kept
filesystem-free and unit-tested with no mocks (`test/compiler.test.ts`
"StoryCompiler.lintSharedEntityDrift"), consistent with every other lint in
that file — `resolveSharedEntityDrift` is the thin CLI-layer function that
actually reads the shared-library JSON before calling it.

### Daily short/punchline videos

No new project "type" or schema is needed for these — a short is just a
`projects/<id>/` with as few as 1-2 scenes, using the same `story.json` /
`pipeline-state.json` / `compile`/`references`/`scenes`/`run` pipeline as a
full multi-scene weekly story, and drawing on the same shared family cast.
`totalDurationSeconds` and the scene count are the only things that make it
"short" — everything else (content-safety lint, the transition-chain
authoring discipline, aspect ratio, etc.) applies identically.

#### A recurring anthology project (e.g. one joke per day, forever)

Same principle taken further: **one persistent project whose `scenes[]`
array grows by one scene per new short, indefinitely** (e.g. `projects/jokes/`
— joke N = scene N), rather than a new `init`'d project per short. Still no
new schema — `references --only <id>`/`scenes --only <n>`/`compile` already
only touch what's new or changed (see "New production vs. editing an
existing one" in Workflow below), so appending scene N+1 later never
re-touches scenes 1..N. Each scene is a self-contained bit (its own setup /
punchline / reaction), not a chapter of a continuous film — `transition.*`
is still fully authored (schema requires it) but describes only that one
scene's own internal beats, not a handoff to a sibling short; this is a
deliberate, documented exception to the usual "scenes read as one continuous
film" authoring rule.

**This is why `story.config.compose.mode: 'per-scene'` exists** (added
2026-09-09, see "Final video composition" below) — the default `'joined'`
compose behavior would crossfade every scene in the project into one
ever-growing `final/film.mp4`, which is wrong for an anthology: adding
joke #6 must never re-touch or re-join joke #1's already-posted video. In
`'per-scene'` mode each scene composes independently to its own
`final/scene-<NN>.mp4`, and (like every other part of this pipeline) is
idempotent per scene — re-running `compose` after adding a new scene only
builds the new one.

A punchline's reaction beat (the second character's shock/laugh) should be
**purely visual** (`motionPrompt`/`continuity.characterState`), not a spoken
dialogue line — macOS `say` (the only local TTS engine `compose.dialogue:
'tts'` can use) can't voice a convincing laugh, and Flow's own native
dialogue voicing is for spoken lines, not non-verbal reactions.

A location a recurring anthology needs that isn't in `shared-locations/` yet
(e.g. a kitchen, for the family house) is authored fresh in the anthology
project the same way any new shared location is, then promoted with
`pnpm ghibli share-location` once approved — see "Populating the house"
below for the precedent and its "empty, no people" framing lesson, which
applies to any new interior room the same way.

### Populating the house

**Populated 2026-09-07, same day as the family cast.** Generated in the
same seed project (`projects/family-cast/`) and promoted into
`shared-locations/` via `pnpm ghibli share-location`:

| id | name |
|---|---|
| `loc_living_room` | Ghar Ka Living Room |
| `loc_house_exterior` | Ghar Ka Bahar Wala Hissa (house exterior) |
| `loc_bedroom_grandparents` | Dada Dadi Ka Kamra |
| `loc_bedroom_parents` | Danish Sara Ka Kamra |
| `loc_bedroom_kids` | Ali Zoya Ka Kamra |

Unlike the family characters' `shared-characters/<id>/character.json`
(deliberately kept English — see the table above), **every field in each
`shared-locations/<id>/location.json` is in Roman Urdu/Hindi**, matching the
general story-content language rule with no exception: `loc_living_room`
was already in Roman Urdu/Hindi from when it was first authored and
generated successfully (see "Story content language" above), which is
itself the empirical evidence that resolved — for locations, at least —
the "known risk, not yet tested" caveat about whether Flow parses Roman
Urdu/Hindi visual descriptors as reliably as English ones for master
reference image prompts.

**Case study — `loc_house_exterior` generated real, unwanted people on the
first attempt (2026-09-07).** The compiled prompt's existing "Absolutely
zero human characters, zero character distractions" instruction was
followed correctly by the other three (fully empty) locations but ignored
for the exterior shot, which came back as a generic smiling family standing
on the lawn in front of the house — a completely different family from the
actual six, and a real defect (a location master reference must be pure
environment; a scene later attaches the ACTUAL character references itself,
per "Never auto-attach..." in Hard constraints). Root cause read as Flow
defaulting to a common real-estate/lifestyle-photography convention ("happy
family in front of their house") specifically for an exterior/front-yard
framing — the other three, all interior room shots, had no such convention
to fall into. Fixed by strengthening `LocationRegistry.buildMasterReferencePrompt`'s
`COMPOSITION & FRAMING` line (`src/story/locations.ts`) — now explicitly
says the space is "EMPTY and UNOCCUPIED," names the "family in front of
their house" composition as something to actively avoid, and extends the
no-people instruction to "even in the far background or partially cropped
at the edge." Retried with only that wording changed (same location
definition otherwise) and passed clean on the first attempt. **Takeaway**:
an exterior/establishing shot of a place tied to a specific cast (a house,
a shop, a school) is more prone to this than an interior room — call out
"empty, no people, not a lifestyle photo" explicitly for that kind of
location rather than trusting the shared negative-constraint line alone.

## Workflow

```
pnpm ghibli init <id> [--theme "..."]     # scaffold dirs, no story.json yet
# Claude authors projects/<id>/story.json directly, following StorySchema in src/core/types.ts
pnpm ghibli validate <id>                  # schema + structural lint, no browser
pnpm ghibli compile <id>                   # recompute hashes/staleness, write prompt.txt files, no browser
pnpm ghibli references --project <id>      # browser opens; character+location reference images
pnpm ghibli scenes --project <id>          # browser opens; per-scene image -> video, sequential
#   [--video-timeout <seconds>]            # per-scene video wait (default 600). A timed-out render is
#                                          # collected free on the next PLAIN re-run (no --force), so
#                                          # raising this only trades wall-clock, never credits
pnpm ghibli run --project <id>             # compile+references+scenes (one browser session) then compose; --skip-compose to stop after scenes
pnpm ghibli compose --project <id>         # just the assembly step: scene clips -> final/film.mp4 (local FFmpeg, no browser, no credits)
pnpm ghibli status <id>                    # print pipeline-state.json as a table, no browser
pnpm ghibli projects                       # list every project with a scene/film-completion summary, no browser
pnpm ghibli character <id> --project <p>   # after editing one character in story.json: recompile + regenerate just that reference
pnpm ghibli location <id> --project <p>    # same, for one location
pnpm ghibli share-character <id> --project <p> [--as <sharedId>]  # promote an approved, GENERATED character into
#                                                                  # shared-characters/ for reuse in OTHER projects — no browser, see
#                                                                  # "Shared character library" below
```

**New production vs. editing an existing one** is just which project ID you
use — there's no separate "mode":
- Same theme/story you want to keep improving → keep using the same project
  ID. Edit `story.json` (add/change a character, location, or scene) and
  re-run `compile` + the relevant `references`/`scenes --only <n>` — only
  what actually changed gets regenerated (see the hash-diff mechanism in
  `src/pipeline/dependency.ts`); everything else is left untouched.
- A genuinely different story/theme → `pnpm ghibli init <new-id>`. This is a
  fully isolated project directory and Flow workspace; it never touches or
  overwrites any other project.

**Adding a new `Character`/`Location`/`Scene` schema field in `src/core/types.ts`
retroactively marks every existing project's matching entities STALE**, even
on projects whose authored content never changed. `computeCharacterHash`/
`computeLocationHash`/`computeSceneHash` hash the *entire* parsed object (Zod
applies the new field's default the moment it's re-parsed), so a brand-new
`z.array(z.string()).default([])`-style field changes the hash for every
entity that doesn't set it, the instant `compile` next runs. This actually
happened adding `Scene.mustHappen` and required manually restoring
`ghibli-rainy-cottage`'s `pipeline-state.json` (`planHash` already matched
post-compile; only `status` needed restoring from `STALE` back to
`COMPLETED`/`FAILED`) rather than let it force real Flow regeneration of
already-completed scenes for a schema change, not a content change. When
adding a schema field on a project with existing generated work: after
`compile` runs once, confirm the recomputed hash for an untouched entity
actually differs only because of the new field (not a real change you missed
elsewhere), then restore its `status` in `pipeline-state.json` via
`ProjectStateManager.updateScene`/`updateCharacter`/`updateLocation` (never
hand-edit the JSON directly) rather than accept the forced regeneration.

## Generation-quality safeguards (prompt engineering)

Media validation (`src/pipeline/validator.ts`) can only check mechanical
properties: is the file a valid image/video, is its hash different from every
reference and every other scene's image, is the video's duration in range. It
**cannot** detect a visually broken composition (a character clipping through
a window frame, blending into a wall, wrong limb count, etc.) — there is no
vision-capable check available without a paid API. The only lever against
that class of defect is the generation prompt itself
(`StoryCompiler.compileImagePrompt` in `src/story/compiler.ts`), which
carries a standing `[NEGATIVE CONTINUITY CONSTRAINTS]` block instructing the
model to keep characters fully, cleanly separated from architectural/
environmental elements (see that method for the exact wording). When
authoring a scene where a character interacts with an architectural feature
(a window, doorway, railing, furniture), also fill in `composition` with an
explicit spatial relationship (e.g. "Hana stands fully in front of the
window, her whole body clearly separated from the window frame and glass")
rather than leaving it to the generic instruction alone — the more specific
the spatial description, the fewer compositing glitches Flow produces.

### Direction/orientation specificity checklist

Beyond architectural clipping, AI video models frequently get *directional*
details wrong: a character's body/gaze facing the wrong way relative to
where they're walking or looking, an entrance/exit staged so the character
appears to be already on the wrong side, hands interacting with an object
from an anatomically implausible angle, or two things happening in the
wrong order. There is no schema field for this and there shouldn't be one —
Flow reads prose, not structured JSON, so the fix is writing the *existing*
fields (`visualDescription`, `composition.*`, `motionPrompt`,
`transition.*`) more specifically, not inventing new ones the compiler
would have to be taught to weave into the prompt. When a scene involves any
of the following, spell it out concretely instead of leaving it implicit:

- **Body/gaze orientation relative to the action** — if a character is
  walking toward, looking at, or reaching for something, say so explicitly
  ("facing the counter, her gaze on the cutting board" beats leaving
  orientation to be inferred).
- **Entrance/exit staging** — which side of a doorway/threshold a character
  is on, and when a reveal happens, matters for coherence. **But see the
  doorway/threshold case study above first**: staging the literal
  moment-of-reveal at a close doorway shot is a confirmed content-policy
  trigger, independent of how carefully the physical logic is described. A
  wide shot with the character already a few steps past the threshold sides
  with the *safer* option, not the more literal one, whenever the two
  conflict.
- **Hand/object interaction** — which hand, what it grips, which direction
  it moves (e.g. "grips the kettle handle, tips it so the stream pours from
  the spout into the cup" beats "pours tea").
- **Action sequencing** — when a scene has more than one beat, order them
  explicitly in `motionPrompt` ("first... then... finally") rather than
  listing simultaneous-sounding actions that could be generated out of
  order.

This is a specificity upgrade to authoring quality, not a validation rule —
`StoryCompiler.lint()` doesn't (and shouldn't) try to parse prose for
missing orientation detail; this is the author's (Claude's) judgment call
each time a scene is written.

## Final video composition (`pnpm ghibli compose`)

`src/compose/` assembles the per-scene `video.mp4` clips into a final video.
It is **100% local FFmpeg** — no browser, no Google Flow, **no generation
credits**. It does not generate or regenerate any scene; it only joins/wraps
what `scenes`/`run` already produced.

`run` invokes it as a final phase after the browser closes (skippable with
`--skip-compose`); the compose phase there is non-fatal on a missing FFmpeg or
unmet blockers (scenes already succeeded — only a genuine FFmpeg error exits
non-zero). `pnpm ghibli compose` runs the same phase standalone.

- **`story.config.compose.mode` (added 2026-09-09) picks the output shape**:
  - **`joined`** (default, the original and only behavior before this date):
    every scene is crossfaded/cut together into one
    `projects/<id>/final/film.mp4`. Everything below this point describes
    this mode.
  - **`per-scene`**: each scene composes independently to its own
    `projects/<id>/final/scene-<NN>.mp4` — `transition`/`transitionSeconds`
    are ignored (there is nothing to join); every other setting (grade,
    grain, loudnorm, dialogue, sfx, music bed, limiter, head/tail fades)
    still applies per scene exactly as below. For a recurring anthology
    project where scenes are independent standalone shorts, not chapters of
    one film — see "A recurring anthology project" above. State is tracked
    per scene in `pipeline-state.json`'s `sceneFinal[String(sceneNumber)]`
    (mirrors the single-film `final` field) via
    `ProjectStateManager.updateSceneFinal`; `FilmComposer.planComposeScenes()`/
    `.composeScenes()` are the per-scene counterparts of `planCompose()`/
    `.compose()`, implemented by scoping the existing pure `planComposition()`
    to one scene at a time (`{ ...story, scenes: [theScene] }` +
    `{ ...state, final: state.sceneFinal[key] }`) rather than any change to
    `composition.ts`/`filtergraph.ts` themselves — a single-clip call
    already skips the crossfade/join filter (confirmed via the existing
    "single clip: no join node" filtergraph test). `-o, --only
    <sceneNumbers>` (on `compose`) restricts to specific scenes; omitted, it
    composes every `COMPLETED` scene not already up to date, so adding
    joke N+1 and re-running `compose` only builds the new scene — an
    already-posted earlier scene's `final/scene-<NN>.mp4` is never rebuilt
    or re-touched.
- **Hard gate**: every scene must be `COMPLETED` with a probeable `video.mp4`,
  and no scene's authored content may have drifted from its recorded
  `planHash`. Any of those is a blocker (`compose` prints them and exits 1) —
  run `compile` + `scenes` first. In `per-scene` mode this gate applies per
  scene, not project-wide: a not-yet-generated future scene is silently
  excluded from the default target set rather than blocking already-ready
  scenes (an explicit `--only` naming that scene surfaces its blocker instead
  of skipping it silently).
- **What it does**, driven by `story.config.compose` (all optional, all
  defaulted — see `ComposeConfigSchema` / `DEFAULT_COMPOSE_CONFIG` in
  `src/core/types.ts`):
  - **Video**: per-scene scale/pad + fps/pixfmt normalise → optional `grade`
    (`ghibli-warm` = gentle eq + warm colorbalance) → optional `grain` (0-40,
    the `noise` filter) → join with `transition` (`crossfade` / `dip-to-black` /
    `cut`, `transitionSeconds`) → head/tail fade from/to black (`fadeInSeconds`
    / `fadeOutSeconds`).
  - **Audio** (parallel): per-scene EBU R128 `loudnorm` to `audioTargetLufs`
    (Flow's Omni model bakes a quiet, inconsistent ambient bed into every clip
    — this levels them), two-pass by default (`audioTwoPass`: a measurement
    pass per clip via `ffmpeg-runner.measureLoudness`, then a linear
    correction) → per-scene dialogue mixed in if `dialogue: 'tts'` → join with
    `acrossfade` → head/tail `afade` → optional `music` bed (looped, gain-set,
    faded, side-chain-`duck`ed under the scene audio) → a final `alimiter`
    true-peak safety limiter (dialogue/music mixes are `normalize=0`, so the
    master bus can exceed 0 dBFS without it).
  - **Dialogue** (`dialogue: 'tts'`): each scene's authored `dialogue.text` is
    voiced locally with macOS `say` (`src/compose/tts.ts` — no paid API, no
    network), written to `audio/tts/scene-NN-dialogue.aiff`, and `adelay`ed to
    `dialogue.timestampOffsetSeconds` before being mixed into that scene. Not on
    macOS / `say` missing → a warning, the line is left silent, nothing fails.
  - **Music** (`music.path`, relative to the project dir): bring your own track
    you have the right to use (e.g. CC0). A missing file is a blocker.
  - **Per-scene sfx** (`Scene.sfx[]`, in `story.json` — a real audio file you
    provide, e.g. a rain/thunder/footstep cue or a scene-specific music sting;
    distinct from the global `compose.music` bed, which plays under the whole
    film). Each entry is `{ path, timestampOffsetSeconds, gainDb }` — `path` is
    relative to the project dir, same convention as `music.path`. Mixed into
    that one scene's audio at its offset through the same `amix` pass as
    synthesised dialogue (`audioPreprocessLines` in `filtergraph.ts` treats
    dialogue and sfx as structurally identical "extra layers" — an input index,
    a delay, a gain). A missing sfx file is a blocker, resolved by
    `FilmComposer.resolveSfx` the same way `resolveMusic` resolves the music
    bed (exists check + sha256, computed once at plan time — `composition.ts`
    itself touches no filesystem).
- **This FFmpeg build has no `drawtext` / `subtitles` / libass**, so there is
  no text rendering — no burnt-in title cards or subtitles. Don't add a
  compose feature that needs them without checking `ffmpeg -filters` first.
  `ffmpegAvailable()` / `ttsAvailable()` are memoised per process — the `say`
  probe alone is ~1-2 s, so never un-memoise them.
  - **Subtitles/captions are a deliberately dropped feature, not a pending
    one — decided with the user 2026-09-07, don't resurrect it without
    asking again.** The obvious fix, `brew install ffmpeg-full` for libass,
    is a dead end on this machine anyway: Homebrew dropped macOS Intel
    x86_64 support as of ~September 2026, this machine is Intel, and
    `ffmpeg-full`'s dependency chain (`gmp` specifically) has no bottle and
    fails building from source at `autoreconf`. But the real reason this
    isn't worth chasing (MacPorts, a manual from-source libass build, or a
    no-install `.srt`/`.vtt` sidecar-caption alternative) is that the user,
    on reflection, decided burnt-in captions aren't actually needed for this
    project's content: scenes are visual/ASMR-driven with deliberately light
    dialogue (see the Narrative-craft checklist's "~6-9 lines" guidance —
    often zero for a daily short), YouTube auto-generates its own captions
    on upload, and YouTube upload is manual anyway so the user can add
    captions by hand there if a specific video ever needs them. If this
    genuinely becomes a recurring need later, the sidecar `.srt`/`.vtt`
    route (no ffmpeg filter, no install) is the one to reach for first.
- **Idempotent**: `pipeline-state.json` `final.compositionHash` covers the
  ordered scene video hashes + durations, the resolved compose config, the
  dialogue lines (text hash + placement), every scene's sfx cues (file hash +
  placement) and the music file hash + mix. The
  measured loudness values are *not* in the hash (they derive from the clip
  bytes, which are). An unchanged film is skipped; `--force` rebuilds;
  `--dry-run` prints the exact `ffmpeg` argv without running it. Never wipe
  `final/` — a rebuild overwrites the one `film.mp4` in place.
- The pure parts (`filtergraph.ts` graph construction — including the
  dialogue/music/limiter graph; `composition.ts` config resolution / hashing /
  blocker + dialogue-plan detection) are unit-tested with no FFmpeg;
  `test/compose-composer.test.ts` runs real end-to-end assemblies (plain,
  two-pass + ducked music, dialogue TTS) on tiny generated fixture clips and
  `describe.skipIf`s itself when FFmpeg (or, for the dialogue case, `say`) is
  absent.

## Testing conventions

- `vitest run` (`pnpm test`) + `tsc` (`pnpm build`) must both stay green.
- Pure logic (`src/story/compiler.ts`, `src/pipeline/project-state.ts`,
  `src/pipeline/dependency.ts`, `src/compose/filtergraph.ts`,
  `src/compose/composition.ts`) is unit tested directly, no mocks needed —
  see `test/compiler.test.ts`, `test/project-state.test.ts`,
  `test/dependency.test.ts`, `test/compose-filtergraph.test.ts`,
  `test/compose-composition.test.ts`, and the shared fixture in
  `test/fixtures/sample-story.ts`.
- Anything touching Playwright is tested with a hand-built mock `Page` object
  (see `test/flow-workspace.test.ts`, `test/extraction-validation.test.ts`)
  — never a real browser or a real Flow call in the automated suite.
- Never run a live Flow generation, and never create a Flow project, without
  the user's explicit go-ahead for that specific run.
- `pnpm ghibli compose` is safe to run unprompted — it is local FFmpeg only
  and spends no credits.
