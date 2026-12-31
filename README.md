<h1 align="center">
  <img src="media/header.png" alt="Extension Folders · Switch extension sets in VS Code" width="100%">
</h1>

<p align="center">
  By <a href="https://github.com/vladimirzb">Vladimir Zantleifer Barreda</a> &nbsp;·&nbsp;
  Requires desktop VS Code 1.100 or later &nbsp;·&nbsp; <a href="https://github.com/vladimirzb/extensionFolders/blob/main/LICENSE">MIT</a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> &nbsp;·&nbsp;
  <a href="#folders-and-profiles">Folders &amp; profiles</a> &nbsp;·&nbsp;
  <a href="#command-line">CLI</a> &nbsp;·&nbsp;
  <a href="#ai-agents">AI agents</a> &nbsp;·&nbsp;
  <a href="#privacy-policy">Privacy</a> &nbsp;·&nbsp;
  <a href="https://github.com/vladimirzb/extensionFolders/blob/main/docs/guide.md">User guide</a>
</p>

**Working on a React frontend and a Python API in the same project?** Group your extensions by task, check the folders you need, and pause the rest in this window. Your extensions stay installed.

![Switching from Web Development to Python, leaving Jupyter unchecked and verifying which extensions paused after the workspace reopened](media/web-to-python.gif)

## Quick start

Install **Extension Folders** (`vladimirzb.extension-folders`) in desktop VS Code. Open a **trusted local folder or saved workspace** and click the stacked folders icon in the Activity Bar. New workspaces start with every folder checked.

1. **Choose a starting point.** Click **Disable all** to clear the checks, including folders hidden by search. Nothing pauses yet.
2. **Pick your tools.** Check **Python & Notebooks** to include its subfolders. Uncheck **Jupyter** if you only need Python. Add **Editor Tools** to keep your formatter.
3. **Save your work and click Apply.** Before every reopen, Extension Folders shows which tools will pause. Review the list and click **Switch**. Reopening can interrupt terminals, tasks and debugging. Keep the window focused until the project returns.

**Pending** marks changes waiting for Apply. **Enabled** and **Paused** show what’s available now. Tools in **Uncategorized**, dependencies of enabled extensions and tools shared with a checked folder stay available.

Choose **… → Undo Last Switch** to go back one step. **Enable all → Apply** restores everything paused by Extension Folders.

## Folders and profiles

<p align="center">
  <img src="media/organize.png" width="45%" alt="Organize groups Python and Jupyter under Python &amp; Notebooks and leaves CSV unchecked">
  &nbsp;&nbsp;
  <img src="media/profiles.png" width="45%" alt="Compare profiles shows Python, Jupyter and Rainbow CSV only in Python, with Prettier and Material Icon Theme in both profiles">
</p>

| When you want to… | Use |
| --- | --- |
| Group installed extensions by language or tool | **Organize** lets you review [tag suggestions](docs/auto-folders.md) before saving. |
| See what’s inside a folder | Click its name to expand it. Click a preview icon to open a subfolder or extension details. |
| Reuse a combination of folders | **… → Save Preset** saves two or more folders under one name. |
| Change extensions, settings and theme together | **Profiles → Compare** shows what the two VS Code profiles share and what will change. |
| Back up your layout | Open the cloud menu in **Profiles** to export JSON or configure [Settings Sync](docs/guide.md#backup-and-sync). |

[Search, drag and manage folders](docs/guide.md#sidebar-shortcuts) · [Pin settings shortcuts](docs/guide.md#profile-settings) · [Troubleshoot a switch](docs/guide.md#troubleshooting)

## Command line

The optional `ef` CLI needs **Node.js 22+** on your PATH. Run **Extension Folders: Enable CLI (ef)** from the Command Palette in a trusted local project. Then run **Terminal: Create New Terminal** and try `ef list`. Keep the project open for all commands, including Marketplace lookups.

### Preview a switch

![The ef folder tree and dry runs for adding ESLint to React and switching from Python to Web Development](media/cli-folders.gif)

```sh
ef list
ef install dbaeumer.vscode-eslint --folder React --dry-run
ef activate "Web Development" --dry-run
```

Use `ef enable React` to add React to your current checks. Use `ef activate React` to select just that folder and its subfolders. Add `--dry-run` to see which tools would pause or resume before you make a change.

### Find extensions on the Marketplace

![Comparing ESLint extensions by installs and rating, then viewing a listing in the terminal](media/cli-marketplace.gif)

```sh
ef search eslint --sort installs --verified --min-rating 4
ef info dbaeumer.vscode-eslint
```

Compare ratings, installs and downloads in the terminal. Use `ef info` to check the publisher, version and license when available. Add `--json` to either command for scripts. Both commands query Microsoft’s Marketplace through the open VS Code project.

[All commands and Fish completions](docs/guide.md#cli-reference) · [Example of an installed extension](media/cli-info.png)

## AI agents

An agent with local terminal access can use `ef` and read its JSON output. Try this prompt in your project.

> Use ef to find ESLint for my React project. Show me the publisher, rating and Marketplace link. Preview adding it to my React folder while keeping my other tools enabled. Tell me if VS Code would reopen or pause this agent. Ask before applying changes.

```sh
ef list --json
ef search eslint --verified --sort installs --json
ef info dbaeumer.vscode-eslint --json
ef install dbaeumer.vscode-eslint --folder React --dry-run --json
ef enable React --dry-run --json
```

Enabling the CLI lets programs running as you read extension lists and edit folders in trusted local windows. Folder edits can take effect immediately. VS Code asks for confirmation before CLI installs and workspace reopens. [Target the right workspace and review an agent’s plan](docs/guide.md#scripts-and-agents).

## Privacy policy

**On your device.** Extension Folders reads installed extension metadata, icons, profiles and selected settings to organize tools and compare profiles. Layouts, workspace checks and switch history stay in local storage until replaced or cleared. You control exported backups. The publisher receives no telemetry or other data from the extension.

**Optional CLI.** Programs running as you can access workspace paths, profiles, folder names and extension IDs through a local connection. Run **Extension Folders: Disable CLI (ef)** to stop access. Check an AI agent’s privacy policy before granting terminal access.

**When data goes to Microsoft**

- **Marketplace.** When you or a script run `ef search` or `ef info`, Extension Folders sends search terms and sort order or an extension ID to Microsoft for listings and statistics. This also applies to `--json`. For license details, `ef info` may fetch the extension manifest from Microsoft’s content delivery network. Workspace paths and installed extension lists stay out of these requests. VS Code can also send extension IDs when you open a listing or request an install.
- **Settings Sync.** If enabled for this extension, VS Code can automatically sync folders, assignments, extension IDs, presets and icon thumbnails across devices. Manage sync in **Profiles → Sync details**.

Requests include your IP address. The extension does not anonymize this data. Microsoft and its service providers may process it in your region, the US and other countries. Microsoft retains it as needed for service, security and legal purposes. Marketplace requests have no fixed retention period set by this extension. See the [Microsoft Privacy Statement](https://www.microsoft.com/en-us/privacy/privacystatement).

**Your folders and exported JSON files don’t expire.** To help you undo changes, [VS Code Settings Sync](https://code.visualstudio.com/docs/configure/settings-sync#_restore-synced-data) keeps automatic backups on your computer for 30 days. In the cloud, it keeps the latest 20 versions of each synced category, such as settings or extensions.

---

[Report an issue](https://github.com/vladimirzb/extensionFolders/issues) · [Build and test](docs/code-flow.md#build-and-test) · [How the demos were recorded](media/README.md) · [Third-party notices](THIRD-PARTY-NOTICES.txt)
