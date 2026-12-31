# How the demos were recorded

The demos use the compiled extension in desktop VS Code on **Xvfb**, a virtual Linux display. Each run has a temporary home directory, profile, extension directory and sample project. Playwright controls just that window. The host machine supplies the CPU and memory.

## Sidebar

[Web to Python](web-to-python.gif) starts with Web Development checked in a sample project. Playwright clicks **Disable all**, checks **Python & Notebooks**, opens Python from its icon, unchecks Jupyter and clicks **Apply**. It confirms **Switch** and waits for VS Code to reopen the project. We checked `ef status --json` before and after and verified the Enabled and Paused labels.

The recorder captured the X11 window and pointer. FFmpeg trimmed the wait during the reopen and encoded a looping GIF with an optimized palette.

[Organize](organize.png) shows proposed groups in Dark Modern. [Compare profiles](profiles.png) shows which tools Default and Python share in Light Modern. Playwright waited for the visible icons to load and checked that the sidebar fit the window before capturing each screenshot.

The screenshots and switching GIF use names and icons from locally installed extensions. The recorder copies their artwork into temporary sample extensions so the demo can run without starting the other extensions. The GIF uses sample IDs for the switch. The screenshots use the original IDs for folder matching. These logos appear in the captures only. Extension Folders reads icons from your own installations.

## Terminal

Playwright typed real `ef` commands into VS Code’s integrated Fish terminal. The sample project uses extension IDs and assignments set up for the recording.

- [Folder previews](cli-folders.gif) shows `ef list`, a dry run for adding ESLint to React and a dry run for activating Web Development. The `ef list --json` results matched before and after.
- [Marketplace](cli-marketplace.gif) shows a search for ESLint followed by `ef info dbaeumer.vscode-eslint`. The [Python screenshot](cli-info.png) shows an extension installed in the sample profile. Marketplace ratings, counts and versions can change over time.

Playwright captured typing and command results. FFmpeg encoded both loops with readable pauses and a completed result as the first frame. The temporary recording scripts and sample profiles stay outside the repository.

## README banner

The [banner](header.png) shows two example groups. The marks identify the projects and do not imply endorsement. The sidebar has its own [folder artwork](../THIRD-PARTY-NOTICES.txt).

- **Web development** · [TypeScript](https://www.typescriptlang.org/branding/), [HTML5](https://www.w3.org/html/logo/) by W3C ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)), [Tailwind CSS](https://tailwindcss.com/brand) and [Prettier](https://github.com/prettier/prettier-logo).
- **Python and data** · [Python](https://www.python.org/community/logos/), [Jupyter](https://github.com/jupyter/design/tree/main/logos/Logo%20Mark) and [Rainbow CSV](https://github.com/mechatroner/vscode_rainbow_csv).

Python and its logo are trademarks of the [Python Software Foundation](https://www.python.org/psf/trademarks/). Jupyter and its logos are registered trademarks of [LF Charities](https://jupyter.org/governance/trademarks/).

<details>
<summary>Banner artwork licenses</summary>

**Prettier and Rainbow CSV**

```text
MIT License

Copyright 2017 James Long
Copyright (c) 2017 Dmitry Ignatovich

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

**Project Jupyter**

```text
Copyright (c) 2014, Project Jupyter
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

* Neither the name of the {organization} nor the names of its
  contributors may be used to endorse or promote products derived from
  this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

</details>
