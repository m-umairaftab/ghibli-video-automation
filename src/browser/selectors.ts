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
      'textarea[placeholder*="describe" i]',
      'textarea[placeholder*="imagine" i]',
      'textarea',
    ],
    generateButton: [
      'button[aria-label*="submit" i]',
      'button[aria-label*="send" i]',
      'button[aria-label*="generate" i]',
      'button[aria-label*="run" i]',
      'button:has(i:has-text("arrow_forward"))',
      'button:has(i:has-text("send"))',
      'button:has(svg)',
      'button:has-text("Generate")',
      'button:has-text("Create")',
      'button[type="submit"]',
    ],
    attachMediaButton: [
      'button[aria-label*="Add media" i]',
      'button[aria-label*="Attach" i]',
      'button:has(i:has-text("add"))',
      'button:has-text("+")',
      'input[type="file"]',
    ],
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
