# Markdown Preview Kit Showcase

Open this file in VS Code Markdown Preview (`Ctrl+Shift+V` / `Cmd+Shift+V`) to verify offline PlantUML rendering (Graphviz layout, `!theme`, local `!include` / `!includesub`, Shadow DOM isolation, error handling) and GitHub Markdown extras (Alerts, Task Lists, Footnotes, Emoji).

---

## 1. Sequence Diagram (`plantuml` + Hyperlinks + UTF-8)

```plantuml
@startuml
title Markdown Preview Hydration Flow
autonumber

actor Author
participant "markdown-it\nPlugin" as Md
participant "Webview\nHydrator" as Web
participant "RenderQueue" as Queue

Author -> Md : Edit Markdown (UTF-8: 你好 / 🚀)
Md --> Web : Emit placeholder <div>
Web -> Queue : Enqueue job (WeakMap state check)
Queue --> Web : Sanitized <svg>
note right of Web
  Mounted inside Shadow DOM.
  [[https://plantuml.com PlantUML Docs]]
end note
@enduml
```

---

## 2. Graphviz Class Diagram (`puml` Alias)

Exercises `viz-global-nowasm.js` layout without WebAssembly.

```puml
@startuml
interface RenderJob {
  +el: HTMLElement
  +key: string
  +source: string
  +includes: Record<string, string>
}

class RenderQueue {
  -pendingByEl: Map<HTMLElement, RenderJob>
  -running: boolean
  +enqueue(job: RenderJob): void
}

class LruCache<K, V> {
  -maxEntries: number
  +get(key: K): V | undefined
  +set(key: K, value: V): void
}

class SvgSanitizer {
  +sanitizeAndMount(stage: HTMLElement, svg: string): void
}

RenderQueue --> RenderJob : processes
RenderQueue --> LruCache : caches SVGs
RenderQueue --> SvgSanitizer : mounts output
@enduml
```

---

## 3. Omitted `@startuml` / `@enduml`

Verifies implicit diagram wrapping when `@startuml` and `@enduml` are omitted.

```plantuml
Alice -> Bob : Hello without @startuml
Bob --> Alice : Rendered seamlessly!
```

---

## 4. Offline `!theme` Support

Explicit `!theme` directives take precedence over `defaultTheme` and automatic dark-mode fallback.

```plantuml
@startuml
!theme cerulean-outline

start
:Parse Markdown fence;
if (Cache hit in LruCache?) then (yes)
  :Mount cached SVG;
else (no)
  :Enqueue in RenderQueue;
  :Sanitize & mount SVG;
endif
stop
@enduml
```

---

## 5. Local `!include`

Resolves `examples/shared.puml` safely within the workspace boundary and refreshes on edits to `shared.puml`.

```plantuml
@startuml
!include ./shared.puml

User -> Preview : Open showcase.md
Preview -> Host : Parse fenced block + !include
Host --> Preview : Base64 payload + includes map
Preview -> Engine : Render with scoped PLANTUML_FILE_LOADER
Engine --> Preview : Vector SVG
@enduml
```

---

## 6. Local `!includesub` (`puml`)

Includes only the `!startsub ACTORS` and `!startsub FOOTER` sections from `examples/shared.puml`.

```puml
@startuml
!includesub ./shared.puml!ACTORS

User -> Preview : Toggle Light / Dark theme
Preview -> Engine : Re-hydrate with new ThemeMode
Engine --> Preview : Theme-matched SVG

!includesub ./shared.puml!FOOTER
@enduml
```

---

## 7. Shadow DOM `<defs>` & Style Isolation

Two diagrams on the same page using different `skinparam` palettes and gradients should never bleed styles into each other or into VS Code's Markdown preview.

```plantuml
@startuml
skinparam backgroundColor #FFF8E7
skinparam component {
  BackgroundColor #FFE082/#FFB300
  BorderColor #E65100
}
[Alpha Component] --> [Beta Service]
@enduml
```

```plantuml
@startuml
skinparam backgroundColor #E8F5E9
skinparam component {
  BackgroundColor #A5D6A7/#43A047
  BorderColor #1B5E20
}
[Gamma Worker] --> [Delta Store]
@enduml
```

---

## 8. Intentional Syntax Error Card

Malformed PlantUML should render an isolated, accessible error card via `textContent` without breaking any other diagrams on the page.

```plantuml
@startuml
this is not valid plantuml syntax -> -> ???
@enduml
```

---

## 9. GitHub Alerts (`markdownPreviewKit.github.alerts`)

> [!NOTE]
> Useful information that users should know, even when skimming content.

> [!TIP]
> Helpful advice for doing things better or more easily:
> - Supports nested lists, `inline code`, and **formatting** completely offline :bulb:
> - Adapts borders and inline SVGs cleanly across Light, Dark, and High-Contrast themes.

> [!IMPORTANT]
> Key prerequisite information users need to know to achieve their goal[^1].

> [!WARNING]
> Urgent info that needs immediate user attention to avoid subtle configuration issues.

> [!CAUTION]
> Advises about risks or destructive outcomes before running a command.

> Standard Markdown blockquotes without a `[!TYPE]` tag continue to render as ordinary blockquotes.

---

## 10. GitHub Task Lists (`markdownPreviewKit.github.taskLists`)

Unordered and nested task lists:

- [x] Offline PlantUML diagrams (`@plantuml/core` + `wasm2js` Graphviz) :rocket:
- [x] GitHub Alerts, Task Lists, Footnotes, and Emoji shortcodes :+1:
  - [ ] Toggle any `markdownPreviewKit.*` setting live without reloading VS Code

Ordered task list:

1. [x] Build extension and preview bundles under Strict CSP :tada:
2. [ ] Visually inspect `examples/showcase.md` in VS Code Markdown Preview

---

## 11. Emoji Shortcodes, Footnotes & Native GFM Coexistence

GitHub `:shortcode:` syntax expands inline (:rocket:, :sparkles:, :+1:, :checkered_flag:, :warning:), while ASCII emoticons like :) or :/ and URLs such as https://plantuml.com stay untouched[^kit].

Aligned GFM table alongside ~~legacy setup steps~~:

| Feature | Provider | Offline | Setting Key |
| :--- | :---: | :---: | :--- |
| PlantUML (`plantuml`, `puml`) | Markdown Preview Kit | :white_check_mark: | `markdownPreviewKit.plantuml.enabled` |
| Alerts (`NOTE`..`CAUTION`) | Markdown Preview Kit | :white_check_mark: | `markdownPreviewKit.github.alerts` |
| Task Lists (`- [ ]` / `- [x]`) | Markdown Preview Kit | :white_check_mark: | `markdownPreviewKit.github.taskLists` |
| Footnotes & Emoji | Markdown Preview Kit | :white_check_mark: | `markdownPreviewKit.github.footnotes` / `emoji` |
| Tables, Math, Mermaid | VS Code Built-in | :white_check_mark: | Native `markdown-language-features` |

```diff
- !include http://localhost:8080/plantuml/svg/...
+ ```plantuml (100% offline inside Shadow DOM)
```

[^1]: Alerts use `@mdit/plugin-alert` with `deep: true` and accessible `aria-hidden="true"` inline Octicon SVGs.
[^kit]: Footnotes support multi-line text and `inline code`, jumping cleanly between bottom definitions and the reference via backref links.
