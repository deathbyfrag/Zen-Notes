// The "Notes" tab in Zen's Library. Loaded into each browser window.
// Built on Zen's own Library classes, which are internal and can change between releases.

const ID = "notes";
const TAG = "zen-library-arc-notes-section";
const TOPIC = "zen-arc-notes:changed";
const PAGE = "chrome://sine/content/zen-arc-notes/note/note.html";
const ICON = "chrome://sine/content/zen-arc-notes/note/library.svg";
const L10N_FILE = "zen-arc-notes.ftl";
const L10N_SOURCE = "zen-arc-notes";
const LAST_TAB_PREF = "zen.library.last-tab";

const DIR = PathUtils.join(PathUtils.profileDir, "zen-arc-notes");
const fileFor = (id) => PathUtils.join(DIR, `${id}.json`);
const noteUrl = (id) => `${PAGE}?id=${id}`;

function registerStrings() {
  const registry = L10nRegistry.getInstance();
  if (!registry.hasSource(L10N_SOURCE)) {
    registry.registerSources([
      L10nFileSource.createMock(L10N_SOURCE, "app", ["en-US"], "/zen-arc-notes/{locale}/", [
        {
          path: `/zen-arc-notes/en-US/${L10N_FILE}`,
          source: [
            "zen-arc-notes-title = Notes",
            "zen-arc-notes-search =",
            "    .placeholder = Search Notes…",
            "zen-arc-notes-empty = No notes found",
            "zen-arc-notes-filter = Filter Notes",
            "zen-arc-notes-when = Edited",
            "zen-arc-notes-delete =",
            "    .tooltiptext = Move to notes trash",
            "",
          ].join("\n"),
        },
      ]),
    ]);
  }
  document.l10n.addResourceIds([L10N_FILE]);
}

/* ---------- data ---------- */
const cache = new Map(); // path -> { modified, note }

async function readNotes() {
  if (!(await IOUtils.exists(DIR))) return [];
  const paths = (await IOUtils.getChildren(DIR)).filter((p) => p.endsWith(".json"));
  const notes = await Promise.all(
    paths.map(async (path) => {
      try {
        const { lastModified } = await IOUtils.stat(path);
        const hit = cache.get(path);
        if (hit?.modified === lastModified) return hit.note;
        const { id, title, updated, text = "" } = await IOUtils.readJSON(path);
        const note = { id, title, updated, text: text.replace(/\s+/g, " ").trim() };
        cache.set(path, { modified: lastModified, note });
        return note;
      } catch (err) {
        console.warn("[Zen Arc Notes] unreadable note:", path, err);
        return null;
      }
    })
  );
  return notes.filter(Boolean).sort((a, b) => b.updated - a.updated);
}

const tabsFor = (id) => gBrowser.tabs.filter((t) => t.linkedBrowser.currentURI?.spec === noteUrl(id));

async function deleteNote(note) {
  if (!Services.prompt.confirm(window, "Delete note", `Move "${note.title}" to the notes trash folder?`)) {
    return;
  }
  // Tell open editors first, so that none of them writes the file back.
  Services.obs.notifyObservers(null, TOPIC, `${note.id} library deleted`);
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    const url = noteUrl(note.id);
    for (const tab of [...win.gBrowser.tabs]) {
      if (tab.linkedBrowser.currentURI?.spec === url) win.gBrowser.removeTab(tab);
    }
  }
  if (await IOUtils.exists(fileFor(note.id))) {
    const trash = PathUtils.join(DIR, "trash");
    await IOUtils.makeDirectory(trash, { ignoreExisting: true });
    await IOUtils.move(fileFor(note.id), PathUtils.join(trash, `${note.id}.json`));
  }
  Services.obs.notifyObservers(null, TOPIC, `${note.id} library deleted`);
}

/* ---------- section ---------- */
function defineSection() {
  if (customElements.get(TAG)) return customElements.get(TAG);

  const current = { global: "current" };
  const { html, repeat } = ChromeUtils.importESModule("chrome://global/content/vendor/lit.all.mjs", current);
  const { ZenLibrarySearchSection, whenFilterGroup, MS_PER_DAY } = ChromeUtils.importESModule(
    "moz-src:///zen/library/sections/ZenLibrarySearchSection.mjs",
    current
  );
  const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "full" });
  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const startOfDay = (time) => new Date(time).setHours(0, 0, 0, 0);

  function dayLabel(day) {
    const ago = Math.round((startOfDay(Date.now()) - day) / MS_PER_DAY);
    if (ago < 2) {
      const word = relative.format(-ago, "day");
      return word[0].toLocaleUpperCase() + word.slice(1);
    }
    return dayFormat.format(day);
  }

  // The part of the note around the first search hit.
  function snippet(note, words) {
    const body = note.text.startsWith(note.title) ? note.text.slice(note.title.length).trim() : note.text;
    const lower = body.toLowerCase();
    const at = words.map((w) => lower.indexOf(w)).find((i) => i >= 0) ?? 0;
    // Start a little before the hit, on a word boundary.
    const from = at > 30 ? body.lastIndexOf(" ", at - 20) + 1 : 0;
    return (from ? "…" : "") + body.slice(from, from + 120);
  }

  class NotesSection extends ZenLibrarySearchSection {
    static id = ID;
    static label = "zen-arc-notes-title";
    static properties = { notes: { state: true } };

    static get tabLabel() {
      return this.label;
    }

    static render(library) {
      return html`<zen-library-arc-notes-section
        class="zen-library-section"
        data-section="notes"
        .library=${library}
      ></zen-library-arc-notes-section>`;
    }

    #menu = null;
    #menuNote = null;
    #generation = 0;
    #observer = { observe: () => this.refresh() };

    constructor() {
      super();
      this.notes = null;
    }

    get searchPlaceholderL10nId() {
      return "zen-arc-notes-search";
    }

    get filterTitleL10nId() {
      return "zen-arc-notes-filter";
    }

    get filterGroups() {
      return [whenFilterGroup("zen-arc-notes-when")];
    }

    connectedCallback() {
      super.connectedCallback();
      Services.obs.addObserver(this.#observer, TOPIC);
      this.refresh();
    }

    disconnectedCallback() {
      super.disconnectedCallback();
      Services.obs.removeObserver(this.#observer, TOPIC);
      this.#menu?.remove();
      this.#menu = null;
    }

    onShown() {
      this.refresh();
      return super.onShown();
    }

    onLibraryOpening() {
      this.refresh();
    }

    async refresh() {
      const generation = ++this.#generation;
      const notes = await readNotes();
      if (generation === this.#generation) this.notes = notes;
    }

    onSearchChanged() {
      this.requestUpdate();
    }

    onFiltersChanged() {
      this.requestUpdate();
    }

    get #words() {
      return this.searchQuery.toLowerCase().split(/\s+/).filter(Boolean);
    }

    get #matches() {
      const words = this.#words;
      const days = this.activeWhenDays;
      const since = days ? startOfDay(Date.now()) - (days - 1) * MS_PER_DAY : 0;
      return this.notes.filter((note) => {
        const haystack = `${note.title} ${note.text}`.toLowerCase();
        return note.updated >= since && words.every((w) => haystack.includes(w));
      });
    }

    #open(note, background = false) {
      const [existing] = tabsFor(note.id);
      if (background) {
        if (!existing) {
          this.library.keepOpenWhile(() => gBrowser.addTrustedTab(noteUrl(note.id), { inBackground: true }));
        }
        return;
      }
      gBrowser.selectedTab = existing ?? gBrowser.addTrustedTab(noteUrl(note.id));
      this.library.constructor.close();
    }

    #openSplit(note) {
      const previous = gBrowser.selectedTab;
      const tab = tabsFor(note.id)[0] ?? gBrowser.addTrustedTab(noteUrl(note.id));
      this.library.constructor.close();
      gBrowser.selectedTab = tab;
      if (tab !== previous && !previous.hasAttribute("zen-empty-tab")) {
        window.gZenViewSplitter?.splitTabs([previous, tab], "vsep", 1);
      }
    }

    #openMenu(note, event) {
      event.preventDefault();
      if (!this.#menu) {
        this.#menu = document.createXULElement("menupopup");
        for (const [action, label] of [
          ["open", "Open"],
          ["background", "Open in Background"],
          ["split", "Open in Split View"],
          ["delete", "Delete Note…"],
        ]) {
          const item = document.createXULElement("menuitem");
          item.setAttribute("label", label);
          item.dataset.action = action;
          this.#menu.append(item);
        }
        this.#menu.addEventListener("command", (e) => {
          const target = this.#menuNote;
          const action = e.target.dataset.action;
          if (action === "open") this.#open(target);
          else if (action === "background") this.#open(target, true);
          else if (action === "split") this.#openSplit(target);
          else deleteNote(target).catch(console.error);
        });
        document.getElementById("mainPopupSet").append(this.#menu);
      }
      this.#menuNote = note;
      this.#menu.openPopupAtScreen(event.screenX, event.screenY, true);
    }

    #renderNote(note) {
      return html`<div
        class="zen-library-row"
        role="button"
        tabindex="0"
        @click=${(e) => this.#open(note, e.ctrlKey || e.metaKey)}
        @auxclick=${(e) => e.button === 1 && (e.preventDefault(), this.#open(note, true))}
        @keydown=${(e) => e.key === "Enter" && this.#open(note)}
        @contextmenu=${(e) => this.#openMenu(note, e)}
      >
        <img class="zen-library-row-icon" src="chrome://sine/content/zen-arc-notes/note/note.svg" alt="" />
        <div class="zen-library-row-text">
          <span class="zen-library-row-title">${note.title}</span>
          <span class="zen-library-row-subtitle" title=${dateFormat.format(note.updated)}>
            ${snippet(note, this.#words) || dateFormat.format(note.updated)}
          </span>
        </div>
        <div class="zen-library-row-actions">
          <toolbarbutton
            class="toolbarbutton-1"
            image="chrome://browser/skin/zen-icons/close.svg"
            data-l10n-id="zen-arc-notes-delete"
            @click=${(e) => {
              e.stopPropagation();
              deleteNote(note).catch(console.error);
            }}
          ></toolbarbutton>
        </div>
      </div>`;
    }

    renderItems() {
      if (!this.notes) return null;
      const notes = this.#matches;
      if (!notes.length) {
        return html`<div class="zen-library-empty" data-l10n-id="zen-arc-notes-empty"></div>`;
      }
      const days = Map.groupBy(notes, (note) => startOfDay(note.updated));
      return repeat(
        days.entries(),
        ([day]) => day,
        ([day, group]) => html`<div class="zen-library-group">
          <h3>${dayLabel(day)}</h3>
          ${repeat(group, (note) => note.id, (note) => this.#renderNote(note))}
        </div>`
      );
    }
  }

  customElements.define(TAG, NotesSection);
  return NotesSection;
}

/* ---------- registration ---------- */
export function installNotesTab() {
  let removed = false;
  let library = null;
  // Read now: Zen overwrites this with "history" if it does not know the tab yet.
  const lastTab = Services.prefs.getStringPref(LAST_TAB_PREF, "");

  const style = document.createElement("style");
  style.textContent = `
    zen-library [data-section="notes"] :is(.zen-library-tab-icon-image, .empty-state-icon-image) {
      width: var(--zen-library-sprite-size);
      background-image: url("${ICON}");
      animation: none !important;
    }`;
  document.documentElement.append(style);

  function register() {
    const element = document.querySelector("zen-library");
    if (removed || library || !element?.zenLibrarySections) return;
    library = element;
    registerStrings();
    const Section = defineSection();
    const { history, [ID]: _old, ...rest } = library.zenLibrarySections;
    library.zenLibrarySections = { ...rest, [ID]: Section, ...(history && { history }) };
    if (lastTab === ID) library.activeTab = ID;
    library.requestUpdate();
  }

  // Zen only loads the Library the first time it is used.
  customElements.whenDefined("zen-library").then(register).catch(console.error);

  return {
    open() {
      const { ZenLibrary } = ChromeUtils.importESModule("moz-src:///zen/library/ZenLibrary.mjs", {
        global: "current",
      });
      if (!ZenLibrary.isAvailable) return false;
      register();
      if (!library) return false;
      ZenLibrary.toggle(ID);
      return true;
    },
    destroy() {
      removed = true;
      style.remove();
      if (!library) return;
      if (library.activeTab === ID) library.activeTab = "history";
      // Zen may still have the section mounted, so leave a hidden stand-in behind.
      delete library.zenLibrarySections[ID];
      Object.defineProperty(library.zenLibrarySections, ID, {
        configurable: true,
        enumerable: false,
        value: { id: ID, render: () => null },
      });
      library.querySelector(`.zen-library-section[data-section="${ID}"]`)?.setAttribute("hidden", "");
      library.requestUpdate();
    },
  };
}
