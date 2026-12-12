import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import MarkdownIt from 'markdown-it';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, normalizeMarkdownPreviewKitConfig } from '../src/config';
import { applyPlantUmlPlugin } from '../src/plantuml/markdownPlugin';

function decodeBase64(b64: string): string {
  return Buffer.from(b64, 'base64').toString('utf8');
}

describe('markdownPlugin', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'puml-md-test-'));
    tempDirs.push(dir);
    return dir;
  }

  it('renders plantuml and puml fences (case-insensitive) with scroll-sync and UTF-8 payloads', () => {
    const md = new MarkdownIt();
    applyPlantUmlPlugin(md, {
      getSettings: () => DEFAULT_CONFIG.plantuml,
    });

    const src = [
      '```PLANTUML',
      '@startuml',
      'Alice -> Bob : 你好 🚀 <tag> & "quote"',
      '@enduml',
      '```',
      '',
      '```puml',
      'Bob -> Alice : Reply',
      '```',
      '',
      '```typescript',
      'const x = 1;',
      '```',
    ].join('\n');

    const html = md.render(src);

    const matches = [...html.matchAll(/<div class="puml-preview code-line"[^>]*>/g)];
    expect(matches).toHaveLength(2);
    expect(html).toContain('data-line="0"');
    expect(html).toContain('data-line="6"');
    expect(html).toContain('<code class="language-typescript">');

    const sourceMatch = /data-source="([^"]+)"/.exec(html);
    expect(sourceMatch).not.toBeNull();
    expect(decodeBase64(sourceMatch![1]!)).toBe(
      '@startuml\nAlice -> Bob : 你好 🚀 <tag> & "quote"\n@enduml\n',
    );
  });

  it('respects custom fenceLanguages config', () => {
    const md = new MarkdownIt();
    applyPlantUmlPlugin(md, {
      getSettings: () =>
        normalizeMarkdownPreviewKitConfig({
          plantuml: { fenceLanguages: ['uml-diagram'] },
        }).plantuml,
    });

    const html = md.render('```uml-diagram\nA -> B\n```\n\n```plantuml\nC -> D\n```');
    expect((html.match(/class="puml-preview code-line"/g) ?? []).length).toBe(1);
    expect(html).toContain('<code class="language-plantuml">');
  });

  it('resolves local includes for file:// documents and aggregates watched paths across blocks', () => {
    const dir = makeTempDir();
    fs.writeFileSync(path.join(dir, 'a.puml'), 'participant A', 'utf8');
    fs.writeFileSync(path.join(dir, 'b.puml'), 'participant B', 'utf8');
    const docPath = path.join(dir, 'doc.md');

    const onDocumentIncludes = vi.fn();
    const md = new MarkdownIt();
    applyPlantUmlPlugin(md, {
      getSettings: () => DEFAULT_CONFIG.plantuml,
      getAllowedRoot: () => dir,
      onDocumentIncludes,
    });

    const docUri = {
      scheme: 'file',
      fsPath: docPath,
      toString: () => `file://${docPath}`,
    };

    const html = md.render(
      '```plantuml\n!include ./a.puml\n```\n\n```puml\n!include ./b.puml\n```',
      { currentDocument: docUri },
    );

    const incAttrs = [...html.matchAll(/data-includes="([^"]+)"/g)].map((m) =>
      JSON.parse(decodeBase64(m[1]!)),
    );
    expect(incAttrs).toHaveLength(2);
    expect(Object.keys(incAttrs[0].files)).toEqual(['/__ws__/a.puml']);
    expect(Object.keys(incAttrs[1].files)).toEqual(['/__ws__/b.puml']);

    expect(onDocumentIncludes).toHaveBeenCalledTimes(1);
    const watched = onDocumentIncludes.mock.calls[0]?.[1] as string[];
    expect(watched).toHaveLength(2);

    // Removing PlantUML blocks clears watchers on next render.
    md.render('# Plain heading', { currentDocument: docUri });
    expect(onDocumentIncludes).toHaveBeenLastCalledWith(`file://${docPath}`, []);
  });

  it('disables local includes safely for non-file document schemes', () => {
    const md = new MarkdownIt();
    const onDocumentIncludes = vi.fn();
    applyPlantUmlPlugin(md, {
      getSettings: () => DEFAULT_CONFIG.plantuml,
      onDocumentIncludes,
    });

    const html = md.render('```plantuml\n!include ./secret.puml\nA -> B\n```', {
      currentDocument: {
        scheme: 'untitled',
        fsPath: '',
        toString: () => 'untitled:Untitled-1',
      },
    });

    const incAttr = /data-includes="([^"]+)"/.exec(html);
    expect(incAttr).not.toBeNull();
    const parsed = JSON.parse(decodeBase64(incAttr![1]!));
    expect(parsed.files).toEqual({});
    expect(onDocumentIncludes).not.toHaveBeenCalled();
  });

  it('toggles plantuml.enabled at render time even when markdown-it tokens are cached', () => {
    let enabled = true;
    const md = new MarkdownIt();
    applyPlantUmlPlugin(md, {
      getSettings: () => ({
        ...DEFAULT_CONFIG.plantuml,
        enabled,
      }),
    });

    const src = '```plantuml\nAlice -> Bob : Hi\n```';
    const tokens = md.parse(src, {});

    const enabledHtml = md.renderer.render(tokens, md.options, {});
    expect(enabledHtml).toContain('class="puml-preview');

    enabled = false;
    const disabledHtml = md.renderer.render(tokens, md.options, {});
    expect(disabledHtml).not.toContain('puml-preview');
    expect(disabledHtml).toContain('<code class="language-plantuml">');
  });
});
