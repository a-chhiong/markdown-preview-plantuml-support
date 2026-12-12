// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  getThemeMode,
  observeThemeChanges,
  resolveEffectiveRenderPlan,
} from '../src/preview/themeObserver';

describe('themeObserver', () => {
  it('classifies vscode-light, vscode-dark, vscode-high-contrast, and vscode-high-contrast-light', () => {
    const body = document.createElement('body');

    body.className = 'vscode-light';
    expect(getThemeMode(body)).toBe('light');

    body.className = 'vscode-dark';
    expect(getThemeMode(body)).toBe('dark');

    body.className = 'vscode-high-contrast';
    expect(getThemeMode(body)).toBe('dark');

    body.className = 'vscode-high-contrast vscode-high-contrast-light';
    expect(getThemeMode(body)).toBe('light');
  });

  it('notifies observer only when effective light/dark mode flips', async () => {
    const body = document.createElement('body');
    body.className = 'vscode-light';
    const onFlip = vi.fn();
    const stop = observeThemeChanges(onFlip, body);

    body.className = 'vscode-light extra-class';
    await new Promise((r) => setTimeout(r, 10));
    expect(onFlip).not.toHaveBeenCalled();

    body.className = 'vscode-dark';
    await new Promise((r) => setTimeout(r, 10));
    expect(onFlip).toHaveBeenCalledTimes(1);
    expect(onFlip).toHaveBeenLastCalledWith('dark');

    body.className = 'vscode-high-contrast vscode-high-contrast-light';
    await new Promise((r) => setTimeout(r, 10));
    expect(onFlip).toHaveBeenCalledTimes(2);
    expect(onFlip).toHaveBeenLastCalledWith('light');

    stop();
  });

  it('enforces explicit !theme > defaultTheme > autoDarkMode precedence', () => {
    const baseCfg = { maxSvgSize: 8192, defaultTheme: '', autoDarkMode: true };

    // 1. Auto dark mode when no !theme or defaultTheme
    const p1 = resolveEffectiveRenderPlan('@startuml\nA -> B\n@enduml', 'dark', baseCfg);
    expect(p1.dark).toBe(true);
    expect(p1.lines).toEqual(['@startuml', 'A -> B', '@enduml']);

    // 2. defaultTheme overrides autoDarkMode
    const p2 = resolveEffectiveRenderPlan('@startuml\nA -> B\n@enduml', 'dark', {
      ...baseCfg,
      defaultTheme: 'cerulean-outline',
    });
    expect(p2.dark).toBe(false);
    expect(p2.lines).toEqual(['@startuml', '!theme cerulean-outline', 'A -> B', '@enduml']);

    // 2b. defaultTheme works when @startuml is omitted
    const p2b = resolveEffectiveRenderPlan('A -> B', 'dark', {
      ...baseCfg,
      defaultTheme: 'cerulean-outline',
    });
    expect(p2b.lines).toEqual(['!theme cerulean-outline', 'A -> B']);

    // 3. Explicit diagram !theme overrides defaultTheme and autoDarkMode
    const p3 = resolveEffectiveRenderPlan('@startuml\n!theme sketchy\nA -> B\n@enduml', 'dark', {
      ...baseCfg,
      defaultTheme: 'cerulean-outline',
    });
    expect(p3.dark).toBe(false);
    expect(p3.lines).toEqual(['@startuml', '!theme sketchy', 'A -> B', '@enduml']);

    // 4. Commented '!theme' does not count as explicit theme
    const p4 = resolveEffectiveRenderPlan("@startuml\n' !theme sketchy\nA -> B\n@enduml", 'dark', baseCfg);
    expect(p4.dark).toBe(true);
  });

  it('disables autoDarkMode when explicit skinparam or <style> palettes are present', () => {
    const baseCfg = { maxSvgSize: 8192, defaultTheme: '', autoDarkMode: true };

    // Explicit non-transparent backgroundColor keeps dark: false in dark mode
    expect(
      resolveEffectiveRenderPlan(
        '@startuml\nskinparam backgroundColor #FFF8E7\n[Alpha] --> [Beta]\n@enduml',
        'dark',
        baseCfg,
      ).dark,
    ).toBe(false);

    // Block skinparam color settings keep dark: false
    expect(
      resolveEffectiveRenderPlan(
        '@startuml\nskinparam component {\n  BackgroundColor #FFE082\n  BorderColor #E65100\n}\n[Alpha] --> [Beta]\n@enduml',
        'dark',
        baseCfg,
      ).dark,
    ).toBe(false);

    // Inline brace skinparam and <style> color blocks keep dark: false
    expect(
      resolveEffectiveRenderPlan(
        '@startuml\nskinparam node { BackgroundColor #EEE }\n[Alpha] --> [Beta]\n@enduml',
        'dark',
        baseCfg,
      ).dark,
    ).toBe(false);
    expect(
      resolveEffectiveRenderPlan(
        '@startuml\n<style>\ndocument {\n  BackGroundColor #FFF8E7\n}\n</style>\nAlice -> Bob\n@enduml',
        'dark',
        baseCfg,
      ).dark,
    ).toBe(false);

    // Non-color skinparams, transparent backgroundColor, and identifier names allow dark: true
    expect(
      resolveEffectiveRenderPlan(
        '@startuml\nskinparam backgroundColor transparent\nskinparam handwritten true\nclass ColorManager {\n  +backgroundColor: string\n}\n@enduml',
        'dark',
        baseCfg,
      ).dark,
    ).toBe(true);

    // Typography-only <style> and commented skinparam allow dark: true
    expect(
      resolveEffectiveRenderPlan(
        "@startuml\n' skinparam backgroundColor #FFF8E7\n<style>\ntitle {\n  FontSize 18\n}\n</style>\nAlice -> Bob\n@enduml",
        'dark',
        baseCfg,
      ).dark,
    ).toBe(true);
  });
});
