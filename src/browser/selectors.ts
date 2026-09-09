export const FLOW_SELECTORS = {
  // Onboarding & Dialogs
  modals: {
    welcomeDismiss: [
      'button:has-text("Get started with Flow")',
      'button:has-text("Get started")',
      'button:has-text("Got it")',
      'button:has-text("Continue")',
      'button[aria-label*="Close" i]',
      'button:has(i:has-text("close"))',
    ],
  },

  // Landing Page & Workspace Entry
  landing: {
    createWithFlowButton: [
      'a:has-text("Create with Google Flow")',
      'button:has-text("Create with Google Flow")',
      '[role="button"]:has-text("Create with Google Flow")',
      'a:has-text("Start creating")',
      'button:has-text("Start creating")',
      'a:has-text("Create")',
    ],
    toolsMenu: [
      'a:has-text("Tools")',
      'button:has-text("Tools")',
      'a:has-text("Flow Sessions")',
    ],
    newProjectButton: [
      'button:has-text("New project")',
      'button:has-text("New session")',
      'button:has-text("Create new")',
      '[aria-label*="New project" i]',
      '[aria-label*="Create project" i]',
      'button:has-text("+")',
    ],
    existingProjectCard: [
      'a[href*="/project/"]',
      'div[class*="project-card" i]',
      'div[role="listitem"] a',
    ],
  },

  // Authentication & Login checks
  auth: {
    signInButton: [
      'a:has-text("Sign in")',
      'button:has-text("Sign in")',
      'a[href*="accounts.google.com"]',
      '[role="button"]:has-text("Sign in")',
    ],
    accountAvatar: [
      'img[alt*="Google Account" i]',
      'button[aria-label*="Google Account" i]',
      '[aria-label*="Account Information" i]',
      'a[href*="SignOutOptions"]',
    ],
  },

  // Workspace & Prompt Input Bar
  input: {
    promptTextarea: [
      'div[contenteditable="true"][role="textbox"]',
      'div[contenteditable="true"]',
      '[role="textbox"]',
      'textarea[placeholder*="prompt" i]',
      'textarea[placeholder*="create" i]',
      'textarea[placeholder*="describe" i]',
      'textarea[placeholder*="imagine" i]',
      'textarea',
    ],
    // The chat "send" control. In the new conversational Flow this is a small
    // round button at the far right of the prompt bar whose icon ligature is
    // exactly "arrow_forward" (NOT "arrow_forward_ios", which is the assistant
    // "Show thinking" expander — matching that one silently no-ops the submit).
    generateButton: [
      'button[aria-label="Start generation" i]', // current Flow UI (2026-09)
      'button[aria-label="Create" i]:has(i)',
      'button:has(i:text-is("arrow_forward"))',
      'button:has(i:text-is("send"))',
      'button[aria-label*="submit" i]',
      'button[aria-label*="send message" i]',
      'form button[type="submit"]',
    ],
    // "add_2" is the composer's OWN attach icon (opens the rich asset picker
    // with Images/Videos/Voices/Characters/... tabs + search). Plain "add" is
    // the unrelated top-toolbar "Add Media" button (opens a small Upload
    // media/Create Character/Create Scene dropdown, no Voices tab) — it must
    // stay LOWER priority here, or callers that need the rich picker (e.g.
    // attachVoiceReferences) silently open the wrong one. attachReferenceImages
    // still works either way since it falls back to a direct file-input
    // lookup, but should still prefer the correct control.
    attachMediaButton: [
      'button[aria-label*="add ingredients" i]', // current Flow UI (2026-09): "Add ingredients to the prompt box"
      'button.add-menu-trigger',
      'button[aria-label*="Add media" i]',
      'button[aria-label*="Attach" i]',
      'button:has(i:text-is("add_2"))',
      'button:has(i:text-is("add"))',
      'button:has-text("+")',
      'input[type="file"]',
    ],
  },

  // Conversational assistant panel (the new Flow). Each generation is a chat
  // message; the assistant reasons, may ask a follow-up, then drops results on
  // the canvas. We start a fresh session per generation for context isolation.
  chat: {
    panelToggle: [
      'button[aria-label*="assistant" i]',
      'button[aria-label*="chat" i]',
      'button:has(i:text-is("spark"))',
      'button:has(i:text-is("apps_spark_2"))',
    ],
    newSession: [
      '[aria-label="Start new session" i]', // current Flow UI (2026-09)
      'button:has-text("New session")',
      'button[aria-label*="New session" i]',
      'button:has(i:text-is("edit_square"))',
      'button:has-text("New chat")',
    ],
    assistantMessage: [
      '[data-testid*="assistant" i]',
      '[class*="assistant" i]',
      '[class*="model-response" i]',
      '[class*="agent" i][class*="message" i]',
    ],
    declineText: [
      'text=/might violate our policies/i',
      'text=/violat(e|es|ing) (our|the) (content )?polic/i',
      "text=/can't help with that/i",
      "text=/couldn't generate/i",
      'text=/unable to generate/i',
      'text=/请尝试其他提示|生成内容可能违反/',
    ],
    busyIndicator: [
      'button:has(i:text-is("stop"))',
      'button[aria-label*="Stop" i]',
      'button:has(i:text-is("progress_activity"))',
      '[aria-busy="true"]',
      '[role="progressbar"]',
      'text=/generating/i',
      'text=/creating your/i',
    ],
  },

  // Agent settings panel (FlowImageGenerator.configureAgent) — "Confirm
  // before generating", video model, and aspect ratio all live here.
  // CONFIRMED live 2026-09-07, lantern-lake (read-only DOM inspection, no
  // credits spent):
  settings: {
    // The exact aria-label is "Settings" (Material icon ligature "tune",
    // rendered as plain text content on the button — NOT inside an <i> tag
    // the way older icons in this codebase were). A broad
    // `aria-label*="setting" i` substring ALSO matches an unrelated "Tile
    // grid settings" button elsewhere on the page, and a hidden third match
    // exists too (`count()` returned 3 for that substring alone) — combining
    // both into one selector and taking `.last()` can silently resolve to a
    // hidden, non-visible element depending on DOM order (this was a real,
    // live latent bug, not hypothetical: the broad selector's `.last()`
    // reported `isVisible() === false` on the actual live page). Kept as a
    // priority list (try in order, first VISIBLE one wins — same pattern as
    // `chat.panelToggle`/`chat.newSession` below) with the exact match first.
    openButton: [
      'button[aria-label="Settings"]',
      'button:has(i:text-is("tune"))',
      'button[aria-label*="setting" i]',
    ],
    // TWO independent `role="radio"` groups inside the open settings panel —
    // image generation (5 options: 16:9, 4:3, 1:1, 3:4, 9:16) and video
    // generation (2 options: 16:9, 9:16 only). Each radio's visible text is a
    // Material icon ligature immediately followed by the ratio label with NO
    // separator (e.g. `"crop_9_169:16"`, `"crop_16_916:9"`) — there is no
    // dropdown to open first, both groups are visible as soon as the panel
    // is. `aria-checked="true"/"false"` reliably reflects the current
    // selection. A `:has-text("9:16")`/`:has-text("16:9")` substring match on
    // just the ratio label is unambiguous within each group (verified: no
    // other option's ligature+label text contains another ratio's label as a
    // substring) and deliberately matches BOTH groups at once when the label
    // exists in both — setting image AND video generation to the same ratio
    // in one pass is the desired behavior, not a bug to filter out.
  },

  // Voice reference library — the same "+" asset picker used for reference
  // images has a "Voices" tab of Flow's own named preset voices (e.g. "Kore",
  // "Gacrux"). There is no way to attach a custom/cloned voice sample — only
  // these presets are selectable (confirmed live: the upload control's file
  // input has `accept="image/*"`, no audio). Selecting one attaches it as a
  // chip on the current prompt, the same way an uploaded image gets "Added
  // to Prompt" — the audio equivalent of a character reference image.
  voice: {
    voicesTab: ['button:has-text("Voices")', '[role="tab"]:has-text("Voices")', 'text=Voices'],
    searchAssets: ['input[placeholder*="Search assets" i]'],
    // The "Customize Performance (optional)" textarea in a selected voice's
    // detail pane — "Describe how your character's voice sounds". Filled
    // from Character.voiceDescription before confirming the selection, so
    // the preset is tuned toward that character's actual age/tone instead of
    // relying on the base preset name alone.
    performanceTextarea: ['textarea[placeholder*="Describe how your character" i]', 'textarea[placeholder*="voice sounds" i]'],
    // "Select voice" only shows as a distinct confirm step when the Voices
    // list isn't already narrowed to a single row; searching an exact preset
    // name can attach it directly on row-click with no separate button —
    // click this if present, but voiceChip is the real success signal.
    selectVoiceButton: ['button:has-text("Select voice")'],
    // The attached-voice chip in the composer — checked after selection to
    // confirm the voice genuinely attached, regardless of whether a "Select
    // voice" button appeared. Confirmed live 2026-09-09 (`jokes` project,
    // zero credits — attaching to the prompt box costs nothing): the old
    // `i:text-is("voice_selection")` selector went stale because the icon
    // moved from an `<i>` tag to `<mat-icon class="... voice-icon ...">` —
    // this false-negatived `attachVoiceReferences`'s confirmation check on
    // every single call (it always logged "no chip found" and continued
    // without the voice, even though the chip WAS genuinely there), so real
    // generations were silently missing the pinned-voice consistency lever
    // this whole time. `flow-audio-ingredient-chip` (a dedicated custom
    // element wrapping the icon) is the primary match — more stable than an
    // icon ligature/class, same "prefer the semantic element" lesson as the
    // settings-button and attach-media-button fixes elsewhere in this file.
    voiceChip: ['flow-audio-ingredient-chip', 'mat-icon.voice-icon', 'mat-icon:text-is("voice_selection")', 'i:text-is("voice_selection")'],
  },

  // Image-to-Video & Animation Actions
  video: {
    animateButton: [
      'button:has-text("Animate")',
      'button:has-text("Create Video")',
      'button:has-text("Generate Video")',
      '[aria-label*="Animate" i]',
      '[aria-label*="Create video" i]',
      'button:has(i:has-text("movie"))',
      'button:has(i:has-text("videocam"))',
      'button:has(i:has-text("animation"))',
    ],
    duration10sSelector: [
      'button:has-text("10s")',
      'button:has-text("10 seconds")',
      '[role="option"]:has-text("10s")',
      '[role="radio"]:has-text("10s")',
      'div:has-text("10s")',
      'option[value="10"]',
    ],
    modelVeoSelector: [
      'button:has-text("Veo")',
      '[role="option"]:has-text("Veo")',
      'button:has-text("Video")',
    ],
    assetCard: [
      'div[role="img"]',
      'div[class*="card" i]',
      'div[class*="asset" i]',
      'div[class*="media" i]',
      'img[src*="googleusercontent"]',
      'img[src^="blob:"]',
    ],
  },

  // Progress & State
  progress: {
    generatingIndicators: [
      '[aria-busy="true"]',
      '[role="progressbar"]',
      'div:has-text("Generating")',
      'div:has-text("Creating")',
      'div:has-text("Rendering")',
      'div[data-state="loading"]',
      'div[class*="loading" i]',
      'div[class*="spinner" i]',
    ],
  },

  // Output & Asset Selectors
  output: {
    generatedImage: [
      'img[src^="blob:"]',
      'img[src*="googleusercontent.com"]',
      'img[alt*="generated" i]',
      'div[role="img"] img',
      'div[class*="card" i] img',
    ],
    mediaGridImage: [
      'img[src^="blob:"]',
      'img[src*="googleusercontent.com"]',
      'img[src*="blob"]',
      'img[alt*="generated" i]',
      'div[role="img"] img',
      'div[class*="asset" i] img',
      'div[class*="card" i] img',
      'div[class*="thumbnail" i] img',
      'img',
    ],
    // NOTE: as of 2026-09 Flow mounts NO <video> element at all — a finished
    // clip is a poster <img> inside <flow-video-tile>, and its bytes are only
    // reachable through the media view's own download control. See
    // src/flow/video-assets.ts; these stay only as a legacy diagnostic.
    generatedVideo: [
      'video[src^="blob:"]',
      'video[src*="googleusercontent.com"]',
      'video[src*="http"]',
      'video source',
      'video',
    ],
    downloadButton: [
      'button[aria-label*="Download" i]',
      'a[aria-label*="Download" i]',
      'button:has-text("Download")',
      'a[download]',
      '[role="button"]:has-text("Download")',
    ],
  },

  // Media Detail View — a just-opened clip tile's "Download"/"Download media"
  // TOOLBAR BUTTON is present and clickable REGARDLESS of whether the render
  // has actually finished — clicking it while the clip is still a placeholder
  // fails with "Failed to download media" (confirmed live 2026-09-05,
  // lantern-lake scene 5: a freshly-opened tile showed a grey placeholder
  // frame with "Exporting your scene..." then a "Queued" card, and a download
  // click there failed exactly this way — the SAME video succeeded once fully
  // rendered). So button visibility is not a readiness signal in this view;
  // these text/state indicators are what to wait out first.
  mediaDetail: {
    // Deliberately NOT /generating|rendering|processing/: this view renders the
    // scene's own prompt text in its side panel, so a broad word match would
    // read the prompt itself as a busy state and never let a download through.
    notReadyIndicators: ['text=/exporting your scene/i', 'text=/^queued$/i'],
    downloadFailedToast: ['text=/failed to download media/i'],
    /**
     * Present only once the media view itself has rendered — proof a readiness
     * poll is inspecting /edit/<mediaId> and not the canvas it was clicked
     * from. Verified live 2026-09-05: the label is "Done editing scene"; a
     * plain "Done" match finds nothing here.
     */
    viewReady: ['[aria-label="Done editing scene"]'],
  },

  // Credit Safety & Paywall Protection (DO NOT CLICK)
  billingProtection: {
    paywallIndicators: [
      'button:has-text("Upgrade")',
      'button:has-text("Buy credits")',
      'button:has-text("Purchase")',
      'button:has-text("Add payment method")',
      'button:has-text("Subscribe")',
      'div:has-text("Insufficient credits")',
      'div:has-text("Credit balance is zero")',
      'div:has-text("Upgrade to Pro")',
    ],
  },
};
