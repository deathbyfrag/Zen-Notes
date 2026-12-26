# Zen Arc Notes

Arc Notes for Zen Browser, as a Sine mod. Each note is a tab in your sidebar, so you can pin it,
put it in a folder or Space, and use it in split view.

## Install

You need Sine, with **Allow external/unsafe JavaScript** turned on in Sine's settings
(`sine.allow-unsafe-js` in about:config). Only enable it for code you trust.

**From GitHub:** push these files to the root of a public repository, then add `yourname/repo`
in Sine's "add an unpublished mod" field. Restart Zen.

**Without GitHub:** close Zen, then run `python3 install.py "<profile folder>"`.
The profile folder is shown in `about:profiles` ("Root Directory").

## Use

| Action | How |
|---|---|
| New note | Ctrl+N (macOS), Alt+N (Windows/Linux), or the sidebar **+** menu |
| New note in split view | Add Shift, or the **+** menu |
| Formatting | Markdown as you type: `# `, `- `, `1. `, `[ ] `, `> `, ` ``` `, `**bold**`, `*italic*` |
| Block menu | Type `/` |
| Open a link | Ctrl/Cmd+click |
| Browse and search notes | **Notes** tab in Zen's Library (Alt+Shift+L), or **All notes** on any note |
| Note actions in the Library | Right-click for background, split view or delete; Ctrl/Cmd+click opens in the background |
| Images | Paste or drop an image file, up to 5 MB |
| Share | **Copy Markdown** or **Export…** |

The shortcut can be changed in the mod's settings.

## Your data

Notes are JSON files in `<profile>/zen-arc-notes/`. Closing a tab keeps the note.
**Delete** moves it to `zen-arc-notes/trash/`. Back up that folder: notes do not sync between devices,
and removing the mod leaves them in place.

## Library tab

The **Notes** tab is built on Zen's internal Library code, tested with Zen 1.28b. A Zen update can
break it; new notes and the editor do not depend on it.

## Not included

Arc's share links and PNG export, sync, and images loaded from web addresses.

## Editing the editor

`note/editor.js` is built from `src/editor.js`: run `npm install && npm run build` inside `src/`.
The editor is TipTap/ProseMirror (see THIRD_PARTY_LICENSES.txt). The note page runs with full browser
privileges, so keep its Content-Security-Policy and never assign note content to `innerHTML`.
