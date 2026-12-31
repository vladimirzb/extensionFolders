import type { SidebarMessage } from '../src/sidebar/messages';
import type { SavedTree } from '../src/sidebar/tree';

type Drafts = Record<string, SavedTree>;
declare function acquireVsCodeApi(): {
  getState(): { drafts?: Drafts } | undefined;
  setState(state: { drafts: Drafts }): void;
  postMessage(message: SidebarMessage): void;
};
export const vscode = acquireVsCodeApi();
