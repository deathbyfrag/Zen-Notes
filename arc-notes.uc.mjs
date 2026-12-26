// Zen Arc Notes: browser-window side. Opens notes as tabs.
const PAGE = "chrome://sine/content/zen-arc-notes/note/note.html";
const PREF = "zen-arc-notes.shortcut";

window.__zenArcNotes?.destroy(); // guard against being loaded twice

const cleanup = [];
const isMac = Services.appinfo.OS === "Darwin";

function newNote({ split = false } = {}) {
  const previous = gBrowser.selectedTab;
  const url = `${PAGE}?id=${Services.uuid.generateUUID().toString().slice(1, -1)}`;
  const tab = gBrowser.addTrustedTab(url);
  gBrowser.selectedTab = tab;

  if (split && window.gZenViewSplitter && !previous.hasAttribute("zen-empty-tab")) {
    try {
      window.gZenViewSplitter.splitTabs([previous, tab], "vsep", 1);
    } catch (err) {
      console.error("[Zen Arc Notes] split view failed:", err);
    }
  }
  // Leave focus in the note, not the URL bar.
  setTimeout(() => tab.linkedBrowser.focus(), 100);
  return tab;
}

function onKeyDown(event) {
  if (event.code !== "KeyN" || event.repeat || event.metaKey) return;
  if (event.getModifierState("AltGraph")) return;

  let mode = Services.prefs.getStringPref(PREF, "auto");
  if (mode === "auto") mode = isMac ? "ctrl" : "alt";

  const wanted = {
    ctrl: { ctrl: true, alt: false },
    alt: { ctrl: false, alt: true },
    ctrlalt: { ctrl: true, alt: true },
  }[mode];
  if (!wanted || event.ctrlKey !== wanted.ctrl || event.altKey !== wanted.alt) return;

  event.preventDefault();
  event.stopPropagation();
  newNote({ split: event.shiftKey });
}
window.addEventListener("keydown", onKeyDown, true);
cleanup.push(() => window.removeEventListener("keydown", onKeyDown, true));

// Keep the internal chrome:// address out of the URL bar on note tabs.
if (window.gInitialPages && !gInitialPages.includes(PAGE)) {
  gInitialPages.push(PAGE);
  cleanup.push(() => gInitialPages.splice(gInitialPages.indexOf(PAGE), 1));
  gURLBar.setURI();
}

// Entries in the sidebar "+" menu.
const popup = document.getElementById("zenCreateNewPopup");
if (popup) {
  const separator = document.createXULElement("menuseparator");
  popup.append(separator);
  cleanup.push(() => separator.remove());

  for (const [id, label, split] of [
    ["zen-arc-notes-new", "New Note", false],
    ["zen-arc-notes-split", "New Note in Split View", true],
  ]) {
    const item = document.createXULElement("menuitem");
    item.id = id;
    item.className = "menuitem-iconic";
    item.setAttribute("label", label);
    item.setAttribute("image", "chrome://sine/content/zen-arc-notes/note/note.svg");
    item.addEventListener("command", () => newNote({ split }));
    popup.append(item);
    cleanup.push(() => item.remove());
  }
}

// The Notes tab in the Library. A failure here must not break note taking.
let notesTab = null;
try {
  const { installNotesTab } = ChromeUtils.importESModule(
    "chrome://sine/content/zen-arc-notes/library.mjs",
    { global: "current" }
  );
  notesTab = installNotesTab();
  cleanup.push(() => notesTab.destroy());
} catch (err) {
  console.error("[Zen Arc Notes] could not add the Library tab:", err);
}

window.__zenArcNotes = {
  newNote,
  openLibrary() {
    try {
      return notesTab?.open() ?? false;
    } catch (err) {
      console.error("[Zen Arc Notes]", err);
      return false;
    }
  },
  destroy() {
    cleanup.splice(0).forEach((fn) => fn());
    delete window.__zenArcNotes;
  },
};
window.addUnloadListener?.(() => window.__zenArcNotes?.destroy());
