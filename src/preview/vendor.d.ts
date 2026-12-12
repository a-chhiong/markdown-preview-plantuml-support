declare module '@internal/viz-global-nowasm' {
  export function instance(): Promise<unknown>;
  const Viz: { instance(): Promise<unknown> };
  export default Viz;
}

declare module '@plantuml/core/themes.js' {}
declare module '@plantuml/core/openiconic.js' {}
declare module '@plantuml/core/emoji.js' {}

declare module '@plantuml/core/plantuml.js' {
  export interface PlantUmlRenderOptions {
    dark?: boolean;
    maxSvgSize?: number;
  }

  export function render(
    lines: string[],
    targetId: string,
    options?: PlantUmlRenderOptions,
  ): void;

  export function renderToString(
    lines: string[],
    onSuccess: (svg: string) => void,
    onError: (message: string) => void,
    options?: PlantUmlRenderOptions,
  ): void;
}
