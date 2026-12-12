declare module 'markdown-it-emoji' {
  import type { MarkdownIt } from 'markdown-it';

  export interface MarkdownItEmojiOptions {
    defs?: Record<string, string>;
    shortcuts?: Record<string, string | string[]>;
    enabled?: string[];
  }

  export type EmojiPlugin = (md: MarkdownIt, options?: MarkdownItEmojiOptions) => void;

  export const full: EmojiPlugin;
  export const light: EmojiPlugin;
  export const bare: EmojiPlugin;
}
