# Design & Implementation Plan: `markdown-preview-plantuml-support`

> **Status:** Approved design baseline — ready for Phase 1 verification spike.  
> **Repository:** `a-chhiong/markdown-preview-plantuml-support`  
> **License:** MIT ([LICENSE](../LICENSE))

## 1. Product Summary & Extension Identity

**Markdown Preview PlantUML Support** is a lightweight, 100% offline companion extension to VS Code’s built-in Markdown preview (`markdown-language-features`). Users install a single `.vsix` file—with **no Java**, **no Graphviz binary**, and **no external PlantUML server**—to render inline ```` ```plantuml ```` and ```` ```puml ```` code blocks directly inside VS Code’s native Markdown preview.

| Property | Value |
| --- | --- |
| `name` | `markdown-preview-plantuml-support` |
| `displayName` | `Markdown Preview PlantUML Support` |
| `publisher` | `a-chhiong` |
| Distribution | **GitHub Releases** (`.vsix` + `.sha256`; no VS Code Marketplace publishing) |
| Engine | `@plantuml/core-nowasm` (pure JS TeaVM + non-Wasm Graphviz) |
| SVG Isolation | **Shadow DOM inline `<svg>`** (safe `DOMParser` mount + SVG sanitizer) |
| Release Trigger | Version bump on `main` or `v*.*.*` tag push |

### Initial Scope Boundaries
- **In scope:** VS Code built-in `.md` preview (`Cmd+Shift+V` / `Ctrl+Shift+V` and side-by-side preview), `plantuml` & `puml` fenced blocks (plus configurable aliases), local `!include` resolution + file-watch refresh, offline `!theme` support, and live light/dark/high-contrast theme switching.
- **Deferred (out of initial MVP):** VS Code Notebook Markdown cells (requires a separate `notebookRenderer` contribution), standalone `.puml` file preview/editing, and external platforms (GitHub/GitLab).

---

## 2. Locked-In Architecture Decisions

### 2.1 Why Two-Part Extension (`markdown.markdownItPlugins` + `markdown.previewScripts`)
- VS Code’s `extendMarkdownIt` hook is **strictly synchronous**, while `@plantuml/core-nowasm`’s `renderToString` is **asynchronous/callback-based** and targets browser DOM/Canvas text measurement APIs.
- Emitting placeholder `<div>` nodes on the Extension Host and hydrating them inside the preview webview preserves all built-in preview features: native scroll sync, VS Code color themes, built-in Mermaid, and local link navigation.

### 2.2 Why `@plantuml/core-nowasm` and a Single Preview Bundle
1. **Default `Strict` CSP compatibility:** VS Code’s Markdown preview defaults to `Strict` security (`default-src 'none'`; `script-src 'nonce-...'`) without `'wasm-unsafe-eval'`. Standard `@plantuml/core`’s `viz-global.js` relies on WebAssembly and fails under default CSP; `@plantuml/core-nowasm` avoids WebAssembly completely.
2. **No async script-loading race:** VS Code injects contributed `markdown.previewScripts` with `async`, so splitting Graphviz and the hydrator across multiple script entries risks executing hydration before `globalThis.Viz` initializes.
3. **No runtime CDN or lazy-fetch blocks:** Preview CSP blocks dynamic `<script>` injection and `fetch()` calls. Bundling `viz-global-nowasm.js`, `plantuml.js`, offline `themes.js` (plus any verified stdlib packs), and the hydrator into a **single `preview.js` bundle** guarantees deterministic execution order and full offline behavior.

### 2.3 Why Shadow DOM Inline `<svg>`
- Preserves crisp vector text selection, in-page find (`Cmd+F`), and clickable PlantUML hyperlinks inside rendered diagrams.
- Isolates `<defs>`, `<clipPath>`, `<linearGradient>`, and `<style>` rules per diagram so multiple diagrams on one document never collide or leak CSS into the Markdown preview.
- Avoids `innerHTML` completely by parsing with `new DOMParser().parseFromString(svg, 'image/svg+xml')` and stripping dangerous elements/attributes before appending to the shadow root.

---

## 3. Architecture & CI/CD Flows

### 3.1 Runtime Component Flow

```mermaid
flowchart TD
    A["VS Code Markdown Preview"] --> B["Extension Host"]
    A --> C["Preview Webview"]
    B --> B1["markdown-it fence plugin\n(plantuml / puml)"]
    B --> B2["Local !include resolver\n& FileSystemWatcher"]
    B1 --> D["Placeholder div\n(data-source + data-includes)"]
    B2 --> D
    D --> C
    C --> C1["Single preview.js bundle\n(@plantuml/core-nowasm)"]
    C1 --> C2["Hydrator + LRU cache\n& Theme Observer"]
    C2 --> C3["Shadow DOM inline SVG\n(DOMParser + sanitizer)"]
```

### 3.2 GitHub Actions CI & Auto-Release Flow

```mermaid
flowchart TD
    P["Push or PR to main"] --> CI["CI Workflow\n(typecheck, build, test, vsix)"]
    CI --> ART["Upload .vsix build artifact"]
    P --> CHK{"Version bumped\nor v* tag pushed?"}
    CHK -->|No| DONE["CI complete only"]
    CHK -->|Yes| REL["Release Workflow\n(create tag if needed)"]
    REL --> GH["Publish GitHub Release\n(.vsix + .sha256)"]
```

---

## 4. Planned Repository Layout

```text
markdown-preview-plantuml-support/
├── .github/
│   └── workflows/
│       ├── ci.yml                # PR & main checks + .vsix workflow artifact
│       └── release.yml           # Auto GitHub Release on version bump or v* tag
├── .vscode/
│   ├── extensions.json           # Workspace extension recommendations (if any)
│   └── launch.json               # Extension Development Host debug configuration
├── docs/
│   └── design-plan-markdown-preview-plantuml-support.md
├── examples/
│   └── showcase.md               # Sequence, Graphviz class, !theme, and !include samples
├── media/                        # Built preview assets (gitignored or built at package time)
│   ├── preview.js                # Single esbuild bundle (PlantUML + Graphviz + hydrator)
│   └── preview.css               # Container & error states styling
├── scripts/
│   └── build.mjs                 # esbuild orchestrator (no double-minification of TeaVM JS)
├── src/
│   ├── extension.ts              # VS Code activate(), extendMarkdownIt, watchers
│   ├── markdownPlugin.ts         # markdown-it fence rule + scroll-sync attributes
│   ├── includeResolver.ts        # Safe local !include / !includesub resolution
│   └── preview/
│       ├── index.ts              # Single webview entrypoint & globals wiring
│       ├── hydrator.ts           # morphdom-safe hydration, race guards, Theme Observer
│       ├── lruCache.ts           # Bounded SVG cache
│       └── svgSanitizer.ts       # DOMParser mount & SVG defensive sanitizer
├── test/
│   ├── markdownPlugin.test.ts
│   ├── includeResolver.test.ts
│   ├── lruCache.test.ts
│   └── svgSanitizer.test.ts
├── LICENSE
├── README.md                     # Features + GitHub Releases .vsix install guide
├── package.json
└── tsconfig.json
```

---

## 5. Detailed Component Design

### 5.1 Extension Manifest & Settings (`package.json`)
- `"activationEvents": ["onLanguage:markdown"]`
- `"contributes"`:
  - `"markdown.markdownItPlugins": true`
  - `"markdown.previewScripts": ["./media/preview.js"]`
  - `"markdown.previewStyles": ["./media/preview.css"]`
  - `"configuration"` settings under `markdownPreviewPlantuml.*`:
    - `fenceLanguages` (`string[]`, default: `["plantuml", "puml"]`) — language tags rendered as PlantUML.
    - `maxSvgSize` (`number`, default: `8192`) — safety ceiling passed to `renderToString` (`0` disables).
    - `defaultTheme` (`string`, default: `""`) — optional fallback `!theme` when diagram does not specify one.
    - `enableLocalIncludes` (`boolean`, default: `true`) — toggle Host-side `!include` resolution.
    - `includeMaxDepth` (`number`, default: `8`) — recursion limit for nested `!include`s.

### 5.2 Extension Host (`src/markdownPlugin.ts` & `src/includeResolver.ts`)
- **Fence matching:** Intercepts fenced blocks matching `fenceLanguages` (case-insensitive trimmed info string) and preserves VS Code’s scroll-sync attributes (`class="puml-preview code-line"` and `data-line="<startLine>"`).
- **Payload attributes:** Encodes raw diagram text in `data-source` (URL-encoded or base64/JSON-escaped safely) and resolved includes map in `data-includes` (JSON map of normalized relative include path → file text), plus a clean fallback `"Rendering PlantUML…"` text node.
- **Local `!include` resolution:**
  - Uses VS Code’s `env.currentDocument` URI to locate the Markdown file’s directory when `scheme === 'file'`.
  - Parses `!include`, `!include_once`, `!includesub`, and `!include_many` directives (ignoring remote HTTP/HTTPS URLs and `<stdlib>` angle-bracket includes so `@plantuml/core-nowasm` handles stdlib internally).
  - **Path containment:** Resolves canonical paths via `fs.realpathSync` and enforces `resolvedPath.startsWith(allowedRoot + path.sep)` against the workspace folder containing the document (or the document’s own directory if opened standalone outside a workspace), blocking `../` traversal and symlink escapes.
  - **Safety bounds:** Tracks visited canonical paths per branch (cycle detection), respects `!include_once`, caps recursion depth (`includeMaxDepth`) and total included payload bytes.
- **Live refresh on `.puml` edit:** Tracks resolved local include paths and watches them with `vscode.workspace.createFileSystemWatcher`, calling debounced `vscode.commands.executeCommand('markdown.preview.refresh')` on change/create/delete.

### 5.3 Webview Hydrator (`src/preview/`)
- **Single-bundle globals:** Imports/evaluates `viz-global-nowasm.js` and `themes.js` (and selected stdlib bundles verified in Phase 1) before initializing `plantuml.js`, explicitly setting `globalThis.PLANTUML_VIZ` and registering `globalThis.PLANTUML_FILE_LOADER` to read synchronously from the element’s `data-includes` map.
- **`morphdom`-safe DOM state:**
  - **Never removes `data-source` or `data-includes`** from `.puml-preview`.
  - Stamps `data-rendered-key="<cacheKey>"` (hash/key of `source + includes + themeMode + maxSvgSize + defaultTheme`). On `vscode.markdown.updateContent`, elements whose `data-rendered-key === targetKey` are skipped immediately, avoiding DOM thrashing when unrelated paragraphs are edited.
  - Preserves previous container height (`min-height`) while re-rendering so scroll sync does not jump.
- **Async race guard:** Before mounting a rendered SVG in `onSuccess`, verifies `el.isConnected` and confirms `el.dataset.pendingKey === targetKey` (or `computeKey(el) === targetKey`) so rapid typing cannot overwrite newer edits with stale async renders.
- **Theme reactivity:** Detects `document.body.classList.contains('vscode-dark') || document.body.classList.contains('vscode-high-contrast')` and attaches a `MutationObserver` on `document.body` (`attributes: true, attributeFilter: ['class']`) to re-hydrate diagrams immediately when the user switches VS Code themes.
- **Bounded LRU cache:** Stores up to ~100 rendered SVG strings keyed by `cacheKey` in `lruCache.ts` to bound memory usage during long editing sessions.
- **Safe Shadow DOM mounting:**
  - Uses `el.shadowRoot ?? el.attachShadow({ mode: 'open' })`.
  - Parses SVG string via `new DOMParser().parseFromString(svgString, 'image/svg+xml')`, checks for `<parsererror>`, strips unsafe nodes/attributes (`<script>`, `on*` event attributes, `javascript:`/`data:text/html` links), and calls `shadowRoot.replaceChildren(styleEl, svgEl)`.
  - On syntax/render error, renders a clear error card using `textContent` (never `innerHTML`).

### 5.4 Build & Packaging (`scripts/build.mjs`)
- Builds `out/extension.js` (Node target, external `vscode`, bundled `markdown-it` helpers if needed) and `media/preview.js` (browser IIFE/ESM target) via `esbuild`.
- Keeps TeaVM’s pre-minified `plantuml.js` / `viz-global-nowasm.js` excluded from double-minification (or configured cleanly in `esbuild`) so extension builds remain fast and deterministic.
- Excludes `src/`, `test/`, `docs/`, `examples/`, and `node_modules/` via `.vscodeignore` so the `.vsix` contains only `package.json`, `LICENSE`, `README.md`, `out/`, and `media/`.

---

## 6. GitHub Actions CI/CD Specification

### 6.1 `.github/workflows/ci.yml`
- **Triggers:** `push` (`main`, `**`) and `pull_request` (`main`).
- **Steps:**
  1. `actions/checkout`
  2. `actions/setup-node` (Node 22+ LTS with `cache: 'npm'`)
  3. `npm ci`
  4. `npm run typecheck`
  5. `npm run build`
  6. `npm test`
  7. `npm run package` (`npx vsce package`)
  8. Upload `*.vsix` via `actions/upload-artifact` for easy PR/commit testing.

### 6.2 `.github/workflows/release.yml`
- **Triggers:**
  - `push` to `main` (auto-releases **only** when `package.json` `"version"` changed and tag `v<version>` does not yet exist)
  - `push` matching tag `v*.*.*` (explicit tag release)
- **Permissions:** `contents: write` scoped strictly to the release job.
- **Behavior:**
  1. Determines release intent (`tag` push vs `package.json` version bump on `main`; skips cleanly on ordinary `main` commits).
  2. Runs full checks (`npm ci`, `npm run typecheck`, `npm run build`, `npm test`).
  3. Packages `markdown-preview-plantuml-support-<version>.vsix` and generates `markdown-preview-plantuml-support-<version>.vsix.sha256`.
  4. Validates tag matches `package.json` version (`v<version>`).
  5. Creates the git tag if triggered from a `main` version bump, and publishes a **GitHub Release** (`gh release create` or `softprops/action-gh-release`) with auto-generated release notes + attached `.vsix` and `.sha256`.

### 6.3 End-User Installation Flow (`README.md`)
Users grab the `.vsix` from **GitHub Releases** and install either via:
- VS Code UI: Extensions view (`Cmd+Shift+X` / `Ctrl+Shift+X`) → `...` menu → **Install from VSIX...**
- CLI: `code --install-extension markdown-preview-plantuml-support-<version>.vsix`

---

## 7. Phased Execution Roadmap

1. **Phase 1 — `@plantuml/core-nowasm` Verification Spike**
   - Install `@plantuml/core-nowasm` and inspect exact exports, file paths, and sizes (`plantuml.js`, `viz-global-nowasm.js`, `themes.js`, stdlib bundles like C4/OpenIconic/emoji).
   - Verify `renderToString` signature/options, omitted `@startuml` handling, `PLANTUML_VIZ`, `PLANTUML_THEMES`, `PLANTUML_FILE_LOADER`, and whether PlantUML emits `<foreignObject>` in common diagrams.
   - Confirm final stdlib bundling scope once actual MB sizes are measured.
2. **Phase 2 — Scaffolding & Build Pipeline**
   - Initialize `package.json`, `tsconfig.json`, `.gitignore`, `.vscodeignore`, `.vscode/launch.json`, `scripts/build.mjs`, and `@vscode/vsce`.
3. **Phase 3 — Extension Host (`markdown-it` Plugin & `!include` Resolver)**
   - Implement `markdownPlugin.ts`, `includeResolver.ts`, and `extension.ts` with `FileSystemWatcher` refresh.
4. **Phase 4 — Single-Bundle Webview Hydrator & CSS**
   - Consult `modern-web-guidance` for Shadow DOM / SVG / CSS best practices, then implement `src/preview/*` and `media/preview.css`.
5. **Phase 5 — Automated Tests & Sample Docs**
   - Add unit tests covering fence rendering, `!include` containment/cycles, LRU cache, and SVG sanitization, plus `examples/showcase.md`.
6. **Phase 6 — GitHub Actions CI/CD, `.vsix` Packaging & `README.md`**
   - Add `.github/workflows/ci.yml`, `.github/workflows/release.yml`, and `README.md`, then verify end-to-end packaging and local VS Code Extension Development Host rendering.

---

## 8. Verification & Security Plan

### 8.1 Functional & Packaging Verification
- **Unit tests (`npm test`):**
  - `markdownPlugin.test.ts`: `plantuml` & `puml` matching, configurable aliases, `.code-line` / `data-line` attributes, safe escaping of `data-source` / `data-includes`.
  - `includeResolver.test.ts`: nested `!include` / `!includesub` / `!include_once`, cycle detection, depth & byte caps, rejection of `../` traversal and symlink escapes outside workspace/document root.
  - `lruCache.test.ts`: bounded eviction order and cache hits/misses.
  - `svgSanitizer.test.ts`: valid SVG passthrough, parser error handling, stripping of `<script>`, `on*` event attributes, and `javascript:` links.
- **Build & VSIX verification:** Run `npm run typecheck && npm run build && npm test && npm run package`, and inspect the generated `.vsix` archive (`unzip -l`) to verify only compiled runtime assets are packaged.
- **VS Code Manual Check (Extension Development Host):**
  - Confirm VS Code Markdown Preview Security stays on **Strict** (default).
  - Verify sequence diagrams, Graphviz diagrams (class/component/state), `!theme`, local `!include`, omitted `@startuml` blocks, live theme switching (Light ↔ Dark), and rapid typing without flicker.
- **CI/CD verification:** Validate `.github/workflows/ci.yml` and `.github/workflows/release.yml` syntax and test tag/version-bump matching logic.

### 8.2 Security Verification Checklist
- **No unsafe HTML sinks:** Zero use of `innerHTML`, `outerHTML`, `document.write`, or `insertAdjacentHTML`; all SVG and error DOM construction uses `DOMParser(..., 'image/svg+xml')`, `textContent`, and `replaceChildren()`.
- **SVG hardening:** Strip `<script>`, inline `on*` attributes, and unsafe URL schemes (`javascript:`, `data:text/html`) before attaching parsed SVG into Shadow DOM.
- **File system boundary enforcement:** Canonicalize all resolved `!include` targets via `fs.realpathSync` and enforce `resolved.startsWith(allowedRoot + path.sep)` before reading.
- **Least-privilege CI/CD:** Restrict `permissions: contents: write` solely to the release job; never embed personal tokens or secrets in source or workflows.
- **Scanner status note:** Local SecureCoder scanner sidecar (`~/.securecoder/api.json` / `SECURECODER_API_PORT`) is inactive in this environment, so verification relies on manual security review and the automated unit tests above.
