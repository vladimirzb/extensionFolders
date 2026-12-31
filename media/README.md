# How the demos were recorded

The demos use the compiled extension in desktop VS Code on **Xvfb**, a virtual Linux display. Each run has a temporary home directory, profile, extension directory and sample project. Playwright controls just that window. The host machine supplies the CPU and memory.

## Sidebar

[Web to Python](web-to-python.gif) starts with Web Development checked in a sample project. Playwright clicks **Disable all**, checks **Python & Notebooks**, opens Python from its icon, unchecks Jupyter and clicks **Apply**. It confirms **Switch** and waits for VS Code to reopen the project. We checked `ef status --json` before and after and verified the Enabled and Paused labels.

The recorder captured the X11 window and pointer. FFmpeg trimmed the wait during the reopen and encoded a looping GIF with an optimized palette. The tool names and icons come from sample extension manifests.

[Organize](organize.png) shows proposed groups in a dark theme. [Profiles](profiles.png) compares Default and Python in a light theme. Both are screenshots of the running sidebar. The [header](header.png) uses the project icon and [bundled folder artwork](../THIRD-PARTY-NOTICES.txt).

## Terminal

Playwright typed real `ef` commands into VS Code’s integrated Fish terminal. The sample project uses extension IDs and assignments set up for the recording.

- [Folder previews](cli-folders.gif) shows `ef list`, a dry run for adding ESLint to React and a dry run for activating Web Development. The `ef list --json` results matched before and after.
- [Marketplace](cli-marketplace.gif) shows a search for ESLint followed by `ef info dbaeumer.vscode-eslint`. The [Python screenshot](cli-info.png) shows an extension installed in the sample profile. Marketplace ratings, counts and versions can change over time.

Playwright captured typing and command results. FFmpeg encoded both loops with readable pauses and a completed result as the first frame. The temporary recording scripts and sample profiles stay outside the repository.
