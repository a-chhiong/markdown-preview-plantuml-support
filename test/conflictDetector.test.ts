import { describe, expect, it, vi } from 'vitest';
import {
  ACTION_DONT_SHOW_AGAIN,
  ACTION_OPEN_EXTENSION,
  ConflictNotifier,
  findConflictingPlantUmlExtensions,
  type ExtensionLike,
} from '../src/plantuml/conflictDetector';

const SELF_ID = 'a-chhiong.markdown-preview-kit';

describe('conflictDetector', () => {
  it('detects enabled PlantUML markdownItPlugins extensions without false positives', () => {
    const extensions: ExtensionLike[] = [
      {
        id: SELF_ID,
        packageJSON: {
          displayName: 'Markdown Preview Kit',
          contributes: { 'markdown.markdownItPlugins': true },
        },
      },
      {
        id: 'jebbs.plantuml',
        packageJSON: {
          displayName: 'PlantUML',
          contributes: { 'markdown.markdownItPlugins': true },
        },
      },
      {
        id: 'hediet.vscode-drawio',
        packageJSON: {
          displayName: 'Draw.io Integration',
          contributes: { 'markdown.markdownItPlugins': true },
        },
      },
      {
        id: 'MermaidChart.vscode-mermaid-chart',
        packageJSON: {
          displayName: 'Mermaid',
          contributes: { 'markdown.markdownItPlugins': true },
        },
      },
      {
        id: 'custom.plantuml-no-markdown',
        packageJSON: {
          displayName: 'PlantUML Without Markdown',
          contributes: {},
        },
      },
    ];

    expect(findConflictingPlantUmlExtensions(extensions, SELF_ID)).toEqual([
      { id: 'jebbs.plantuml', displayName: 'PlantUML' },
    ]);
  });

  it('notifies once per session and opens the conflicting extension on request', async () => {
    const showWarningMessage = vi.fn().mockResolvedValue(ACTION_OPEN_EXTENSION);
    const openExtension = vi.fn().mockResolvedValue(undefined);
    const setSuppressedIds = vi.fn();

    const notifier = new ConflictNotifier({
      selfId: SELF_ID,
      isPlantUmlEnabled: () => true,
      getExtensions: () => [
        {
          id: 'jebbs.plantuml',
          packageJSON: {
            displayName: 'PlantUML',
            contributes: { 'markdown.markdownItPlugins': true },
          },
        },
      ],
      getSuppressedIds: () => [],
      setSuppressedIds,
      showWarningMessage,
      openExtension,
    });

    await notifier.checkAndNotify();
    await notifier.checkAndNotify();

    expect(showWarningMessage).toHaveBeenCalledTimes(1);
    expect(showWarningMessage.mock.calls[0]?.[0]).toContain('PlantUML (jebbs.plantuml)');
    expect(openExtension).toHaveBeenCalledWith('jebbs.plantuml');
    expect(setSuppressedIds).not.toHaveBeenCalled();
  });

  it('persists suppression on "Don\'t Show Again" and skips warning when PlantUML is disabled', async () => {
    let suppressed: string[] = [];
    let plantUmlEnabled = false;
    const showWarningMessage = vi.fn().mockResolvedValue(ACTION_DONT_SHOW_AGAIN);

    const notifier = new ConflictNotifier({
      selfId: SELF_ID,
      isPlantUmlEnabled: () => plantUmlEnabled,
      getExtensions: () => [
        {
          id: 'jebbs.plantuml',
          packageJSON: {
            displayName: 'PlantUML',
            contributes: { 'markdown.markdownItPlugins': true },
          },
        },
      ],
      getSuppressedIds: () => suppressed,
      setSuppressedIds: (ids) => {
        suppressed = [...ids];
      },
      showWarningMessage,
      openExtension: vi.fn(),
    });

    await notifier.checkAndNotify();
    expect(showWarningMessage).not.toHaveBeenCalled();

    plantUmlEnabled = true;
    await notifier.checkAndNotify();
    expect(showWarningMessage).toHaveBeenCalledTimes(1);
    expect(suppressed).toEqual(['jebbs.plantuml']);

    const nextSessionNotifier = new ConflictNotifier({
      selfId: SELF_ID,
      isPlantUmlEnabled: () => true,
      getExtensions: () => [
        {
          id: 'jebbs.plantuml',
          packageJSON: {
            displayName: 'PlantUML',
            contributes: { 'markdown.markdownItPlugins': true },
          },
        },
      ],
      getSuppressedIds: () => suppressed,
      setSuppressedIds: vi.fn(),
      showWarningMessage,
      openExtension: vi.fn(),
    });

    await nextSessionNotifier.checkAndNotify();
    expect(showWarningMessage).toHaveBeenCalledTimes(1);
  });
});
