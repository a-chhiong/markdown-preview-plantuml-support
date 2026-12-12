// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  mountErrorCard,
  mountSanitizedSvg,
  parseAndSanitizeSvg,
  preserveStageHeight,
} from '../src/preview/svgSanitizer';

describe('svgSanitizer', () => {
  it('preserves valid SVG geometry, safe links, internal <use>, and raster data images', () => {
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50">
        <defs><rect id="box" width="10" height="10"/></defs>
        <!-- comment stripped -->
        <g>
          <a href="https://plantuml.com"><text x="10" y="20">Docs</text></a>
          <use href="#box"/>
          <image href="data:image/png;base64,iVBORw0KGgo="/>
        </g>
        <?plantuml-src abc123?>
      </svg>
    `;

    const el = parseAndSanitizeSvg(svg, document);
    expect(el.tagName.toLowerCase()).toBe('svg');
    expect(el.querySelector('a')?.getAttribute('href')).toBe('https://plantuml.com');
    expect(el.querySelector('use')?.getAttribute('href')).toBe('#box');
    expect(el.querySelector('image')?.getAttribute('href')).toBe('data:image/png;base64,iVBORw0KGgo=');
  });

  it('strips active elements, event handlers, unsafe URL schemes, external <use>, and malicious animations', () => {
    const malicious = `
      <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="alert(1)">
        <script>alert(1)</script>
        <iframe src="https://evil.test"></iframe>
        <foreignObject width="10" height="10"><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)"/></body></foreignObject>
        <g onclick="alert(2)">
          <a id="badLink" href="javascript:alert(3)"><text>Click</text></a>
          <a id="badData" xlink:href="data:text/html,&lt;script&gt;alert(4)&lt;/script&gt;"><text>Data</text></a>
          <use id="extUse" href="https://evil.test/sprite.svg#icon"/>
          <animate id="badAnim" attributeName="href" to="javascript:alert(5)"/>
          <set id="badSet" attributeName="onbegin" to="alert(6)"/>
          <style>@import url("https://evil.test/x.css");</style>
          <rect id="badStyle" style="background: url(https://evil.test/track.png)" width="5" height="5"/>
        </g>
      </svg>
    `;

    const el = parseAndSanitizeSvg(malicious, document);
    expect(el.getAttribute('onload')).toBeNull();
    expect(el.querySelector('script')).toBeNull();
    expect(el.querySelector('iframe')).toBeNull();
    expect(el.querySelector('foreignObject')).toBeNull();
    expect(el.querySelector('g')?.getAttribute('onclick')).toBeNull();
    expect(el.querySelector('#badLink')?.getAttribute('href')).toBeNull();
    expect(el.querySelector('#badData')?.getAttribute('xlink:href')).toBeNull();
    expect(el.querySelector('#extUse')).toBeNull();
    expect(el.querySelector('#badAnim')).toBeNull();
    expect(el.querySelector('#badSet')).toBeNull();
    expect(el.querySelector('style')).toBeNull();
    expect(el.querySelector('#badStyle')?.getAttribute('style')).toBeNull();
  });

  it('rejects malformed XML and non-SVG roots', () => {
    expect(() => parseAndSanitizeSvg('<svg><unclosed></svg>', document)).toThrow();
    expect(() => parseAndSanitizeSvg('<div xmlns="http://www.w3.org/1999/xhtml">hi</div>', document)).toThrow();
  });

  it('mounts SVGs and textContent error cards inside ShadowRoot without wiping light DOM', () => {
    const host = document.createElement('div');
    host.textContent = 'Rendering PlantUML…';
    document.body.appendChild(host);

    preserveStageHeight(host, 180);
    expect(host.shadowRoot?.querySelector<HTMLElement>('.puml-stage')?.style.minHeight).toBe('180px');

    mountSanitizedSvg(host, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
    expect(host.textContent).toBe('Rendering PlantUML…'); // untouched for morphdom stability
    expect(host.shadowRoot?.querySelector('.puml-stage svg')).not.toBeNull();
    expect(host.shadowRoot?.querySelector<HTMLElement>('.puml-stage')?.style.minHeight).toBe('');

    mountErrorCard(host, '<script>xss</script>');
    const errEl = host.shadowRoot?.querySelector('.puml-error');
    expect(errEl?.textContent).toContain('<script>xss</script>');
    expect(errEl?.querySelector('script')).toBeNull();
  });
});
