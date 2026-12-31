# Publish Extension Folders

The [publish workflow](../.github/workflows/publish.yml) builds a VSIX on demand. Publishing a stable GitHub release also sends that build to the VS Code Marketplace. Pushes, drafts and prereleases do not publish.

## Connect the publisher once

Sign in to [Marketplace publisher management](https://marketplace.visualstudio.com/manage) and select or create **vladimirzb**. Under **Trusted Publishing → Create**, enter these values.

| Field | Value |
| --- | --- |
| Policy name | Extension Folders releases |
| Repository owner | `vladimirzb` |
| Repository | `extensionFolders` |
| Workflow | `publish.yml` |
| Environment | Leave empty |

Only the publish job can request a short-lived identity token. No personal access token is needed. See [Microsoft’s Trusted Publishing guide](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-with-github-actions-and-trusted-publishing).

## Prepare and test

1. Check that [package.json](../package.json) and [package-lock.json](../package-lock.json) use the same new version. Push the reviewed changes to `main`.
2. Open [Actions → Publish Extension Folders](https://github.com/vladimirzb/extensionFolders/actions/workflows/publish.yml), choose **Run workflow** on `main` and download the **vsix** artifact. A manual run only builds and tests. For a local build, [run the same checks](code-flow.md#build-and-test) with Node.js 24. The VSIX goes in `dist/`.
3. In an isolated desktop VS Code profile, use **Extensions: Install from VSIX…**. Open a trusted test project, check search and nested folders, then save your work. Apply a partial selection, cancel the confirmation and verify the window stays open. Apply again, confirm **Switch**, check the paused tools and restore them with **Enable all → Apply**. Confirm that both reopens ask first and identify Extension Folders.
4. Compare profiles. Click **Font size** and check that VS Code opens the matching setting without changing it. Enable the CLI and try `ef list --json` and `ef restore --dry-run` in a new terminal.
5. Try `ef search eslint --sort installs --verified --min-rating 4` and `ef info dbaeumer.vscode-eslint`. Check the ratings, counts and publisher in the terminal. Repeat with `--json` and check the same fields. Disable the CLI and verify both lookups fail without an active connection.
6. Check that the VSIX includes [PRIVACY.md](../PRIVACY.md), the [inline privacy policy](../README.md#privacy-policy), the [artwork notices](../THIRD-PARTY-NOTICES.txt) and an up-to-date manifest description. Before submitting, open the README images and `https://github.com/vladimirzb/extensionFolders/blob/main/PRIVACY.md` while signed out. Use that URL for the listing only once it displays the current policy.

## Release

Create a [GitHub release](https://github.com/vladimirzb/extensionFolders/releases/new) at the tested commit. Use the exact tag `v<version>`, for example `v0.10.4`. Write the user-facing changes and any upgrade instructions in the release notes.

**Publish release** starts the Marketplace submission. The workflow checks the tag, runs lint and tests and packages the extension. A separate job downloads that VSIX and publishes it with `vsce publish --oidc`.

Check the [workflow run](https://github.com/vladimirzb/extensionFolders/actions/workflows/publish.yml) and the [Marketplace listing](https://marketplace.visualstudio.com/items?itemName=vladimirzb.extension-folders). Verify the version, screenshots and installation in a clean profile.
