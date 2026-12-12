import { LruCache } from './lruCache';
import {
  RenderQueue,
  type IncludesPayload,
  type PlantUmlRenderToStringFn,
} from './renderQueue';
import {
  mountErrorCard,
  mountSanitizedSvg,
  preserveStageHeight,
} from './svgSanitizer';
import {
  getThemeMode,
  resolveEffectiveRenderPlan,
  type PreviewConfigPayload,
  type ThemeMode,
} from './themeObserver';

interface ElementRenderState {
  renderedKey: string | null;
  latestKey: string | null;
  lastHeightPx: number | null;
}

const DEFAULT_WEBVIEW_CONFIG: PreviewConfigPayload = {
  maxSvgSize: 8192,
  defaultTheme: '',
  autoDarkMode: true,
};

const EMPTY_INCLUDES: IncludesPayload = {
  rootBase: '/__ws__/',
  files: {},
};

const utf8Decoder = new TextDecoder('utf-8');

export function decodeUtf8Base64(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return utf8Decoder.decode(bytes);
}

/**
 * Computes a fast deterministic dual-FNV-1a hash key for cache & morphdom identity checks.
 */
export function computeCacheKey(
  effectiveSource: string,
  includesJson: string,
  dark: boolean,
  maxSvgSize: number,
): string {
  const material = `${dark ? '1' : '0'}\u0000${maxSvgSize}\u0000${includesJson}\u0000${effectiveSource}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < material.length; i += 1) {
    const code = material.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}-${material.length.toString(16)}`;
}

function parseIncludesPayload(rawAttr: string | null): { rawJson: string; payload: IncludesPayload } {
  if (!rawAttr) {
    return { rawJson: '{}', payload: EMPTY_INCLUDES };
  }
  const rawJson = decodeUtf8Base64(rawAttr);
  const parsed = JSON.parse(rawJson) as Partial<IncludesPayload>;
  return {
    rawJson,
    payload: {
      rootBase: typeof parsed.rootBase === 'string' && parsed.rootBase ? parsed.rootBase : '/__ws__/',
      files: parsed.files && typeof parsed.files === 'object' ? parsed.files : {},
      caseInsensitive: parsed.caseInsensitive === true,
    },
  };
}

function parseConfigPayload(rawAttr: string | null): PreviewConfigPayload {
  if (!rawAttr) {
    return DEFAULT_WEBVIEW_CONFIG;
  }
  const rawJson = decodeUtf8Base64(rawAttr);
  const parsed = JSON.parse(rawJson) as Partial<PreviewConfigPayload>;
  return {
    maxSvgSize:
      typeof parsed.maxSvgSize === 'number' && Number.isFinite(parsed.maxSvgSize) && parsed.maxSvgSize >= 0
        ? Math.floor(parsed.maxSvgSize)
        : DEFAULT_WEBVIEW_CONFIG.maxSvgSize,
    defaultTheme: typeof parsed.defaultTheme === 'string' ? parsed.defaultTheme : '',
    autoDarkMode: typeof parsed.autoDarkMode === 'boolean' ? parsed.autoDarkMode : true,
  };
}

export interface Hydrator {
  hydrateAll(): void;
}

/**
 * Creates a morphdom-safe diagram hydrator backed by a WeakMap, LRU cache, and serialized RenderQueue.
 */
export function createHydrator(
  renderToString: PlantUmlRenderToStringFn,
  rootDoc: Document = document,
  cacheCapacity: number = 100,
): Hydrator {
  const states = new WeakMap<HTMLElement, ElementRenderState>();
  const cache = new LruCache<string, string>(cacheCapacity);
  const queue = new RenderQueue(renderToString);

  function getOrCreateState(el: HTMLElement): ElementRenderState {
    let state = states.get(el);
    if (!state) {
      state = { renderedKey: null, latestKey: null, lastHeightPx: null };
      states.set(el, state);
    }
    return state;
  }

  function hydrateElement(el: HTMLElement, themeMode: ThemeMode): void {
    const state = getOrCreateState(el);
    const encodedSource = el.getAttribute('data-source');
    if (encodedSource === null) {
      return;
    }

    let source: string;
    let includesParsed: { rawJson: string; payload: IncludesPayload };
    let config: PreviewConfigPayload;
    try {
      source = decodeUtf8Base64(encodedSource);
      includesParsed = parseIncludesPayload(el.getAttribute('data-includes'));
      config = parseConfigPayload(el.getAttribute('data-config'));
    } catch (err) {
      mountErrorCard(el, err instanceof Error ? err.message : String(err));
      return;
    }

    const plan = resolveEffectiveRenderPlan(source, themeMode, config);
    const targetKey = computeCacheKey(
      plan.lines.join('\n'),
      includesParsed.rawJson,
      plan.dark,
      plan.maxSvgSize,
    );
    if (state.renderedKey === targetKey) {
      return;
    }

    state.latestKey = targetKey;

    const cachedSvg = cache.get(targetKey);
    if (cachedSvg !== undefined) {
      try {
        const measured = mountSanitizedSvg(el, cachedSvg);
        state.renderedKey = targetKey;
        if (measured !== null) {
          state.lastHeightPx = measured;
        }
        return;
      } catch {
        // Fall through to re-render if cached markup somehow fails parsing.
      }
    }

    preserveStageHeight(el, state.lastHeightPx);

    queue.enqueue({
      el,
      key: targetKey,
      lines: plan.lines,
      options: { dark: plan.dark, maxSvgSize: plan.maxSvgSize },
      includes: includesParsed.payload,
      shouldSkip: () => !el.isConnected || state.latestKey !== targetKey,
      onComplete: (outcome) => {
        if (!el.isConnected || state.latestKey !== targetKey) {
          return;
        }
        if (!outcome.ok) {
          state.renderedKey = null;
          mountErrorCard(el, outcome.error);
          return;
        }
        try {
          const measured = mountSanitizedSvg(el, outcome.svg);
          cache.set(targetKey, outcome.svg);
          state.renderedKey = targetKey;
          if (measured !== null) {
            state.lastHeightPx = measured;
          }
        } catch (err) {
          state.renderedKey = null;
          mountErrorCard(el, err instanceof Error ? err.message : String(err));
        }
      },
    });
  }

  return {
    hydrateAll(): void {
      const themeMode = getThemeMode(rootDoc.body);
      const elements = rootDoc.querySelectorAll<HTMLElement>('.puml-preview');
      for (const el of elements) {
        hydrateElement(el, themeMode);
      }
    },
  };
}
