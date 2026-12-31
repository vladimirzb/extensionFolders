# Extension Folders privacy policy

Extension Folders runs in desktop VS Code. The publisher, Vladimir Zantleifer Barreda, operates no backend for the extension and receives no usage analytics, settings or search history from it.

## What stays on your device

- **Folders and profiles.** On startup and when extensions change, Extension Folders reads local extension metadata, icons and profile information to build the sidebar. Comparing profiles reads local extension indexes and settings files. The comparison uses theme, font size and tab size. Custom setting shortcuts store the setting key only.
- **Local storage.** VS Code stores folder layouts, preferences, selections and switch history. The extension saves local layout copies for profile comparisons. To prevent conflicting saves across windows, it stores the last save's revision number and process ID for each profile. These records stay on the device until overwritten or cleared. JSON backups remain wherever you export them until you delete them.
- **Optional CLI.** Enabling `ef` creates a launcher in `~/.extension-folders` and installs Fish completions on Linux and macOS. A local socket or named pipe connects to trusted local windows. Connection records contain paths, a process ID and an access token. Closing the listener normally removes its record. The launcher and completions remain until removed.

Programs running as you, including AI agents, can read CLI output such as workspace paths, profile names, folders and extension IDs. They can edit folders and request switches or installs. Run **Extension Folders: Disable CLI (ef)** to stop access. Check an agent’s own data policy before giving it terminal access.

## When data goes to Microsoft

| Trigger | Data and purpose |
| --- | --- |
| You or a script run `ef search` or `ef info`, including with `--json` | Extension Folders sends search terms and sort order or an extension ID to Microsoft’s Visual Studio Marketplace for listings and statistics. For license information, `ef info` may also request the extension manifest from Microsoft’s content delivery network. |
| You open extension details or request an install | VS Code can send the extension ID to Microsoft to fetch the listing or download the extension. VS Code manages its own update checks and authentication. |
| You enable [Settings Sync](https://code.visualstudio.com/docs/configure/settings-sync) for this extension | VS Code can sync edited layouts automatically in the background or when you request a sync. The saved library includes folder names and hierarchy, extension IDs and assignments, presets, icon choices and custom thumbnails. VS Code handles account sign-in and any other categories you choose to sync. |

CLI lookups require a trusted local project open in VS Code with the CLI enabled. The extension checks installed status locally. Marketplace queries exclude your extension inventory, workspace path, source files and CLI access token. Typing in the folder search box and using Fish completions both work locally.

Requests include network information such as your IP address. Extension Folders does not anonymize the data. Avoid secrets in search terms, synced names, custom images and shared backups.

Microsoft and its service providers may process data in your region, the United States and other countries where they operate. Microsoft determines retention based on service needs, security and legal obligations. This extension sets no fixed retention period for Marketplace requests. See the [Microsoft Privacy Statement](https://www.microsoft.com/en-us/privacy/privacystatement).

## Settings Sync backups

Your current folders and any JSON files you export have no expiration date. When you use [Settings Sync](https://code.visualstudio.com/docs/configure/settings-sync#_restore-synced-data), VS Code saves older versions so you can restore them.

- **On your computer**, VS Code deletes each automatic backup after 30 days.
- **In the cloud**, VS Code keeps the latest 20 versions of each synced category, such as extensions or settings.

## Your controls

Use **Profiles → Sync details** to review or configure sync in VS Code. Workspace checks, paused tools and pinned setting shortcuts are outside the synced library. To keep layouts local, exclude the extension from sync. Review [VS Code’s sync controls](https://code.visualstudio.com/docs/configure/settings-sync) to remove existing cloud copies.

For questions, contact [Vladimir Zantleifer Barreda](https://github.com/vladimirzb). Avoid including private paths, credentials or backups in public issues.
