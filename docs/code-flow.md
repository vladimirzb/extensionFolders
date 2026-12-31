# How Extension Folders works

## How it starts

1. **VS Code reads [`package.json`](../package.json#L11) first.** The [`onStartupFinished`](https://code.visualstudio.com/api/references/activation-events#onStartupFinished) event lets the extension update the status bar and finish a pending switch even if you never open the sidebar.
2. **VS Code loads `out/src/extension.js`.** The [`main` field](../package.json#L12) points to this compiled file. Edit [`src/extension.ts`](../src/extension.ts) to change how the extension starts.
3. **VS Code calls [`activate(context)`](../src/extension.ts#L24).** It [checks for a pending switch](../src/workspace/window.ts#L23), [loads the folder library](../src/folders/storage.ts#L18), registers commands and the sidebar, then calls [`refresh()`](../src/sidebar/view.ts#L226).

The **extension host** runs this code in the background. React draws the sidebar in a **webview**, a small browser inside VS Code. They exchange [messages](../src/sidebar/messages.ts) when you interact with the sidebar.

## Where to find the code

The two files at the top of `src/` are entry points. VS Code starts [`extension.ts`](../src/extension.ts). Running `ef` starts [`cli.ts`](../src/cli.ts).

| Directory | What it owns |
| --- | --- |
| [`src/cli/`](../src/cli) | [Arguments](../src/cli/args.ts), [workspace connections](../src/cli/connection.ts), the [VS Code listener](../src/cli/host.ts) and [command previews](../src/cli/plan.ts) |
| [`src/folders/`](../src/folders) | [Folders and presets](../src/folders/library.ts), [editing and backup commands](../src/folders/commands.ts), [saved layouts](../src/folders/storage.ts), [checkbox rules](../src/folders/selection.ts), [tags](../src/folders/tags.ts), [icons](../src/folders/icons.ts) and [Organize](../src/folders/organize.ts) |
| [`src/profiles/`](../src/profiles) | [Profile discovery, switching and sync](../src/profiles/registry.ts), [coordinating saves across windows](../src/profiles/state.ts), [previews](../src/profiles/preview.ts) and [settings](../src/profiles/settings.ts) |
| [`src/sidebar/`](../src/sidebar) | The [VS Code panel](../src/sidebar/view.ts), [folder and extension rows](../src/sidebar/rows.ts), [message types](../src/sidebar/messages.ts), [search and expansion](../src/sidebar/tree.ts) and [native pickers](../src/sidebar/pickers.ts) |
| [`src/workspace/`](../src/workspace) | [Installed extensions](../src/workspace/extensions.ts), [Apply and Undo](../src/workspace/switch.ts), and [reopening the project](../src/workspace/window.ts) |
| [`webview/`](../webview) | React components, styles and assets. Start with [`Sidebar.tsx`](../webview/Sidebar.tsx) for navigation and [`FolderTree.tsx`](../webview/FolderTree.tsx) for folder interactions. |

## Follow a click in the code

```mermaid
---
config:
  flowchart:
    wrappingWidth: 260
    rankSpacing: 14
    nodeSpacing: 24
    padding: 6
---
flowchart TD
    Manifest["package.json<br/>When to start and which file to load"] --> Start["extension.ts · activate()<br/>Load the profile and register commands"]
    Start --> Load["folders/storage.ts · snapshot()<br/>Combine the saved layout and available tools"]
    Load --> UI["sidebar/view.ts · refresh()<br/>Send rows to React in Sidebar.tsx"]
    UI -->|Click| Host["sidebar/view.ts<br/>Check the message and run the command"]
    Host -->|Profiles| Profile["profiles/registry.ts<br/>Switch the VS Code profile"]
    Profile --> Start
    Host -->|Organize| Match["folders/organize.ts<br/>Review suggestions from tags.ts"]
    Match -->|Approve| Save["folders/storage.ts · save()<br/>Save this profile’s layout"]
    Host -->|Apply| Switch["workspace/switch.ts · apply()<br/>Use selection.ts to decide what to pause"]
    Switch -->|Pause list changed and user confirmed| Reopen["workspace/window.ts<br/>Reopen the project with the new pause list"]
    Reopen --> Start
    Switch -->|Same pause list| Local["Save checks for this workspace and profile"]
    Save --> Load
    Local --> Load

    classDef startup fill:#3a285b,stroke:#bb9af7,color:#fff
    classDef sidebar fill:#173e68,stroke:#62b1ff,color:#fff
    classDef saved fill:#103e38,stroke:#43ba9c,color:#fff
    class Manifest,Start startup
    class UI,Host sidebar
    class Save,Local saved
```

- **Open the sidebar.** [`snapshot()`](../src/folders/storage.ts#L45) combines the [installed tools](../src/workspace/extensions.ts#L47) with the [saved layout](../src/folders/storage.ts#L39). If a profile switch leaves extensions paused, the sidebar offers **Finish profile switch** before loading the full list. The sidebar hides unavailable tools. Edits and backups keep their folder assignments.
- **Check a folder.** The sidebar and multi-select picker share [checkbox rules](../src/folders/selection.ts#L55). Checking **Python** includes its subfolders. Uncheck **Jupyter** to exclude it. Pending checks stay in the sidebar until you apply them. Each extension’s badge comes from the [current window inventory](../src/workspace/extensions.ts#L47).
- **Apply.** [`apply()`](../src/workspace/switch.ts#L29) saves stable folder IDs. `'all'` includes new folders automatically. An empty list pauses all managed extensions. [`extensionsToPause()`](../src/folders/selection.ts#L83) keeps shared tools and required dependencies available. When the pause list changes, [confirm the switch](../src/workspace/switch.ts#L59). [`reopen()`](../src/workspace/window.ts#L109) checks the launcher and closes the folder. The empty window starts the project with one [`--disable-extension` flag](https://code.visualstudio.com/updates/v1_26#_disabling-extensions-from-command-line) per paused tool.
- **Organize.** [Group review](../src/folders/organize.ts#L25) combines related folders. [Organize Uncategorized](../src/folders/organize.ts#L48) finds homes for loose extensions. Both [save the layout](../src/folders/storage.ts#L76) after approval. VS Code writes the extension’s whole profile state at once. Even changing a pin or sort order goes through [the same revision check](../src/profiles/state.ts) so an older window cannot overwrite a newer layout. See [how matching works](auto-folders.md).
- **Preview a profile.** [`preview.ts`](../src/profiles/preview.ts) reads another profile’s installed tools and last known layout. [`Profiles.tsx`](../webview/Profiles.tsx) displays the comparison. [`settings.ts`](../src/profiles/settings.ts) reads selected values, saves shortcut keys in extension state and opens VS Code Settings for edits.
- **Sync and back up.** The [cloud menu](../webview/Sync.tsx) calls [`runSyncAction()`](../src/profiles/registry.ts#L72). VS Code handles sync and history. The [backup commands](../src/folders/commands.ts#L208) read and write JSON for the active profile.

**Desktop compatibility.** [Profile discovery](../src/profiles/registry.ts) and comparisons depend on VS Code’s local `storage.json`, profile indexes, settings files and registered workbench commands. [Reopening a workspace](../src/workspace/window.ts) uses the current installation’s VS Code launcher. Paths and command IDs can change between versions. Test both flows before releasing.

## Follow a terminal command

1. Enabling the CLI starts [a listener](../src/cli/host.ts#L42) in each trusted local window and makes `ef` available to new terminals.
2. [`cli.ts`](../src/cli.ts) [parses the arguments](../src/cli/args.ts). [`connection.ts`](../src/cli/connection.ts) finds the closest open workspace and sends the arguments with its token. An explicit `--workspace` requires an exact match.
3. The host checks the arguments again. For folder and extension changes, [`plan.ts`](../src/cli/plan.ts) builds a preview from the current folders. With `--dry-run`, the command stops here.
4. [`extension.ts`](../src/extension.ts#L170) uses the same save, install and switch functions as the sidebar. Before a reopen closes the connection, `ef` reports that the switch is pending. Run `ef status` when the project returns.

For `search` and `info`, [`marketplace.ts`](../src/cli/marketplace.ts) runs in the VS Code extension host. It queries the Marketplace for listings and statistics, checks installed IDs locally and sends the results back to `ef`. For license details, `info` may also fetch the extension manifest from Microsoft’s content delivery network. The same requests run with `--json`. Fish completions use the local inventory.

For terminal output, the CLI loads [Ink](../terminal/index.mts) to render [Marketplace results](../terminal/Marketplace.tsx) and [workspace commands](../terminal/Output.tsx). The extension host, Fish completions, pipes and `--json` skip this bundle.

## Build and test

Use Node.js 24 for development. Run `npm ci`, then press **F5** to open a development window. Tests live in [`test/`](../test). Install Fish on Linux or macOS to exercise shell completions.

| Command | Result |
| --- | --- |
| `npm run compile` | Clear `out/`, compile TypeScript and [bundle the sidebar and terminal views](../build.mjs) |
| `npm run lint` | Check the extension, terminal, webview, tests and build scripts with [ESLint](../eslint.config.mjs) |
| `npm test` | Build and run the tests |
| `npm run package` | Build and create a `.vsix` in `dist/` |

To test switching, follow the [release checklist](releasing.md) in a regular VS Code window. Development windows keep their original extension flags when they reopen.
