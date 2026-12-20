/** The editor page: wires Session, Editor View and the page controls to a DocumentStore (arc42 chapter 5). */
import type { EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { IndexedDbUnsavedChanges, NO_UNSAVED_CHANGES } from "./unsaved-changes-port.ts";
import type {
  ChangedDocument,
  DocumentStore,
  GitConnection,
  ListedDraft,
} from "./document-store.ts";
import { gitControls } from "./git-mode.ts";
import { GIT_MESSAGES, type GitMessageId, gitText } from "./git-messages.ts";
import { ChooseDialog } from "./choose-dialog.ts";
import { drawShortcuts } from "./shortcuts-dialog.ts";
import { mountEditor, showBlocks, syncHeadingStyles } from "./editor-view.ts";
import { hasCredentials } from "./link-targets.ts";
import type { Launch } from "./launch.ts";
import { applyLink, removeLink, startLink } from "./link.ts";
import { applyPicture, pictureFields } from "./picture-dialog.ts";
import { DocumentPictures } from "./picture-loader.ts";
import { type MessageId, MESSAGES, messageText } from "./messages.ts";
import { insertPicture, renamePictures } from "./picture-commands.ts";
import { showBlob } from "./pictures.ts";
import {
  type Action,
  type ConflictView,
  type Notice,
  type Outcome,
  type PublishView,
  Session,
  type ViewState,
} from "./session.ts";
import { applyStyle, type StyleChoice, styleMenu } from "./styles.ts";
import { type BoxChoice, boxMenu, changeBoxKind, insertBox, removeBox } from "./box-commands.ts";
import {
  CODE_LANGUAGES,
  codeMenu,
  deleteCode,
  insertCode,
  setCodeLanguage,
} from "./code-commands.ts";
import { insertTable, type TableAction, tableAction, tableMenu } from "./table-commands.ts";
import {
  type ControlId,
  CONTROLS,
  insertOffers,
  runControl,
  shortcutsTooltip,
  toolbarState,
  tooltip,
} from "./toolbar.ts";
import { mountToolbarMore } from "./toolbar-more.ts";
import { mountContextMenu } from "./context-menu.ts";
import { blockMenuCommand } from "./block-menu.ts";
import { TreeDialog } from "./tree-dialog.ts";
import { DraftsDialog } from "./drafts-dialog.ts";
import { PublishDialog } from "./publish-dialog.ts";
import { BranchDialog } from "./branch-dialog.ts";
import { NoteDialog } from "./note-dialog.ts";
import type { ViewBlock } from "./view-model.ts";

/** Starts the editor page with `store` and the launch parameters of the page address. */
export async function startEditor(store: DocumentStore, launch: Launch): Promise<void> {
  // SUC-01: a new editor URL opened in this tab differs only in its fragment; start again with its token.
  // UC-06 *a, REQ-069: Back and Forward change the fragment; the editor opens the document it names.
  addEventListener("hashchange", () => {
    const params = new URLSearchParams(location.hash.slice(1));
    if (params.has("token")) return location.reload();
    const doc = params.get("doc");
    const current = session.openDocument?.path;
    if (doc !== null && current !== undefined && doc !== current) {
      void openDocument(doc, historyPosition());
    }
  });
  /** REQ-122: the position of the history entry the editor shows; each entry it makes holds its own. */
  let position = 0;
  history.replaceState({ position }, "", location.pathname + launch.cleanFragment);
  /** The position of the entry Back or Forward went to; one after the current for a typed address. */
  const historyPosition = (): number => {
    const state: unknown = history.state;
    const held = typeof state === "object" && state !== null && "position" in state
      ? state.position
      : null;
    return typeof held === "number" ? held : position + 1;
  };

  const session = new Session(
    store,
    undefined,
    // BR-79, BR-128: a browser without IndexedDB keeps no drafts; storing one then shows M-20.
    globalThis.indexedDB
      ? new IndexedDbUnsavedChanges(globalThis.indexedDB, localStorage)
      : NO_UNSAVED_CHANGES,
  );
  const el = {
    project: document.getElementById("project")!,
    path: document.getElementById("path")!,
    message: document.getElementById("message")!,
    form: document.getElementById("open-form") as HTMLFormElement,
    input: document.getElementById("open-path") as HTMLInputElement,
    hint: document.getElementById("hint")!,
    editor: document.getElementById("editor")!,
    status: document.getElementById("status")!,
    save: document.getElementById("save") as HTMLButtonElement,
    copy: document.getElementById("copy") as HTMLButtonElement,
    actions: document.getElementById("actions")!,
    toolbar: document.getElementById("toolbar")!,
  };
  /** The link dialog (REQ-059). */
  const link = {
    dialog: document.getElementById("link-dialog") as HTMLDialogElement,
    form: document.getElementById("link-form") as HTMLFormElement,
    textRow: document.getElementById("link-text-row")!,
    text: document.getElementById("link-text") as HTMLInputElement,
    address: document.getElementById("link-address") as HTMLInputElement,
    error: document.getElementById("link-error")!,
    hint: document.getElementById("link-hint")!,
    remove: document.getElementById("link-remove") as HTMLButtonElement,
    cancel: document.getElementById("link-cancel") as HTMLButtonElement,
  };

  /** REQ-076: the toolbar controls by id, with their tooltips (Cmd on macOS). */
  const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
  const controls = new Map<ControlId, HTMLButtonElement | HTMLSelectElement>();
  for (const control of CONTROLS) {
    const element = el.toolbar.querySelector<HTMLButtonElement | HTMLSelectElement>(
      `[data-control="${control.id}"]`,
    )!;
    element.title = tooltip(control, MAC);
    controls.set(control.id, element);
    if (control.id === "save" || !(element instanceof HTMLButtonElement)) continue;
    // The editor keeps the focus and the selection when a control is clicked.
    element.addEventListener("mousedown", (event) => event.preventDefault());
    element.addEventListener("click", () => {
      if (control.id === "open") return void openTree();
      if (editor === null) return;
      if (control.id === "link") return openLinkDialog();
      runControl(control.id, editor.state, editor.dispatch);
      editor.focus();
    });
  }

  const showToolbar = mountToolbarMore(el.toolbar);

  /** REQ-055: the style menu turns the block at the cursor into a paragraph or a heading. */
  const styleSelect = controls.get("style") as HTMLSelectElement;
  styleSelect.addEventListener("change", () => {
    if (editor === null) return;
    const value = styleSelect.value;
    const choice = (/^\d+$/.test(value) ? Number(value) : value) as StyleChoice;
    const tr = applyStyle(editor.state, choice);
    if (tr !== null) editor.dispatch(tr);
    else drawToolbar(editor.state);
    editor.focus();
  });

  /**
   * REQ-094, REQ-115, REQ-101: Insert puts the blocks at the cursor into a new box, or a code block
   * or a table after them; the menu then shows "Insert".
   */
  const insertSelect = controls.get("insert") as HTMLSelectElement;
  insertSelect.addEventListener("change", () => {
    const choice = insertSelect.value;
    insertSelect.value = "";
    if (editor === null) return;
    if (choice === "picture") return void openChooser();
    if (choice === "code") insertCode(editor.state, editor.dispatch);
    else if (choice === "table") insertTable(editor.state, editor.dispatch);
    else insertBox(choice as BoxChoice)(editor.state, editor.dispatch);
    editor.focus();
  });

  /**
   * REQ-115, VR-22: the code menu sets the language of the code block at the cursor or deletes
   * the block. Languages are `lang:` options, built from the fixed list; a kept language that is
   * not on it gets an option of its own while the cursor is in its block.
   */
  const codeSelect = controls.get("code") as HTMLSelectElement;
  const deleteOption = codeSelect.querySelector<HTMLOptionElement>('option[value="delete"]')!;
  const languageOption = (value: string, label: string) => {
    const option = document.createElement("option");
    option.value = `lang:${value}`;
    option.textContent = label;
    codeSelect.insertBefore(option, deleteOption);
    return option;
  };
  const listedLanguages = CODE_LANGUAGES.map((l) => languageOption(l.value, l.label));
  const keptLanguage = languageOption("", "");
  codeSelect.addEventListener("change", () => {
    if (editor === null) return;
    const value = codeSelect.value;
    drawCodeMenu(editor.state);
    if (value === "delete") deleteCode(editor.state, editor.dispatch);
    else if (value === "nolang") setCodeLanguage(null)(editor.state, editor.dispatch);
    else if (value.startsWith("lang:")) {
      setCodeLanguage(value.slice(5))(editor.state, editor.dispatch);
    }
    editor.focus();
  });

  /** REQ-100, REQ-101: the Table menu changes the table at the cursor; it then shows "Table". */
  const tableSelect = controls.get("table") as HTMLSelectElement;
  tableSelect.addEventListener("change", () => {
    const action = tableSelect.value as TableAction | "";
    tableSelect.value = "";
    if (editor === null || action === "") return;
    tableAction(action)(editor.state, editor.dispatch);
    editor.focus();
  });

  /** REQ-139: the context menu of the block at the cursor (REQ-100 for a table cell). */
  mountContextMenu(document.getElementById("block-menu")!, el.editor, {
    view: () => editor,
    readOnly: () => session.isReadOnly,
    run: (id) => {
      if (editor === null) return;
      if (id === "editPicture") return openPictureDialog();
      if (id === "removeBox") return removeBoxAsking(editor);
      blockMenuCommand(id)?.(editor.state, editor.dispatch);
      editor.focus();
    },
  });

  /**
   * REQ-095, REQ-096: the box menu changes the kind of the box at the cursor or removes it; a box
   * with a title or an ID asks first (M-35).
   */
  const boxSelect = controls.get("box") as HTMLSelectElement;
  const confirmBox = {
    dialog: document.getElementById("confirm-dialog") as HTMLDialogElement,
    text: document.getElementById("confirm-text")!,
  };
  boxSelect.addEventListener("change", () => {
    if (editor === null) return;
    const view = editor;
    const value = boxSelect.value;
    drawBoxMenu(view.state);
    if (value !== "remove") {
      changeBoxKind(value as BoxChoice)(view.state, view.dispatch);
      return view.focus();
    }
    removeBoxAsking(view);
  });

  /** REQ-096: removes the box at the cursor; asks first if it has a title or an ID (M-35). */
  function removeBoxAsking(view: EditorView) {
    if (boxMenu(view.state)?.named !== true) {
      removeBox(view.state, view.dispatch);
      return view.focus();
    }
    confirmBox.text.textContent = MESSAGES["M-35"];
    confirmBox.dialog.returnValue = "";
    confirmBox.dialog.addEventListener("close", () => {
      if (confirmBox.dialog.returnValue === "ok" && editor === view) {
        removeBox(view.state, view.dispatch);
      }
      view.focus();
    }, { once: true });
    confirmBox.dialog.showModal();
  }

  /** Fixed labels of the notice actions (BR-06). */
  const ACTION_LABEL: Record<Action, string> = {
    "restore": "Restore unsaved changes",
    "discard": "Discard",
    "keep-copy": "Keep a copy of my text",
    "load-latest": "Load the latest version",
    // M-37: a Git-mode action, so its label comes from the Git-mode catalogue (BR-62).
    "discard-draft": gitText("discard-draft"),
    // M-41 (BR-71): Git-mode actions too.
    "new-branch": gitText("new-branch"),
    "cancel": gitText("cancel"),
    // UC-15, BR-44: both modes show it.
    "hand-over": MESSAGES["hand-over"],
  };
  /** BR-52, BR-77: the note for a developer, after a hand-over or a publish to a new branch. */
  const noteDialog = new NoteDialog();
  let editor: EditorView | null = null;
  /** BR-59: the *UnsavedChangesStore* dialog; it exists only in Git mode. */
  let draftsDialog: DraftsDialog | null = null;
  /** BR-56: *Publish* shows the number of drafts; Wiki mode has no *Publish*. */
  let refreshPublish: () => Promise<void> = () => Promise.resolve();
  /** UC-14 3b: the drafts still to merge before the writer publishes again, with the publish's choice. */
  let mergeRound: { queue: ChangedDocument[]; chosen: string[]; message: string } | null = null;
  let mergeNext: () => Promise<void> = () => Promise.resolve();
  /** UC-14 5a: *Publish to a new branch* after M-41; only Git mode sets it. */
  let startNewBranch: () => Promise<void> = () => Promise.resolve();
  /** The round is over: *Publish* follows the draft list again. */
  let endRound = () => {
    mergeRound = null;
  };

  /** UC-06: the Open dialog with the folder tree. */
  const tree = new TreeDialog({
    dialog: document.getElementById("tree-dialog") as HTMLDialogElement,
    filter: document.getElementById("tree-filter") as HTMLInputElement,
    message: document.getElementById("tree-message")!,
    tree: document.getElementById("tree")!,
    close: document.getElementById("tree-close") as HTMLButtonElement,
  }, (path) => void openDocument(path, "tree"));

  /** UC-06 steps 1-3: Open or Ctrl+O shows the documents of the project. */
  async function openTree() {
    if (!session.canOpen) return;
    const list = await session.documents();
    const current = session.openDocument?.path ?? null;
    if (list.ok) tree.show(list, list.message, current);
    else tree.show(null, list.message, current);
  }

  /**
   * UC-06 step 5, SM-02, REQ-069, REQ-070: switches to `path`. From the tree, the address gets a new
   * history entry; from Back or Forward (`from` is the entry's position) it already names the
   * document, and if the editor stays, the browser goes back to the entry it came from (REQ-122).
   */
  async function openDocument(path: string, from: "tree" | number) {
    tree.close();
    if (path === session.openDocument?.path) return;
    // SM-02 Switching: the current document is read-only while the chosen one loads (onLockChange).
    const outcome = await session.switchTo(path);
    if (outcome.kind === "opened") {
      if (from !== "tree") position = from;
      return render(outcome.state, from === "tree" ? "push" : "replace");
    }
    if (outcome.notice !== undefined) notify(outcome.notice);
    // Back to the entry the writer came from; its hashchange names the current document and opens
    // nothing. history.go(0) would reload the page, so an unknown position keeps the entry instead.
    if (from !== "tree" && from !== position) history.go(position - from);
    else if (from !== "tree") setFragment(session.openDocument?.path ?? null, "replace");
    refreshEditable();
    showDirty(session.isDirty);
  }

  /** REQ-070: `doc=` and the path encoded with encodeURIComponent. */
  function setFragment(path: string | null, how: "push" | "replace") {
    const url = path === null
      ? location.pathname
      : `${location.pathname}#doc=${encodeURIComponent(path)}`;
    if (how === "push") history.pushState({ position: ++position }, "", url);
    else history.replaceState({ position }, "", url);
  }

  el.form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const path = el.input.value.trim();
    if (path === "") return;
    document.body.dataset.state = "loading";
    render(await session.open(path));
  });

  /**
   * UC-04 steps 4–7: the dialog asks for the web address, and for the link text without a selection;
   * for an existing link it shows the address and offers "Remove link". Invalid input keeps it open
   * with M-15 or M-16 (VR-12, VR-13); Cancel and Escape change nothing.
   */
  function openLinkDialog() {
    if (editor === null || session.isReadOnly) return;
    const context = startLink(editor.state, editor.dispatch);
    if (context === null) return;
    link.textRow.hidden = !(context.kind === "new" && context.text === null);
    link.text.value = "";
    link.address.value = context.kind === "edit" ? context.target : "";
    link.remove.hidden = context.kind !== "edit";
    show(link.error, undefined);
    showCredentialsHint();
    link.dialog.showModal();
    (link.textRow.hidden ? link.address : link.text).focus();
  }

  /** REQ-124: M-29 while the address has a user name or password; the address stays acceptable. */
  function showCredentialsHint() {
    show(link.hint, hasCredentials(link.address.value) ? "M-29" : undefined);
  }
  link.address.addEventListener("input", showCredentialsHint);

  link.form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (editor === null) return;
    const text = link.textRow.hidden ? undefined : link.text.value;
    const outcome = applyLink(editor.state, link.address.value, text);
    if ("error" in outcome) return show(link.error, outcome.error);
    link.dialog.close();
    editor.dispatch(outcome.tr);
  });
  link.remove.addEventListener("click", () => {
    link.dialog.close();
    if (editor !== null) editor.dispatch(removeLink(editor.state));
  });
  link.cancel.addEventListener("click", () => link.dialog.close());

  /** The picture dialog (REQ-104). */
  const picture = {
    dialog: document.getElementById("picture-dialog") as HTMLDialogElement,
    form: document.getElementById("picture-form") as HTMLFormElement,
    description: document.getElementById("picture-description") as HTMLInputElement,
    titleRow: document.getElementById("picture-title-row")!,
    title: document.getElementById("picture-title") as HTMLInputElement,
    error: document.getElementById("picture-error")!,
    cancel: document.getElementById("picture-cancel") as HTMLButtonElement,
    file: document.getElementById("picture-file")!,
  };

  /**
   * UC-09 2 to 4: description and, for a block image, title of the selected picture. After an
   * upload, `stored` names where the new file goes (REQ-110).
   */
  function openPictureDialog(stored?: { path: string; renamed: boolean }) {
    if (editor === null || session.isReadOnly) return;
    const fields = pictureFields(editor.state);
    if (fields === null) return;
    picture.file.hidden = stored === undefined;
    if (stored !== undefined) {
      const at = stored.path.lastIndexOf("/");
      const folder = at < 0 ? "the project's top folder" : `the folder ${stored.path.slice(0, at)}`;
      const name = stored.path.slice(at + 1);
      picture.file.textContent = `The picture is stored as ${name} in ${folder}.` +
        (stored.renamed ? " Its name has a number, because the name was taken." : "");
    }
    picture.description.value = fields.description;
    picture.titleRow.hidden = fields.kind === "inline";
    picture.title.value = fields.title ?? "";
    show(picture.error, undefined);
    picture.dialog.showModal();
    picture.description.focus();
  }

  picture.form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (editor === null) return;
    const title = picture.titleRow.hidden ? null : picture.title.value;
    const outcome = applyPicture(editor.state, picture.description.value, title);
    if ("error" in outcome) return show(picture.error, outcome.error);
    picture.dialog.close();
    editor.dispatch(outcome.tr);
    // M-26 does not block: the change is made, the hint stays.
    if (outcome.hint !== undefined) show(el.hint, outcome.hint);
  });
  picture.cancel.addEventListener("click", () => picture.dialog.close());
  picture.dialog.addEventListener("close", () => editor?.focus());

  /**
   * REQ-103: the pictures of the opened document; the project's list is fetched once per version
   * (#101: Load latest and a save may bring other pictures), the header is read as it stands.
   */
  let pictures: DocumentPictures | null = null;
  let picturesRevision: string | null = null;
  function documentPictures(): DocumentPictures | undefined {
    const doc = session.openDocument;
    if (doc === null) return undefined;
    if (pictures?.path !== doc.path || picturesRevision !== doc.revision) {
      pictures = new DocumentPictures(
        store,
        doc.path,
        () => session.openDocument?.written ?? doc.written,
        () => session.files,
      );
      picturesRevision = doc.revision;
    }
    return pictures;
  }

  /** UC-09 5 to 8: the pictures of the project to insert, and the upload (REQ-105, REQ-106). */
  const chooser = {
    dialog: document.getElementById("chooser-dialog") as HTMLDialogElement,
    search: document.getElementById("chooser-search") as HTMLInputElement,
    message: document.getElementById("chooser-message")!,
    list: document.getElementById("chooser-list")!,
    more: document.getElementById("chooser-more")!,
    file: document.getElementById("chooser-file") as HTMLInputElement,
    upload: document.getElementById("chooser-upload") as HTMLButtonElement,
    cancel: document.getElementById("chooser-cancel") as HTMLButtonElement,
  };
  /** REQ-105: at most this many pictures are listed; the search narrows the rest. */
  const CHOOSER_ROWS = 50;
  let chooserImages: string[] = [];

  async function openChooser() {
    const source = documentPictures();
    if (editor === null || session.isReadOnly || source === undefined) return;
    chooser.search.value = "";
    chooser.file.value = "";
    show(chooser.message, undefined);
    chooserImages = [...await source.projectImages()].sort();
    drawChooser();
    chooser.dialog.showModal();
    chooser.search.focus();
  }

  /** REQ-105: the pictures whose path holds the search text, each with a preview. */
  function drawChooser() {
    const source = documentPictures();
    if (source === undefined) return;
    const text = chooser.search.value.trim().toLowerCase();
    const found = chooserImages.filter((p) => p.toLowerCase().includes(text));
    chooser.more.hidden = found.length <= CHOOSER_ROWS;
    chooser.list.replaceChildren(
      ...found.slice(0, CHOOSER_ROWS).map((path) => {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.path = path;
        const preview = document.createElement("img");
        preview.className = "preview";
        preview.alt = "";
        const label = document.createElement("span");
        label.textContent = path;
        button.append(preview, label);
        button.addEventListener("click", () => void insertExisting(path));
        item.append(button);
        void source.load(path).then((loaded) => {
          if (loaded.ok && preview.isConnected) void showBlob(preview, loaded.blob);
        });
        return item;
      }),
    );
  }

  chooser.search.addEventListener("input", drawChooser);
  chooser.cancel.addEventListener("click", () => chooser.dialog.close());
  chooser.upload.addEventListener("click", () => chooser.file.click());
  chooser.dialog.addEventListener("close", () => {
    chooser.list.replaceChildren();
    if (!picture.dialog.open) editor?.focus();
  });

  /** REQ-105, UC-09 6a: a picture of the project, written as the document names it (VR-23). */
  async function insertExisting(path: string) {
    const source = documentPictures();
    if (editor === null || source === undefined) return;
    const target = session.targetFor(path, await source.projectImages());
    chooser.dialog.close();
    const tr = target === null || editor === null ? null : insertPicture(editor.state, target);
    if (tr === null || editor === null) return;
    editor.dispatch(tr);
    openPictureDialog();
  }

  /** REQ-106, REQ-109 to REQ-111, REQ-129: an uploaded file becomes a new picture. */
  chooser.file.addEventListener("change", async () => {
    const picked = chooser.file.files?.[0];
    const source = documentPictures();
    if (picked === undefined || editor === null || source === undefined) return;
    chooser.upload.disabled = true;
    try {
      const bytes = new Uint8Array(await picked.arrayBuffer());
      const images = await source.projectImages();
      const upload = await session.upload({ name: picked.name, bytes }, images);
      if (!upload.ok) {
        chooser.file.value = "";
        return show(chooser.message, upload.message);
      }
      chooser.dialog.close();
      const tr = editor === null ? null : insertPicture(editor.state, upload.target);
      if (tr === null || editor === null) return;
      editor.dispatch(tr);
      if (upload.hint !== undefined) show(el.hint, upload.hint);
      // REQ-112, BR-30: the writer learns at once that the draft does not hold the picture.
      if (upload.draftLost === true) notify({ message: "M-20", actions: ["keep-copy"] });
      openPictureDialog({ path: upload.path, renamed: upload.renamed });
    } finally {
      chooser.upload.disabled = false;
    }
  });

  // REQ-112, F-05: a draft that could not be stored after an edit is reported at once.
  session.onDraftLost = () => notify({ message: "M-20", actions: ["keep-copy"] });
  // #172: a request that takes or frees the lock makes the text read-only or editable again.
  session.onLockChange = () => refreshEditable();
  link.dialog.addEventListener("close", () => editor?.focus());

  // REQ-018: the writer keeps the written-back source as a file.
  el.copy.addEventListener("click", keepCopy);

  function keepCopy() {
    const copy = session.copy();
    if (copy === null) return;
    const url = URL.createObjectURL(new Blob([copy.content], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = copy.fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** UC-01 2e and 8a: the writer decides what happens to a draft or a conflicting text. */
  async function act(action: Action) {
    switch (action) {
      case "keep-copy":
        return keepCopy();
      case "restore": {
        const outcome = await session.restoreDraft();
        if (outcome === null) return;
        if (outcome.ok) {
          notify(outcome.notice); // BR-53: M-14 after a merge
          mountBlocks(outcome.blocks);
          showDirty(session.isDirty);
        } else {
          notify(outcome.notice);
          // BR-53: with conflicts the writer sees their text and chooses (UC-11).
          if (outcome.blocks !== undefined) mountBlocks(outcome.blocks);
          refreshEditable(); // UC-06 5e: Open stays disabled while the draft is outdated.
          if (outcome.conflicts !== undefined) chooseVersions(outcome.conflicts, outcome.notice);
        }
        return;
      }
      case "discard":
        session.discardDraft();
        notify(undefined);
        refreshEditable();
        return;
      case "discard-draft": {
        const path = session.openDocument?.path;
        if (path !== undefined) await draftsDialog?.discardPath(path);
        return;
      }
      case "new-branch":
        return startNewBranch();
      case "hand-over":
        return handOverNow();
      case "cancel":
        session.cancelNewBranch();
        notify(undefined);
        return;
      case "load-latest": {
        // REQ-019: the writer confirms losing the changes.
        if (!confirm("Your changes will be lost. Load the latest version?")) return;
        const latest = await session.loadLatest();
        if (latest === null) return;
        if (latest.ok) render(latest.state);
        else notify(latest.notice);
      }
    }
  }

  /**
   * UC-15: the writer's version goes to a new branch. The notice stays, its actions disabled,
   * until the outcome replaces it; a success shows M-45 and the note (BR-77), and closing the note
   * loads the latest version (BR-78). A failure keeps the text (BR-91, BR-126).
   */
  async function handOverNow() {
    for (const button of el.actions.querySelectorAll("button")) button.disabled = true;
    // The Session turns read-only as the request starts (onLockChange).
    const view = await session.handOver();
    // A publish's merge round ends here; the writer publishes again when ready.
    if (mergeRound !== null) endRound();
    refreshEditable();
    if (!view.ok) {
      notify(view.notice);
      showDirty(session.isDirty);
      return;
    }
    notify(undefined);
    showDirty(false);
    const { message, values } = view.notice;
    noteDialog.show(view.note, textOf(message, undefined, values), () => void afterNote());
  }

  /** BR-78, BR-125: after the note, the latest version without the handed-over changes. */
  async function afterNote() {
    const latest = await session.afterHandOver();
    if (latest === null) return;
    if (latest.ok) render(latest.state);
    else notify(latest.notice);
    showDraftLabel();
    showDirty(session.isDirty);
    await refreshPublish();
  }

  // UC-01 step 6 and REQ-014: Save button, Ctrl+S or Cmd+S; the browser's own dialog never opens.
  // REQ-088, UC-06: Ctrl+O or Cmd+O opens the tree, never the browser's own Open dialog.
  el.save.addEventListener("click", () => void saveNow());
  addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === "s") {
      event.preventDefault();
      void saveNow();
    } else if (key === "o") {
      event.preventDefault();
      void openTree();
    } else if (key === "/") {
      event.preventDefault();
      showShortcuts();
    }
  });

  /**
   * REQ-136: the keyboard shortcuts, also while the text is read-only. Closing a modal dialog gives
   * the focus back to where it was, so the editor keeps its cursor.
   */
  const shortcuts = {
    dialog: document.getElementById("shortcuts-dialog") as HTMLDialogElement,
    list: document.getElementById("shortcuts-list")!,
    close: document.getElementById("shortcuts-close") as HTMLButtonElement,
    button: document.getElementById("shortcuts") as HTMLButtonElement,
  };
  drawShortcuts(shortcuts.list, MAC);
  shortcuts.button.title = shortcutsTooltip(MAC);
  shortcuts.button.addEventListener("click", showShortcuts);
  shortcuts.close.addEventListener("click", () => shortcuts.dialog.close());

  function showShortcuts() {
    if (document.querySelector("dialog[open]") === null) shortcuts.dialog.showModal();
  }

  // REQ-013: leaving the page with unsaved changes asks for confirmation.
  addEventListener("beforeunload", (event) => {
    if (!session.isDirty) return;
    event.preventDefault();
    event.returnValue = ""; // older browsers need it
  });

  render(await session.start(launch.token, launch.doc));
  showGitControls(session.git);

  /** BR-58: the label *UnsavedChanges* next to the name of a saved Git-mode draft; Wiki mode has no label. */
  function showDraftLabel() {
    const label = document.getElementById("draft-label");
    if (label !== null && label.hidden === session.isSavedDraft) {
      label.hidden = !session.isSavedDraft;
    }
  }

  /**
   * UC-12: *Publish*, *UnsavedChangesStore* and the Git notes exist only in Git mode, so a Wiki-mode page stays
   * as in R2 (BR-56, BR-92). *Save* is never touched by the status (BR-93), only by a running
   * publish (BR-75).
   */
  function showGitControls(git: GitConnection | null) {
    if (git === null) return;
    const connected: GitConnection = git;
    document.body.dataset.mode = "git";
    // BR-59: the *UnsavedChangesStore* list, from the toolbar and from the Open dialog.
    const dialog = new DraftsDialog({
      list: () => session.draftList(),
      discard: (entry) => session.discardEntry(entry),
      open: (path) => void openDocument(path, "tree"),
      discarded: (state) => {
        if (state === undefined) showDraftLabel();
        else render(state);
        void refreshPublish();
      },
      branch: () => git.branch ?? "",
    });
    draftsDialog = dialog;
    const draftsButton = document.createElement("button");
    draftsButton.id = "drafts";
    draftsButton.type = "button";
    draftsButton.textContent = gitText("drafts");
    draftsButton.setAttribute("aria-haspopup", "dialog");
    draftsButton.addEventListener("click", () => void dialog.show());
    el.copy.before(draftsButton);
    const treeDrafts = document.createElement("button");
    treeDrafts.id = "tree-drafts";
    treeDrafts.type = "button";
    treeDrafts.textContent = gitText("drafts");
    treeDrafts.setAttribute("aria-haspopup", "dialog");
    treeDrafts.addEventListener("click", () => {
      tree.close();
      void dialog.show();
    });
    document.getElementById("tree-close")!.before(treeDrafts);
    const controls = gitControls(git, 0);
    const publish = document.createElement("button");
    publish.id = "publish";
    publish.type = "button";
    publish.textContent = controls.publishLabel;
    publish.disabled = !controls.publishEnabled;
    publish.setAttribute("aria-haspopup", "dialog");
    el.copy.before(publish);
    let drafts = 0;
    /** BR-56, BR-75: the number of document drafts, or *Publishing…* while a publish runs. */
    refreshPublish = async () => {
      if (!session.isPublishing) {
        const list = await session.draftList();
        if (list.ok) drafts = list.documents.length;
      }
      const now = gitControls(git, drafts);
      publish.textContent = session.isPublishing ? gitText("publishing") : now.publishLabel;
      // BR-75: a merge round belongs to the publish, so *Publish* waits for it too.
      publish.disabled = session.isPublishing || mergeRound !== null || !now.publishEnabled;
    };
    const publishDialog = new PublishDialog({
      list: () => session.draftList(),
      branch: () => git.branch ?? "",
      publish: (chosen, message) => void publishNow(chosen, message),
    });
    // UC-14 trigger; BR-109: unsaved changes become a draft first, after M-38.
    publish.addEventListener("click", async () => {
      if (session.isPublishing || mergeRound !== null) return;
      if (session.isDirty) {
        if (!(await publishDialog.askToSave())) return;
        if (!(await saveNow())) return;
      }
      await publishDialog.show();
    });

    const branchDialog = new BranchDialog();
    /** The choice and message of the last publish, for a merge round after a new-branch publish. */
    let lastPublish = { chosen: [] as string[], message: "" };

    /** UC-14 steps 3 to 6: the publish runs while the text stays editable (BR-118). */
    async function publishNow(chosen: ListedDraft[], message: string) {
      mergeRound = null;
      lastPublish = { chosen: chosen.map((d) => d.path), message };
      // The notice stays until the outcome replaces it: an M-37 keeps its action, disabled (BR-75).
      await showPublished(session.publish(chosen, message));
    }

    /**
     * UC-14 5a, BR-116: the writer confirms or changes the proposed name; a taken name opens the
     * dialog again with the next one (D2 of #134). M-41 stays until the outcome replaces it.
     */
    startNewBranch = async () => {
      if (session.isPublishing || mergeRound !== null) return;
      let proposed = session.newBranchName();
      let taken: string | undefined;
      while (proposed !== null) {
        const name = await branchDialog.ask(proposed, taken);
        if (name === null) return;
        mergeRound = null;
        const view = await showPublished(session.publishToNewBranch(name));
        if (view.taken === undefined) return;
        ({ next: proposed, branch: taken } = view.taken);
      }
    };

    /** A running publish: *Save*, *Publish* and *Discard* wait (BR-75); then its outcome shows. */
    async function showPublished(pending: Promise<PublishView>): Promise<PublishView> {
      lockForPublish(true);
      const view = await pending;
      lockForPublish(false);
      if (view.reloaded !== undefined) render(view.reloaded);
      // A reloaded draft that changed outside the editor brings its own M-37 with its action.
      if (view.reloaded?.kind !== "document" || view.reloaded.notice === undefined) {
        notify(view.notice);
      }
      if (view.banner !== undefined) showBanner(view.banner);
      showDraftLabel();
      showDirty(session.isDirty);
      await refreshPublish();
      // BR-72: after a publish to a new branch, the note for a developer.
      if (view.note !== undefined) noteDialog.show(view.note);
      // UC-14 3b: the drafts others changed are merged first; then the writer publishes again.
      if (view.changed !== undefined) {
        mergeRound = { queue: [...view.changed], ...lastPublish };
        publish.disabled = true;
        await mergeNext();
      }
      return view;
    }

    /**
     * BR-70, BR-113, BR-114: opens and merges each listed draft in turn; a conflict waits for the
     * writer's choice. After the last one the dialog opens again with the same message and choice.
     * A draft that cannot be merged, or a cancelled choice, ends the round.
     */
    endRound = () => {
      mergeRound = null;
      void refreshPublish();
    };
    mergeNext = async () => {
      const round = mergeRound;
      if (round === null) return;
      const next = round.queue.shift();
      if (next === undefined) {
        endRound();
        await refreshPublish();
        await publishDialog.show({ message: round.message, chosen: round.chosen });
        return;
      }
      if (session.openDocument?.path !== next.path) await openDocument(next.path, "tree");
      const outcome = session.openDocument?.path === next.path
        ? await session.mergeForPublish(next)
        : null;
      if (outcome === null) return endRound();
      notify(outcome.notice);
      if (outcome.ok) {
        mountBlocks(outcome.blocks);
        showDirty(session.isDirty);
        showDraftLabel();
        return await mergeNext();
      }
      refreshEditable();
      if (outcome.conflicts !== undefined) chooseVersions(outcome.conflicts, outcome.notice);
      else endRound();
    };

    /** BR-75: *Save*, *Publish* and *Discard* wait while a publish runs. */
    function lockForPublish(locked: boolean) {
      void refreshPublish();
      showDirty(session.isDirty);
      dialog.lock(locked);
      for (const button of el.actions.querySelectorAll<HTMLButtonElement>("button")) {
        if (button.dataset.action === "discard-draft") button.disabled = locked;
      }
    }

    /** BR-73, BR-80: the banner M-43 once the clone did not take a publish over. */
    function showBanner(reason: "behind" | "diverged") {
      const text = gitControls({ ...connected, workingCopy: reason }, drafts).banner!;
      let banner = document.getElementById("git-M-43");
      if (banner === null) {
        banner = document.createElement("p");
        banner.className = "hint";
        banner.id = "git-M-43";
        banner.dataset.message = "M-43";
        document.querySelector("header")!.after(banner);
      }
      banner.textContent = text;
    }
    const notes: HTMLElement[] = [];
    const texts = [["M-43", controls.banner], ["M-44", controls.publishExplanation]] as const;
    for (const [id, text] of texts) {
      if (text === null) continue;
      const note = document.createElement("p");
      note.className = "hint";
      note.id = `git-${id}`;
      note.dataset.message = id;
      note.textContent = text;
      notes.push(note);
    }
    document.querySelector("header")!.after(...notes);
    const label = document.createElement("span");
    label.id = "draft-label";
    label.className = "draft-label";
    label.textContent = gitText("draft-label");
    label.hidden = !session.isSavedDraft;
    el.path.after(label);
    if (controls.publishExplanation !== null) {
      publish.title = controls.publishExplanation;
      publish.setAttribute("aria-describedby", "git-M-44");
    }
    void refreshPublish();
  }

  /** Writes only what changes: each keystroke calls this, and every DOM write costs layout (REQ-082). */
  function showDirty(dirty: boolean) {
    const status = dirty ? "Unsaved changes" : "";
    if (el.status.textContent !== status) el.status.textContent = status;
    // BR-75: *Save* waits while a publish runs; the text stays editable (BR-118).
    el.save.disabled = !(dirty || session.canSave) || session.isReadOnly || session.isPublishing;
    el.copy.hidden = !dirty || el.actions.querySelector('[data-action="keep-copy"]') !== null;
  }

  /** Shows a notice's message and its actions below it; undefined clears both. */
  function notify(notice: Notice | undefined) {
    show(el.message, notice?.message, notice?.name, notice?.values);
    el.actions.replaceChildren(...(notice?.actions ?? []).map((action) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.action = action;
      button.textContent = ACTION_LABEL[action];
      button.addEventListener("click", () => void act(action));
      return button;
    }));
    el.actions.hidden = el.actions.childElementCount === 0;
  }

  /**
   * SM-01 Saving: read-only text and "Saving…" (REQ-015); then "Saved" or a message (REQ-016,
   * REQ-017), or the merged text (SM-02 Merging, REQ-072).
   */
  async function saveNow(): Promise<boolean> {
    if (!session.canSave || session.isReadOnly) return false;
    notify(undefined);
    // The text is read-only while saving, which takes the focus away; the writer gets it back.
    const focused = editor?.hasFocus() ?? false;
    // The text turns read-only as the save starts (onLockChange).
    const pending = session.save();
    el.status.textContent = "Saving…";
    el.save.disabled = true;
    el.copy.hidden = true;
    const view = await pending;
    if (view === null) return false;
    if (view.ok) {
      // BR-28: the editor stays, with its undo history, unless its blocks had to be read anew.
      if (view.kept === true) {
        if (editor !== null) syncHeadingStyles(editor, view.blocks);
        refreshEditable();
      } else {
        const scroll = scrollY;
        mountBlocks(view.blocks);
        scrollTo(0, scroll);
      }
      // BR-61: a Git-mode draft save shows M-36 and "UnsavedChanges saved".
      const draftSaved = view.notice?.message === "M-36";
      if (view.notice !== undefined && !draftSaved) {
        // SM-02 Merging -> Dirty (or Clean): the merged text with M-14 (REQ-072).
        notify(view.notice);
        showDirty(session.isDirty);
      } else {
        notify(view.notice);
        showDirty(false);
        el.status.textContent = draftSaved ? gitText("draft-saved") : "Saved";
      }
      showDraftLabel();
      if (draftSaved) void refreshPublish();
      if (focused) editor?.focus();
      return !session.isDirty;
    }
    notify(view.notice);
    refreshEditable();
    // SM-03 Choosing: the writer chooses per conflict (UC-11).
    if (view.conflicts !== undefined) chooseVersions(view.conflicts, view.notice);
    // SM-03: a new file renamed after NAME_TAKEN; its pictures take the new name (M-27).
    if (view.renamed !== undefined && editor !== null) {
      const tr = renamePictures(editor.state, view.renamed);
      if (tr !== null) editor.dispatch(tr);
    }
    showDirty(session.isDirty);
    if (focused) editor?.focus();
    return false;
  }

  /** UC-11: the choose dialog; its outcome is the merged text (M-14) or M-07 (REQ-118, REQ-119). */
  const choose = new ChooseDialog({
    dialog: document.getElementById("choose-dialog") as HTMLDialogElement,
    list: document.getElementById("choose-list")!,
    allMine: document.getElementById("choose-all-mine") as HTMLButtonElement,
    allTheirs: document.getElementById("choose-all-theirs") as HTMLButtonElement,
    copy: document.getElementById("choose-copy") as HTMLButtonElement,
    use: document.getElementById("choose-use") as HTMLButtonElement,
    cancel: document.getElementById("choose-cancel") as HTMLButtonElement,
    handOver: document.getElementById("choose-handover") as HTMLButtonElement,
  });

  function chooseVersions(conflicts: ConflictView[], notice: Notice) {
    choose.open(conflicts, {
      show: (place, blocks, idPrefix) => showBlocks(place, blocks, idPrefix, documentPictures()),
      onCopy: keepCopy,
      onChoose: async (choices) => chosen(await session.chooseVersions(choices)),
      onCancel: () => chosen(session.cancelChoice()),
      onHandOver: () => void handOverNow(),
    }, notice.actions.includes("hand-over"));
  }

  function chosen(outcome: Outcome | null) {
    if (outcome === null) return;
    if (outcome.ok) mountBlocks(outcome.blocks);
    notify(outcome.notice);
    refreshEditable();
    showDirty(session.isDirty);
    if (outcome.ok) editor?.focus();
    // UC-14 3b: a choice during a publish's merge round goes on with the next draft.
    if (mergeRound !== null) {
      if (outcome.ok) void mergeNext();
      else endRound();
    }
  }

  function mountBlocks(blocks: ViewBlock[]) {
    editor?.destroy();
    editor = mountEditor(el.editor, blocks, {
      onHint: (hint) => show(el.hint, hint),
      canChange: () => !session.isReadOnly,
      onState: drawToolbar,
      onLink: openLinkDialog,
      onPicture: openPictureDialog,
      pictures: documentPictures(),
      onContentChange: (sequence) => {
        const result = session.edit(sequence);
        if (result.accepted) show(el.hint, undefined);
        showDirty(result.dirty);
        return result.accepted;
      },
    });
    refreshEditable();
  }

  function refreshEditable() {
    editor?.setProps({ editable: () => !session.isReadOnly });
    if (editor !== null) drawToolbar(editor.state);
  }

  /** REQ-076, REQ-077: enabled and active state of the controls; writes only what changes (REQ-082). */
  function drawToolbar(state: EditorState) {
    const states = toolbarState(state, session.isReadOnly, session.canOpen);
    for (const [id, element] of controls) {
      if (id === "save") continue;
      const { enabled, active } = states[id];
      if (element.disabled === enabled) element.disabled = !enabled;
      if (
        element.hasAttribute("aria-pressed") &&
        element.getAttribute("aria-pressed") !== String(active)
      ) {
        element.setAttribute("aria-pressed", String(active));
      }
    }
    drawStyleMenu(state);
    drawBoxMenu(state);
    drawInsertMenu(state);
    drawCodeMenu(state);
    drawTableMenu(state);
  }

  /** REQ-100: the Table menu offers only what can be done at the cursor's cell. */
  function drawTableMenu(state: EditorState) {
    const menu = tableMenu(state);
    for (const option of tableSelect.options) {
      if (option.value === "") continue;
      const hidden = menu === null || !menu[option.value as TableAction];
      if (option.hidden !== hidden) option.hidden = hidden;
    }
  }

  /** REQ-094, REQ-115, REQ-101, REQ-105: Insert offers boxes, code, tables and pictures where they fit. */
  function drawInsertMenu(state: EditorState) {
    const offers: string[] = insertOffers(state);
    for (const option of insertSelect.options) {
      if (option.value === "") continue;
      const kind = ["code", "table", "picture"].includes(option.value) ? option.value : "box";
      const disabled = !offers.includes(kind);
      if (option.disabled !== disabled) option.disabled = disabled;
    }
  }

  /** REQ-115, VR-22: the code menu shows the language of the block at the cursor. */
  function drawCodeMenu(state: EditorState) {
    const menu = codeMenu(state);
    const offered = menu !== null && menu.languages.length > 0;
    for (const option of [...listedLanguages, codeSelect.options[1]]) {
      if (option.hidden === offered) option.hidden = !offered;
    }
    const current = menu?.current ?? null;
    const kept = current !== null && !CODE_LANGUAGES.some((l) => l.value === current);
    keptLanguage.hidden = !kept;
    if (kept) {
      keptLanguage.value = `lang:${current}`;
      keptLanguage.textContent = current;
    }
    // A literal block offers no language: the menu shows its name only.
    const value = !offered ? "" : current === null ? "nolang" : `lang:${current}`;
    if (codeSelect.value !== value) codeSelect.value = value;
  }

  /** REQ-095: the box menu shows the kind of the box at the cursor. */
  function drawBoxMenu(state: EditorState) {
    const value = boxMenu(state)?.current ?? "";
    if (boxSelect.value !== value) boxSelect.value = value;
  }

  /** REQ-055, REQ-056: the current style, and which styles are shown and enabled. */
  function drawStyleMenu(state: EditorState) {
    const menu = styleMenu(state);
    const value = menu.current === null ? "normal" : String(menu.current);
    if (styleSelect.value !== value) styleSelect.value = value;
    for (const option of menu.options) {
      const element = styleSelect.querySelector<HTMLOptionElement>(
        `option[value="${option.value}"]`,
      )!;
      // The current style stays selectable, so that the menu shows it.
      const disabled = !option.enabled && option.value !== menu.current;
      if (element.disabled !== disabled) element.disabled = disabled;
      if (element.hidden === option.shown) element.hidden = !option.shown;
    }
  }

  function render(state: ViewState, address: "push" | "replace" = "replace") {
    if (state.kind === "document") notify(state.notice);
    else notify(state.message === undefined ? undefined : { message: state.message, actions: [] });
    show(el.hint, state.kind === "document" ? state.hint : undefined);
    el.form.hidden = state.kind !== "ask-path";
    if (state.kind !== "message") el.project.textContent = state.projectName;
    editor?.destroy();
    editor = null;
    el.path.textContent = "";
    if (state.kind === "document") {
      el.path.textContent = state.path;
      mountBlocks(state.blocks);
      setFragment(state.path, address);
    }
    showToolbar(state.kind === "document");
    showDirty(false);
    showDraftLabel();
    if (state.kind === "ask-path") el.input.focus();
    document.body.dataset.state = state.kind;
  }

  function show(
    target: HTMLElement,
    message: MessageId | GitMessageId | undefined,
    name?: string,
    values?: Record<string, string>,
  ) {
    if (message === undefined && target.hidden) return;
    target.hidden = message === undefined;
    target.textContent = message === undefined ? "" : textOf(message, name, values);
    if (message !== undefined) target.dataset.message = message;
    else delete target.dataset.message;
  }
}

/**
 * BR-62: the text of a message from the catalogue it belongs to; `name` fills `{name}` or `{path}`,
 * `values` the other placeholders of a Git-mode message.
 */
function textOf(
  message: MessageId | GitMessageId,
  name?: string,
  values: Record<string, string> = {},
): string {
  return message in GIT_MESSAGES
    ? gitText(message as GitMessageId, { path: name ?? "", ...values })
    : messageText(message as MessageId, name);
}
