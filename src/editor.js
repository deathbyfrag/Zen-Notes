import { Editor, Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TaskList, TaskItem } from "@tiptap/extension-list";
import Image from "@tiptap/extension-image";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import Suggestion from "@tiptap/suggestion";

// This page runs with system privileges. Note content is only ever rendered
// through the editor schema or textContent, never assigned as raw HTML.
const id = new URLSearchParams(location.search).get("id") ?? "";
if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("Invalid note id");

const DIR = PathUtils.join(PathUtils.profileDir, "zen-arc-notes");
const fileFor = (noteId) => PathUtils.join(DIR, `${noteId}.json`);
const TOPIC = "zen-arc-notes:changed";
const instance = Services.uuid.generateUUID().toString();
const $ = (sel) => document.querySelector(sel);
const chromeWindow = () => window.browsingContext.topChromeWindow;
const SAFE_URL = /^(https?:|mailto:)/i;

/* ---------- storage ---------- */
async function read(noteId) {
  const path = fileFor(noteId);
  return (await IOUtils.exists(path)) ? IOUtils.readJSON(path) : null;
}

let dirty = false;
let timer = 0;
let deleted = false;
let loadFailed = false;
let queue = Promise.resolve();

function titleOf(editor) {
  let title = "";
  editor.state.doc.descendants((node) => {
    if (title) return false;
    if (node.isTextblock) title = node.textContent.trim();
    return !title;
  });
  return title.slice(0, 80) || "Untitled note";
}

function save() {
  clearTimeout(timer);
  if (!dirty || deleted || loadFailed) return queue;
  dirty = false;
  const data = {
    id,
    title: titleOf(editor),
    updated: Date.now(),
    doc: editor.getJSON(),
    text: editor.getText(),
  };
  queue = queue.then(async () => {
    try {
      await IOUtils.makeDirectory(DIR, { ignoreExisting: true });
      await IOUtils.writeJSON(fileFor(id), data, { tmpPath: `${fileFor(id)}.tmp` });
      $("#status").textContent = "Saved";
      Services.obs.notifyObservers(null, TOPIC, `${id} ${instance}`);
    } catch (err) {
      dirty = true;
      $("#status").textContent = "Could not save. Copy your text before closing.";
      console.error("[Zen Arc Notes]", err);
    }
  });
  return queue;
}

function changed() {
  dirty = true;
  document.title = titleOf(editor);
  $("#status").textContent = "Saving…";
  clearTimeout(timer);
  timer = setTimeout(save, 300);
}

/* ---------- slash menu ---------- */
const COMMANDS = [
  ["Text", (c) => c.setParagraph()],
  ["Heading 1", (c) => c.setHeading({ level: 1 })],
  ["Heading 2", (c) => c.setHeading({ level: 2 })],
  ["Heading 3", (c) => c.setHeading({ level: 3 })],
  ["To-do list", (c) => c.toggleTaskList()],
  ["Bulleted list", (c) => c.toggleBulletList()],
  ["Numbered list", (c) => c.toggleOrderedList()],
  ["Quote", (c) => c.toggleBlockquote()],
  ["Code block", (c) => c.toggleCodeBlock()],
  ["Divider", (c) => c.setHorizontalRule()],
  ["Today's date", (c) => c.insertContent(new Date().toLocaleDateString(undefined, { dateStyle: "long" }))],
].map(([title, apply]) => ({ title, apply }));

function slashMenu() {
  const menu = $("#slash");
  let props = null;
  let index = 0;

  const draw = () => {
    menu.replaceChildren(
      ...props.items.map((item, i) => {
        const button = document.createElement("button");
        button.textContent = item.title;
        button.setAttribute("role", "option");
        button.setAttribute("aria-selected", String(i === index));
        button.addEventListener("mousedown", (e) => {
          e.preventDefault();
          props.command(item);
        });
        return button;
      })
    );
    const rect = props.clientRect?.();
    menu.hidden = !rect || !props.items.length;
    if (menu.hidden) return;
    menu.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - 232))}px`;
    const below = rect.bottom + 6;
    const fits = below + menu.offsetHeight < innerHeight;
    menu.style.top = `${scrollY + (fits ? below : Math.max(8, rect.top - menu.offsetHeight - 6))}px`;
    menu.children[index]?.scrollIntoView({ block: "nearest" });
  };

  return Extension.create({
    name: "slashMenu",
    addProseMirrorPlugins() {
      return [
        Suggestion({
          editor: this.editor,
          char: "/",
          allow: ({ state }) => !state.selection.$from.parent.type.spec.code,
          items: ({ query }) => COMMANDS.filter((c) => c.title.toLowerCase().includes(query.toLowerCase())),
          command: ({ editor, range, props: item }) =>
            item.apply(editor.chain().focus().deleteRange(range)).run(),
          render: () => ({
            onStart: (p) => { props = p; index = 0; draw(); },
            onUpdate: (p) => { props = p; index = 0; draw(); },
            onExit: () => { menu.hidden = true; props = null; },
            onKeyDown: ({ event }) => {
              if (event.key === "Escape") { menu.hidden = true; return true; }
              if (menu.hidden || !props?.items.length) return false;
              const n = props.items.length;
              if (event.key === "ArrowDown") index = (index + 1) % n;
              else if (event.key === "ArrowUp") index = (index - 1 + n) % n;
              else if (event.key === "Enter" || event.key === "Tab") { props.command(props.items[index]); return true; }
              else return false;
              draw();
              return true;
            },
          }),
        }),
      ];
    },
  });
}

/* ---------- editor ---------- */
function insertImages(files) {
  const images = [...(files ?? [])].filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type));
  for (const file of images) {
    if (file.size > 5 * 1024 * 1024) {
      $("#status").textContent = "Image skipped: over 5 MB";
      continue;
    }
    const reader = new FileReader();
    reader.onload = () => editor.chain().focus().setImage({ src: reader.result }).run();
    reader.readAsDataURL(file);
  }
  return images.length > 0;
}

const editor = new Editor({
  element: $("#editor"),
  editable: false,
  extensions: [
    StarterKit.configure({ link: { openOnClick: false, autolink: true, linkOnPaste: true } }),
    TaskList,
    TaskItem.configure({ nested: true }),
    // Only embedded images: remote ones are blocked by the page's security policy.
    Image.extend({ parseHTML: () => [{ tag: 'img[src^="data:image/"]' }] }).configure({ allowBase64: true }),
    Placeholder.configure({ placeholder: "Write something, or type / for commands" }),
    Markdown,
    slashMenu(),
  ],
  editorProps: {
    handlePaste(view, event) {
      const data = event.clipboardData;
      if (insertImages(data?.files)) return true;
      const text = data?.getData("text/plain") ?? "";
      const looksMarkdown = /^(#{1,3} |[-*] |\d+\. |> |```)/m.test(text);
      if (!looksMarkdown || data.getData("text/html") || view.state.selection.$from.parent.type.spec.code) {
        return false;
      }
      editor.commands.insertContent(editor.markdown.parse(text));
      return true;
    },
    handleDrop(view, event) {
      return insertImages(event.dataTransfer?.files);
    },
  },
  onUpdate: changed,
});

async function load() {
  try {
    const note = await read(id);
    loadFailed = false;
    if (note) editor.commands.setContent(note.doc, { emitUpdate: false });
    editor.setEditable(true, false);
    document.title = titleOf(editor);
    if (!note) editor.commands.focus("start");
  } catch (err) {
    // Never overwrite a file we could not read.
    loadFailed = true;
    editor.setEditable(false, false);
    $("#status").textContent = "This note could not be read. The file was left untouched.";
    console.error("[Zen Arc Notes]", err);
  }
}

/* ---------- links ---------- */
for (const type of ["click", "auxclick"]) {
  document.addEventListener(type, (event) => {
    const link = event.target.closest?.("a[href]");
    if (!link) return;
    event.preventDefault();
    const href = link.getAttribute("href");
    const modifier = event.ctrlKey || event.metaKey || event.button === 1;
    // Opened with a null principal, so the page gets no privileges.
    if (modifier && SAFE_URL.test(href)) chromeWindow().openWebLinkIn(href, "tab");
  }, true);
}
// A stray drop must not navigate this privileged tab.
for (const type of ["dragover", "drop"]) window.addEventListener(type, (e) => e.preventDefault());

/* ---------- library ---------- */
async function allNotes() {
  if (!(await IOUtils.exists(DIR))) return [];
  const paths = (await IOUtils.getChildren(DIR)).filter((p) => p.endsWith(".json"));
  const notes = await Promise.all(paths.map((p) => IOUtils.readJSON(p).catch(() => null)));
  return notes.filter(Boolean).sort((a, b) => b.updated - a.updated);
}

function openNote(noteId) {
  const win = chromeWindow();
  const url = `${location.origin}${location.pathname}?id=${noteId}`;
  const existing = win.gBrowser.tabs.find((t) => t.linkedBrowser.currentURI?.spec === url);
  win.gBrowser.selectedTab = existing ?? win.gBrowser.addTrustedTab(url);
}

async function drawList() {
  const query = $("#search").value.toLowerCase();
  const notes = (await allNotes()).filter((n) => `${n.title}\n${n.text}`.toLowerCase().includes(query));
  $("#list").replaceChildren(
    ...notes.map((note) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      const name = document.createElement("span");
      const date = document.createElement("small");
      name.textContent = note.title;
      date.textContent = new Date(note.updated).toLocaleDateString();
      button.append(name, date);
      button.addEventListener("click", () => {
        $("#library").hidden = true;
        openNote(note.id);
      });
      item.append(button);
      return item;
    })
  );
  if (!notes.length) $("#list").textContent = "No notes found";
}

$("#all").addEventListener("click", async () => {
  await save();
  // Use the Library tab; the small list is for when the Library is turned off.
  if (chromeWindow().__zenArcNotes?.openLibrary()) return;
  $("#library").hidden = !$("#library").hidden;
  if (!$("#library").hidden) {
    await drawList();
    $("#search").focus();
  }
});
$("#search").addEventListener("input", drawList);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") $("#library").hidden = true;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    save();
  }
});

/* ---------- actions ---------- */
$("#copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText(editor.getMarkdown());
  $("#status").textContent = "Copied";
});

$("#export").addEventListener("click", () => {
  const picker = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
  picker.init(window.browsingContext, "Export note", Ci.nsIFilePicker.modeSave);
  picker.appendFilter("Markdown", "*.md");
  picker.defaultExtension = "md";
  picker.defaultString = `${titleOf(editor).replace(/[\\/:*?"<>|]/g, "-")}.md`;
  picker.open(async (result) => {
    if (result === Ci.nsIFilePicker.returnCancel) return;
    await IOUtils.writeUTF8(picker.file.path, editor.getMarkdown());
    $("#status").textContent = "Exported";
  });
});

$("#delete").addEventListener("click", async () => {
  const ok = Services.prompt.confirm(chromeWindow(), "Delete note",
    `Move "${titleOf(editor)}" to the notes trash folder?`);
  if (!ok) return;
  await save();
  deleted = true;
  if (await IOUtils.exists(fileFor(id))) {
    const trash = PathUtils.join(DIR, "trash");
    await IOUtils.makeDirectory(trash, { ignoreExisting: true });
    await IOUtils.move(fileFor(id), PathUtils.join(trash, `${id}.json`));
  }
  Services.obs.notifyObservers(null, TOPIC, `${id} ${instance} deleted`);
  closeSelf();
});

function closeSelf() {
  const win = chromeWindow();
  const tab = win.gBrowser.getTabForBrowser(window.docShell.chromeEventHandler);
  if (tab) win.gBrowser.removeTab(tab);
}

/* ---------- sync between copies of the same note ---------- */
const observer = {
  observe(_subject, _topic, message) {
    const [noteId, from, action] = message.split(" ");
    if (noteId !== id || from === instance) return;
    if (action === "deleted") {
      deleted = true;
      editor.setEditable(false, false);
      $("#status").textContent = "This note was deleted";
    } else if (!dirty) {
      load();
    }
  },
};
Services.obs.addObserver(observer, TOPIC);

window.addEventListener("pagehide", () => {
  save();
  Services.obs.removeObserver(observer, TOPIC);
}, { once: true });
document.addEventListener("visibilitychange", () => document.hidden && save());

load();
