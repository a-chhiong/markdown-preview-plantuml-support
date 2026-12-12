const SVG_NS = 'http://www.w3.org/2000/svg';

const DISALLOWED_ELEMENTS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'foreignobject',
  'applet',
  'base',
  'form',
  'input',
  'textarea',
  'button',
  'select',
  'meta',
  'link',
  'audio',
  'video',
  'source',
  'track',
  'canvas',
  'portal',
  'frame',
  'frameset',
]);

const ANIMATION_ELEMENTS = new Set([
  'animate',
  'set',
  'animatetransform',
  'animatemotion',
]);

const URL_ATTRS = new Set(['href', 'xlink:href', 'src']);
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i;
const DANGEROUS_CSS_RE = /(@import\b|expression\s*\(|javascript:|vbscript:|-moz-binding|behavior\s*:)/i;
const CSS_EXTERNAL_URL_RE = /url\(\s*['"]?\s*(?!#)/i;

const SHADOW_STYLES = `
:host {
  display: block;
  margin: 1em 0;
  font-style: normal;
  color: var(--vscode-foreground, inherit);
}
.puml-stage {
  display: flex;
  justify-content: flex-start;
  align-items: flex-start;
  overflow-x: auto;
}
.puml-stage svg {
  display: block;
  max-width: 100%;
  height: auto;
}
.puml-error {
  margin: 0;
  padding: 0.75rem 1rem;
  border-radius: 4px;
  border: 1px solid var(--vscode-inputValidation-errorBorder, #be1100);
  background: var(--vscode-inputValidation-errorBackground, rgba(190, 17, 0, 0.12));
  color: var(--vscode-editorError-foreground, #f14c4c);
  font-family: var(--vscode-editor-font-family, ui-monospace, SFMono-Regular, monospace);
  font-size: 0.875rem;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  width: 100%;
  box-sizing: border-box;
}
`;

let sharedStyleSheet: CSSStyleSheet | null | undefined;

function getSharedStyleSheet(): CSSStyleSheet | null {
  if (sharedStyleSheet !== undefined) {
    return sharedStyleSheet;
  }
  try {
    if (
      typeof CSSStyleSheet === 'function' &&
      'replaceSync' in CSSStyleSheet.prototype
    ) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(SHADOW_STYLES);
      sharedStyleSheet = sheet;
      return sheet;
    }
  } catch {
    // Fallback to per-root <style> in environments without constructable stylesheets.
  }
  sharedStyleSheet = null;
  return null;
}

function isSafeUrl(rawValue: string, tagName: string): boolean {
  const value = rawValue.trim();
  if (value.length === 0) {
    return false;
  }
  if (value.startsWith('#')) {
    return true;
  }
  if (tagName === 'image' && SAFE_DATA_IMAGE_RE.test(value)) {
    return true;
  }
  try {
    const parsed = new URL(value, 'https://invalid.local');
    if (parsed.origin === 'https://invalid.local' && !/^https?:/i.test(value)) {
      return false;
    }
    return (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    );
  } catch {
    return false;
  }
}

function hasUnsafeCss(cssText: string): boolean {
  return DANGEROUS_CSS_RE.test(cssText) || CSS_EXTERNAL_URL_RE.test(cssText);
}

function sanitizeElementTree(root: Element): void {
  const stack: Element[] = [root];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) {
      continue;
    }

    const children = [...current.childNodes];
    for (const child of children) {
      if (child.nodeType === 8 || child.nodeType === 7) {
        // Strip comments and processing instructions such as <?plantuml-src ...?>.
        child.parentNode?.removeChild(child);
        continue;
      }
      if (child.nodeType !== 1) {
        continue;
      }

      const el = child as Element;
      const localName = (el.localName || el.tagName).toLowerCase();

      if (DISALLOWED_ELEMENTS.has(localName)) {
        el.parentNode?.removeChild(el);
        continue;
      }

      if (ANIMATION_ELEMENTS.has(localName)) {
        const attrName = (el.getAttribute('attributeName') ?? '').trim();
        if (
          attrName === '' ||
          /^(on|href|xlink:href|src|data|attributeName)/i.test(attrName)
        ) {
          el.parentNode?.removeChild(el);
          continue;
        }
      }

      if (localName === 'use') {
        const useHref = (
          el.getAttribute('href') ??
          el.getAttribute('xlink:href') ??
          ''
        ).trim();
        if (useHref !== '' && !useHref.startsWith('#')) {
          el.parentNode?.removeChild(el);
          continue;
        }
      }

      if (localName === 'style') {
        if (hasUnsafeCss(el.textContent ?? '')) {
          el.parentNode?.removeChild(el);
          continue;
        }
      }

      for (const attr of [...el.attributes]) {
        const attrName = attr.name.toLowerCase();
        if (attrName.startsWith('on')) {
          el.removeAttribute(attr.name);
          continue;
        }
        if (attrName === 'style' && hasUnsafeCss(attr.value)) {
          el.removeAttribute(attr.name);
          continue;
        }
        if (URL_ATTRS.has(attrName) && !isSafeUrl(attr.value, localName)) {
          el.removeAttribute(attr.name);
        }
      }

      stack.push(el);
    }
  }
}

/**
 * Parses and sanitizes an untrusted SVG string into a standalone SVG element
 * without using innerHTML or allowing active/unsafe nodes and URLs.
 */
export function parseAndSanitizeSvg(
  svgString: string,
  targetDoc: Document = document,
): SVGSVGElement {
  const ParserCtor = targetDoc.defaultView?.DOMParser ?? DOMParser;
  const parser = new ParserCtor();
  const parsed = parser.parseFromString(svgString, 'image/svg+xml');

  if (parsed.querySelector('parsererror')) {
    throw new Error('Invalid SVG markup (XML parse error)');
  }

  const root = parsed.documentElement;
  if (!root || root.localName.toLowerCase() !== 'svg' || root.namespaceURI !== SVG_NS) {
    throw new Error('Rendered output is not a valid <svg> document');
  }

  for (const attr of [...root.attributes]) {
    const attrName = attr.name.toLowerCase();
    if (attrName.startsWith('on')) {
      root.removeAttribute(attr.name);
    } else if (attrName === 'style' && hasUnsafeCss(attr.value)) {
      root.removeAttribute(attr.name);
    }
  }

  sanitizeElementTree(root);
  return targetDoc.importNode(root, true) as unknown as SVGSVGElement;
}

function ensureShadowStage(host: HTMLElement): HTMLDivElement {
  const doc = host.ownerDocument;
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });

  const sheet = getSharedStyleSheet();
  if (sheet && 'adoptedStyleSheets' in shadow) {
    if (!shadow.adoptedStyleSheets.includes(sheet)) {
      shadow.adoptedStyleSheets = [sheet];
    }
  } else if (!shadow.querySelector('style[data-puml-style="1"]')) {
    const styleEl = doc.createElement('style');
    styleEl.setAttribute('data-puml-style', '1');
    styleEl.textContent = SHADOW_STYLES;
    shadow.prepend(styleEl);
  }

  let stage = shadow.querySelector<HTMLDivElement>('div.puml-stage');
  if (!stage) {
    stage = doc.createElement('div');
    stage.className = 'puml-stage';
    shadow.appendChild(stage);
  }

  return stage;
}

/**
 * Preserves rendered stage height inside ShadowRoot across re-renders so morphdom
 * updates on the host element never collapse height or cause scroll-sync jumps.
 */
export function preserveStageHeight(host: HTMLElement, heightPx: number | null): void {
  if (heightPx === null || !Number.isFinite(heightPx) || heightPx <= 0) {
    return;
  }
  const stage = ensureShadowStage(host);
  stage.style.minHeight = `${Math.round(heightPx)}px`;
}

/**
 * Sanitizes and mounts an SVG inside the host element's open ShadowRoot.
 * Returns the measured stage height in pixels (if measurable).
 */
export function mountSanitizedSvg(host: HTMLElement, svgString: string): number | null {
  const doc = host.ownerDocument;
  const svgEl = parseAndSanitizeSvg(svgString, doc);
  const stage = ensureShadowStage(host);
  stage.style.minHeight = '';
  stage.replaceChildren(svgEl);

  const rect = stage.getBoundingClientRect();
  return rect.height > 0 ? rect.height : null;
}

/**
 * Mounts an accessible, textContent-escaped error card inside the element's ShadowRoot.
 */
export function mountErrorCard(host: HTMLElement, message: string): void {
  const doc = host.ownerDocument;
  const stage = ensureShadowStage(host);
  stage.style.minHeight = '';

  const pre = doc.createElement('pre');
  pre.className = 'puml-error';
  pre.setAttribute('role', 'alert');
  pre.textContent = `PlantUML render error:\n${message}`;
  stage.replaceChildren(pre);
}
