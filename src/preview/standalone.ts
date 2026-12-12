import type { Hydrator } from './hydrator';

interface VsCodeWebviewApi {
  postMessage(message: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeWebviewApi;

interface StandaloneBlockMessage {
  sourceBase64: string;
  includesBase64: string;
  configBase64: string;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object');
}

function isBlockMessage(value: unknown): value is StandaloneBlockMessage {
  return (
    isRecord(value) &&
    typeof value.sourceBase64 === 'string' &&
    typeof value.includesBase64 === 'string' &&
    typeof value.configBase64 === 'string'
  );
}

/**
 * Serializes all currently rendered PlantUML `<svg>` elements inside Shadow DOM roots.
 */
export function collectRenderedSvgs(root: ParentNode): string[] {
  const ownerDoc = root.ownerDocument ?? (root as Document);
  const SerializerCtor = ownerDoc.defaultView?.XMLSerializer ?? XMLSerializer;
  const serializer = new SerializerCtor();
  const svgs: string[] = [];
  const cards = root.querySelectorAll<HTMLElement>('.puml-preview');
  for (const card of cards) {
    const svg = card.shadowRoot?.querySelector('.puml-stage svg');
    if (svg) {
      svgs.push(serializer.serializeToString(svg));
    }
  }
  return svgs;
}

/**
 * Synchronizes `.puml-preview` card elements in-place without destroying existing Shadow DOM
 * hosts when block count stays constant, preserving WeakMap stage heights and LRU hits.
 */
export function syncDiagramCards(
  root: HTMLElement,
  blocks: readonly StandaloneBlockMessage[],
  doc: Document = document,
): void {
  const existing = [...root.querySelectorAll<HTMLElement>('.puml-preview')];

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    let card = existing[i];
    if (!card) {
      card = doc.createElement('div');
      card.className = 'puml-preview mpk-diagram-card';
      card.setAttribute('dir', 'auto');
      card.textContent = 'Rendering PlantUML…';
      root.appendChild(card);
    }
    card.setAttribute('data-source', block.sourceBase64);
    card.setAttribute('data-includes', block.includesBase64);
    card.setAttribute('data-config', block.configBase64);
  }

  for (let i = blocks.length; i < existing.length; i += 1) {
    existing[i]?.remove();
  }
}

/**
 * Initializes standalone PlantUML preview controls, live host messaging, and SVG export
 * when running inside the dedicated standalone WebviewPanel (`data-mpk-mode="standalone"`).
 */
export function initStandalonePreview(hydrator: Hydrator, rootDoc: Document = document): void {
  if (rootDoc.documentElement.dataset.mpkMode !== 'standalone') {
    return;
  }

  const vscodeApi =
    typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : undefined;

  const rootEl = rootDoc.getElementById('mpk-standalone-root');
  const titleEl = rootDoc.getElementById('mpk-doc-title');
  const zoomInBtn = rootDoc.getElementById('mpk-zoom-in');
  const zoomOutBtn = rootDoc.getElementById('mpk-zoom-out');
  const zoomResetBtn = rootDoc.getElementById('mpk-zoom-reset');
  const exportBtn = rootDoc.getElementById('mpk-export-svg');

  let zoom = 1;

  function applyZoom(nextZoom: number): void {
    zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(nextZoom * 100) / 100));
    if (rootEl) {
      rootEl.style.setProperty('zoom', String(zoom));
    }
    if (zoomResetBtn) {
      zoomResetBtn.textContent = `${Math.round(zoom * 100)}%`;
    }
  }

  zoomOutBtn?.addEventListener('click', () => applyZoom(zoom - ZOOM_STEP));
  zoomInBtn?.addEventListener('click', () => applyZoom(zoom + ZOOM_STEP));
  zoomResetBtn?.addEventListener('click', () => applyZoom(1));

  function sendExportResult(): void {
    if (!rootEl || !vscodeApi) {
      return;
    }
    const svgs = collectRenderedSvgs(rootEl);
    vscodeApi.postMessage({ type: 'exportSvgResult', svgs });
  }

  exportBtn?.addEventListener('click', sendExportResult);

  rootDoc.defaultView?.addEventListener('message', (event: MessageEvent) => {
    if (!event.isTrusted || !isRecord(event.data)) {
      return;
    }

    if (event.data.type === 'requestExportSvg') {
      sendExportResult();
      return;
    }

    if (event.data.type === 'updateDiagram' && rootEl) {
      if (titleEl && typeof event.data.fileName === 'string') {
        titleEl.textContent = event.data.fileName;
      }
      const rawBlocks = event.data.blocks;
      if (!Array.isArray(rawBlocks)) {
        return;
      }
      const validBlocks = rawBlocks.filter(isBlockMessage);
      syncDiagramCards(rootEl, validBlocks, rootDoc);
      hydrator.hydrateAll();
    }
  });
}
