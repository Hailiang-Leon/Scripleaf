# Scripleaf

English · [简体中文](README.zh-CN.md)

A free, open-source Markdown editor for macOS. A Swift/AppKit shell uses the system WKWebView; the frontend is plain HTML, CSS and JavaScript, with no Electron, npm or bundler.

Write with inline live preview, switch to Markdown source or split view, and keep documents as local files. The app includes tabs, folder workspaces, search, tables, math, diagrams, image tools and document import/export.

![Scripleaf's main editor with the Coastal Survey file tree, two document tabs, and inline Markdown editing in Field Notes.md](docs/screenshots/live-preview.png)

*Browse workspace files on the left and switch documents in the tabs above the editor. Inline live preview reveals the Markdown markers around the text you’re editing.*

[Install and build](#install-and-build) · [Features](#features) · [Import and export](#import-and-export) · [Shortcuts](#shortcuts) · [Project layout](#project-layout) · [Testing](#testing) · [Limitations](#limitations)

## Install and build

### Requirements

- macOS 13 or later. The default build targets Apple Silicon (`arm64`).
- Xcode Command Line Tools, including `swiftc` and `iconutil`, to build the application.
- Node.js for development tests; it is not needed to run the built app. CI currently uses Node.js 22.

The deployment target is explicitly set to macOS 13.0. This is a build target, not a claim that every supported macOS release has been tested.

### Build from source

Run these commands from the source directory:

```bash
./build.sh
open build/Scripleaf.app
```

The script generates the icon, compiles the native shell, assembles `build/Scripleaf.app`, applies an ad-hoc signature and builds the `build/shot` test helper. An existing `build/` directory is moved into the temporary directory before a new build is created. No frontend package installation is required.

To verify the signature of the resulting bundle:

```bash
codesign --verify --deep --strict build/Scripleaf.app
```

### Install an application bundle

If you have obtained a build from a source you trust, move `Scripleaf.app` to `/Applications`. These builds use ad-hoc signing, not Developer ID signing or Apple notarization. If macOS blocks a trusted download after the first launch attempt, review **System Settings → Privacy & Security → Open Anyway**.

The source tree also includes an installer for a known GitHub publishing repository:

```bash
SCRIPLEAF_REPO=owner/repository ./install.sh
```

Replace `owner/repository` with the actual repository. The script requires a published release containing an application ZIP; it does not build or publish a release. It verifies the bundle's signature and stages the replacement before installation. This README does not assume a particular release URL or that a release is currently available.

### Try the editor

Open a Markdown document, type `**bold**`, then move the caret away. Use `⌥⌘/` for split view and the **Themes** menu to try Night or another built-in theme. Open **Scripleaf → Preferences…** with `⌘,`.

For frontend layout and rendering work, `app/index.html` can also be opened in a browser. That preview lacks the native bridge: it is not a substitute for desktop verification of file access, workspace operations, saving exports, system spelling or external commands.

## Features

### Editing and Markdown

- **Inline live preview.** Supported blocks stay typeset while you edit them. Formatting markers appear when the caret enters the relevant span. Links and inline code in single-line paragraphs can reveal just their own source. Code blocks, math, tables, inline HTML and other ineligible blocks use source editing.
- **Three editing views.** Block editing, whole-document source with highlighting and line numbers, and source/preview split view with an adjustable divider, optional scroll sync and click-preview-to-jump-to-source.
- **Lossless parser round trips.** Blocks retain their raw source and the gaps between them, so parsing and serializing an unchanged document preserves its Markdown. Explicit edits and configured encoding or line-ending conversions are separate operations.
- Undo/redo across block edits, auto-pairing, smart punctuation, Emoji completion, rich-text paste from web pages or Word, and plain-text paste. Tab-separated spreadsheet data can be pasted as a Markdown table.
- Headings, nested quotes and lists, task lists, fenced code, tables, links and reference links, images, footnotes, YAML front matter and `[TOC]`.
- Extended syntax includes `==highlight==`, `X^2^`, `H~2~O`, selected inline HTML, Wiki links and five GitHub-style callouts. Strict mode changes heading/list parsing and pauses the optional extensions without rewriting the source just to switch modes.
- **Find and replace** with case, whole-word and regular-expression options, navigation between matches, and undoable replacement.

Inline live preview and `@` quick insert are controlled in **Preferences → Editor → Typing**.

![Field Notes.md in Night theme with Markdown source on the left and the rendered table and equation on the right](docs/screenshots/split-view.png)

### Quick insert

Type `@` at the start of a line to choose headings, lists, a quote, callout, code fence, table, math or chemistry block, Mermaid, divider, footnote, TOC, YAML front matter or image syntax. Continue typing an English or Chinese keyword to filter; use ↑/↓, Enter or Tab, and Esc to dismiss.

![The quick insert menu in Field Notes.md showing Table, Math Block and Mermaid options after typing @](docs/screenshots/quick-insert.png)

The menu does not trigger in the middle of a line or inside a fenced code block. It inserts block templates, not arbitrary application commands.

### Code blocks and tables

Code blocks have a language selector, syntax highlighting, optional line numbers and a copy button. Right-click **Code Tools** provides copying as code, Markdown or highlighted HTML, auto-indent, line comments, line movement and block deletion. In an editable code block, `⌘/` toggles comments, `⌥↑/↓` moves lines and Tab/Shift-Tab indents or outdents selected lines.

Set the default fence language at **Preferences → Editor → Code blocks → Default code block language**. It applies when creating a block with **Paragraph → Code Fences** (`⌥⌘C`); it does not rewrite existing fences or add a language to the separate `@` template.

Tables support in-place cell editing, row/column insertion and deletion, alignment, adjustable column widths and drag reordering by the row/column handles. Markdown serialization accounts for East Asian character widths. Split-view tables are previews; use the main editor or source to change them.

### Math, chemistry and diagrams

- **KaTeX math**, with its resources included in the app. Inline delimiters are `$…$` and `\(…\)`; display delimiters are `$$…$$` and `\[…\]`, including forms with opening and closing delimiters on separate lines. Original delimiter spelling is preserved when the document is not edited.
- **Chemistry and units** through the included mhchem extension: for example `$\ce{H2O}$`, `$\ce{SO4^2-}$`, reaction arrows and `$\pu{123 kJ/mol}$`.
- **Equation tags and numbering.** Display math accepts `\tag{1}` and `\tag*{A}`. **Preferences → Markdown → Math → Equation numbering** can number otherwise untagged blocks in display order. Manually tagged blocks keep their own tag and do not consume an automatic number. Automatic numbering is a display feature, not text written into the Markdown; it is not a document-wide cross-reference system.
- **Mermaid** renders fenced `mermaid` blocks using the bundled library, loaded only when needed. Bad syntax leaves an error and the source available rather than breaking the document.
- A built-in renderer supports a **flowchart syntax subset** in fenced `flow` blocks. Sequence diagrams should use Mermaid.

This is KaTeX-based mathematical rendering, not a complete LaTeX engine. DOCX/ODT and ePub have different math capabilities; see [Limitations](#limitations).

### Workspaces, sidebar and navigation

Open a folder through **File → Open…** (`⌘O`) or **File → Open Folder…** to use it as a workspace. The file tree includes supported Markdown and text documents, with name or modification-time sorting. Hidden paths and dependency directories such as `node_modules` are skipped.

- **Resizable sidebar.** Drag the right edge; double-click it to reset. Focus the separator and use ←/→ for small steps, Shift for larger steps, Home for the minimum width or Enter for the default width. The width is remembered and constrained to fit the window.
- **Keyboard file tree.** Use ↑/↓ to move, Home/End for the first/last item, → to expand or enter a folder and ← to collapse or return to its parent. Activate a file to open it. Long names have full-name tooltips.
- **Outline** with heading filtering, folding and click-to-jump navigation.
- **Wiki links and backlinks.** Complete `[[note]]` links, inspect incoming/outgoing links and follow links within the workspace. Renaming or moving a supported note can offer to update workspace references; it is not unconditional tracking of arbitrary filesystem changes.
- **Open Quickly** (`⌘⇧O`) combines workspace notes and application recent records with fuzzy matching.
- **Workspace search** (`⌘⇧F`) supports case, whole-word and regex matching with line-numbered results. Search is bounded, reads files on disk and is not an unlimited index of every unsaved document.
- File-tree context actions include new file/folder, rename, duplicate, move, Trash, copy path and Reveal in Finder. Supported file operations can be undone during the current session.

**File → Open Recent** is the macOS recent-items list, also used by the Dock menu. It is distinct from the frontend recent records used by Open Quickly. The frontend recording preference and the system menu's Clear Menu action do not control both lists together.

### Documents, tabs and recovery

- Multiple tabs retain their editing state, caret, scroll position and undo history while switching. The tab bar appears when more than one document is open; closing the last tab leaves a blank document.
- Reopen recently closed files and optionally restore named document tabs on launch. Session restoration remembers paths and rereads saved content; unsaved changes belong to the separate draft-recovery flow.
- Unsaved changes, including unnamed documents, are saved as recovery drafts. The recovery dialog can preview, restore or discard individual drafts, or leave them for later through **File → Recover Unsaved Drafts…**.
- **External-change detection** checks when returning to the app or switching tabs. A clean document reloads when its disk contents change; an edited document asks whether to reload or keep local edits. Save-time revision checks pause conflicting autosaves and require confirmation before overwriting. There is no automatic merge.
- Click the document title for a native popover to rename, set Finder tags, move or lock the file. Read-only editing mode is also available from **View → Read-Only Mode** (`⌥⌘R`); it is not a filesystem permission change.
- File preferences include extensions, autosave, line-ending policy and retaining supported source encodings. Documents are not kept in a proprietary notebook database.

Recovery drafts and session restoration are safeguards, not a replacement for backups or version control.

### Images

Insert local images with **Format → Image → Insert Image…** (`⌃⌘I`), paste them or drag them in. The default destination is an `assets` folder relative to the document. **Preferences → Images** controls copying versus keeping a selected file's path, the destination, relative paths, escaping and centering. Unsaved documents use temporary storage until saved.

- Image size hints: `![alt](a.png =300x200)`, `=300` for width only and `=x200` for height only.
- Image context actions include rename with reference rewriting, move/copy, copy path/Markdown and deletion to Trash. You can also download a remote image locally or organize document images.
- **Local image access is explicit.** Opening a document allows image reads from its directory; opening a workspace or selecting an image grants the corresponding access. An absolute path or `../` reference alone cannot authorize another location. Use **Allow Image Folder Access…** on an image to select an external folder. That extra authorization lasts for the current run, does not move images and is shared by preview and local-image export.

#### Optional image upload

Go to **Preferences → Images → Advanced settings → Upload**, select **Custom command**, and configure an uploader you have installed, for example:

```text
/opt/homebrew/bin/picgo upload
```

After paste, drop or insertion, Scripleaf appends the local paths to the command, or substitutes them at `${filepath}`. The command must print the resulting HTTP(S) URLs one per line. Successful output replaces the local references; failure or insufficient URLs keeps them local.

**Test upload** runs the command on a small PNG: it can perform a real upload. Commands run as external programs/shell commands, so use only commands you trust. No uploader, hosting account or credentials are included; this is an integration interface, not a bundled hosting service.

### Writing, appearance and preferences

Six built-in themes — GitHub, Night, Newsprint, Pixyll, Whitey and Gothic — are available from **Themes**. Appearance preferences can follow the system's light/dark appearance, adjust body font, width, size, line spacing and background, and hide scroll bars.

- **Focus mode** (`F8`) dims surrounding blocks; **Typewriter mode** (`F9`) follows the caret line. Both are in **View** and can be enabled at startup in General preferences.
- System-backed spelling uses macOS dictionaries and offers suggestions and ignored words. The rendered-text checker and the active native text-input surface have different language-setting boundaries.
- Word/character/line/paragraph counts, reading-time estimates, view zoom and a read-only mode.
- **Custom themes:** place CSS in `~/Library/Application Support/Scripleaf/themes` and rescan in Appearance preferences. Theme CSS is layered over the built-in base.
- **Custom shortcuts:** search commands, record replacements and restore defaults in **Preferences → Shortcuts**.
- **Interface language:** choose Follow system, 简体中文 or English in **Preferences → General → Language**, then restart to apply it to both frontend and native menus.

Preferences cover General, Files, Appearance, Editor, Markdown, Images, Export and Shortcuts. Most frontend settings live in localStorage; themes and recovery drafts use application-support storage.

## Import and export

### Built-in exports

Choose **File → Export**. Built-in generators do not require pandoc; an exported document's retained features depend on the target format.

| Format | Output and notes |
| --- | --- |
| HTML | Styles, export theme, optional local-image embedding, width and custom head/body options; also available without styles |
| PDF | Native rendering with paper, margins, headers/footers and heading-bookmark options |
| PNG / JPEG | Full-document image at the configured width and quality |
| Word | `.docx`, with document styles, tables, footnotes and accessible local images |
| OpenDocument | `.odt`, with headings, lists, tables and footnotes |
| ePub | `.epub`, with navigation, footnote links and local image resources |
| LaTeX | `.tex` source; does not run a TeX compiler |
| RTF | Rich text with tables and links; images are placeholders |
| reStructuredText | `.rst` with code directives and grid tables |
| MediaWiki | `.wiki` source |
| Textile | `.textile` source |
| OPML | Heading outline with body text in notes |
| RevealJS | HTML slides; full slideshow assets load from a CDN, with a scrolling-document fallback offline |

YAML front matter can supply metadata and supported export overrides such as title, author, date, TOC and paper/layout options. HTML and PDF options are also available in **Preferences → Export**. Custom HTML head/body additions are used as authored: only add content you trust.

### Import

**File → Import (Word / ODT / ePub / HTML / RST / LaTeX)…** (`⌘⇧I`) converts supported structures into Markdown locally. Imported embedded images can be extracted into a document media directory. Conversion prioritizes structure rather than exact page layout; it is not a lossless Office or publishing-format round trip.

### External export commands

**Preferences → Export → Advanced settings** supports named custom exporters, including pandoc presets. Templates can use `{src}`, `{out}`, `{name}`, `{dir}` and `{ext}`. Install the converter separately and configure only trusted commands; these are executed outside the built-in generators.

## Shortcuts

Default bindings below can be customized where supported. `⌘` = Command, `⌥` = Option, `⌃` = Control and `⇧` = Shift. In an editable code block, `⌘/` is the comment command rather than the whole-document source toggle.

| Action | Default shortcut |
| --- | --- |
| New document / new tab / new window | `⌘N` / `⌘T` / `⌘⇧N` |
| Open file or folder / Open Quickly | `⌘O` / `⌘⇧O` |
| Save / Save As | `⌘S` / `⌘⇧S` |
| Close tab / close window / reopen closed file | `⌘W` / `⌘⇧W` / `⌘⇧T` |
| Find / replace / workspace search | `⌘F` / `⌘H` / `⌘⇧F` |
| Bold / italic / link | `⌘B` / `⌘I` / `⌘K` |
| Heading 1–6 / body paragraph | `⌘1`–`⌘6` / `⌘0` |
| Code fence / math block / table | `⌥⌘C` / `⌥⌘B` / `⌥⌘T` |
| Insert local image | `⌃⌘I` |
| Copy as Markdown / paste plain text | `⌘⇧C` / `⌘⇧V` |
| Source / split view | `⌘/` / `⌥⌘/` |
| Toggle sidebar | `⌘⇧L` |
| Outline / backlinks / file tree | `⌃⌘1` / `⌃⌘2` / `⌃⌘3` |
| Focus / typewriter / read-only mode | `F8` / `F9` / `⌥⌘R` |
| Zoom in / out / reset | `⌃⌘=` / `⌃⌘-` / `⌃⌘0` |
| Export HTML / export PDF / print | `⌘⇧E` / `⌘⇧P` / `⌘P` |
| Preferences | `⌘,` |

## Command line

After building, optionally install the CLI (the default destination `/usr/local/bin` may require administrator privileges):

```bash
sudo ./install-cli.sh

scripleaf note.md
scripleaf ~/notes
echo '# Hello' | scripleaf -
scripleaf --version
scripleaf --help
```

`SCRIPLEAF_APP` overrides the application path, which otherwise defaults to `/Applications/Scripleaf.app`:

```bash
SCRIPLEAF_APP="$PWD/build/Scripleaf.app" ./bin/scripleaf --version
```

The wrapper opens paths through macOS `open`; multiple path arguments request separate application instances. Standard input is written to a temporary Markdown file before opening.

## Project layout

The following lists all current top-level JavaScript modules and native files. Frontend scripts are loaded in order by `app/index.html`; they are not an npm/ES-module build pipeline. Generated harness pages and build artifacts are not source modules.

```text
Scripleaf/
├── app/
│   ├── index.html
│   ├── css/app.css          Layout, themes and print/export styles
│   ├── vendor/              Math and diagram rendering resources
│   └── js/
│       ├── bridge.js        Asynchronous native bridge
│       ├── caret.js         Caret-line geometry
│       ├── code.js          Code-block tools
│       ├── commands.js      Editing commands and default key dispatch
│       ├── diagram.js       Mermaid loading and rendering
│       ├── doc.js           Anchors, TOC and footnote numbering
│       ├── docx.js          DOCX generation
│       ├── dropfile.js      Dropped-file link handling
│       ├── editor.js        Block editing engine
│       ├── emoji.js         Emoji completion
│       ├── eol.js           Line-ending policy
│       ├── export.js        Format dispatch, ePub, LaTeX and slides
│       ├── flow.js          Flowchart parser and SVG renderer
│       ├── fnpop.js         Footnote hover previews
│       ├── i18n.js          Frontend localization
│       ├── imgman.js        Image handling and path logic
│       ├── importer.js      Import dispatch and conversion
│       ├── infmt.js         ODT, RST and LaTeX import
│       ├── inline.js        Structured inline tokens for export
│       ├── keys.js          Custom shortcut configuration
│       ├── live.js          Inline-preview text and selection logic
│       ├── md.js            Markdown parsing and rendering
│       ├── migrate.js       Stored-setting migration
│       ├── odt.js           ODT generation
│       ├── platform.js      Platform and modifier-key detection
│       ├── quickinsert.js   @ insertion menu
│       ├── spell.js         Rendered-text spell checking
│       ├── split.js         Source/preview split view
│       ├── srcmode.js       Source highlighting and line numbers
│       ├── table.js         Table editing
│       ├── tabs.js          Tab and document snapshot state
│       ├── textfmt.js       RTF, RST, Wiki, Textile and OPML export
│       ├── typography.js    Fonts, spacing and background
│       ├── ui.js            UI, document flows and preferences
│       ├── wikilink.js      Wiki-link completion and navigation
│       ├── workbench.js     Workspace, search and draft coordination
│       ├── xcmd.js          Custom exporter configuration
│       ├── yaml.js          Front matter and export overrides
│       ├── zip.js           ZIP read/write helpers
│       └── lang/en.js       English translations
├── native/
│   ├── Info.plist          App identity and document types
│   ├── archive.swift       DEFLATE support for imported archives
│   ├── document.swift      NSDocument integration
│   ├── drafts.swift        Recovery draft storage
│   ├── exportcommand.swift External exporter execution
│   ├── filetargets.swift   File targets, encoding and revisions
│   ├── l10n.swift          Native localization
│   ├── legacymigration.swift Stored-data migration
│   ├── main.swift          AppKit shell, menus and bridge
│   ├── makeicon.swift      Icon generation
│   ├── pdfbook.swift       PDF heading bookmarks
│   ├── previewimages.swift Authorized local-image reads
│   ├── remoteimage.swift   HTTP(S) image downloader
│   ├── spell.swift         System dictionary access
│   ├── titlepopover.swift  Native document title popover
│   ├── webexport.swift     HTML style inlining
│   └── workspace.swift     Workspace filesystem scanning
├── bin/scripleaf           CLI entry point
├── test/                   Unit, native and WKWebView tests
│   ├── runall.js           Suite registry and runner
│   └── shot.swift          WKWebView harness helper
├── docs/
│   ├── spec.md             Historical implementation notes
│   ├── screenshots/        README screenshots
│   ├── icon.png
│   └── icon.svg
├── .github/workflows/ci.yml Build and regression workflow
├── build.sh
├── install.sh
├── install-cli.sh
├── CONTRIBUTING.md
└── LICENSE
```

## Testing

From the project directory:

```bash
./build.sh
SCRIPLEAF_APP="$PWD/build/Scripleaf.app" node test/runall.js

# Suites that do not use the WKWebView harness
node test/runall.js --node-only

# Selected suites
node test/runall.js table math
```

`test/runall.js` is the authoritative suite list. The tests include pure JavaScript assertions, native Swift checks and generated HTML harnesses run through `build/shot` in a real WKWebView. The helper may display a test window; it is not a fully headless browser. Even `--node-only` can invoke macOS/Swift tools in native checks.

Use the current command output for pass/fail totals.

[`docs/spec.md`](docs/spec.md) contains historical design and implementation records, including outdated totals and superseded decisions. Use current source, UI and fresh test output for present behavior, not its historical completion percentages.

## Limitations

- **Platform:** macOS only. The default build is arm64, not Universal; Intel and other operating systems are not verified release targets here.
- **Distribution:** ad-hoc signed; no claim of notarization or an available public release.
- **Markdown:** this is not a complete CommonMark or LaTeX implementation. Indented code blocks are not supported; use fences. Some blocks still edit as source, and split-view tables are not directly editable.
- **Format conversion:** import/export is structural and format-dependent. DOCX/ODT math is text rather than native equation objects; ePub uses simplified formula rendering. Word TOC fields may need updating. PDF bookmarks rely on matching headings to rendered text.
- **Images:** exports do not automatically download remote images. Download them locally first when embedding is needed; unreadable resources may become placeholders, while remote links in HTML can still require a network connection. Local-image permission boundaries apply to exports too.
- **Network and commands:** ordinary local editing does not require an account. Remote image previews/downloads, configured uploaders and CDN-backed RevealJS slides can access the network. Custom shell commands and custom export HTML are trusted-user features, not a security sandbox.
- **Large or changing collections:** workspace search has file/result limits; external-change detection is not continuous synchronization or automatic merging. Link updates are scoped and require confirmation, not guaranteed across arbitrary external moves.
- **Output size:** very long PNG/JPEG exports depend on WebKit snapshot limits; there is no promise of arbitrary-length image export.
- **Data safety:** draft recovery and autosave do not replace backups. Review external-change prompts before overwriting another program's edits.

## License

MIT. See [LICENSE](LICENSE).
