# Markdown Preview Kit

A lightweight, **100% offline** companion extension to VS Code's built-in Markdown preview (`markdown-language-features`):

- **Single `.vsix` install:** Zero external dependencies — no Java, Graphviz binary, or PicoWeb server required.
- **Offline PlantUML diagrams:** Render diagrams directly inside VS Code's native Markdown preview.
- **GitHub Markdown extras:** Adds Alerts, Task Lists, Footnotes, and Emoji shortcodes.

> [!NOTE]
> VS Code already ships native preview support for GFM tables, strikethrough, autolinks, KaTeX math, and Mermaid diagrams. Markdown Preview Kit focuses cleanly on what is missing without duplicating or breaking built-in features.

---

## Features

### PlantUML Diagrams

| Feature | Details |
| --- | --- |
| **Offline Engine** | Bundled `@plantuml/core` (TeaVM) + pure-JS Graphviz (`wasm2js`); no Java, Graphviz binary, Wasm, or network calls. |
| **`Strict` Preview Security** | Runs under VS Code's default `Strict` CSP with no `'unsafe-eval'` or `'wasm-unsafe-eval'`. |
| **Shadow DOM `<svg>`** | Inline vector output with text selection, `Ctrl+F` / `Cmd+F` search, clickable `[[...]]` links, and isolated `<defs>`/`<style>`. |
| **Live Theme Switching** | Adapts to Light, Dark, and High-Contrast (Dark & Light) themes (`!theme` > `defaultTheme` > `autoDarkMode`). |
| **Local `!include` & Refresh** | Workspace-confined `!include*`, `!includesub`, and `!theme ... from` resolution with auto-refresh on `.puml` edits. |

### Standalone PlantUML Files

| Feature | Details |
| --- | --- |
| **Syntax Highlighting** | TextMate highlighting (grammar vendored from [jebbs/vscode-plantuml](https://github.com/qjebbs/vscode-plantuml), MIT — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)), comment toggling (`'` / `/' ... '/`), and code folding for `.puml` files and `plantuml` / `puml` Markdown code blocks. |
| **Side-by-Side Preview** | Preview `.puml`, `.plantuml`, `.wsd`, `.pu`, and `.iuml` files directly via `Ctrl+K V` / `Cmd+K V`, `Ctrl+Shift+V` / `Cmd+Shift+V`, or the editor title preview button. |
| **Live Refresh & Includes** | Debounced live updates on `.puml` edits and watched `!include` changes using the same offline TeaVM + `wasm2js` engine. |
| **Zoom & Export SVG** | Built-in VS Code editor-title toolbar actions (`-`, `100%`, `+`, **Export SVG**, **Show Source**) plus `Ctrl+=` / `Ctrl+-` / `Ctrl+0` shortcuts (`Cmd` on macOS). |

### GitHub Markdown Extras

| Feature | Details |
| --- | --- |
| **Alerts** | `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, and `[!CAUTION]` callouts with inline SVG Octicons and theme styling. |
| **Task Lists** | `- [ ]` / `- [x]` and ordered task items rendered as checkboxes aligned with your editor focus accent color. |
| **Footnotes** | `[^1]` inline references and `[^1]: ...` definitions with back-reference navigation. |
| **Emoji Shortcodes** | Expands `:rocket:`, `:+1:`, etc. to Unicode emoji while preserving ASCII emoticons (`:)`) and URLs. |

---

## Installation (from GitHub Releases)

Download `markdown-preview-kit-<version>.vsix` (and optional `.sha256`) from [GitHub Releases](../../releases).

### Option 1 — VS Code UI
1. Open the **Extensions** view (`Ctrl+Shift+X` / `Cmd+Shift+X`).
2. Click the **`...`** menu in the top-right corner of the Extensions panel.
3. Choose **Install from VSIX...** and select the downloaded `.vsix` file.

### Option 2 — CLI
```bash
code --install-extension markdown-preview-kit-<version>.vsix
```

Optional integrity verification:
```bash
sha256sum -c markdown-preview-kit-<version>.vsix.sha256
```

### Conflicting PlantUML Extensions
If PlantUML blocks show `No PlantUML server, specify one with "plantuml.server"` instead of rendering offline, another Markdown PlantUML extension (such as `jebbs.plantuml`) is intercepting `plantuml` / `puml` fences first in VS Code's Markdown preview.

Disable or uninstall `jebbs.plantuml` in VS Code (Extensions → `jebbs.plantuml` → **Disable** or **Uninstall**, then reload the window), or via CLI:
```bash
code --uninstall-extension jebbs.plantuml
```

---

## Configuration

All PlantUML and GitHub Markdown features can be toggled individually via `markdownPreviewKit.*` settings without reloading VS Code.

### PlantUML Settings

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `markdownPreviewKit.plantuml.enabled` | `boolean` | `true` | Enable offline rendering for PlantUML fenced code blocks. |
| `markdownPreviewKit.plantuml.fenceLanguages` | `string[]` | `["plantuml", "puml"]` | Fenced code block language identifiers rendered as PlantUML diagrams. |
| `markdownPreviewKit.plantuml.maxSvgSize` | `number` | `8192` | Maximum allowed SVG width/height in pixels before failing safely (`0` disables the limit). |
| `markdownPreviewKit.plantuml.defaultTheme` | `string` | `""` | Fallback `!theme` applied when a diagram has no explicit `!theme` directive. |
| `markdownPreviewKit.plantuml.autoDarkMode` | `boolean` | `true` | Automatically render in dark mode when VS Code uses a dark or high-contrast dark theme. |
| `markdownPreviewKit.plantuml.enableLocalIncludes` | `boolean` | `true` | Resolve local `!include*` and `!theme ... from` directives inside the workspace boundary. |
| `markdownPreviewKit.plantuml.includeMaxDepth` | `number` | `8` | Maximum nesting depth (`1`–`20`) for local `!include` resolution. |

### GitHub Markdown Settings

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `markdownPreviewKit.github.alerts` | `boolean` | `true` | Render GitHub Alert blockquotes (`[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`). |
| `markdownPreviewKit.github.taskLists` | `boolean` | `true` | Render Markdown task list items (`- [ ]`, `- [x]`) with styled checkboxes. |
| `markdownPreviewKit.github.footnotes` | `boolean` | `true` | Render Markdown footnotes (`[^1]` and `[^1]: ...`). |
| `markdownPreviewKit.github.emoji` | `boolean` | `true` | Render `:shortcode:` GitHub emojis without converting ASCII emoticons like `:)`. |

---

## Maintainer Workflow: Push vs. Release Routine

Daily pushes and GitHub Releases are **intentionally separated into two explicit steps** so ordinary commits and dependency checks never publish a release automatically.

### Step 1 — Daily Push / PR (`ci.yml` + Dependabot)
- **When it runs:** Every `push` and every `pull_request` targeting `main` (including scheduled Dependabot PRs for `@plantuml/core` and markdown plugin upgrades).
- **What it does:**
  1. Runs `npm run typecheck`, `npm run build` (including the post-build Strict-CSP & bundle-size gate), and `npm test` (including `test/engineSmoke.test.ts` against `examples/showcase.md`) on `ubuntu-latest`, `windows-latest`, and `macos-latest`.
  2. Packages a preview `.vsix` and uploads it as the `vsix-preview` GitHub Actions workflow artifact for manual inspection—**without creating any tag or GitHub Release**.
- **Handling `@plantuml/core` upgrades:** When Dependabot opens an upgrade PR, CI builds `viz-global-nowasm` against the new `@plantuml/core`, validates Strict-CSP & size ceilings, runs the full `examples/showcase.md` smoke suite, and lets you test the downloadable `vsix-preview` artifact before merging.

### Step 2 — Explicit Release (`release.yml`)
- **When it runs:** **Only** when you explicitly push a version tag (`v*.*.*`) or manually trigger `workflow_dispatch` in GitHub Actions (never automatically on `push` to `main`).
- **Release checklist:**
  1. Update `"version"` in `package.json` (`npm version <patch|minor|major> --no-git-tag-version`), commit, and push to `main`.
  2. Confirm `CI` is green (and optionally sanity-check the `vsix-preview` artifact).
  3. Trigger the release either via Git tag or GitHub UI:
     ```bash
     git tag -a v0.1.0 -m "Release v0.1.0"
     git push origin v0.1.0
     ```
     *(Or run **Actions → Release → Run workflow** via `workflow_dispatch`, which validates `package.json`, creates the `v<version>` tag if absent, and publishes.)*
  4. `release.yml` re-runs typecheck, build, CSP/size gates, and tests, then publishes `markdown-preview-kit-<version>.vsix` and `.sha256` to **GitHub Releases**.

---

## Local Development & Verification

```bash
npm install
npm run typecheck   # Checks extension host, browser preview, and test suites separately
npm run build       # Generates cached viz-global-nowasm, bundles dist/, and runs CSP/size gate
npm run watch       # Incremental rebuilds during development
npm test            # Runs Vitest unit + real engine smoke tests
npm run package     # Produces local .vsix package
```

### Live Isolated VS Code Testing
Use the **Run Extension (Isolated Dev Host)** configuration in `.vscode/launch.json` (`F5`), which passes `--disable-extensions` so only this extension and VS Code's built-in `markdown-language-features` run in the dev window—leaving your global VS Code profile and any existing PicoWeb-connected extensions untouched.

Open `examples/showcase.md` (or a standalone `.puml` file) in preview (`Ctrl+Shift+V` / `Cmd+Shift+V`), then check `Developer: Open Webview Developer Tools` to confirm:
- Markdown Preview Security remains on **Strict**.
- PlantUML diagrams render inside `.puml-preview` → `#shadow-root` → `.puml-stage` → inline `<svg>`.
- GitHub Alerts, task lists, footnotes, and emoji shortcodes render cleanly in both Light and Dark themes.
- Zero network requests occur on the **Network** tab.

---

## License

[MIT](LICENSE)
