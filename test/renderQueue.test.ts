// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  RenderQueue,
  resolveVirtualIncludePath,
  type IncludesPayload,
} from '../src/preview/renderQueue';

describe('renderQueue', () => {
  it('resolves virtual include paths relative to rootBase and nested from ids', () => {
    const payload: IncludesPayload = {
      rootBase: '/__ws__/docs/arch/',
      files: {
        '/__ws__/docs/shared/defs.puml': 'participant Shared',
        '/__ws__/docs/shared/sub/leaf.puml': 'participant Leaf',
      },
    };

    const first = resolveVirtualIncludePath('../shared/defs.puml', null, payload);
    expect(first).toEqual({
      id: '/__ws__/docs/shared/defs.puml',
      text: 'participant Shared',
    });

    const nested = resolveVirtualIncludePath('./sub/leaf.puml', first!.id, payload);
    expect(nested).toEqual({
      id: '/__ws__/docs/shared/sub/leaf.puml',
      text: 'participant Leaf',
    });

    expect(resolveVirtualIncludePath('../../outside.puml', null, payload)).toBeNull();
  });

  it('supports case-insensitive lookup only when enabled', () => {
    const base: IncludesPayload = {
      rootBase: '/__ws__/examples/',
      files: { '/__ws__/examples/shared.puml': 'actor U' },
    };
    expect(resolveVirtualIncludePath('./SHARED.PUML', null, base)).toBeNull();
    expect(
      resolveVirtualIncludePath('./SHARED.PUML', null, { ...base, caseInsensitive: true }),
    ).toEqual({ id: '/__ws__/examples/shared.puml', text: 'actor U' });
  });

  it('serializes renders and isolates globalThis.PLANTUML_FILE_LOADER per job', async () => {
    let activeCalls = 0;
    let maxConcurrency = 0;
    const seenTexts: string[] = [];

    const queue = new RenderQueue((lines, onSuccess) => {
      activeCalls += 1;
      maxConcurrency = Math.max(maxConcurrency, activeCalls);

      const loader = (globalThis as {
        PLANTUML_FILE_LOADER?: (
          p: string,
          from: string | null,
          ok: (id: string, text: string) => void,
          err: (msg: string) => void,
        ) => void;
      }).PLANTUML_FILE_LOADER;

      expect(loader).toBeTypeOf('function');
      loader!('./target.puml', null, (_id, text) => seenTexts.push(text), () => {});

      setTimeout(() => {
        activeCalls -= 1;
        onSuccess(`<svg>${lines.join('')}</svg>`);
      }, 10);
    });

    const el1 = document.createElement('div');
    const el2 = document.createElement('div');
    document.body.append(el1, el2);

    const done = Promise.all([
      new Promise<string>((resolve) => {
        queue.enqueue({
          el: el1,
          key: 'k1',
          lines: ['A'],
          options: {},
          includes: { rootBase: '/__ws__/', files: { '/__ws__/target.puml': 'FROM_JOB_1' } },
          shouldSkip: () => false,
          onComplete: (r) => resolve(r.ok ? r.svg : r.error),
        });
      }),
      new Promise<string>((resolve) => {
        queue.enqueue({
          el: el2,
          key: 'k2',
          lines: ['B'],
          options: {},
          includes: { rootBase: '/__ws__/', files: { '/__ws__/target.puml': 'FROM_JOB_2' } },
          shouldSkip: () => false,
          onComplete: (r) => resolve(r.ok ? r.svg : r.error),
        });
      }),
    ]);

    const results = await done;
    expect(maxConcurrency).toBe(1);
    expect(seenTexts).toEqual(['FROM_JOB_1', 'FROM_JOB_2']);
    expect(results).toEqual(['<svg>A</svg>', '<svg>B</svg>']);
    expect((globalThis as { PLANTUML_FILE_LOADER?: unknown }).PLANTUML_FILE_LOADER).toBeUndefined();
  });

  it('coalesces superseded edits on the same element and skips stale results', async () => {
    const renderedLines: string[] = [];
    let releaseFirst: (() => void) | undefined;

    const queue = new RenderQueue((lines, onSuccess) => {
      renderedLines.push(lines[0] ?? '');
      if (lines[0] === 'HOLD') {
        releaseFirst = () => onSuccess('<svg>stale</svg>');
      } else {
        onSuccess(`<svg>${lines[0]}</svg>`);
      }
    });

    const elA = document.createElement('div');
    const elB = document.createElement('div');
    document.body.append(elA, elB);

    let latestKeyB = 'b1';
    const outcomesB: string[] = [];

    queue.enqueue({
      el: elA,
      key: 'a1',
      lines: ['HOLD'],
      options: {},
      includes: { rootBase: '/__ws__/', files: {} },
      shouldSkip: () => false,
      onComplete: () => {},
    });

    queue.enqueue({
      el: elB,
      key: 'b1',
      lines: ['OLD_B'],
      options: {},
      includes: { rootBase: '/__ws__/', files: {} },
      shouldSkip: () => latestKeyB !== 'b1',
      onComplete: (r) => outcomesB.push(r.ok ? r.svg : r.error),
    });

    // Rapid edit supersedes queued job on elB before it starts.
    latestKeyB = 'b2';
    queue.enqueue({
      el: elB,
      key: 'b2',
      lines: ['NEW_B'],
      options: {},
      includes: { rootBase: '/__ws__/', files: {} },
      shouldSkip: () => latestKeyB !== 'b2',
      onComplete: (r) => outcomesB.push(r.ok ? r.svg : r.error),
    });

    expect(queue.pendingCount).toBe(1); // elB coalesced in queue while elA is active
    releaseFirst?.();

    await new Promise((r) => setTimeout(r, 20));
    expect(renderedLines).toEqual(['HOLD', 'NEW_B']);
    expect(outcomesB).toEqual(['<svg>NEW_B</svg>']);
  });
});
