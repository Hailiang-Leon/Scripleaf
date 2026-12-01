// titlepopover.swift — 标题栏中间文件名的弹窗：名称 / 标签 / 位置 / 锁定
//
// macOS 26 起，用新 SDK 编出来的窗口标题一律靠左，系统自带的文稿标题弹窗也就跟着在左边，没有接口改成居中。
// 所以标题由前端顶栏居中显示，点它时在这里弹一个原生 NSPopover，控件和系统那个一样：
//   名称（NSTextField）· 标签（NSTokenField，写 Finder 标签）· 位置（NSPopUpButton）· 锁定（文件「已锁定」）
// 改名 / 换位置走 ScripleafDocument.move(to:)；未保存的文稿选了位置走 save(to:…)（见 document.swift），
// 两条路都会回调前端，前端只改路径，不动内容。
import Cocoa

final class TitlePopover: NSObject, NSPopoverDelegate, NSTextFieldDelegate, NSTokenFieldDelegate {
    weak var controller: AppController?
    private var popover: NSPopover?
    private var representedDocument: ScripleafDocument?
    private var nameField = NSTextField()
    private var tagsField = NSTokenField()
    private var wherePopup = NSPopUpButton(frame: .zero, pullsDown: false)
    private var lockButton = NSButton()

    private var cancelled = false
    private var fileURL: URL?          // nil = 未保存的文稿
    private var ext = "md"
    private var stem0 = ""
    private var tags0: [String] = []
    private var locked = false
    private var pendingDir: URL?       // 未保存的文稿选好的位置（关弹窗时一起存）

    var isShown: Bool { popover?.isShown ?? false }

    func show(relativeTo rect: NSRect, of view: NSView, fileURL: URL?, untitledName: String) {
        if let p = popover, p.isShown { p.performClose(nil); return }
        cancelled = false
        representedDocument = controller?.document
        pendingDir = nil
        self.fileURL = fileURL
        if let url = fileURL {
            ext = url.pathExtension.isEmpty ? "md" : url.pathExtension
            stem0 = url.deletingPathExtension().lastPathComponent
            tags0 = (try? url.resourceValues(forKeys: [.tagNamesKey]))?.tagNames ?? []
            locked = ((try? FileManager.default.attributesOfItem(atPath: url.path))?[.immutable] as? Bool) ?? false
        } else {
            let knownExts = Set(["md", "markdown", "mdown", "mkd", "txt"])
            let rawExt = (untitledName as NSString).pathExtension
            if !rawExt.isEmpty, knownExts.contains(rawExt.lowercased()) {
                ext = rawExt
                stem0 = (untitledName as NSString).deletingPathExtension
            } else {
                ext = "md"
                stem0 = untitledName
            }
            tags0 = []
            locked = false
        }

        // ---- 控件
        nameField = NSTextField(string: stem0)
        nameField.delegate = self
        nameField.lineBreakMode = .byTruncatingTail
        nameField.translatesAutoresizingMaskIntoConstraints = false
        nameField.widthAnchor.constraint(equalToConstant: 270).isActive = true

        tagsField = NSTokenField()
        tagsField.objectValue = tags0
        tagsField.delegate = self
        tagsField.translatesAutoresizingMaskIntoConstraints = false
        tagsField.widthAnchor.constraint(equalToConstant: 270).isActive = true

        wherePopup = NSPopUpButton(frame: .zero, pullsDown: false)
        wherePopup.menu = buildWhereMenu()
        wherePopup.selectItem(at: 0)
        wherePopup.translatesAutoresizingMaskIntoConstraints = false
        wherePopup.widthAnchor.constraint(equalToConstant: 238).isActive = true

        lockButton = NSButton(image: lockImage(), target: self, action: #selector(toggleLock))
        lockButton.isBordered = false
        lockButton.toolTip = L("锁定")
        lockButton.isEnabled = fileURL != nil

        let whereRow = NSStackView(views: [wherePopup, lockButton])
        whereRow.orientation = .horizontal
        whereRow.spacing = 8

        func label(_ s: String) -> NSTextField {
            let t = NSTextField(labelWithString: s)
            t.alignment = .right
            t.textColor = .secondaryLabelColor
            return t
        }
        let grid = NSGridView(views: [
            [label(L("名称：")), nameField],
            [label(L("标签：")), tagsField],
            [label(L("位置：")), whereRow]
        ])
        grid.rowSpacing = 10
        grid.columnSpacing = 8
        grid.column(at: 0).xPlacement = .trailing
        grid.rowAlignment = .firstBaseline
        grid.translatesAutoresizingMaskIntoConstraints = false

        let box = NSView()
        box.addSubview(grid)
        NSLayoutConstraint.activate([
            grid.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 16),
            grid.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -16),
            grid.topAnchor.constraint(equalTo: box.topAnchor, constant: 14),
            grid.bottomAnchor.constraint(equalTo: box.bottomAnchor, constant: -14)
        ])
        let vc = NSViewController()
        vc.view = box

        let p = NSPopover()
        p.contentViewController = vc
        p.behavior = .transient
        p.animates = true
        p.delegate = self
        popover = p
        // 弹在标题正下方：preferredEdge 是相对 view 的坐标系说的，翻转坐标系里 maxY 才是下方
        p.show(relativeTo: rect, of: view, preferredEdge: view.isFlipped ? .maxY : .minY)
        box.window?.makeFirstResponder(nameField)
        nameField.currentEditor()?.selectAll(nil)
    }

    // ---- 位置菜单：当前所在文件夹 + 常用位置 + 其他…
    private func buildWhereMenu() -> NSMenu {
        let menu = NSMenu()
        let fm = FileManager.default
        var seen = Set<String>()
        func add(_ u: URL) {
            let path = u.standardizedFileURL.path
            guard !seen.contains(path), fm.fileExists(atPath: path) else { return }
            seen.insert(path)
            let item = NSMenuItem(title: fm.displayName(atPath: path), action: #selector(pickDir(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = u
            let icon = NSWorkspace.shared.icon(forFile: path)
            icon.size = NSSize(width: 16, height: 16)
            item.image = icon
            item.toolTip = path
            menu.addItem(item)
        }
        if let url = fileURL {
            add(url.deletingLastPathComponent())
        } else {
            let item = NSMenuItem(title: L("未保存"), action: nil, keyEquivalent: "")
            item.isEnabled = false
            menu.addItem(item)
        }
        menu.addItem(.separator())
        let home = fm.homeDirectoryForCurrentUser
        let icloud = home.appendingPathComponent("Library/Mobile Documents/com~apple~CloudDocs")
        for u in [home.appendingPathComponent("Desktop"), home.appendingPathComponent("Documents"),
                  home.appendingPathComponent("Downloads"), icloud] { add(u) }
        if let last = controller?.lastDir { add(last) }
        menu.addItem(.separator())
        let other = NSMenuItem(title: L("其他…"), action: #selector(pickOther), keyEquivalent: "")
        other.target = self
        menu.addItem(other)
        return menu
    }

    @objc private func pickDir(_ sender: NSMenuItem) {
        guard let dir = sender.representedObject as? URL else { return }
        choose(dir)
    }

    @objc private func pickOther() {
        // 打开面板期间别让弹窗因失去焦点自己关掉
        popover?.behavior = .applicationDefined
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.prompt = L("选择")
        panel.message = L("选择位置")
        panel.directoryURL = fileURL?.deletingLastPathComponent() ?? controller?.lastDir
        let resp = panel.runModal()
        popover?.behavior = .transient
        if resp == .OK, let dir = panel.url { choose(dir) }
        else { wherePopup.selectItem(at: 0) }
    }

    private func choose(_ dir: URL) {
        if let url = fileURL {
            if dir.standardizedFileURL.path == url.deletingLastPathComponent().standardizedFileURL.path { return }
            let dest = dir.appendingPathComponent(url.lastPathComponent)
            move(to: dest) { ok in
                if ok {
                    self.fileURL = dest
                    self.wherePopup.menu = self.buildWhereMenu()
                    self.wherePopup.selectItem(at: 0)
                } else {
                    self.wherePopup.selectItem(at: 0)
                }
            }
        } else {
            pendingDir = dir
            // 未保存：在菜单最上面显示选中的位置
            let menu = buildWhereMenu()
            menu.removeItem(at: 0)
            let item = NSMenuItem(title: FileManager.default.displayName(atPath: dir.path), action: nil, keyEquivalent: "")
            let icon = NSWorkspace.shared.icon(forFile: dir.path)
            icon.size = NSSize(width: 16, height: 16)
            item.image = icon
            menu.insertItem(item, at: 0)
            wherePopup.menu = menu
            wherePopup.selectItem(at: 0)
        }
    }

    private func lockImage() -> NSImage {
        let name = locked ? "lock.fill" : "lock.open"
        return NSImage(systemSymbolName: name, accessibilityDescription: L("锁定")) ?? NSImage()
    }

    @objc private func toggleLock() {
        guard let url = fileURL else { return }
        do {
            try FileManager.default.setAttributes([.immutable: !locked], ofItemAtPath: url.path)
            locked.toggle()
            lockButton.image = lockImage()
        } catch {
            NSAlert(error: error).runModal()
        }
    }

    // ---- 名称框里 Enter = 应用并关闭，Esc = 放弃本次修改
    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        guard control === nameField else { return false }
        if commandSelector == #selector(NSResponder.insertNewline(_:)) {
            popover?.performClose(nil)
            return true
        }
        if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
            cancelled = true
            popover?.performClose(nil)
            return true
        }
        return false
    }

    func popoverDidClose(_ notification: Notification) {
        defer { popover = nil; representedDocument = nil }
        if cancelled { return }
        apply()
    }

    private func currentTags() -> [String] {
        let raw = (tagsField.objectValue as? [Any]) ?? []
        return raw.map { "\($0)".trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }

    private func newFileName() -> String? {
        var typed = nameField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        typed = typed.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
        if typed.isEmpty { return nil }
        let lower = typed.lowercased()
        for e in [".md", ".markdown", ".mdown", ".mkd", ".txt"] where lower.hasSuffix(e) { return typed }
        return typed + "." + ext
    }

    private func apply() {
        let tags = currentTags()
        if let url = fileURL {
            let tagsChanged = (tags != tags0)
            if let name = newFileName(), name != url.lastPathComponent {
                let dest = url.deletingLastPathComponent().appendingPathComponent(name)
                move(to: dest) { ok in
                    if ok && tagsChanged { self.setTags(tags, on: dest) }
                }
            } else if tagsChanged {
                setTags(tags, on: url)
            }
            return
        }
        // 未保存的文稿
        let origName = stem0 + "." + ext
        let name = newFileName() ?? origName
        if let dir = pendingDir {
            let dest = dir.appendingPathComponent(name)
            if FileManager.default.fileExists(atPath: dest.path) {
                showError(NSError(domain: NSCocoaErrorDomain, code: NSFileWriteFileExistsError,
                                  userInfo: [NSFilePathErrorKey: dest.path]))
                return
            }
            representedDocument?.save(to: dest, ofType: MARKDOWN_TYPE, for: .saveAsOperation) { err in
                if let err = err { self.showError(err); return }
                if !tags.isEmpty { self.setTags(tags, on: dest) }
            }
        } else if name != origName, let doc = representedDocument {
            controller?.renameUntitled(to: name, for: doc)
        }
    }

    private func move(to dest: URL, done: @escaping (Bool) -> Void) {
        guard let doc = representedDocument else { done(false); return }
        doc.move(to: dest) { err in
            if let err = err { self.showError(err); done(false) } else { done(true) }
        }
    }

    private func setTags(_ tags: [String], on url: URL) {
        do {
            try (url as NSURL).setResourceValue(tags, forKey: .tagNamesKey)
        } catch {
            showError(error)
        }
    }

    private func showError(_ error: Error) {
        DispatchQueue.main.async { NSAlert(error: error).runModal() }
    }
}
