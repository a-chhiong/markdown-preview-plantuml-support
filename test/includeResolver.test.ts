import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  isCaseInsensitivePlatform,
  isPathInsideRoot,
  resolveLocalIncludes,
} from '../src/plantuml/includeResolver';

describe('includeResolver', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempRoot(prefix = 'puml-inc-'): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  it('resolves nested !include, !includesub, !include_once, and local !theme from', () => {
    const root = makeTempRoot();
    const docsDir = path.join(root, 'docs');
    const sharedDir = path.join(root, 'shared');
    const themesDir = path.join(docsDir, 'themes');
    fs.mkdirSync(docsDir, { recursive: true });
    fs.mkdirSync(sharedDir, { recursive: true });
    fs.mkdirSync(themesDir, { recursive: true });

    fs.writeFileSync(path.join(sharedDir, 'leaf.puml'), 'participant Leaf', 'utf8');
    fs.writeFileSync(
      path.join(docsDir, 'common.puml'),
      '!include ../shared/leaf.puml\n!startsub PART\nparticipant Part\n!endsub\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(themesDir, 'puml-theme-custom.puml'),
      'skinparam backgroundColor #112233\n',
      'utf8',
    );

    const source = [
      '@startuml',
      '!theme custom from themes',
      '!includesub ./common.puml!PART',
      '!include_once ./common.puml',
      'Alice -> Leaf',
      '@enduml',
    ].join('\n');

    const res = resolveLocalIncludes(source, path.join(docsDir, 'arch.md'), root);
    expect(res.payload.rootBase).toBe('/__ws__/docs/');
    expect(Object.keys(res.payload.files).sort()).toEqual([
      '/__ws__/docs/common.puml',
      '/__ws__/docs/themes/puml-theme-custom.puml',
      '/__ws__/shared/leaf.puml',
    ]);
    expect(res.watchedPaths).toHaveLength(3);
  });

  it('ignores comments, remote URLs, and stdlib includes', () => {
    const root = makeTempRoot();
    fs.writeFileSync(path.join(root, 'should_not_read.puml'), 'participant Ghost', 'utf8');

    const source = [
      "@startuml",
      "' !include ./should_not_read.puml",
      "/'",
      "!include ./should_not_read.puml",
      "'/",
      "!include https://example.com/remote.puml",
      "!include <C4/C4_Context>",
      "Alice -> Bob",
      "@enduml",
    ].join('\n');

    const res = resolveLocalIncludes(source, path.join(root, 'doc.md'), root);
    expect(res.payload.files).toEqual({});
    expect(res.watchedPaths).toEqual([]);
  });

  it('handles include cycles cleanly without infinite recursion', () => {
    const root = makeTempRoot();
    fs.writeFileSync(path.join(root, 'a.puml'), '!include ./b.puml\nparticipant A', 'utf8');
    fs.writeFileSync(path.join(root, 'b.puml'), '!include ./a.puml\nparticipant B', 'utf8');

    const res = resolveLocalIncludes('!include ./a.puml', path.join(root, 'doc.md'), root);
    expect(Object.keys(res.payload.files).sort()).toEqual([
      '/__ws__/a.puml',
      '/__ws__/b.puml',
    ]);
  });

  it('enforces maxDepth and maxTotalBytes bounds', () => {
    const root = makeTempRoot();
    fs.writeFileSync(path.join(root, 'level1.puml'), '!include ./level2.puml\nparticipant L1', 'utf8');
    fs.writeFileSync(path.join(root, 'level2.puml'), '!include ./level3.puml\nparticipant L2', 'utf8');
    fs.writeFileSync(path.join(root, 'level3.puml'), 'participant L3', 'utf8');

    const depthRes = resolveLocalIncludes(
      '!include ./level1.puml',
      path.join(root, 'doc.md'),
      root,
      { maxDepth: 2 },
    );
    expect(Object.keys(depthRes.payload.files).sort()).toEqual([
      '/__ws__/level1.puml',
      '/__ws__/level2.puml',
    ]);

    const bigText = `participant Big\n' ${'x'.repeat(2000)}`;
    fs.writeFileSync(path.join(root, 'big.puml'), bigText, 'utf8');
    const byteRes = resolveLocalIncludes(
      '!include ./level3.puml\n!include ./big.puml',
      path.join(root, 'doc.md'),
      root,
      { maxTotalBytes: 1024 },
    );
    expect(Object.keys(byteRes.payload.files)).toEqual(['/__ws__/level3.puml']);
  });

  it('rejects parent directory traversal and sibling-prefix escapes', () => {
    const parent = makeTempRoot('puml-parent-');
    const workspace = path.join(parent, 'repo');
    const siblingEvil = path.join(parent, 'repo-evil');
    fs.mkdirSync(workspace, { recursive: true });
    fs.mkdirSync(siblingEvil, { recursive: true });

    fs.writeFileSync(path.join(parent, 'secret.puml'), 'participant Secret', 'utf8');
    fs.writeFileSync(path.join(siblingEvil, 'evil.puml'), 'participant Evil', 'utf8');
    fs.writeFileSync(path.join(workspace, 'ok.puml'), 'participant Ok', 'utf8');

    const source = [
      '!include ../secret.puml',
      '!include ../repo-evil/evil.puml',
      '!include ./ok.puml',
    ].join('\n');

    const res = resolveLocalIncludes(source, path.join(workspace, 'doc.md'), workspace);
    expect(Object.keys(res.payload.files)).toEqual(['/__ws__/ok.puml']);
    expect(isPathInsideRoot(workspace, siblingEvil)).toBe(false);
  });

  it('rejects symlink/junction escapes pointing outside allowedRoot', () => {
    const parent = makeTempRoot('puml-sym-');
    const workspace = path.join(parent, 'ws');
    const outsideDir = path.join(parent, 'outside');
    fs.mkdirSync(workspace, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(path.join(outsideDir, 'leak.puml'), 'participant Leak', 'utf8');

    const linkPath = path.join(workspace, 'escaped');
    fs.symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

    const res = resolveLocalIncludes(
      '!include ./escaped/leak.puml',
      path.join(workspace, 'doc.md'),
      workspace,
    );
    expect(res.payload.files).toEqual({});
    expect(res.watchedPaths).toEqual([]);
  });

  it('enables caseInsensitive flag on Windows and macOS hosts', () => {
    expect(isCaseInsensitivePlatform('win32')).toBe(true);
    expect(isCaseInsensitivePlatform('darwin')).toBe(true);
    expect(isCaseInsensitivePlatform('linux')).toBe(false);

    const root = makeTempRoot('puml-case-');
    fs.writeFileSync(path.join(root, 'shared.puml'), 'participant Shared', 'utf8');
    const res = resolveLocalIncludes('!include ./shared.puml', path.join(root, 'doc.md'), root);
    expect(res.payload.caseInsensitive).toBe(isCaseInsensitivePlatform() ? true : undefined);
  });
});
