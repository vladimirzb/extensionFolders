# Extension Folders user guide

[Quick start](../README.md#quick-start) · [Sidebar](#sidebar-shortcuts) · [Profiles](#profile-settings) · [Backup](#backup-and-sync) · [CLI](#cli-reference) · [Troubleshooting](#troubleshooting)

## Sidebar shortcuts

| Task | In the Folders tab |
| --- | --- |
| Search | Type a name, extension ID or tag. **Enter** opens the first match. **Esc** restores your expanded folders. |
| Create a folder | Choose **New Folder** or right-click empty space. Right-click a folder for **New Subfolder**. |
| Share a tool between folders | Click **+** on the destination folder. Search by name, ID or tag. |
| Open details | Click an extension row or its preview icon under a collapsed folder. |
| Move several items | Drag a rectangle from empty space, then drag the highlighted items onto a folder. **Esc** clears highlights. |
| Set an icon | Automatic folders use a matching installed extension’s logo when available. Right-click → **Change Folder Icon…** to override it with a built-in icon or **Custom image…**. Only the thumbnail of a custom image syncs. |
| Sort | **Sort Folders By…** offers name, extension count or original order. Each extension counts once per branch. |
| Save a preset | Choose **… → Save Preset**, select two or more folders and name the combination. |
| Delete several folders | Choose **… → Delete Folders…** or highlight folders and press **Delete**. |

### What happens when I uncheck a folder?

Checks control the next **Apply**. Highlighting rows selects items for editing. You can open several folders at once without changing the checks.

- Checking a parent includes its subfolders. Clear individual children to make exceptions. A dash means part of the branch is selected.
- **Apply** pauses tools in unchecked folders in this window. A tool stays enabled if another checked folder includes it or an enabled extension needs it. Uncategorized extensions stay enabled.
- If the pause list changes, **Extension Folders** asks before every reopen, including Undo and CLI requests. Save your work, review the IDs and choose **Switch** or cancel. Switching uses the current VS Code launcher with temporary [`--disable-extension` flags](https://code.visualstudio.com/updates/v1_26#_disabling-extensions-from-command-line). Saved extension settings stay unchanged.
- **Disable all** clears hidden and collapsed folders too. **Cancel** discards pending changes. **Enable all → Apply** restores paused tools, and **… → Undo Last Switch** returns to your previous checks.
- VS Code can restart without the previous pause flags. Review the **Enabled** and **Paused** labels and choose **Reapply** if needed.

Right-click a folder for **Install Missing Extensions** or **Uninstall Folder Extensions**. Run these actions separately for subfolders. Uninstall keeps tools used by other folders and required dependencies. Review the list before confirming. Extensions marked **Apply Extension to all Profiles** are removed from **all profiles**. Profiles that share an extension list also share removals. If VS Code’s local index is unavailable, the preview warns that the scope is unknown.

### Automatic folders

New profiles start with [suggestions based on local extension metadata](auto-folders.md). Use **Organize** to review groups. Expand a group, check the subfolders you want and choose **Group folders**. **Skip group** leaves a new group out. **Show skipped** brings suggestions back.

To file loose extensions, choose **Organize Uncategorized…** and approve individual suggestions. Existing assignments stay in place. To ungroup a branch, delete just the parent. Its children move up.

**Rebuild with care.** Export a backup first. **… → Auto-create Folders from Tags…** previews the new layout. Confirming **Replace All Folders** replaces all folders in this profile, checks the new folders and removes incompatible presets.

## Profile settings

The dropdown above your folders switches the actual [VS Code profile](https://code.visualstudio.com/docs/configure/profiles). VS Code remembers it for the workspace. To inspect a profile first, open **Profiles** and expand its name. **Compare** shows shared and unique extensions, themes, font sizes and tab sizes. The preview includes disabled extensions. It uses the last layout seen on this device or groups by tags until a layout is available.

- Use **Profiles** to create, duplicate or manage profiles. Choose **Use Extension Folders in all profiles** to keep the sidebar available after switching.
- Use **+ Pin** to choose shortcuts. Click a row such as **Font size** to open that exact setting in VS Code. Choose **User** or **Workspace** there before editing.
- **More settings** shows a code sample and a read-only **settings.json** preview. **Open settings.json** opens the real file. Custom shortcuts from **Pin extension setting…** show only the setting name.
- **Workspace override** means the project has its own value. The sidebar still shows the profile value.

If the previous profile paused tools, save your work and review the new profile’s pause list before choosing **Switch**. If you cancel, VS Code still hides some extensions. Choose **Finish profile switch** in the sidebar or status bar to reopen the workspace. Folder actions and `ef` wait for the full list. You can still switch back to your previous profile.

## Backup and sync

Open **Profiles** and click the cloud beside the active profile. **Export folders…** saves a JSON backup of the layout, presets and assignments, including unavailable tools. Export each device’s layout before enabling sync if they differ. Sync can replace the entire library.

- **Sync details → Set up sync…** opens [VS Code Settings Sync](https://code.visualstudio.com/docs/configure/settings-sync). Sign in with the same account on each device. Include **Extensions** and **Profiles** for installed tools and named profiles.
- **Configure sync…** changes the categories. **Sync now** requests a sync. **Show synced data** opens the history.
- **Import folders…** merges matching folders after confirmation. The file limit is 1 MB. To export one branch without presets, right-click a folder and choose **Export Folders**.

Generated layouts stay local until edited. Workspace checks, paused tools, skipped suggestions, sort order and pinned controls stay on this device. If a layout is missing, check **Sync This Extension** in VS Code’s Extensions view.

## CLI reference

Follow the [CLI setup](../README.md#command-line) first. The examples use an open local project with a **Web Development** folder. Use your own names from `ef list`. Quotes preserve spaces.

| Command | Result |
| --- | --- |
| `ef list` | Show the tree, presets, checks and uncategorized tools. |
| `ef status` | See checked folders and paused tools. |
| `ef search eslint --sort installs --verified --min-rating 4` | Compare Marketplace results by rating, installs and downloads in the terminal. |
| `ef info dbaeumer.vscode-eslint` | Check the publisher, version, license when available, statistics and Marketplace link. |
| `ef create React --parent "Web Development"` | Create a subfolder. Omit `--parent` for a top-level folder. |
| `ef add dbaeumer.vscode-eslint --folder React` | Share an installed extension with React. |
| `ef install dbaeumer.vscode-eslint --folder React` | Request installation if missing and assign the extension. |
| `ef enable React` | Add React to the current checks. |
| `ef activate React "Editor Tools"` | Replace the checks with these two folders. |
| `ef undo` | Reverse the last switch. |
| `ef restore` | Check every folder and restore paused extensions. |

`enable` and `activate` accept folder or preset names. Commands that change state support `--dry-run`.

### Marketplace searches

Keep a trusted local project open in Microsoft VS Code or VS Code Insiders with the CLI enabled. Both commands [contact Microsoft](../README.md#privacy-policy), including with `--json`. For an offline list of your own extensions, use `ef list`.

Search shows up to 10 matches from the first 100 Marketplace results. Sort with `--sort relevance` (default), `installs`, `rating` or `updated`. Use `--min-rating` with a value from 0 to 5. The `--verified` filter checks whether the publisher has verified its domain.

For scripts, `ef search eslint --json` returns a `results` array. Pass a result’s `id` to `ef info`, for example `ef info dbaeumer.vscode-eslint --json`. Both commands report `installed: true` for a local match or `null` if unknown. The local list includes tools paused by Extension Folders but can omit disabled extensions. `ef info` prefers stable releases. If it can only find a pre-release, the terminal labels it and JSON includes `"preRelease": true`.

![Python extension details in the terminal, including version, installation status and Marketplace link](../media/cli-info.png)

### Scripts and agents

Enable the CLI only if you trust the local programs running as your user. They can read extension lists and edit folders in trusted local windows. Run **Extension Folders: Disable CLI (ef)** to stop access, including Marketplace lookups, for those windows. The launcher stays on disk.

1. Check `workspace` and `profile` in `ef list --json`. The CLI finds the closest open project. If windows overlap, use `ef list --workspace /path/to/project.code-workspace --json` or specify the open folder path.
2. Preview changes with `--dry-run --json`. Review `install` and `add` for installs. Create missing folders separately. A preview never changes the inventory for the next command.
3. If an approved install stops partway through, `ef` adds the available tools to the requested folder and reports what failed. Check `ef list` before retrying. Preview the switch again and review `pause`, `resume` and `reopen`. Check whether the switch would pause the agent itself. VS Code asks before CLI installs or reopens. Save any running work.
4. Check `canUndo` in `ef status --json` before requesting Undo. If the previous folders were deleted, it returns `false`.
5. If the reply contains `"pending": true`, run `ef status --json` after the project returns. JSON failures go to stderr with a nonzero exit code. Piped output defaults to plain text.

External terminals can use `~/.extension-folders/bin/ef` directly or add its directory to PATH. On Windows use `%USERPROFILE%\.extension-folders\bin`.

**Fish completions** install automatically on Linux and macOS. Press **Tab** after `ef ` for commands, `ef install --` for options, `ef activate ` for folders or presets, and `ef add ` for installed IDs. Completions use your local workspace.

## Troubleshooting

- **Folder changes keep failing** — a different window may have saved first. Review the latest list and retry. If this persists after restarting VS Code, close other windows using this profile and export a backup. Run **Extension Folders: Recover Folder Saves** in the Command Palette. **Keep Current Layout** lets you save again using the folders you see. Restore any missing folders from a backup.
- **Fish shows files after `ef ` + Tab** — run `command -s ef`. If it prints nothing, the terminal may have started before the CLI was ready. Run **Terminal: Create New Terminal** or use `fish_add_path --path --append ~/.extension-folders/bin` to fix just the current shell.
- **Missing extension** — check that it’s installed and enabled in this profile. Reload the window if another window uninstalled it while paused.
- **Missing profile list** — choose **Switch Profile…** or **Manage Profiles…**. Profile previews depend on local VS Code metadata. The native controls remain available if its format changes.
- **Interrupted switch** — choose **Reopen Project** or **File → Open Recent**. Use **Reapply** if VS Code restarted with every tool enabled.
- **Switching unavailable** — use a trusted local folder or saved workspace in desktop VS Code. Switching tools requires the installed extension. Remote workspaces and Extension Development Hosts cannot reopen with the required flags.

## Moving from a local build

VS Code stores `local-tools.extension-folders` and `vladimirzb.extension-folders` separately.

1. In the old build, choose **… → Export Folders** and keep the JSON backup. Restore any paused extensions before switching builds.
2. Disable the old build and reload VS Code before installing the new one. Both builds register the same commands.
3. In the new build, choose **… → Import Folders**. Import merges matching folders. For an exact copy, remove only the new build’s starter folders first.
4. Choose your active folders again in each workspace.
