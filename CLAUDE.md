# ghibli-video-automation — project rules

Local, developer-friendly AI video production system. One persistent project
under `projects/<id>/` maps to one persistent Google Flow workspace, driven by
Playwright browser automation (never a paid API).

## Hard constraints — never violate these

- **No paid APIs, no Google Cloud billing, no credit purchases.** `FlowImageGenerator.verifyNoBillingModals`/paywall detection must stay intact on every generation call. If a billing/paywall UI element is ever detected, the correct behavior is to throw and halt — never click through it.
- **No destructive resets.** Never `rm -rf`/`fs.rmSync` a project directory, `story.json`, or `pipeline-state.json`. Regeneration always means "validate a freshly generated candidate, then overwrite that one specific target file" — never a directory wipe. Ask before any destructive filesystem operation the user didn't explicitly request.
- **One Flow workspace per project, forever.** `pipeline-state.json.flowWorkspaceUrl` is created once (first `references` or `scenes` run) and reused on every subsequent run. If that URL exists but fails to resolve to a valid workspace, the correct behavior is to **throw and stop** — never fall back to clicking "New Project" (see `FlowImageGenerator.enterCreationWorkspace`).
- **References before scenes, always.** `ScenePipelineRunner` hard-gates: no scene image/video generation starts until every character/location it needs has `status: GENERATED` in `pipeline-state.json`. Never bypass or weaken this gate.
- **Never auto-attach a previous scene's image as a visual reference to the next scene.** This was tried in an earlier version and caused the model to copy the previous shot's composition instead of following the new scene's text. Reference images attached to a generation call must only be: (a) the master reference of each character in the scene, (b) the master reference of the scene's location. Nothing else, resolved live from `pipeline-state.json` at generation time — never baked into `story.json`.
- **Never delete Flow-side assets.** Old/inert media in the persistent Flow project (superseded references, earlier experiments, JP-label or policy-rejected outputs) is left in place. There is no "trash asset" / "delete project" automation and there must not be — extraction is by before/after asset-id diff, so stale canvas assets are harmless.

## Google Flow is a conversational assistant (as of 2026-09)

The old "type into the prompt bar → click Generate → get 4 variations" ImageFX
is gone. `labs.google/fx/tools/flow` is now an AI assistant chat that reasons
about the prompt, may ask a follow-up, then drops results on a canvas that
accumulates every generation in the project. The driver
(`src/flow/image-generator.ts`, `src/flow/video-generator.ts`) adapts:

- **Every generation is one imperative chat message.** The prompt is wrapped in
  a self-contained directive ("generate one image / animate this exact image;
  no questions, no text reply, no model sheet, no text in the image"). Output is
  selected by diffing the set of `…/media.getMediaUrlRedirect?name=<uuid>` asset
  ids before vs. after the message — never by "newest card".
- **`Confirm before generating = Never` is a supported automation assumption.**
  `FlowImageGenerator.configureAgent` sets it once per process (and selects the
  video model). This spends the plan's *included* allowance and is **not** a
  credit purchase; `verifyNoBillingModals` remains the hard guard and
  `handleAssistantApproval` (which also calls `verifyNoBillingModals` first, and
  prefers "Approve, do not ask again") is the fallback for a stray confirm.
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

### Everything is authored in plain English

Every human- or model-readable string in `story.json` — `title`, `theme`,
`synopsis`, each character/location `name` / `role` / `visualSignature` /
`canonicalDescription` and every `appearance` field, and every scene field
(`narrativePurpose`, `phase`, `visualDescription`, `camera.*`, `composition.*`,
the whole `transition` chain, `continuity.*`, `negativeConstraints`,
`motionPrompt`, `asmr` entries, and `dialogue.text`) — is written in **plain
English, Latin script only**. No non-Latin script anywhere, and no untranslated
foreign words: write "grandmother", not an honorific; "low table" / "sliding
screen doors" / "sunken hearth", not culture-specific loanwords. `id` slugs stay
ASCII `snake_case` and describe the role (`char_grandmother`,
`loc_cottage_interior`), not a proper name. The Studio Ghibli look still applies
— that is the rendering aesthetic baked into `StoryCompiler`
(`GHIBLI_STYLE_PROMPT_PREFIX` and the master-reference prompt builders), not the
language the script is written in.

## Workflow

```
pnpm ghibli init <id> [--theme "..."]     # scaffold dirs, no story.json yet
# Claude authors projects/<id>/story.json directly, following StorySchema in src/core/types.ts
pnpm ghibli validate <id>                  # schema + structural lint, no browser
pnpm ghibli compile <id>                   # recompute hashes/staleness, write prompt.txt files, no browser
pnpm ghibli references --project <id>      # browser opens; character+location reference images
pnpm ghibli scenes --project <id>          # browser opens; per-scene image -> video, sequential
pnpm ghibli run --project <id>             # compile+references+scenes in one browser session
pnpm ghibli status <id>                    # print pipeline-state.json as a table, no browser
pnpm ghibli character <id> --project <p>   # after editing one character in story.json: recompile + regenerate just that reference
pnpm ghibli location <id> --project <p>    # same, for one location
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

## Testing conventions

- `vitest run` (`pnpm test`) + `tsc` (`pnpm build`) must both stay green.
- Pure logic (`src/story/compiler.ts`, `src/pipeline/project-state.ts`,
  `src/pipeline/dependency.ts`) is unit tested directly, no mocks needed —
  see `test/compiler.test.ts`, `test/project-state.test.ts`,
  `test/dependency.test.ts`, and the shared fixture in
  `test/fixtures/sample-story.ts`.
- Anything touching Playwright is tested with a hand-built mock `Page` object
  (see `test/flow-workspace.test.ts`, `test/extraction-validation.test.ts`)
  — never a real browser or a real Flow call in the automated suite.
- Never run a live Flow generation, and never create a Flow project, without
  the user's explicit go-ahead for that specific run.
