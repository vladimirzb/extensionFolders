# How automatic folders work

First, Extension Folders finds a home for each available extension in the current profile. Then it looks for folders that belong together. For example, **Pylance → Python → Python & Notebooks** when Jupyter is also installed.

## How an extension gets its folder

VS Code supplies each extension’s `package.json` through [`ext.packageJSON`](../src/workspace/extensions.ts#L54) and its ID through `ext.id`. Matching runs locally. **The first match wins.**

```mermaid
---
config:
  flowchart:
    wrappingWidth: 330
    rankSpacing: 18
    padding: 8
---
flowchart TD
    S["Read package.json<br/>Name = displayName · Tags = keywords<br/>ID = publisher + “.” + name"] --> A["1. Does contributes declare a theme?"]
    A -->|Yes| T["Material Icon Theme<br/>iconThemes → Icon Themes"]
    A -->|No| B["2. Does the ID, name or a tag identify a technology?"]
    B -->|Yes| N["ID · better-comments → Comments<br/>Name · Jupyter Keymap → Jupyter<br/>Tag · Pylance lists “python” → Python"]
    B -->|No| C["3. How many distinct IDs appear in contributes.languages?"]
    C -->|One| L["Syntax Helper<br/>Registers only python → Python"]
    C -->|None or several| D["4. Do extensionDependencies or extensionPack point to one folder?"]
    D -->|Yes| P["Build Helper<br/>Included in a Rust pack → Rust"]
    D -->|No| E["5. Do two extensions share a useful tag in keywords?"]
    E -->|Yes| K["Draw and Sketch<br/>Both list “diagram” → Diagram"]
    E -->|No| F["6. Is there a specific entry in categories?"]
    F -->|Yes| V["Code Cleaner<br/>Lists “Formatters” → Formatters"]
    F -->|No| U["Focus Timer<br/>Only lists “Other” → Uncategorized"]

    T ~~~ N ~~~ L ~~~ P ~~~ K ~~~ V
    classDef match fill:#103e38,stroke:#43ba9c,color:#fff
    class T,N,L,P,K,V match
```

### Where to find these fields

On Linux, look in `~/.vscode/extensions/<extension-folder>/package.json`. For example, these four fields come from Pylance’s own file.

```json
{
  "displayName": "Pylance",
  "publisher": "ms-python",
  "name": "vscode-pylance",
  "keywords": ["python"]
}
```

VS Code shows **Pylance** and supplies the ID `ms-python.vscode-pylance`. The [matcher](../src/folders/tags.ts#L24) ignores the publisher prefix `ms-python`. The **Python** suggestion comes from the `python` tag in `keywords`.

**Pretty TypeScript Errors** has no `keywords` field. In `yoavbls.pretty-ts-errors`, the matcher recognizes [`ts` as an alias for TypeScript](../src/folders/icons.ts#L69).

**What counts as one language?** Both `.py` and `.pyw` can share the ID `python`. Step 3 counts the distinct IDs an extension registers.

**Why does Better Comments avoid Formatters?** Its ID identifies Comments at step 2. The matcher reaches the category only if the earlier clues fail. Similarly, the Java pack includes Maven and Gradle, but both have specific names and keep their own folders.

## How folders get a parent

[The grouping rules](../src/folders/tags.ts#L137) require **at least two distinct technologies** with available extensions. `js` and `jsx` both mean JavaScript. Add `ts` and Web Development can contain JavaScript and TypeScript. When you use **Organize**, empty folders and folders already under another parent stay where they are.

| Parent | Eligible subfolders |
| --- | --- |
| Web Development | JavaScript, TypeScript, React, HTML, CSS, Sass, Tailwind CSS, Angular, Vue, Svelte, Next.js, Node.js, NestJS, Deno, ESLint |
| Editor Tools | Prettier, Comments, Formatters and a single theme type |
| Appearance | Color Themes, Icon Themes, Product Icons, Themes |
| JVM Development | Java, Maven, Gradle |
| Python & Notebooks | Python, Jupyter and optionally CSV |
| DevOps | Docker, GitHub Actions, Kubernetes, Terraform and optionally Nix |
| Writing | Markdown, LaTeX |
| C/C++ Development | C, C++, C / C++, CMake, Clang |
| .NET Development | .NET, C#, F# |
| Mobile Development | Flutter, Dart, Android, Kotlin |
| Databases | SQL, PostgreSQL, Redis, MongoDB |
| Testing | Jest, Vitest, Playwright, Cypress |

Extensions declare color themes in `contributes.themes`, file icons in `contributes.iconThemes` and product icons in `contributes.productIconThemes`. Two or more types form **Appearance**. A single type can join **Editor Tools**. Each folder goes under only one parent.

## Review and change suggestions

- **Organize** shows the proposed groups. Expand a group to choose its subfolders. CSV and Nix start unchecked. If the only matches are Python with CSV or Docker with Nix, **Select group** opts into the pair. Otherwise both stay separate. **Skip group** leaves a new group out. Confirm with **Group folders** or **Save choices**. **Cancel** saves nothing.
- Older layouts may show **Formatters → Comments** or **Themes → Icon Themes**. The review proposes a rename only when every member is available and matches the new name. Accepting it keeps your custom icon and updates your presets.
- **Show skipped** brings back unchecked suggestions. The extension remembers these choices locally for the current profile, including during a rebuild. Your saved layouts and presets still use Settings Sync.
- **Organize Uncategorized…** files only the extensions you approve. When only skipped suggestions remain, choose **Review skipped**. A new install can use an existing group, such as **JVM Development › Gradle**.
- New profiles start with automatic folders. To rebuild a saved layout, export a backup first. **Auto-create Folders from Tags… → Replace All Folders** replaces the layout, checks all new folders and removes incompatible presets.
