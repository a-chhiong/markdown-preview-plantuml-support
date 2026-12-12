import * as fs from 'node:fs';
import * as path from 'node:path';
import { JSDOM } from 'jsdom';
import MarkdownIt from 'markdown-it';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/config';
import { applyGithubMarkdownPlugin } from '../src/github/markdownPlugin';
import { applyPlantUmlPlugin } from '../src/plantuml/markdownPlugin';

describe('engineSmoke (real dist/preview.js + examples/showcase.md)', () => {
  it('renders every block in examples/showcase.md offline inside Shadow DOM under jsdom', async () => {
    const repoRoot = path.resolve(__dirname, '..');
    const previewBundlePath = path.join(repoRoot, 'dist', 'preview.js');
    expect(fs.existsSync(previewBundlePath)).toBe(true);
    const previewBundle = fs.readFileSync(previewBundlePath, 'utf8');

    const showcasePath = path.join(repoRoot, 'examples', 'showcase.md');
    const showcaseMd = fs.readFileSync(showcasePath, 'utf8');

    // 1. Run Extension Host markdown-it plugins on real examples/showcase.md
    const md = new MarkdownIt();
    applyPlantUmlPlugin(md, {
      getSettings: () => DEFAULT_CONFIG.plantuml,
      getAllowedRoot: () => repoRoot,
    });
    applyGithubMarkdownPlugin(md, {
      getSettings: () => DEFAULT_CONFIG.github,
    });

    const renderedHtml = md.render(showcaseMd, {
      currentDocument: {
        scheme: 'file',
        fsPath: showcasePath,
        toString: () => `file://${showcasePath}`,
      },
    });

    // 2. Mount resulting HTML into JSDOM with canvas/SVG text measurement polyfills and no network
    const dom = new JSDOM(`<!doctype html><html><body class="vscode-light">${renderedHtml}</body></html>`, {
      url: 'http://localhost/',
      runScripts: 'outside-only',
    });
    const { window } = dom;

    // Prove zero runtime network calls occur
    (window as unknown as Record<string, unknown>).fetch = () => {
      throw new Error('Unexpected fetch() call during offline smoke test');
    };

    const origCreateElement = window.document.createElement.bind(window.document);
    window.document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      const el = origCreateElement(tag, options);
      if (tag.toLowerCase() === 'canvas') {
        (el as unknown as { getContext: () => unknown }).getContext = () => ({
          font: '',
          measureText: (txt: string) => ({ width: String(txt).length * 7 }),
        });
      }
      return el;
    }) as typeof window.document.createElement;

    const origCreateElementNS = window.document.createElementNS.bind(window.document);
    window.document.createElementNS = ((ns: string | null, tag: string) => {
      const el = origCreateElementNS(ns, tag);
      const svgEl = el as unknown as { getBBox?: () => { x: number; y: number; width: number; height: number } };
      if (!svgEl.getBBox) {
        svgEl.getBBox = () => ({
          x: 0,
          y: 0,
          width: (el.textContent ?? '').length * 7,
          height: 14,
        });
      }
      return el;
    }) as typeof window.document.createElementNS;

    // jsdom's XMLSerializer emits duplicate `xmlns="http://www.w3.org/2000/svg"` attributes
    // when both namespaceURI and setAttribute('xmlns', ...) are set on <svg>.
    const origSerialize = window.XMLSerializer.prototype.serializeToString;
    window.XMLSerializer.prototype.serializeToString = function (node: Node): string {
      return origSerialize
        .call(this, node)
        .replace(/(<svg\b[^>]*?)\s+xmlns="http:\/\/www\.w3\.org\/2000\/svg"\s+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '$1 xmlns="http://www.w3.org/2000/svg"');
    };

    // 3. Execute the real built dist/preview.js IIFE inside jsdom
    window.eval(previewBundle);

    const blocks = [...window.document.querySelectorAll<HTMLElement>('.puml-preview')];
    expect(blocks.length).toBe(9);

    // Wait for serialized RenderQueue to finish hydrating all 9 blocks
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const mountedCount = blocks.filter((b) => b.shadowRoot?.querySelector('svg')).length;
      if (mountedCount === blocks.length) {
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    for (const [idx, block] of blocks.entries()) {
      const svg = block.shadowRoot?.querySelector('svg');
      expect(svg, `block #${idx + 1} did not mount <svg>`).not.toBeNull();
      expect(svg?.querySelector('foreignObject')).toBeNull();
      expect(svg?.querySelector('script')).toBeNull();
    }

    // Verify local !include & !includesub resolved actors from examples/shared.puml (not "cannot include")
    const includeSvgText = blocks[4]?.shadowRoot?.querySelector('svg')?.textContent ?? '';
    expect(includeSvgText).toContain('Extension Host');
    expect(includeSvgText).not.toContain('Syntax Error');

    const includeSubSvgText = blocks[5]?.shadowRoot?.querySelector('svg')?.textContent ?? '';
    expect(includeSubSvgText).toContain('Shared footer included');
    expect(includeSubSvgText).not.toContain('Syntax Error');

    // Verify Section 7 custom component skinparam palettes applied independently
    const comp7aHtml = blocks[6]?.shadowRoot?.querySelector('svg')?.outerHTML ?? '';
    const comp7bHtml = blocks[7]?.shadowRoot?.querySelector('svg')?.outerHTML ?? '';
    expect(comp7aHtml).toContain('#FFF8E7');
    expect(comp7aHtml).toContain('#FFE082');
    expect(comp7bHtml).toContain('#E8F5E9');
    expect(comp7bHtml).toContain('#A5D6A7');

    // Verify intentional syntax error block (#9) rendered PlantUML's syntax error SVG safely
    const errorSvgText = blocks[8]?.shadowRoot?.querySelector('svg')?.textContent ?? '';
    expect(errorSvgText).toContain('Syntax Error');

    // Verify GitHub Markdown extras & native GFM coexistence in examples/showcase.md
    for (const kind of ['note', 'tip', 'important', 'warning', 'caution']) {
      const alertEl = window.document.querySelector(`.markdown-alert-${kind}`);
      expect(alertEl, `missing .markdown-alert-${kind}`).not.toBeNull();
      expect(alertEl?.querySelector('svg.markdown-alert-icon[aria-hidden="true"]')).not.toBeNull();
    }
    expect(window.document.querySelector('blockquote')).not.toBeNull();
    expect(window.document.querySelectorAll('input.task-list-item-checkbox')).toHaveLength(5);
    expect(window.document.querySelectorAll('.footnote-ref').length).toBeGreaterThanOrEqual(2);
    expect(window.document.querySelectorAll('section.footnotes .footnote-item').length).toBeGreaterThanOrEqual(2);
    expect(window.document.querySelector('table')).not.toBeNull();
    expect(window.document.querySelector('s')).not.toBeNull();
    expect(window.document.querySelector('code.language-diff')).not.toBeNull();
    expect(window.document.body.textContent ?? '').toContain('🚀');
    expect(window.document.body.textContent ?? '').toContain('✅');

    dom.window.close();
  }, 30_000);
});
