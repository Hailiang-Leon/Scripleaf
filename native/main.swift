// ============================================================
//  main.swift — Scripleaf 原生壳（AppKit + WKWebView）
//
//  职责：窗口、菜单、原生文件对话框、图片落盘、导出 HTML/PDF。
//  前端通过 window.webkit.messageHandlers.bridge 调用，回调走
//  window.__bridgeResolve(id, ok, payload)。
// ============================================================
import Cocoa
import WebKit
import UniformTypeIdentifiers

let APP_NAME = "Scripleaf"

private func fileTypes(_ extensions: [String]) -> [UTType] {
    extensions.compactMap { UTType(filenameExtension: $0) }
}

// MARK: - 可拖拽的标题栏条（内容铺满窗口，靠它拖动窗口）
final class DragStripView: NSView {
    /// 顶栏里可点的矩形（网页坐标：左上角原点，单位 pt），由前端 Bridge.setDragHoles 报过来。
    /// 点在这些矩形里时拖动条不接，事件落到下面的 WKWebView；其余地方照常拖窗口。
    var holes: [CGRect] = []

    override var mouseDownCanMoveWindow: Bool { true }

    override func hitTest(_ point: NSPoint) -> NSView? {
        let p = convert(point, from: superview)
        guard bounds.contains(p) else { return nil }
        let fromTop = CGPoint(x: p.x, y: bounds.height - p.y)
        for r in holes where r.contains(fromTop) { return nil }
        return self
    }

    override func mouseDown(with event: NSEvent) {
        // 双击标题栏：按「系统设置 → 桌面与程序坞 → 连按窗口标题栏以…」的选择缩放或最小化
        if event.clickCount == 2 {
            let action = UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") ?? "Maximize"
            if action == "Minimize" { window?.miniaturize(nil) }
            else if action != "None" { window?.zoom(nil) }
            return
        }
        window?.performDrag(with: event)
    }
}

// MARK: - 应用控制器
/// 可自定义快捷键的菜单项 identifier 前缀，后面接 app/js/keys.js 里的命令 id
let KEY_ID_PREFIX = "scripleaf.cmd."

final class AppController: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, NSMenuDelegate {
    var recentMenu: NSMenu?
    var window: NSWindow!
    var webView: WKWebView!
    private let previewImages = PreviewImages()
    private let frontendURL = Bundle.main.resourceURL?.appendingPathComponent("app/index.html")
    var dragStrip: DragStripView?
    // 标题栏文稿弹窗（document.swift）：窗口控制器 + 当前标签对应的文稿
    var windowController: NSWindowController!
    var document: ScripleafDocument?
    var docTabId = ""
    var docName = ""
    var docFileName = ""
    var docDirty = false
    let titlePopover = TitlePopover()
    var isDirty = false
    var viewFocusOn = false          // 专注 / 打字机模式的状态，菜单项据此打勾
    var viewTypewriterOn = false
    var viewReadOnlyOn = false
    // 前端经 viewState 报来的其余状态：菜单打勾、「主题」菜单里的自定义主题、窗口深浅
    var viewSourceOn = false
    var viewSplitOn = false
    var viewSidebarOn = false
    var viewStrictOn = false
    var viewTheme = "github"
    var viewUserThemes: [(id: String, name: String)] = []
    var viewDark: Bool? = nil        // nil = 还没收到前端报告，窗口先跟系统
    var themeMenuRef: NSMenu?
    let builtinThemeCount = 6
    var currentFile: String?
    var pendingOpens: [String] = []
    private var frontendReady = false
    var lastDir: URL?
    var createdFolders = Set<String>()
    private var pendingPrintId: String?

    // ---------- 启动 ----------
    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        buildWindow()
        loadFrontend()
        installKeyMonitor()
        // 切回本应用时让前端检查当前文件有没有被别的程序改过
        NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification,
                                               object: nil, queue: .main) { [weak self] _ in
            self?.js("window.ScripleafCmd && ScripleafCmd.checkDisk && ScripleafCmd.checkDisk()")
        }
        // macOS 切浅色 / 深色：通知前端（「跟随系统」主题用）。系统外观取 NSApp 的，
        // 窗口自己的外观是我们按主题强制的，不能当系统外观用。
        DistributedNotificationCenter.default().addObserver(
            forName: Notification.Name("AppleInterfaceThemeChangedNotification"),
            object: nil, queue: .main) { [weak self] _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                self?.js("window.ScripleafCmd && ScripleafCmd.systemAppearanceChanged && ScripleafCmd.systemAppearanceChanged()")
            }
        }
        NSApp.activate(ignoringOtherApps: true)
    }

    // WKWebView 自己吞掉了 ⌘F（WebKit 的 find 处理），页面里根本收不到 keydown，
    // 所以查找/替换必须在原生层抢在它前面接。
    func installKeyMonitor() {
        NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] ev in
            guard let self = self else { return ev }
            let flags = ev.modifierFlags.intersection(.deviceIndependentFlagsMask)
            let key = (ev.charactersIgnoringModifiers ?? "").lowercased()
            // 只接纯 ⌘F；⌥⌘F 按 Typora 是「全屏」（走视图菜单），替换是 ⌘H（前端处理）
            if flags.contains(.command) && !flags.contains(.control) && !flags.contains(.option)
                && !flags.contains(.shift) && key == "f" {
                // 偏好里正在录制快捷键：WebKit 会吞掉 ⌘F，由这里转交给前端的录制框
                if self.keyRecording {
                    self.js("ScripleafCmd.recordCombo && ScripleafCmd.recordCombo('c+KeyF')")
                    return nil
                }
                if self.findOwnsCmdF() {
                    self.menuFind()
                    return nil
                }
                // ⌘F 被改给了别的命令：交给菜单按新的键位执行；没人用就放行
                if NSApp.mainMenu?.performKeyEquivalent(with: ev) == true { return nil }
                return ev
            }
            return ev
        }
    }

    func buildWindow() {
        let rect = NSRect(x: 0, y: 0, width: 1100, height: 780)
        window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.title = APP_NAME
        // 代码创建的 NSWindow 默认关闭即释放；控制器还强引用着它，关窗后再访问（右键「用 Scripleaf 打开」
        // 时前端会设标题）就是野指针崩溃。关窗只隐藏，需要时再显示出来。
        window.isReleasedWhenClosed = false
        window.titlebarAppearsTransparent = true
        // macOS 26 起系统标题一律靠左，所以系统标题隐藏，文件名由前端顶栏居中显示，
        // 点它弹出原生的 名称 / 标签 / 位置 弹窗（titlepopover.swift）
        window.titleVisibility = .hidden
        window.titlebarSeparatorStyle = .none
        window.minSize = NSSize(width: 720, height: 460)
        window.backgroundColor = NSColor.textBackgroundColor
        window.setFrameAutosaveName("ScripleafMainWindow")
        window.center()

        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(previewImages, forURLScheme: PreviewImages.scheme)
        let ucc = WKUserContentController()
        ucc.add(self, name: "bridge")
        config.userContentController = ucc

        webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        webView.autoresizingMask = [.width, .height]

        let container = NSView(frame: window.contentView!.bounds)
        container.autoresizingMask = [.width, .height]
        container.addSubview(webView)

        // 顶部 28pt 空白条用于拖动窗口
        let strip = DragStripView(frame: NSRect(x: 0, y: container.bounds.height - 28, width: container.bounds.width, height: 28))
        strip.autoresizingMask = [.width, .minYMargin]
        container.addSubview(strip, positioned: .above, relativeTo: webView)
        dragStrip = strip

        window.contentView = container
        windowController = NSWindowController(window: window)
        windowController.shouldCascadeWindows = false
        window.makeKeyAndOrderFront(nil)
    }

    func loadFrontend() {
        frontendReady = false
        guard let url = frontendURL else { return }
        webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
    }

    private func isFrontend(_ url: URL?) -> Bool {
        guard let url = url, url.isFileURL, let frontendURL = frontendURL else { return false }
        return url.resolvingSymlinksInPath().standardizedFileURL == frontendURL.resolvingSymlinksInPath().standardizedFileURL
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let allowed = action.targetFrame?.isMainFrame == true && isFrontend(action.request.url)
        decisionHandler(allowed ? .allow : .cancel)
    }

    // ---------- 菜单 ----------
    // 结构和快捷键对齐 Typora（macOS 默认键位）。编辑类命令统一调前端 ScripleafCmd.run('<id>')，
    // 命令 id 定义在 app/js/commands.js；快捷键前端也会处理（keydown 里 preventDefault 后这里不会重复触发），
    // 菜单上的键位主要用于显示和焦点不在网页时兜底。
    func buildMenu() {
        let main = NSMenu()
        let C: NSEvent.ModifierFlags = [.command]
        let CS: NSEvent.ModifierFlags = [.command, .shift]
        let CA: NSEvent.ModifierFlags = [.command, .option]
        let CT: NSEvent.ModifierFlags = [.command, .control]
        let fkey = { (n: Int) -> String in String(Character(UnicodeScalar(NSF1FunctionKey + n - 1)!)) }
        let up = String(Character(UnicodeScalar(NSUpArrowFunctionKey)!))
        let down = String(Character(UnicodeScalar(NSDownArrowFunctionKey)!))

        // 应用菜单
        let appMenu = top(main, APP_NAME)
        appMenu.addItem(withTitle: L("关于 ") + "\(APP_NAME)", action: #selector(showAbout), keyEquivalent: "")
            .target = self
        appMenu.addItem(.separator())
        addItem(appMenu, L("偏好设置…"), #selector(menuPreferences), ",")
        appMenu.addItem(.separator())
        // ⌘H 按 Typora 给了「替换」，隐藏不再占这个键
        appMenu.addItem(withTitle: L("隐藏 ") + "\(APP_NAME)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: L("退出 ") + "\(APP_NAME)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        // 文件
        let fileMenu = top(main, L("文件"))
        addItem(fileMenu, L("新建"), #selector(menuNew), "n", id: "new")
        addItem(fileMenu, L("新建标签页"), #selector(menuNewTab), "t", id: "new-tab")
        cmd(fileMenu, L("新建窗口"), id: "new-window", key: "n", mods: CS)
        fileMenu.addItem(.separator())
        addItem(fileMenu, L("打开…"), #selector(menuOpen), "o", id: "open")
        // Typora 没有单独的「打开文件夹」快捷键：⌘O 的面板文件和文件夹都能选
        addItem(fileMenu, L("打开文件夹…"), #selector(menuOpenFolder), "")
        // 打开最近文件：用系统的最近文档列表（Dock 图标右键也能看到），每次展开时现填
        let recent = sub(fileMenu, L("打开最近文件"))
        recent.delegate = self
        recentMenu = recent
        cmd(fileMenu, L("快速打开…"), id: "open-quickly", key: "o", mods: CS)
        addItem(fileMenu, L("重新打开已关闭的文件"), #selector(menuReopenClosed), "t", shift: true, id: "reopen-closed")
        addItem(fileMenu, L("恢复未保存的草稿…"), #selector(menuRecoverDrafts), "")
        fileMenu.addItem(.separator())
        addItem(fileMenu, L("保存"), #selector(menuSave), "s", id: "save")
        addItem(fileMenu, L("另存为…"), #selector(menuSaveAs), "s", shift: true, id: "save-as")
        addItem(fileMenu, L("撤销文件操作"), #selector(menuUndoFileOp), "")
        // 重命名 = 打开标题弹窗；移动到 = 走响应链交给当前文稿（NSDocument 自带的选位置面板）
        addItem(fileMenu, L("重命名…"), #selector(menuRename), "")
        fileMenu.addItem(withTitle: L("移动到…"), action: #selector(NSDocument.move(_:)), keyEquivalent: "")
        fileMenu.addItem(.separator())
        addItem(fileMenu, L("导入（Word / ODT / ePub / HTML / RST / LaTeX）…"), #selector(menuImport), "i", shift: true, id: "import")
        let exportMenu = sub(fileMenu, L("导出"))
        addItem(exportMenu, "PDF…", #selector(menuExportPDF), "p", shift: true, id: "export-pdf")
        addItem(exportMenu, L("PDF 选项…"), #selector(menuExportPDFOptions), "")
        exportMenu.addItem(.separator())
        addItem(exportMenu, "HTML…", #selector(menuExportHTML), "e", shift: true, id: "export-html")
        addItem(exportMenu, L("HTML（无样式）…"), #selector(menuExportHTMLPlain), "")
        addItem(exportMenu, L("HTML 选项…"), #selector(menuExportHTMLOptions), "")
        exportMenu.addItem(.separator())
        addItem(exportMenu, L("图片（PNG）…"), #selector(menuExportPNG), "")
        addItem(exportMenu, L("图片（JPEG）…"), #selector(menuExportJPEG), "")
        exportMenu.addItem(.separator())
        addItem(exportMenu, L("Word 文档（.docx）…"), #selector(menuExportDocx), "w", alt: true, id: "export-docx")
        addItem(exportMenu, L("OpenDocument（.odt）…"), #selector(menuExportOdt), "d", alt: true, id: "export-odt")
        addItem(exportMenu, L("RTF 富文本…"), #selector(menuExportRtf), "")
        // ⌥⌘B / ⌥⌘X 按 Typora 让给「公式块 / 任务列表」
        addItem(exportMenu, L("ePub 电子书…"), #selector(menuExportEpub), "")
        addItem(exportMenu, L("LaTeX 源码（.tex）…"), #selector(menuExportLatex), "")
        addItem(exportMenu, L("MediaWiki 源码…"), #selector(menuExportWiki), "")
        addItem(exportMenu, L("reStructuredText（.rst）…"), #selector(menuExportRst), "")
        addItem(exportMenu, L("Textile 源码…"), #selector(menuExportTextile), "")
        addItem(exportMenu, L("OPML 大纲…"), #selector(menuExportOpml), "")
        exportMenu.addItem(.separator())
        addItem(exportMenu, L("RevealJS 幻灯片…"), #selector(menuExportReveal), "")
        cmd(fileMenu, L("打印…"), id: "print", key: "p", mods: C)
        fileMenu.addItem(.separator())
        // ⌘W 关标签页（和 Typora、Safari 一致），关窗口退到 ⇧⌘W
        addItem(fileMenu, L("关闭标签页"), #selector(menuCloseTab), "w", id: "close-tab")
        addItem(fileMenu, L("关闭窗口"), #selector(NSWindow.performClose(_:)), "w", shift: true)

        // 编辑
        let editMenu = top(main, L("编辑"))
        addItem(editMenu, L("撤销"), #selector(menuUndoEdit), "z")
        addItem(editMenu, L("重做"), #selector(menuRedoEdit), "z", shift: true)
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: L("剪切"), action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: L("复制"), action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: L("粘贴"), action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        cmd(editMenu, L("复制为纯文本"), id: "copy-plain")
        cmd(editMenu, L("复制为 Markdown"), id: "copy-md", key: "c", mods: CS)
        cmd(editMenu, L("复制为 HTML 代码"), id: "copy-html")
        cmd(editMenu, L("粘贴为纯文本"), id: "paste-plain", key: "v", mods: CS)
        editMenu.addItem(.separator())
        addItem(editMenu, L("全选"), #selector(menuSelectAll), "a")
        let selMenu = sub(editMenu, L("选择"))
        cmd(selMenu, L("选中段落 / 块"), id: "select-block")
        cmd(selMenu, L("选中行 / 句"), id: "select-line", key: "l", mods: C)
        cmd(selMenu, L("选中样式范围"), id: "select-scope", key: "e", mods: C)
        cmd(selMenu, L("选中单词"), id: "select-word", key: "d", mods: C)
        selMenu.addItem(.separator())
        cmd(selMenu, L("跳到顶部"), id: "jump-top", key: up, mods: C)
        cmd(selMenu, L("跳到选区"), id: "jump-selection", key: "j", mods: C)
        cmd(selMenu, L("跳到底部"), id: "jump-bottom", key: down, mods: C)
        selMenu.addItem(.separator())
        cmd(selMenu, L("上移段落 / 表格行"), id: "move-up", key: up, mods: [.option])
        cmd(selMenu, L("下移段落 / 表格行"), id: "move-down", key: down, mods: [.option])
        let delMenu = sub(editMenu, L("删除"))
        cmd(delMenu, L("删除单词"), id: "delete-word", key: "d", mods: CS)
        cmd(delMenu, L("删除当前行"), id: "delete-line")
        cmd(delMenu, L("删除段落 / 块"), id: "delete-block")
        editMenu.addItem(.separator())
        let findMenu = sub(editMenu, L("查找"))
        cmd(findMenu, L("查找…"), id: "find", key: "f", mods: C)
        cmd(findMenu, L("查找下一个"), id: "find-next", key: "g", mods: C)
        cmd(findMenu, L("查找上一个"), id: "find-prev", key: "g", mods: CS)
        cmd(findMenu, L("查找并替换…"), id: "replace", key: "h", mods: C)

        // 段落
        let paraMenu = top(main, L("段落"))
        for n in 1...6 { cmd(paraMenu, L("标题 ") + "\(n)", id: "heading-\(n)", key: "\(n)", mods: C) }
        cmd(paraMenu, L("段落"), id: "heading-0", key: "0", mods: C)
        paraMenu.addItem(.separator())
        cmd(paraMenu, L("提升标题级别"), id: "heading-up", key: "=", mods: C)
        cmd(paraMenu, L("降低标题级别"), id: "heading-down", key: "-", mods: C)
        paraMenu.addItem(.separator())
        let tblMenu = sub(paraMenu, L("表格"))
        cmd(tblMenu, L("插入表格…"), id: "table", key: "t", mods: CA)
        tblMenu.addItem(.separator())
        cmd(tblMenu, L("在上方插入行"), id: "table-row-above")
        cmd(tblMenu, L("在下方插入行"), id: "table-row-below")
        cmd(tblMenu, L("在左侧插入列"), id: "table-col-before")
        cmd(tblMenu, L("在右侧插入列"), id: "table-col-after")
        tblMenu.addItem(.separator())
        cmd(tblMenu, L("上移行"), id: "table-row-up")
        cmd(tblMenu, L("下移行"), id: "table-row-down")
        cmd(tblMenu, L("左移列"), id: "table-col-left")
        cmd(tblMenu, L("右移列"), id: "table-col-right")
        tblMenu.addItem(.separator())
        cmd(tblMenu, L("删除行"), id: "table-delete-row", key: "\u{8}", mods: CS)   // ⌘⇧⌫
        cmd(tblMenu, L("删除列"), id: "table-delete-col")
        tblMenu.addItem(.separator())
        cmd(tblMenu, L("复制表格"), id: "table-copy")
        cmd(tblMenu, L("整理表格源码"), id: "table-prettify")
        cmd(tblMenu, L("删除表格"), id: "table-delete")
        cmd(paraMenu, L("公式块"), id: "math-block", key: "b", mods: CA)
        cmd(paraMenu, L("代码块"), id: "code-fence", key: "c", mods: CA)
        let codeMenu = sub(paraMenu, L("代码工具"))
        cmd(codeMenu, L("复制代码内容"), id: "code-copy")
        cmd(codeMenu, L("自动缩进整段代码"), id: "code-reindent")
        let alertMenu = sub(paraMenu, L("提示块"))
        cmd(alertMenu, L("注意（Note）"), id: "alert-note")
        cmd(alertMenu, L("提示（Tip）"), id: "alert-tip")
        cmd(alertMenu, L("重要（Important）"), id: "alert-important")
        cmd(alertMenu, L("警告（Warning）"), id: "alert-warning")
        cmd(alertMenu, L("小心（Caution）"), id: "alert-caution")
        cmd(paraMenu, L("引用"), id: "quote", key: "q", mods: CA)
        paraMenu.addItem(.separator())
        cmd(paraMenu, L("有序列表"), id: "ol", key: "o", mods: CA)
        cmd(paraMenu, L("无序列表"), id: "ul", key: "u", mods: CA)
        cmd(paraMenu, L("任务列表"), id: "task", key: "x", mods: CA)
        let taskMenu = sub(paraMenu, L("任务状态"))
        cmd(taskMenu, L("切换完成状态"), id: "task-toggle")
        let indMenu = sub(paraMenu, L("列表缩进"))
        cmd(indMenu, L("缩进"), id: "indent", key: "[", mods: C)
        cmd(indMenu, L("取消缩进"), id: "outdent", key: "]", mods: C)
        paraMenu.addItem(.separator())
        cmd(paraMenu, L("在上方插入段落"), id: "para-before")
        cmd(paraMenu, L("在下方插入段落"), id: "para-after")
        paraMenu.addItem(.separator())
        cmd(paraMenu, L("链接引用"), id: "link-ref")
        cmd(paraMenu, L("脚注"), id: "footnote")
        cmd(paraMenu, L("水平分割线"), id: "hr", key: "-", mods: CA)
        cmd(paraMenu, L("内容目录"), id: "toc")
        cmd(paraMenu, L("YAML Front Matter"), id: "front-matter")

        // 格式
        let fmtMenu = top(main, L("格式"))
        cmd(fmtMenu, L("加粗"), id: "strong", key: "b", mods: C)
        cmd(fmtMenu, L("斜体"), id: "emphasis", key: "i", mods: C)
        cmd(fmtMenu, L("下划线"), id: "underline", key: "u", mods: C)
        cmd(fmtMenu, L("代码"), id: "code", key: "`", mods: CS)
        cmd(fmtMenu, L("删除线"), id: "strike", key: "`", mods: [.control, .shift])
        cmd(fmtMenu, L("高亮"), id: "highlight", key: "h", mods: CS)
        cmd(fmtMenu, L("注释"), id: "comment", key: "-", mods: [.control])
        fmtMenu.addItem(.separator())
        cmd(fmtMenu, L("超链接"), id: "link", key: "k", mods: C)
        let imgMenu = sub(fmtMenu, L("图片"))
        let insImg = NSMenuItem(title: L("插入图片…"), action: #selector(menuInsertImage), keyEquivalent: "i")
        insImg.keyEquivalentModifierMask = CT
        insImg.target = self
        insImg.identifier = NSUserInterfaceItemIdentifier(KEY_ID_PREFIX + "insert-image")
        imgMenu.addItem(insImg)
        imgMenu.addItem(.separator())
        addItem(imgMenu, L("整理全部图片到 assets…"), #selector(menuMoveImages), "")
        addItem(imgMenu, L("下载全部远程图片…"), #selector(menuDownloadImages), "")
        fmtMenu.addItem(.separator())
        cmd(fmtMenu, L("清除格式"), id: "clear-format", key: "\\", mods: C)

        // 视图
        let viewMenu = top(main, L("视图"))
        cmd(viewMenu, L("源码模式"), id: "source", key: "/", mods: C)
        cmd(viewMenu, L("分栏：源码 + 预览"), id: "split", key: "/", mods: CA)
        viewMenu.addItem(.separator())
        cmd(viewMenu, L("专注模式"), id: "focus", key: fkey(8), mods: [])
        cmd(viewMenu, L("打字机模式"), id: "typewriter", key: fkey(9), mods: [])
        cmd(viewMenu, L("只读模式"), id: "readonly", key: "r", mods: CA)
        viewMenu.addItem(.separator())
        cmd(viewMenu, L("切换侧边栏"), id: "sidebar", key: "l", mods: CS)
        cmd(viewMenu, L("大纲"), id: "panel-outline", key: "1", mods: CT)
        cmd(viewMenu, L("反向链接"), id: "panel-links", key: "2", mods: CT)
        cmd(viewMenu, L("文件树"), id: "panel-files", key: "3", mods: CT)
        cmd(viewMenu, L("搜索"), id: "panel-search", key: "f", mods: CS)
        viewMenu.addItem(.separator())
        cmd(viewMenu, L("实际大小"), id: "zoom-reset", key: "0", mods: CT)
        cmd(viewMenu, L("放大"), id: "zoom-in", key: "=", mods: CT)
        cmd(viewMenu, L("缩小"), id: "zoom-out", key: "-", mods: CT)
        viewMenu.addItem(.separator())
        // 严格模式是纯动作项，当前状态看偏好面板里的勾
        cmd(viewMenu, L("严格模式"), id: "strict")
        viewMenu.addItem(.separator())
        let fs = NSMenuItem(title: L("进入全屏幕"), action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fs.keyEquivalentModifierMask = CA
        viewMenu.addItem(fs)

        // 主题
        let themeMenu = top(main, L("主题"))
        for (id, name) in [("github", "GitHub"), ("gothic", "Gothic"), ("newsprint", "Newsprint"),
                           ("night", "Night"), ("pixyll", "Pixyll"), ("whitey", "Whitey")] {
            cmd(themeMenu, name, id: "theme-\(id)")
        }
        themeMenuRef = themeMenu

        // 窗口
        let winMenu = top(main, L("窗口"))
        winMenu.addItem(withTitle: L("最小化"), action: #selector(NSWindow.miniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: L("缩放"), action: #selector(NSWindow.zoom(_:)), keyEquivalent: "")
        winMenu.addItem(.separator())
        cmd(winMenu, L("切换已打开的文档"), id: "next-doc", key: "`", mods: C)
        NSApp.windowsMenu = winMenu

        NSApp.mainMenu = main
        applyKeymap(savedKeymap())
    }

    // ---------- 文本编码 / 导出位置（偏好设置 → 文件、导出）----------
    // 读：UTF-8 → 带 BOM 的 UTF-16 → GB18030（GBK 的超集），都不行才报错。
    // 写：keepEncoding 时沿用这个文件读进来时的编码（内容编不进去就退回 UTF-8），否则一律 UTF-8。
    var fileEncodings: [String: String.Encoding] = [:]
    var keepEncoding = true
    var exportDirMode = "last"
    func readTextFile(_ path: String) throws -> (String, String.Encoding) {
        try FileTargets.readText(URL(fileURLWithPath: path))
    }

    func encodingName(_ e: String.Encoding) -> String {
        if e == .utf8 { return "UTF-8" }
        if e == .utf16 { return "UTF-16" }
        if e == FileTargets.gb18030 { return "GB18030" }
        return String(describing: e)
    }

    /// 文件或文件夹被改名 / 移动：把「原文件编码」的记录跟着搬到新路径（文件夹则搬下属所有路径）
    func migrateEncodings(from old: String, to new: String) {
        let prefix = old.hasSuffix("/") ? old : old + "/"
        for (k, v) in fileEncodings where k == old || k.hasPrefix(prefix) {
            fileEncodings.removeValue(forKey: k)
            fileEncodings[new + k.dropFirst(old.count)] = v
        }
    }

    func scanWorkspace(_ url: URL) -> [Node] {
        let fm = FileManager.default
        createdFolders = createdFolders.filter { path in
            var isDir: ObjCBool = false
            return fm.fileExists(atPath: path, isDirectory: &isDir) && isDir.boolValue
        }
        return WorkspaceTree.scan(url, keepEmpty: createdFolders)
    }

    func migrateCreatedFolders(from old: String, to new: String) {
        let oldPath = URL(fileURLWithPath: old).standardizedFileURL.path
        let newPath = URL(fileURLWithPath: new).standardizedFileURL.path
        let prefix = oldPath.hasSuffix("/") ? oldPath : oldPath + "/"
        var next = Set<String>()
        for k in createdFolders {
            if k == oldPath || k.hasPrefix(prefix) {
                next.insert(newPath + k.dropFirst(oldPath.count))
            } else {
                next.insert(k)
            }
        }
        createdFolders = next
    }

    func removeCreatedFolders(under path: String) {
        let root = URL(fileURLWithPath: path).standardizedFileURL.path
        let prefix = root.hasSuffix("/") ? root : root + "/"
        createdFolders = createdFolders.filter { $0 != root && !$0.hasPrefix(prefix) }
    }

    /// 打开或保存文档只授权文档自身目录。正文、front matter 和图片链接都不是授权来源。
    /// 外部图片由用户选图、打开工作区或明确选择图片文件夹后授权。
    func allowDocumentMedia(filePath: String, content: String) {
        let docDir = URL(fileURLWithPath: filePath).deletingLastPathComponent().standardizedFileURL
        previewImages.allowDirectory(docDir)
    }

    /// 写文本文件；src 是这份内容原来来自哪个文件（另存为时是旧路径），按它的编码写
    @discardableResult
    func writeTextFile(_ content: String, to path: String, encodingOf src: String?,
                       requireExisting: Bool = false, expectedRevision: String? = nil) throws -> String.Encoding {
        var enc: String.Encoding = .utf8
        if keepEncoding, let s = src, let e = fileEncodings[s], content.data(using: e) != nil { enc = e }
        let url = URL(fileURLWithPath: path)
        let presenter = document?.fileURL?.path == path ? document : nil
        try FileTargets.writeText(content, to: url, encoding: enc, requireExisting: requireExisting,
                                  expectedRevision: expectedRevision, presenter: presenter)
        fileEncodings[path] = enc
        return enc
    }

    func savedFile(_ url: URL, content: String? = nil) -> [String: Any] {
        var result: [String: Any] = ["path": url.path]
        if let content { result["revision"] = FileTargets.revision(content) }
        if let values = try? url.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey]),
           let mtime = values.contentModificationDate, let size = values.fileSize {
            result["mtime"] = mtime.timeIntervalSince1970
            result["size"] = size
        }
        return result
    }

    /// 导出的保存面板打开在哪：偏好选了「当前文档所在的文件夹」且文档已保存时用它，否则用上次的位置
    func exportStartDir() -> URL? {
        if exportDirMode == "doc", let cur = currentFile, !cur.isEmpty {
            return URL(fileURLWithPath: cur).deletingLastPathComponent()
        }
        return lastDir
    }

    // ---------- 自定义快捷键（偏好设置 → 快捷键）----------
    // 前端只存「改过的」{ 命令 id: 组合键 | "" }；这里按菜单项的 identifier 改键位，
    // 没改过的项还原成 buildMenu 时的默认值。组合键写法见 app/js/keys.js：
    // 修饰键 c(⌘) a(⌥) s(⇧) t(⌃) + "+" + KeyboardEvent.code，例如 "cs+KeyB"。
    var menuKeyDefaults: [String: (String, NSEvent.ModifierFlags)] = [:]
    var keyRecording = false

    func savedKeymap() -> [String: String] {
        return (UserDefaults.standard.dictionary(forKey: "ScripleafKeymap") as? [String: String]) ?? [:]
    }

    func eachMenuItem(_ menu: NSMenu?, _ fn: (NSMenuItem) -> Void) {
        guard let menu = menu else { return }
        for item in menu.items {
            fn(item)
            if let sub = item.submenu { eachMenuItem(sub, fn) }
        }
    }

    func applyKeymap(_ map: [String: String]) {
        eachMenuItem(NSApp.mainMenu) { item in
            guard let raw = item.identifier?.rawValue, raw.hasPrefix(KEY_ID_PREFIX) else { return }
            let id = String(raw.dropFirst(KEY_ID_PREFIX.count))
            if menuKeyDefaults[id] == nil {
                menuKeyDefaults[id] = (item.keyEquivalent, item.keyEquivalentModifierMask)
            }
            if let combo = map[id] {
                if let parsed = keyEquivalent(fromCombo: combo) {
                    item.keyEquivalent = parsed.0
                    item.keyEquivalentModifierMask = parsed.1
                } else {
                    // "" = 用户取消了这个命令的快捷键；认不出的组合也按取消处理，不留旧键
                    item.keyEquivalent = ""
                    item.keyEquivalentModifierMask = []
                }
            } else if let def = menuKeyDefaults[id] {
                item.keyEquivalent = def.0
                item.keyEquivalentModifierMask = def.1
            }
        }
    }

    func keyEquivalent(fromCombo combo: String) -> (String, NSEvent.ModifierFlags)? {
        if combo.isEmpty { return nil }
        var mods = ""
        var code = combo
        if let plus = combo.firstIndex(of: "+") {
            mods = String(combo[..<plus])
            code = String(combo[combo.index(after: plus)...])
        }
        var mask: NSEvent.ModifierFlags = []
        if mods.contains("c") { mask.insert(.command) }
        if mods.contains("a") { mask.insert(.option) }
        if mods.contains("s") { mask.insert(.shift) }
        if mods.contains("t") { mask.insert(.control) }
        let fn = { (u: Int) -> String in String(Character(UnicodeScalar(u)!)) }
        var key = ""
        if code.hasPrefix("Key"), code.count == 4 {
            key = code.suffix(1).lowercased()
        } else if code.hasPrefix("Digit"), code.count == 6 {
            key = String(code.suffix(1))
        } else if code.hasPrefix("F"), let n = Int(code.dropFirst()), n >= 1, n <= 19 {
            key = fn(NSF1FunctionKey + n - 1)
        } else {
            let table: [String: String] = [
                "Equal": "=", "Minus": "-", "BracketLeft": "[", "BracketRight": "]",
                "Backslash": "\\", "Slash": "/", "Backquote": "`", "Comma": ",", "Period": ".",
                "Semicolon": ";", "Quote": "'", "Space": " ", "Enter": "\r", "Tab": "\t",
                "Backspace": "\u{8}", "Escape": "\u{1b}",
                "ArrowUp": fn(NSUpArrowFunctionKey), "ArrowDown": fn(NSDownArrowFunctionKey),
                "ArrowLeft": fn(NSLeftArrowFunctionKey), "ArrowRight": fn(NSRightArrowFunctionKey),
                "Delete": fn(NSDeleteFunctionKey), "Home": fn(NSHomeFunctionKey), "End": fn(NSEndFunctionKey),
                "PageUp": fn(NSPageUpFunctionKey), "PageDown": fn(NSPageDownFunctionKey)
            ]
            guard let k = table[code] else { return nil }
            key = k
        }
        return (key, mask)
    }

    /// 当前绑在纯 ⌘F 上的是不是「查找」（默认是；用户可能改给了别的命令）
    func findOwnsCmdF() -> Bool {
        var owns = false
        eachMenuItem(NSApp.mainMenu) { item in
            if item.identifier?.rawValue == KEY_ID_PREFIX + "find"
                && item.keyEquivalent == "f" && item.keyEquivalentModifierMask == [.command] { owns = true }
        }
        return owns
    }

    /// 菜单栏上的一级菜单
    func top(_ main: NSMenu, _ title: String) -> NSMenu {
        let item = NSMenuItem()
        main.addItem(item)
        let m = NSMenu(title: title)
        item.submenu = m
        return m
    }

    /// 子菜单
    func sub(_ menu: NSMenu, _ title: String) -> NSMenu {
        let m = NSMenu(title: title)
        let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        item.submenu = m
        menu.addItem(item)
        return m
    }

    /// 调前端命令的菜单项：ScripleafCmd.run(id)，id 见 app/js/commands.js
    @discardableResult
    func cmd(_ menu: NSMenu, _ title: String, id: String, key: String = "",
             mods: NSEvent.ModifierFlags = [.command]) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: #selector(menuRun(_:)), keyEquivalent: key)
        item.keyEquivalentModifierMask = key.isEmpty ? [] : mods
        item.representedObject = id
        item.identifier = NSUserInterfaceItemIdentifier(KEY_ID_PREFIX + id)
        item.target = self
        menu.addItem(item)
        return item
    }

    private static let readonlyAllowedIds: Set<String> = [
        "new", "new-tab", "new-window", "open", "open-quickly", "reopen-closed",
        "save", "save-as", "export-pdf", "export-html", "export-docx", "export-odt",
        "print", "close-tab", "copy-plain", "copy-md", "copy-html",
        "select-block", "select-line", "select-scope", "select-word",
        "jump-top", "jump-selection", "jump-bottom",
        "find", "find-next", "find-prev", "code-copy", "table-copy",
        "sidebar", "panel-outline", "panel-links", "panel-files", "panel-search",
        "source", "split", "focus", "typewriter", "readonly", "strict",
        "zoom-reset", "zoom-in", "zoom-out", "next-doc"
    ]

    // 专注 / 打字机模式在视图菜单里显示勾；只读时同步置灰修改类菜单项
    @objc func validateMenuItem(_ item: NSMenuItem) -> Bool {
        switch item.identifier?.rawValue {
        case KEY_ID_PREFIX + "focus": item.state = viewFocusOn ? .on : .off
        case KEY_ID_PREFIX + "typewriter": item.state = viewTypewriterOn ? .on : .off
        case KEY_ID_PREFIX + "readonly": item.state = viewReadOnlyOn ? .on : .off
        case KEY_ID_PREFIX + "source": item.state = viewSourceOn ? .on : .off
        case KEY_ID_PREFIX + "split": item.state = viewSplitOn ? .on : .off
        case KEY_ID_PREFIX + "sidebar": item.state = viewSidebarOn ? .on : .off
        case KEY_ID_PREFIX + "strict": item.state = viewStrictOn ? .on : .off
        default:
            // 「主题」菜单：当前主题打勾（内置 theme-xxx，自定义 theme-user:xxx.css）
            if let raw = item.identifier?.rawValue, raw.hasPrefix(KEY_ID_PREFIX + "theme-") {
                let id = String(raw.dropFirst((KEY_ID_PREFIX + "theme-").count))
                item.state = (id == viewTheme) ? .on : .off
            }
        }
        if viewReadOnlyOn {
            if let raw = item.identifier?.rawValue, raw.hasPrefix(KEY_ID_PREFIX) {
                let cmdId = String(raw.dropFirst(KEY_ID_PREFIX.count))
                if !cmdId.hasPrefix("theme-") && !Self.readonlyAllowedIds.contains(cmdId) {
                    return false
                }
            } else if item.action == #selector(menuUndoEdit)
                        || item.action == #selector(menuRedoEdit)
                        || item.action == #selector(menuMoveImages)
                        || item.action == #selector(menuDownloadImages) {
                return false
            }
        }
        return true
    }

    /// 「主题」菜单里内置 6 套之后跟着用户主题目录里的 .css；列表变了才重建
    func rebuildUserThemeItems() {
        guard let menu = themeMenuRef else { return }
        while menu.numberOfItems > builtinThemeCount { menu.removeItem(at: menu.numberOfItems - 1) }
        if viewUserThemes.isEmpty { return }
        menu.addItem(.separator())
        for t in viewUserThemes {
            let item = NSMenuItem(title: t.name, action: #selector(menuUserTheme(_:)), keyEquivalent: "")
            item.representedObject = "user:" + t.id
            item.identifier = NSUserInterfaceItemIdentifier(KEY_ID_PREFIX + "theme-user:" + t.id)
            item.target = self
            menu.addItem(item)
        }
    }

    @objc func menuUserTheme(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        js("ScripleafCmd.setTheme(\(jsString(id)))")
    }

    /// 窗口外壳跟着编辑器主题的深浅：标题弹窗、保存面板、系统右键菜单都继承窗口的外观
    func applyWindowAppearance() {
        window.appearance = NSAppearance(named: (viewDark ?? false) ? .darkAqua : .aqua)
    }

    @objc func menuRun(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        js("ScripleafCmd.run(\(jsString(id)))")
    }

    @discardableResult
    func addItem(_ menu: NSMenu, _ title: String, _ action: Selector, _ key: String,
                 shift: Bool = false, alt: Bool = false, id: String? = nil) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
        var mask: NSEvent.ModifierFlags = [.command]
        if shift { mask.insert(.shift) }
        if alt { mask.insert(.option) }
        item.keyEquivalentModifierMask = mask
        item.target = self
        if let id = id { item.identifier = NSUserInterfaceItemIdentifier(KEY_ID_PREFIX + id) }
        menu.addItem(item)
        return item
    }

    /// 「关于」：用系统标准关于面板，显示图标 / 名称 / 版本 / 简介 / 版权。
    /// 版本和版权来自 Info.plist；简介放在 credits 里居中显示。
    @objc func showAbout() {
        let para = NSMutableParagraphStyle()
        para.alignment = .center
        para.paragraphSpacing = 10
        let gray: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 13),
            .foregroundColor: NSColor.secondaryLabelColor,
            .paragraphStyle: para,
        ]
        let credits = NSMutableAttributedString(string: L("一个简洁的 Markdown 编辑器"), attributes: gray)
        NSApp.orderFrontStandardAboutPanel(options: [
            .credits: credits,
            .applicationName: APP_NAME,
        ])
        NSApp.activate(ignoringOtherApps: true)
    }

    /* 用户主题目录：~/Library/Application Support/Scripleaf/themes。
     * 只认自己的目录 —— 不读、也不写别的软件（包括其它 Markdown 编辑器）的应用支持目录。 */
    func themesDir() -> URL {
        let fm = FileManager.default
        let base = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        let own = base.appendingPathComponent("Scripleaf/themes", isDirectory: true)
        if !fm.fileExists(atPath: own.path) {
            try? fm.createDirectory(at: own, withIntermediateDirectories: true)
        }
        return own
    }

    // ---------- 菜单动作 → 前端 ----------
    func js(_ code: String) {        DispatchQueue.main.async {
            self.webView.evaluateJavaScript(code) { _, err in
                if let err = err { NSLog("JS error: \(err.localizedDescription)") }
            }
        }
    }
    @objc func menuNew() { js("ScripleafCmd.newDoc()") }
    @objc func menuNewTab() { js("ScripleafCmd.newTab()") }
    @objc func menuCloseTab() { js("ScripleafCmd.closeTab()") }
    @objc func menuOpen() { js("ScripleafCmd.open()") }

    // ---------- 打开最近文件 ----------
    func noteRecent(_ url: URL) {
        DispatchQueue.main.async { NSDocumentController.shared.noteNewRecentDocumentURL(url) }
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        guard menu === recentMenu else { return }
        menu.removeAllItems()
        let urls = NSDocumentController.shared.recentDocumentURLs
        if urls.isEmpty {
            let none = NSMenuItem(title: L("没有最近使用的项目"), action: nil, keyEquivalent: "")
            none.isEnabled = false
            menu.addItem(none)
            return
        }
        for url in urls {
            let item = NSMenuItem(title: url.lastPathComponent, action: #selector(menuOpenRecent(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = url
            item.toolTip = url.path
            let icon = NSWorkspace.shared.icon(forFile: url.path)
            icon.size = NSSize(width: 16, height: 16)
            item.image = icon
            menu.addItem(item)
        }
        menu.addItem(.separator())
        let clear = NSMenuItem(title: L("清除菜单"), action: #selector(menuClearRecent), keyEquivalent: "")
        clear.target = self
        menu.addItem(clear)
    }

    @objc func menuOpenRecent(_ sender: NSMenuItem) {
        guard let url = sender.representedObject as? URL else { return }
        guard FileManager.default.fileExists(atPath: url.path) else {
            let alert = NSAlert()
            alert.messageText = L("找不到这个文件") + "：" + url.lastPathComponent
            alert.informativeText = url.path
            alert.beginSheetModal(for: window, completionHandler: nil)
            return
        }
        let data = try? JSONSerialization.data(withJSONObject: [url.path], options: [])
        let arg = data.flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
        js("ScripleafCmd.handleExternalOpen(\(arg)[0])")
    }

    @objc func menuClearRecent() { NSDocumentController.shared.clearRecentDocuments(nil) }
    @objc func menuOpenFolder() { js("ScripleafCmd.openFolder()") }
    @objc func menuImport() { js("ScripleafCmd.importFile()") }
    @objc func menuReopenClosed() { js("ScripleafCmd.reopenClosed()") }
    @objc func menuRecoverDrafts() { js("ScripleafCmd.recoverDrafts()") }
    @objc func menuUndoFileOp() { js("ScripleafCmd.undoFileOp()") }
    @objc func menuUndoEdit() { editHistory(redo: false) }
    @objc func menuRedoEdit() { editHistory(redo: true) }

    private func editHistory(redo: Bool) {
        if NSApp.keyWindow === window {
            js("ScripleafCmd.editUndo(\(redo))")
        } else {
            NSApp.sendAction(NSSelectorFromString(redo ? "redo:" : "undo:"), to: nil, from: self)
        }
    }

    @objc func menuSelectAll(_ sender: Any?) {
        if NSApp.keyWindow === window && !(window.firstResponder is NSTextView) {
            js("ScripleafCmd.selectAll()")
        } else {
            NSApp.sendAction(#selector(NSText.selectAll(_:)), to: nil, from: sender)
        }
    }
    @objc func menuInsertImage() { js("ScripleafCmd.insertImage()") }
    @objc func menuMoveImages() { js("ScripleafCmd.moveImages()") }
    @objc func menuDownloadImages() { js("ScripleafCmd.downloadImages()") }
    @objc func menuSave() { js("ScripleafCmd.save()") }
    @objc func menuSaveAs() { js("ScripleafCmd.saveAs()") }
    @objc func menuExportHTML() { js("ScripleafCmd.exportHTML()") }
    @objc func menuExportHTMLOptions() { js("ScripleafCmd.htmlOptions()") }
    @objc func menuExportHTMLPlain() { js("ScripleafCmd.exportHTMLPlain()") }
    @objc func menuExportPDF() { js("ScripleafCmd.exportPDF()") }
    @objc func menuExportPDFOptions() { js("ScripleafCmd.pdfOptions()") }
    @objc func menuExportPNG() { js("ScripleafCmd.exportImage('png')") }
    @objc func menuExportJPEG() { js("ScripleafCmd.exportImage('jpeg')") }
    @objc func menuExportDocx() { js("ScripleafCmd.exportDocx()") }
    @objc func menuExportOdt() { js("ScripleafCmd.exportDoc('odt')") }
    @objc func menuExportEpub() { js("ScripleafCmd.exportEpub()") }
    @objc func menuExportLatex() { js("ScripleafCmd.exportLatex()") }
    @objc func menuExportRtf() { js("ScripleafCmd.exportDoc('rtf')") }
    @objc func menuExportRst() { js("ScripleafCmd.exportDoc('rst')") }
    @objc func menuExportWiki() { js("ScripleafCmd.exportDoc('mediawiki')") }
    @objc func menuExportTextile() { js("ScripleafCmd.exportDoc('textile')") }
    @objc func menuExportOpml() { js("ScripleafCmd.exportDoc('opml')") }
    @objc func menuExportReveal() { js("ScripleafCmd.exportDoc('revealjs')") }
    @objc func menuToggleSidebar() { js("ScripleafCmd.toggleSidebar()") }
    @objc func menuToggleSplit() { js("ScripleafCmd.toggleSplit()") }
    @objc func menuToggleSource() { js("ScripleafCmd.toggleSource()") }
    @objc func menuToggleFocus() { js("ScripleafCmd.toggleFocus()") }
    @objc func menuToggleTypewriter() { js("ScripleafCmd.toggleTypewriter()") }
    @objc func menuFind() { js("ScripleafCmd.find()") }
    @objc func menuFindReplace() { js("ScripleafCmd.findReplace()") }
    @objc func menuPreferences() { js("ScripleafCmd.preferences()") }
    @objc func menuRename() { js("ScripleafCmd.titlePopover()") }

    // ---------- 结束 ----------
    /// 退出流程中系统也会关文稿，那不是「删除」，不能清草稿
    var terminating = false

    func documentDiscarded(tabId: String) {
        guard !terminating, !tabId.isEmpty else { return }
        js("ScripleafCmd.discardUntitled(\(jsString(tabId)))")
    }

    private let quitDraftFlush = QuitDraftFlush()

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if terminating { return .terminateLater }
        terminating = true
        if isDirty {
            let alert = NSAlert()
            alert.messageText = L("有未保存的修改")
            alert.informativeText = L("退出前会保存各标签的最新草稿，以便下次启动时恢复。")
            alert.addButton(withTitle: L("取消"))
            alert.addButton(withTitle: L("退出"))
            if alert.runModal() != .alertSecondButtonReturn {
                relaunchOnExit = false
                terminating = false
                return .terminateCancel
            }
        }
        guard webView != nil else { return .terminateNow }
        // Reply only after AppKit has entered its pending termination state.
        DispatchQueue.main.async { self.finishQuitAfterDrafts(sender, retry: false) }
        return .terminateLater
    }

    private func finishQuitAfterDrafts(_ sender: NSApplication, retry: Bool) {
        quitDraftFlush.start(timeout: 5, write: { callback in
            self.webView.callAsyncJavaScript("return !!window.ScripleafCmd && await ScripleafCmd.flushRecovery(retry);",
                                             arguments: ["retry": retry], in: nil, in: .page) { result in
                if case .success(let value) = result { callback((value as? Bool) == true) }
                else { callback(false) }
            }
        }, completion: { outcome in
            if outcome == .written {
                sender.reply(toApplicationShouldTerminate: true)
                return
            }
            let alert = NSAlert()
            alert.alertStyle = .warning
            alert.messageText = outcome == .timedOut ? L("保存恢复草稿超时") : L("无法保存全部恢复草稿")
            alert.informativeText = L("有些标签的最新修改可能无法恢复。你可以重试、取消退出，或仍然退出。")
            alert.addButton(withTitle: L("重试"))
            alert.addButton(withTitle: L("取消退出")).keyEquivalent = "\u{1b}"
            alert.addButton(withTitle: L("仍然退出"))
            switch alert.runModal() {
            case .alertFirstButtonReturn:
                self.finishQuitAfterDrafts(sender, retry: true)
            case .alertThirdButtonReturn:
                sender.reply(toApplicationShouldTerminate: true)
            default:
                self.relaunchOnExit = false
                self.terminating = false
                sender.reply(toApplicationShouldTerminate: false)
            }
        })
    }

    /// 偏好面板「立即重启」：退出时拉起一个新实例（等当前进程退干净再 open）
    var relaunchOnExit = false

    func applicationWillTerminate(_ notification: Notification) {
        guard relaunchOnExit else { return }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/sh")
        p.arguments = ["-c", "sleep 0.6; /usr/bin/open \"$0\"", Bundle.main.bundlePath]
        try? p.run()
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        let paths = urls.filter(\.isFileURL).map(\.path)
        guard !paths.isEmpty else { return }
        showWindow()
        if frontendReady {
            if let data = try? JSONSerialization.data(withJSONObject: paths),
               let json = String(data: data, encoding: .utf8) {
                js("ScripleafCmd.handleExternalOpens(\(json))")
            }
        } else {
            for p in paths where !pendingOpens.contains(p) {
                pendingOpens.append(p)
            }
        }
    }

    // 窗口关掉后应用仍在运行（和 Typora 一样）：点 Dock 图标、从 Finder 打开文件时把窗口找回来
    func showWindow() {
        guard let w = window else { return }
        // 关窗时系统会把文稿一起关掉（解绑），重新显示时再绑回当前文件
        if windowController?.document == nil {
            document = nil
            bindDocument(path: currentFile ?? "", name: docName)
        }
        if w.isMiniaturized { w.deminiaturize(nil) }
        w.makeKeyAndOrderFront(nil)
        if webView != nil { w.makeFirstResponder(webView) }
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { showWindow() }
        return true
    }

    // ---------- 文稿（标题栏弹窗）----------
    /// 让窗口绑定当前标签的文稿，同一个标签和路径重复调用时复用。
    func bindDocument(path: String, name: String) {
        guard let wc = windowController else { return }
        let stem = (name as NSString).deletingPathExtension
        if let d = document, wc.document === d, d.tabId == docTabId {
            if path.isEmpty, d.fileURL == nil {
                if d.untitledName != stem {
                    d.untitledName = stem
                    wc.synchronizeWindowTitleWithDocumentName()
                }
                window.isDocumentEdited = docDirty
                return
            }
            if !path.isEmpty, d.fileURL?.path == path {
                window.isDocumentEdited = docDirty
                return
            }
        }
        if let old = document, wc.document === old {
            old.rebinding = true     // 摘掉最后一个窗口控制器会让系统顺手关掉文稿，别当成用户点了「删除」
            old.removeWindowController(wc)
        }
        let d = ScripleafDocument()
        d.tabId = docTabId
        d.controller = self
        d.fileType = MARKDOWN_TYPE
        if path.isEmpty {
            d.untitledName = stem
        } else {
            let url = URL(fileURLWithPath: path)
            d.fileURL = url
            d.fileModificationDate = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        }
        d.addWindowController(wc)
        document = d
        wc.synchronizeWindowTitleWithDocumentName()
        window.isDocumentEdited = docDirty
    }

    /// 未保存的文稿在弹窗里只改了名称（没选位置）：只改显示名，等保存时用
    func renameUntitled(to name: String, for document: ScripleafDocument) {
        let stem = (name as NSString).deletingPathExtension
        if self.document === document { docName = stem; docFileName = name }
        document.untitledName = stem
        js("ScripleafCmd.setUntitledName(\(jsString(name)), \(jsString(document.tabId)))")
    }

    /// 文稿保存要用前端里的当前原文
    func fetchSaveSnapshot(for document: ScripleafDocument, _ done: @escaping ([String: Any]?) -> Void) {
        webView.evaluateJavaScript("ScripleafCmd.saveSnapshot()") { result, _ in
            guard self.document === document, let snapshot = result as? [String: Any],
                  snapshot["id"] as? String == document.tabId,
                  snapshot["path"] as? String == document.fileURL?.path else { done(nil); return }
            done(snapshot)
        }
    }

    /// 标题弹窗改了名称 / 位置（或文件菜单「移动到…」）：文件已在磁盘上移好，通知前端换路径
    func documentDidMove(_ document: ScripleafDocument, from original: URL, to url: URL) {
        if self.document === document {
            currentFile = url.path
            lastDir = url.deletingLastPathComponent()
        }
        if let encoding = fileEncodings.removeValue(forKey: original.path) { fileEncodings[url.path] = encoding }
        previewImages.allowDirectory(original.deletingLastPathComponent())
        if let rr = try? readTextFile(url.path) {
            allowDocumentMedia(filePath: url.path, content: rr.0)
        } else {
            previewImages.allowDirectory(url.deletingLastPathComponent())
        }
        js("ScripleafCmd.nativeRetarget(\(jsString(document.tabId)), \(jsString(original.path)), \(jsString(url.path)))")
    }

    private var saveCopies: [String: [URL]] = [:]

    func writePreparedDocument(_ content: String, to url: URL, source: String?,
                               expectedRevision: String?, encodeLineEndings: Bool = false,
                               completion: @escaping (Result<[String: Any], Error>) -> Void) {
        let destinationRevision: String?
        do {
            let sameFile = source.map { FileTargets.sameFile(URL(fileURLWithPath: $0), url) } ?? false
            if sameFile {
                destinationRevision = expectedRevision
                guard destinationRevision != nil else { throw CocoaError(.fileWriteUnknown) }
            } else if FileManager.default.fileExists(atPath: url.path) {
                destinationRevision = FileTargets.revision(try FileTargets.readText(url).0)
            } else {
                destinationRevision = ""
            }
        } catch { completion(.failure(error)); return }

        let tempDir = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
            .appendingPathComponent("scripleaf-assets").path
        let token = UUID().uuidString
        saveCopies[token] = []
        webView.callAsyncJavaScript(
            """
            const raw = serialize ? Bridge.serializeForSave(content, source) : content;
            return await ScripleafCmd.prepareSaveContent(raw, source, destination, temporary, token);
            """,
            arguments: ["content": content, "source": source ?? "", "destination": url.path,
                        "temporary": tempDir, "token": token, "serialize": encodeLineEndings],
            in: nil, in: .page
        ) { result in
            let copies = self.saveCopies.removeValue(forKey: token) ?? []
            do {
                guard let response = try result.get() as? [String: Any],
                      let output = response["content"] as? String else { throw CocoaError(.fileWriteUnknown) }
                try self.writeTextFile(output, to: url.path, encodingOf: source,
                                       expectedRevision: destinationRevision)
                self.allowDocumentMedia(filePath: url.path, content: output)
                var saved = self.savedFile(url, content: output)
                for (key, value) in response { saved[key] = value }
                completion(.success(saved))
            } catch {
                for file in copies { try? FileManager.default.removeItem(at: file) }
                completion(.failure(error))
            }
        }
    }

    /// The native document save has completed. Update the corresponding editor tab.
    func documentDidSave(to url: URL, snapshot: [String: Any], disk: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: [url.path, snapshot, disk] as [Any]),
              let json = String(data: data, encoding: .utf8) else { return }
        js("ScripleafCmd.nativeSaved(...\(json))")
    }

    // ---------- 桥接 ----------
    func respond(_ id: String, _ ok: Bool, _ payload: Any) {
        let data = (try? JSONSerialization.data(withJSONObject: payload, options: [.fragmentsAllowed]))
            ?? Data("null".utf8)
        let json = String(data: data, encoding: .utf8) ?? "null"
        let code = "window.__bridgeResolve(\(jsString(id)), \(ok ? "true" : "false"), \(json));"
        DispatchQueue.main.async {
            self.webView.evaluateJavaScript(code, completionHandler: nil)
        }
    }

    func jsString(_ s: String) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: s, options: [.fragmentsAllowed])) ?? Data("\"\"".utf8)
        return String(data: data, encoding: .utf8) ?? "\"\""
    }

    private lazy var recoveryDrafts = RecoveryDraftStore(directory:
        URL.applicationSupportDirectory.appendingPathComponent("Scripleaf/Recovery", isDirectory: true))

    func handle(id: String, method: String, params: [String: Any]) {
        switch method {
        case "draftWrite":
            guard let key = params["id"] as? String, let content = params["content"] as? String,
                  let name = params["name"] as? String, let path = params["path"] as? String,
                  let timestamp = params["ts"] as? Double, timestamp.isFinite else {
                respond(id, false, CocoaError(.fileWriteUnknown).localizedDescription)
                return
            }
            recoveryDrafts.enqueue(RecoveryDraft(id: key, content: content, name: name, path: path, ts: timestamp,
                                                baseRevision: params["baseRevision"] as? String)) { result in
                switch result {
                case .success: self.respond(id, true, NSNull())
                case .failure(let error): self.respond(id, false, error.localizedDescription)
                }
            }

        case "draftRemove", "draftList":
            let store = recoveryDrafts
            store.afterWrites {
                do {
                    switch method {
                    case "draftRemove":
                        try store.remove(params["id"] as? String ?? "")
                        self.respond(id, true, NSNull())
                    default:
                        let data = try JSONEncoder().encode(store.list())
                        self.respond(id, true, try JSONSerialization.jsonObject(with: data))
                    }
                } catch {
                    self.respond(id, false, error.localizedDescription)
                }
            }

        case "systemDark":
            let dark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            respond(id, true, dark)

        case "ready":
            frontendReady = true
            var queue = pendingOpens
            pendingOpens.removeAll()
            if let idx = queue.firstIndex(where: { (try? readTextFile($0)) != nil }),
               let rr = try? readTextFile(queue[idx]) {
                let p = queue.remove(at: idx)
                allowDocumentMedia(filePath: p, content: rr.0)
                currentFile = p
                fileEncodings[p] = rr.1
                var result = savedFile(URL(fileURLWithPath: p), content: rr.0)
                result["file"] = p
                result["content"] = rr.0
                result["encoding"] = encodingName(rr.1)
                if !queue.isEmpty { result["extraOpens"] = queue }
                respond(id, true, result)
            } else {
                var result: [String: Any] = ["file": NSNull(), "content": ""]
                if !queue.isEmpty { result["extraOpens"] = queue }
                respond(id, true, result)
            }

        case "viewState":
            viewFocusOn = (params["focus"] as? Bool) ?? false
            viewTypewriterOn = (params["typewriter"] as? Bool) ?? false
            if let v = params["readonly"] as? Bool { viewReadOnlyOn = v }
            if let v = params["source"] as? Bool { viewSourceOn = v }
            if let v = params["split"] as? Bool { viewSplitOn = v }
            if let v = params["sidebar"] as? Bool { viewSidebarOn = v }
            if let v = params["strict"] as? Bool { viewStrictOn = v }
            if let v = params["theme"] as? String { viewTheme = v }
            if let v = params["dark"] as? Bool, v != viewDark { viewDark = v; applyWindowAppearance() }
            if let list = params["userThemes"] as? [[String: Any]] {
                let next = list.compactMap { d -> (id: String, name: String)? in
                    guard let i = d["id"] as? String, let n = d["name"] as? String else { return nil }
                    return (id: i, name: n)
                }
                if next.count != viewUserThemes.count || zip(next, viewUserThemes).contains(where: { $0.id != $1.id || $0.name != $1.name }) {
                    viewUserThemes = next
                    rebuildUserThemeItems()
                }
            }
            respond(id, true, NSNull())

        case "status":
            isDirty = (params["dirty"] as? Bool) ?? false
            if let p = params["path"] as? String { currentFile = p.isEmpty ? nil : p }
            respond(id, true, NSNull())

        case "setTitle":
            // 绑了文稿时标题由文稿给（系统维护），这里不覆盖
            if windowController?.document == nil, let t = params["title"] as? String { window.title = t }
            respond(id, true, NSNull())

        case "setFile":
            if let p = params["path"] as? String, !p.isEmpty {
                currentFile = p
                lastDir = URL(fileURLWithPath: p).deletingLastPathComponent()
                if let dir = lastDir, FileManager.default.fileExists(atPath: p) { previewImages.allowDirectory(dir) }
                noteRecent(URL(fileURLWithPath: p))
            }
            respond(id, true, NSNull())

        case "showTitlePopover":
            // 前端顶栏标题的矩形（网页坐标，左上角原点）→ 在它下方弹原生弹窗
            let n = ((params["rect"] as? [Any]) ?? []).compactMap { ($0 as? NSNumber)?.doubleValue }
            if n.count == 4 {
                let y = webView.isFlipped ? n[1] : webView.bounds.height - n[1] - n[3]
                titlePopover.controller = self
                titlePopover.show(relativeTo: NSRect(x: n[0], y: y, width: n[2], height: n[3]), of: webView,
                                  fileURL: document?.fileURL, untitledName: docFileName.isEmpty ? docName : docFileName)
            }
            respond(id, true, NSNull())

        case "docState":
            // 前端当前标签：路径（未保存为空）、显示名、是否有未保存改动
            let p = (params["path"] as? String) ?? ""
            docTabId = (params["tabId"] as? String) ?? ""
            docName = (params["name"] as? String) ?? ""
            let fn = (params["fileName"] as? String) ?? ""
            docFileName = fn.isEmpty ? docName : fn
            docDirty = (params["dirty"] as? Bool) ?? false
            currentFile = p.isEmpty ? nil : p
            if !p.isEmpty {
                lastDir = URL(fileURLWithPath: p).deletingLastPathComponent()
            }
            bindDocument(path: p, name: docName)
            window.isDocumentEdited = docDirty
            respond(id, true, NSNull())

        case "openFile":
            // 和 Typora 一样：⌘O 既能选 Markdown 文件，也能选文件夹（选文件夹 = 在侧边栏打开它）
            let panel = NSOpenPanel()
            panel.allowedContentTypes = fileTypes(["md", "markdown", "mdown", "txt", "text"])
            panel.canChooseFiles = true
            panel.canChooseDirectories = true
            panel.allowsMultipleSelection = false
            panel.directoryURL = lastDir
            panel.beginSheetModal(for: window) { resp in
                guard resp == .OK, let url = panel.url else { self.respond(id, true, NSNull()); return }
                var isDir: ObjCBool = false
                if FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue {
                    self.lastDir = url
                    self.previewImages.allowDirectory(url)
                    self.noteRecent(url)
                    let nodes = self.scanWorkspace(url)
                    self.respond(id, true, ["root": url.path, "tree": nodes.map { $0.json() }])
                    return
                }
                guard let rr = try? self.readTextFile(url.path) else {
                    self.respond(id, false, L("读取失败：") + url.lastPathComponent); return
                }
                self.fileEncodings[url.path] = rr.1
                self.allowDocumentMedia(filePath: url.path, content: rr.0)
                self.lastDir = url.deletingLastPathComponent()
                self.currentFile = url.path
                var result = self.savedFile(url, content: rr.0)
                result["name"] = url.lastPathComponent
                result["content"] = rr.0
                result["encoding"] = self.encodingName(rr.1)
                self.respond(id, true, result)
            }

        case "readFile":
            guard let p = params["path"] as? String else { respond(id, false, L("缺少路径")); return }
            do {
                let (content, enc) = try readTextFile(p)
                fileEncodings[p] = enc
                allowDocumentMedia(filePath: p, content: content)
                var result = savedFile(URL(fileURLWithPath: p), content: content)
                result["name"] = (p as NSString).lastPathComponent
                result["content"] = content
                result["encoding"] = encodingName(enc)
                respond(id, true, result)
            } catch {
                respond(id, false, L("读取失败：") + "\(error.localizedDescription)")
            }

        case "readText":
            // 只读，不改变「当前文件」（全局搜索用）
            guard let p = params["path"] as? String else { respond(id, false, L("缺少路径")); return }
            do {
                let (content, _) = try readTextFile(p)
                respond(id, true, ["path": p, "content": content])
            } catch {
                respond(id, false, error.localizedDescription)
            }

        case "openFolder":
            let panel = NSOpenPanel()
            panel.canChooseFiles = false
            panel.canChooseDirectories = true
            panel.allowsMultipleSelection = false
            panel.directoryURL = lastDir
            panel.beginSheetModal(for: window) { resp in
                guard resp == .OK, let url = panel.url else { self.respond(id, true, NSNull()); return }
                self.lastDir = url
                self.previewImages.allowDirectory(url)
                self.noteRecent(url)
                let nodes = self.scanWorkspace(url)
                self.respond(id, true, ["root": url.path, "tree": nodes.map { $0.json() }])
            }

        case "openFolderAt":
            // CLI / 拖文件夹进来时用：不开面板，直接把指定目录摊成文件树
            guard let p = params["path"] as? String else { respond(id, false, L("缺少路径")); return }
            let dir = URL(fileURLWithPath: (p as NSString).expandingTildeInPath)
            var isDir: ObjCBool = false
            guard FileManager.default.fileExists(atPath: dir.path, isDirectory: &isDir), isDir.boolValue else {
                respond(id, false, L("不是文件夹：") + "\(p)"); return
            }
            lastDir = dir
            previewImages.allowDirectory(dir)
            noteRecent(dir)
            let nodes = scanWorkspace(dir)
            respond(id, true, ["root": dir.path, "tree": nodes.map { $0.json() }])

        case "save":
            guard let p = params["path"] as? String,
                  let content = params["content"] as? String else {
                respond(id, false, L("缺少参数")); return
            }
            if content.contains("/scripleaf-assets/"), let revision = params["expectedRevision"] as? String {
                writePreparedDocument(content, to: URL(fileURLWithPath: p), source: p,
                                      expectedRevision: revision) { result in
                    switch result {
                    case .success(let saved): self.respond(id, true, saved)
                    case .failure(let conflict as FileTargets.RevisionConflict):
                        self.respond(id, true, ["conflict": true, "revision": conflict.current])
                    case .failure(let error): self.respond(id, false, L("保存失败：") + error.localizedDescription)
                    }
                }
                return
            }
            do {
                try writeTextFile(content, to: p, encodingOf: p, requireExisting: params["requireExisting"] as? Bool == true,
                                  expectedRevision: params["expectedRevision"] as? String)
                respond(id, true, savedFile(URL(fileURLWithPath: p), content: content))
            } catch let conflict as FileTargets.RevisionConflict {
                respond(id, true, ["conflict": true, "revision": conflict.current])
            } catch {
                respond(id, false, L("保存失败：") + "\(error.localizedDescription)")
            }

        case "saveAs":
            let sourcePath = params["sourcePath"] as? String
            let otherPaths = (params["otherPaths"] as? [String] ?? []).map { URL(fileURLWithPath: $0) }
            let panel = NSSavePanel()
            panel.nameFieldStringValue = (params["name"] as? String) ?? L("未命名.md")
            panel.allowedContentTypes = fileTypes(["md", "markdown", "txt"])
            panel.directoryURL = lastDir
            panel.beginSheetModal(for: window) { resp in
                guard resp == .OK, let url = panel.url else { self.respond(id, true, NSNull()); return }
                guard !otherPaths.contains(where: { FileTargets.sameFile($0, url) }) else {
                    self.respond(id, false, L("该文件已在另一标签页打开")); return
                }
                let content = (params["content"] as? String) ?? ""
                self.writePreparedDocument(content, to: url, source: sourcePath?.isEmpty == false ? sourcePath : nil,
                                           expectedRevision: params["expectedRevision"] as? String) { result in
                    switch result {
                    case .success(let saved):
                        self.lastDir = url.deletingLastPathComponent()
                        self.respond(id, true, saved)
                    case .failure(let error):
                        self.respond(id, false, L("保存失败：") + error.localizedDescription)
                    }
                }
            }

        case "copyDroppedText":
            guard let docPath = params["docPath"] as? String, let name = params["name"] as? String,
                  let content = params["content"] as? String else {
                respond(id, false, L("缺少参数")); return
            }
            do {
                let url = try FileTargets.copyDroppedText(content, named: name, forDocument: docPath)
                respond(id, true, ["name": url.lastPathComponent])
            } catch {
                respond(id, false, error.localizedDescription)
            }

        case "saveImage":
            guard let dataUrl = params["data"] as? String else { respond(id, false, L("缺少图片数据")); return }
            guard let parsed = decodeDataURL(dataUrl) else { respond(id, false, L("图片解码失败")); return }
            let docPath = (params["docPath"] as? String) ?? ""
            let dest = ((params["dest"] as? String) ?? "").trimmingCharacters(in: .whitespaces)
            do {
                let dir = try FileTargets.assetDirectory(docPath: docPath, destination: dest)
                let stamp = Int(Date().timeIntervalSince1970)
                let url = try FileTargets.newFile(in: dir, named: "image-\(stamp).\(parsed.ext)") {
                    try parsed.data.write(to: $0, options: .withoutOverwriting)
                }
                previewImages.allowFile(url)
                // 一律回绝对路径，写进正文的相对引用由 JS 按文档目录换算
                respond(id, true, ["path": url.path, "name": url.lastPathComponent])
            } catch {
                respond(id, false, L("写入图片失败：") + "\(error.localizedDescription)")
            }

        case "exportHTML":
            let panel = NSSavePanel()
            panel.nameFieldStringValue = (params["name"] as? String) ?? "export.html"
            panel.allowedContentTypes = fileTypes(["html"])
            panel.directoryURL = exportStartDir()
            panel.beginSheetModal(for: window) { resp in
                guard resp == .OK, let url = panel.url else { self.respond(id, true, NSNull()); return }
                var html = (params["html"] as? String) ?? ""
                let withStyles = (params["styles"] as? Bool) ?? true
                if withStyles {
                    html = WebExport.inject(into: html,
                                            css: self.readCSS(),
                                            themeCss: params["themeCss"] as? String)
                }
                do {
                    try html.write(to: url, atomically: true, encoding: .utf8)
                    self.respond(id, true, ["path": url.path])
                } catch {
                    self.respond(id, false, L("导出失败：") + "\(error.localizedDescription)")
                }
            }

        case "exportPDF":
            let panel = NSSavePanel()
            let base = ((currentFile as NSString?)?.lastPathComponent as NSString?)?.deletingPathExtension ?? "export"
            panel.nameFieldStringValue = "\(base).pdf"
            panel.allowedContentTypes = fileTypes(["pdf"])
            panel.directoryURL = exportStartDir()
            let pdfOpts = params
            panel.beginSheetModal(for: window) { resp in
                guard resp == .OK, let url = panel.url else { self.respond(id, true, NSNull()); return }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                    self.renderPDF(to: url, id: id, opts: pdfOpts)
                }
            }

        case "exportImage":
            let fmt = ((params["format"] as? String) ?? "png").lowercased()
            let panel = NSSavePanel()
            let base = ((currentFile as NSString?)?.lastPathComponent as NSString?)?.deletingPathExtension ?? "export"
            panel.nameFieldStringValue = "\(base).\(fmt == "jpeg" ? "jpg" : "png")"
            panel.allowedContentTypes = fileTypes([fmt == "jpeg" ? "jpg" : "png"])
            panel.directoryURL = exportStartDir()
            panel.beginSheetModal(for: window) { resp in
                guard resp == .OK, let url = panel.url else { self.respond(id, true, NSNull()); return }
                self.lastDir = url.deletingLastPathComponent()
                self.snapshotPage(format: fmt, to: url, id: id,
                                  width: (params["width"] as? Double) ?? 0,
                                  quality: (params["quality"] as? Double) ?? 0.92)
            }

        case "readBinary":
            // 导出时读图片等二进制资源。相对路径按当前文档所在目录解析。
            guard let raw = params["path"] as? String else { respond(id, false, L("缺少路径")); return }
            var url = URL(fileURLWithPath: raw)
            if !raw.hasPrefix("/"), let cur = currentFile {
                url = URL(fileURLWithPath: cur).deletingLastPathComponent()
                    .appendingPathComponent(raw)
            }
            // 预览和导出共用白名单，不能靠导出入口读取未授权的图片或其他本地文件。
            var mediaURL = URLComponents()
            mediaURL.scheme = PreviewImages.scheme
            mediaURL.host = "local"
            mediaURL.path = url.path
            if let request = mediaURL.url,
               let image = try? previewImages.imageFile(at: request),
               let data = try? Data(contentsOf: image.file) {
                respond(id, true, ["base64": data.base64EncodedString(),
                                   "path": image.file.path,
                                   "size": data.count])
            } else {
                respond(id, true, NSNull())
            }

        case "importFile":
            // 导入：选源文件（.docx / .html），把字节交给前端转换
            let panel = NSOpenPanel()
            panel.allowedContentTypes = fileTypes(["docx", "odt", "epub", "html", "htm", "md", "markdown",
                                                   "txt", "text", "rst", "rest", "tex", "latex", "ltx"])
            panel.allowsMultipleSelection = false
            panel.directoryURL = lastDir
            panel.beginSheetModal(for: window) { resp in
                guard resp == .OK, let url = panel.url,
                      let data = try? Data(contentsOf: url) else {
                    self.respond(id, true, NSNull()); return
                }
                self.lastDir = url.deletingLastPathComponent()
                self.respond(id, true, [
                    "path": url.path,
                    "name": url.lastPathComponent,
                    "ext": url.pathExtension.lowercased(),
                    "base64": data.base64EncodedString()
                ])
            }

        case "inflateArchiveEntry":
            guard let raw = params["base64"] as? String, let size = params["size"] as? Int,
                  let data = Data(base64Encoded: raw) else {
                respond(id, false, L("导入解压失败")); return
            }
            DispatchQueue.global(qos: .userInitiated).async {
                if let decoded = ArchiveInflate.rawDeflate(data, expectedSize: size) {
                    self.respond(id, true, decoded.base64EncodedString())
                } else {
                    self.respond(id, false, L("导入解压失败"))
                }
            }

        case "saveImport":
            // 转换结果落盘：先选 .md 位置，再把内嵌图片写到旁边（相对路径）
            let content = (params["content"] as? String) ?? ""
            let assets = (params["assets"] as? [[String: Any]]) ?? []
            let panel = NSSavePanel()
            panel.nameFieldStringValue = (params["name"] as? String) ?? L("导入.md")
            panel.allowedContentTypes = fileTypes(["md", "markdown"])
            panel.directoryURL = lastDir
            panel.beginSheetModal(for: window) { resp in
                guard resp == .OK, let url = panel.url else {
                    self.respond(id, true, NSNull()); return
                }
                let base = url.deletingLastPathComponent()
                do {
                    try content.write(to: url, atomically: true, encoding: .utf8)
                    for a in assets {
                        guard let rel = a["path"] as? String,
                              let b64 = a["base64"] as? String,
                              let data = Data(base64Encoded: b64),
                              !rel.contains(".."), !rel.hasPrefix("/") else { continue }
                        let dest = base.appendingPathComponent(rel)
                        try FileManager.default.createDirectory(
                            at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
                        try data.write(to: dest)
                    }
                    self.lastDir = base
                    self.previewImages.allowDirectory(base)
                    self.respond(id, true, self.savedFile(url, content: content))
                } catch {
                    self.respond(id, false, L("导入写入失败：") + "\(error.localizedDescription)")
                }
            }

        case "exportFile":
            guard let b64 = params["base64"] as? String,
                  let data = Data(base64Encoded: b64) else {
                respond(id, false, L("导出数据无效")); return
            }
            let ext = (params["ext"] as? String) ?? "bin"
            let panel = NSSavePanel()
            panel.nameFieldStringValue = (params["name"] as? String) ?? "export.\(ext)"
            panel.allowedContentTypes = fileTypes([ext])
            panel.directoryURL = exportStartDir()
            panel.beginSheetModal(for: window) { resp in
                guard resp == .OK, let url = panel.url else { self.respond(id, true, NSNull()); return }
                do {
                    try data.write(to: url, options: .atomic)
                    self.lastDir = url.deletingLastPathComponent()
                    self.respond(id, true, ["path": url.path])
                } catch {
                    self.respond(id, false, L("写入失败：") + "\(error.localizedDescription)")
                }
            }

        case "openUrl":
            if let s = params["url"] as? String, let u = URL(string: s),
               ["http", "https", "mailto"].contains((u.scheme ?? "").lowercased()) {
                NSWorkspace.shared.open(u)
            } else if params["documentLink"] as? Bool != true, let s = params["url"] as? String,
                      FileManager.default.fileExists(atPath: s) {
                NSWorkspace.shared.open(URL(fileURLWithPath: s))
            }
            respond(id, true, NSNull())

        case "reveal":
            if let p = params["path"] as? String {
                NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: p)])
            }
            respond(id, true, NSNull())

        case "confirm":
            let alert = NSAlert()
            alert.messageText = (params["message"] as? String) ?? L("确认")
            alert.informativeText = (params["info"] as? String) ?? ""
            alert.addButton(withTitle: (params["ok"] as? String) ?? L("继续"))
            alert.addButton(withTitle: (params["cancel"] as? String) ?? L("取消"))
            alert.beginSheetModal(for: window) { resp in
                self.respond(id, true, resp == .alertFirstButtonReturn)
            }

        case "copy":
            if let s = params["text"] as? String {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(s, forType: .string)
            }
            respond(id, true, NSNull())

        case "readClipboard":
            let board = NSPasteboard.general
            var payload = ["text": board.string(forType: .string) ?? ""]
            if params["plain"] as? Bool != true {
                let tabular = [NSPasteboard.PasteboardType("public.utf8-tab-separated-values-text"),
                               NSPasteboard.PasteboardType("public.tab-separated-values-text")]
                payload["tsv"] = board.availableType(from: tabular).flatMap { board.string(forType: $0) } ?? ""
                var html = board.string(forType: .html) ?? ""
                if html.isEmpty, payload["tsv"]?.isEmpty == true,
                   let rtf = board.data(forType: .rtf),
                   let rich = try? NSAttributedString(data: rtf, options: [.documentType: NSAttributedString.DocumentType.rtf],
                                                      documentAttributes: nil),
                   let data = try? rich.data(from: NSRange(location: 0, length: rich.length),
                                             documentAttributes: [.documentType: NSAttributedString.DocumentType.html,
                                                                  .characterEncoding: String.Encoding.utf8.rawValue]) {
                    html = String(decoding: data, as: UTF8.self)
                }
                payload["html"] = html
            }
            respond(id, true, payload)

        // 渲染态拼写：前端切好词，这里只做词典判定。判定跑在后台串行队列
        // （0.67ms/词，一千词就是半秒多，压主线程会卡界面），算完回主线程。
        case "spellCheck":
            let words = (params["words"] as? [String]) ?? []
            let ignore = Set(((params["ignore"] as? [String]) ?? []).map { $0.lowercased() })
            let lang = (params["lang"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            SpellCheck.offload({ SpellCheck.unknowns(words, ignore: ignore, language: lang) }) { bad in
                self.respond(id, true, ["bad": bad])
            }

        case "spellGuesses":
            let word = (params["word"] as? String) ?? ""
            let glang = (params["lang"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            SpellCheck.offload({ SpellCheck.guesses(for: word, language: glang) }) { gs in
                self.respond(id, true, ["guesses": gs])
            }

        case "listThemes":
            let dir = themesDir()
            let files = (try? FileManager.default.contentsOfDirectory(
                at: dir, includingPropertiesForKeys: nil)) ?? []
            let list: [[String: Any]] = files
                .filter { $0.pathExtension.lowercased() == "css" }
                .sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }
                .map { ["id": $0.lastPathComponent,
                        "name": $0.deletingPathExtension().lastPathComponent] }
            respond(id, true, ["dir": dir.path, "themes": list])

        case "readTheme":
            let name = (params["id"] as? String) ?? ""
            // 只允许读主题目录里的 .css，挡住 ../ 之类的路径穿越
            let url = themesDir().appendingPathComponent((name as NSString).lastPathComponent)
            let css = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
            respond(id, true, ["css": css])

        case "openThemeFolder":
            NSWorkspace.shared.open(themesDir())
            respond(id, true, NSNull())

        case "fsList":
            guard let p = params["path"] as? String else { respond(id, false, L("缺少路径")); return }
            let url = URL(fileURLWithPath: p)
            let nodes = scanWorkspace(url)
            respond(id, true, ["root": p, "tree": nodes.map { $0.json() }])

        case "fsOp":
            guard let op = params["op"] as? String else { respond(id, false, L("缺少操作")); return }
            let fm = FileManager.default
            do {
                switch op {
                case "newFile", "newFolder":
                    guard let dir = params["dir"] as? String, let name = params["name"] as? String else {
                        respond(id, false, L("缺少参数")); return
                    }
                    let target = URL(fileURLWithPath: dir).appendingPathComponent(name)
                    if fm.fileExists(atPath: target.path) { respond(id, false, L("同名文件已存在")); return }
                    if op == "newFile" {
                        let body = params["content"] as? String ?? "# " + (name as NSString).deletingPathExtension + "\n"
                        try body.write(to: target, atomically: true, encoding: .utf8)
                    } else {
                        try fm.createDirectory(at: target, withIntermediateDirectories: false)
                        createdFolders.insert(target.standardizedFileURL.path)
                    }
                    respond(id, true, ["path": target.path])
                case "rename":
                    guard let from = params["path"] as? String, let name = params["name"] as? String else {
                        respond(id, false, L("缺少参数")); return
                    }
                    let src = URL(fileURLWithPath: from)
                    let dst = src.deletingLastPathComponent().appendingPathComponent(name)
                    if fm.fileExists(atPath: dst.path) { respond(id, false, L("同名文件已存在")); return }
                    try fm.moveItem(at: src, to: dst)
                    migrateEncodings(from: src.path, to: dst.path)
                    migrateCreatedFolders(from: src.path, to: dst.path)
                    respond(id, true, ["path": dst.path])
                case "duplicate":
                    guard let from = params["path"] as? String else { respond(id, false, L("缺少参数")); return }
                    let src = URL(fileURLWithPath: from)
                    let base = src.deletingPathExtension().lastPathComponent + L("-副本")
                    let ext = src.pathExtension
                    var dst = src.deletingLastPathComponent().appendingPathComponent(base + (ext.isEmpty ? "" : "." + ext))
                    var n = 2
                    while fm.fileExists(atPath: dst.path) {
                        dst = src.deletingLastPathComponent().appendingPathComponent(base + "-" + String(n) + (ext.isEmpty ? "" : "." + ext))
                        n += 1
                    }
                    try fm.copyItem(at: src, to: dst)
                    respond(id, true, ["path": dst.path])
                case "trash":
                    guard let p = params["path"] as? String else { respond(id, false, L("缺少参数")); return }
                    var trashURL: NSURL?
                    do {
                        try fm.trashItem(at: URL(fileURLWithPath: p), resultingItemURL: &trashURL)
                    } catch {
                        respond(id, false, L("移到废纸篓失败：") + "\(error.localizedDescription)"); return
                    }
                    removeCreatedFolders(under: p)
                    // resultingItemURL 是真实落点（重名时系统会改名），撤销要靠它搬回来
                    respond(id, true, ["path": p, "trashPath": trashURL?.path ?? ""])
                case "restore":
                    // 撤销「移到废纸篓」：从 trash 路径搬回原位置
                    guard let t = params["trash"] as? String, let p = params["path"] as? String,
                          !t.isEmpty, fm.fileExists(atPath: t) else {
                        respond(id, false, L("废纸篓里已经找不到这个文件")); return
                    }
                    let dst = URL(fileURLWithPath: p)
                    if fm.fileExists(atPath: p) { respond(id, false, L("原位置已有同名文件")); return }
                    do {
                        try fm.createDirectory(at: dst.deletingLastPathComponent(), withIntermediateDirectories: true)
                        try fm.moveItem(at: URL(fileURLWithPath: t), to: dst)
                        var isDir: ObjCBool = false
                        if fm.fileExists(atPath: dst.path, isDirectory: &isDir), isDir.boolValue {
                            createdFolders.insert(dst.standardizedFileURL.path)
                        }
                        respond(id, true, ["path": p])
                    } catch {
                        respond(id, false, L("恢复失败：") + "\(error.localizedDescription)")
                    }
                case "copyTo", "moveTo":
                    guard let from = params["path"] as? String, let dir = params["dir"] as? String else {
                        respond(id, false, L("缺少参数")); return
                    }
                    let src = URL(fileURLWithPath: from)
                    let folder = URL(fileURLWithPath: dir)
                    try fm.createDirectory(at: folder, withIntermediateDirectories: true)
                    var dst = folder.appendingPathComponent(src.lastPathComponent)
                    let stem = src.deletingPathExtension().lastPathComponent
                    let ext = src.pathExtension
                    var n = 2
                    while fm.fileExists(atPath: dst.path) {
                        let name = stem + "-" + String(n) + (ext.isEmpty ? "" : "." + ext)
                        dst = folder.appendingPathComponent(name)
                        n += 1
                    }
                    if op == "copyTo" { try fm.copyItem(at: src, to: dst) }
                    else {
                        try fm.moveItem(at: src, to: dst)
                        migrateEncodings(from: src.path, to: dst.path)
                        migrateCreatedFolders(from: src.path, to: dst.path)
                    }
                    respond(id, true, ["path": dst.path])
                case "stat":
                    guard let p = params["path"] as? String else { respond(id, false, L("缺少参数")); return }
                    let u = URL(fileURLWithPath: p)
                    let vals = try u.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey, .isDirectoryKey])
                    respond(id, true, ["mtime": vals.contentModificationDate?.timeIntervalSince1970 ?? 0,
                                       "size": vals.fileSize ?? 0,
                                       "isDir": vals.isDirectory ?? false])
                default:
                    respond(id, false, L("未知操作：") + "\(op)")
                }
            } catch {
                respond(id, false, error.localizedDescription)
            }

        case "pickImages":
            let panel = NSOpenPanel()
            panel.allowsMultipleSelection = true
            panel.canChooseFiles = true
            panel.canChooseDirectories = false
            panel.allowedContentTypes = fileTypes(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "tif", "tiff", "heic"])
            panel.prompt = L("插入")
            panel.message = L("选择要插入的图片")
            panel.directoryURL = lastDir
            panel.beginSheetModal(for: window) { resp in
                guard resp == .OK else { self.respond(id, true, NSNull()); return }
                panel.urls.forEach(self.previewImages.allowFile)
                let arr = panel.urls.map { ["path": $0.path, "name": $0.lastPathComponent] }
                self.respond(id, true, arr)
            }

        case "chooseFolder":
            let mediaPermission = (params["purpose"] as? String) == "media"
            let panel = NSOpenPanel()
            panel.allowsMultipleSelection = false
            panel.canChooseFiles = false
            panel.canChooseDirectories = true
            panel.canCreateDirectories = !mediaPermission
            panel.prompt = mediaPermission ? L("允许访问") : L("选择")
            panel.message = mediaPermission
                ? L("选择允许读取图片的文件夹。仅在本次运行有效，不会修改或移动图片。")
                : L("选择目标文件夹")
            panel.directoryURL = lastDir
            panel.beginSheetModal(for: window) { resp in
                guard resp == .OK, let url = panel.url else { self.respond(id, true, NSNull()); return }
                if mediaPermission, url.resolvingSymlinksInPath().standardizedFileURL.path == "/" {
                    self.respond(id, false, L("不能授权整个磁盘，请选择具体图片文件夹")); return
                }
                self.previewImages.allowDirectory(url)
                self.respond(id, true, url.path)
            }

        case "imgImport":
            guard let srcPath = params["src"] as? String else { respond(id, false, L("缺少图片路径")); return }
            let src = URL(fileURLWithPath: srcPath)
            let token = params["saveToken"] as? String ?? ""
            if !token.isEmpty {
                let staging = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
                    .appendingPathComponent("scripleaf-assets").path
                guard saveCopies[token] != nil,
                      src.resolvingSymlinksInPath().deletingLastPathComponent().path == staging else {
                    respond(id, false, L("无法复制临时图片")); return
                }
            }
            let docPath = (params["docPath"] as? String) ?? ""
            let dest = ((params["dest"] as? String) ?? "").trimmingCharacters(in: .whitespaces)
            do {
                let folder = try FileTargets.assetDirectory(docPath: docPath, destination: dest)
                let source = src.resolvingSymlinksInPath()
                guard try source.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
                    throw CocoaError(.fileReadUnsupportedScheme)
                }
                let dst = try FileTargets.newFile(in: folder, named: src.lastPathComponent) {
                    try FileManager.default.copyItem(at: source, to: $0)
                }
                if !token.isEmpty { saveCopies[token]?.append(dst) }
                previewImages.allowFile(dst)
                self.respond(id, true, ["path": dst.path, "name": dst.lastPathComponent])
            } catch {
                self.respond(id, false, L("复制图片失败：") + "\(error.localizedDescription)")
            }

        case "imgUpload":
            // 自定义图片上传命令：把图片路径接在命令后面（或替换 ${filepath}），
            // 在 /bin/sh 里跑，stdout 原样交给 JS 去挑图片地址
            let cmdRaw = ((params["cmd"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if cmdRaw.isEmpty { respond(id, false, L("没有填上传命令")); return }
            var files = (params["paths"] as? [String]) ?? []
            let isTest = (params["test"] as? Bool) ?? false
            let upTmp = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("scripleaf-upload-\(UUID().uuidString)")
            do { try FileManager.default.createDirectory(at: upTmp, withIntermediateDirectories: true) }
            catch { respond(id, false, error.localizedDescription); return }
            if isTest {
                // 1×1 的透明 PNG，只用来验证命令能跑通、能拿到地址
                let png = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")!
                let tp = upTmp.appendingPathComponent("scripleaf-test.png")
                try? png.write(to: tp)
                files = [tp.path]
            }
            if files.isEmpty { try? FileManager.default.removeItem(at: upTmp); respond(id, false, L("没有要上传的图片")); return }
            let quoted = files.map { "'" + $0.replacingOccurrences(of: "'", with: "'\\''") + "'" }.joined(separator: " ")
            let fullCmd = cmdRaw.contains("${filepath}")
                ? cmdRaw.replacingOccurrences(of: "${filepath}", with: quoted)
                : cmdRaw + " " + quoted
            let upOut = upTmp.appendingPathComponent("stdout.log")
            let upErr = upTmp.appendingPathComponent("stderr.log")
            FileManager.default.createFile(atPath: upOut.path, contents: nil)
            FileManager.default.createFile(atPath: upErr.path, contents: nil)
            DispatchQueue.global(qos: .userInitiated).async {
                let task = Process()
                task.executableURL = URL(fileURLWithPath: "/bin/sh")
                // 登录 shell 的 PATH 才找得到 node / picgo
                task.arguments = ["-l", "-c", fullCmd]
                task.currentDirectoryURL = URL(fileURLWithPath: NSTemporaryDirectory())
                let oh = FileHandle(forWritingAtPath: upOut.path) ?? FileHandle.nullDevice
                let eh = FileHandle(forWritingAtPath: upErr.path) ?? FileHandle.nullDevice
                task.standardOutput = oh
                task.standardError = eh
                do { try task.run() } catch {
                    try? oh.close(); try? eh.close()
                    DispatchQueue.main.async {
                        try? FileManager.default.removeItem(at: upTmp)
                        self.respond(id, false, L("启动失败：") + error.localizedDescription)
                    }
                    return
                }
                // 60 秒还没结束就终止，免得卡住
                DispatchQueue.global().asyncAfter(deadline: .now() + 60) { if task.isRunning { task.terminate() } }
                task.waitUntilExit()
                let code = task.terminationStatus
                try? oh.close(); try? eh.close()
                let so = (try? String(contentsOf: upOut, encoding: .utf8)) ?? ""
                let se = (try? String(contentsOf: upErr, encoding: .utf8)) ?? ""
                try? FileManager.default.removeItem(at: upTmp)
                DispatchQueue.main.async {
                    if code == 0 { self.respond(id, true, ["out": so, "err": se]) }
                    else {
                        let msg = se.trimmingCharacters(in: .whitespacesAndNewlines)
                        self.respond(id, false, msg.isEmpty ? L("命令退出码 ") + String(code) : String(msg.suffix(300)))
                    }
                }
            }
        case "imgFetch":
            guard let urlStr = params["url"] as? String,
                  let url = URL(string: urlStr), RemoteImageDownload.accepts(url) else {
                respond(id, false, L("只支持 http/https 图片地址"))
                return
            }
            let docPath = (params["docPath"] as? String) ?? ""
            let dest = ((params["dest"] as? String) ?? "").trimmingCharacters(in: .whitespaces)
            let want = ((params["name"] as? String) ?? "").trimmingCharacters(in: .whitespaces)
            let name = want.isEmpty ? (url.lastPathComponent.isEmpty ? "image" : url.lastPathComponent) : want

            RemoteImageDownload.start(url) { result in
                do {
                    let image = try result.get()
                    let fileName = try image.fileName(requested: name)
                    let folder = try FileTargets.assetDirectory(docPath: docPath, destination: dest)
                    let saved = try FileTargets.newFile(in: folder, named: fileName) {
                        try image.data.write(to: $0, options: .withoutOverwriting)
                    }
                    DispatchQueue.main.async {
                        self.previewImages.allowFile(saved)
                        self.respond(id, true, ["path": saved.path, "name": saved.lastPathComponent, "size": image.data.count])
                    }
                } catch {
                    DispatchQueue.main.async {
                        self.respond(id, false, L("下载失败：") + "\(error.localizedDescription)")
                    }
                }
            }

        case "runExport":
            // 自定义导出命令：把当前文档写成临时 .md，弹保存面板定输出路径，
            // 将占位符作为路径值传给转换器或用户的 shell 命令。
            guard let cmd = params["cmd"] as? String, !cmd.trimmingCharacters(in: .whitespaces).isEmpty else {
                respond(id, false, L("缺少命令")); return
            }
            guard let content = params["content"] as? String else {
                respond(id, false, L("缺少文档内容")); return
            }
            let ext = ((params["ext"] as? String) ?? "out").replacingOccurrences(of: ".", with: "")
            let stem = ((params["name"] as? String) ?? "Untitled")
            let dir = ((params["dir"] as? String) ?? "")

            let panel = NSSavePanel()
            panel.nameFieldStringValue = stem + "." + ext
            panel.allowedContentTypes = fileTypes([ext])
            panel.directoryURL = dir.isEmpty ? lastDir : URL(fileURLWithPath: dir)
            panel.beginSheetModal(for: window) { resp in
                guard resp == .OK, let outUrl = panel.url else { self.respond(id, true, NSNull()); return }
                self.lastDir = outUrl.deletingLastPathComponent()

                let tmpDir = URL(fileURLWithPath: NSTemporaryDirectory())
                    .appendingPathComponent("scripleaf-export-" + UUID().uuidString)
                do {
                    try FileManager.default.createDirectory(at: tmpDir, withIntermediateDirectories: true)
                } catch {
                    self.respond(id, false, L("建临时目录失败：") + "\(error.localizedDescription)"); return
                }
                let srcUrl = tmpDir.appendingPathComponent(stem + ".md")
                do { try content.write(to: srcUrl, atomically: true, encoding: .utf8) }
                catch {
                    try? FileManager.default.removeItem(at: tmpDir)
                    self.respond(id, false, L("写临时文件失败：") + "\(error.localizedDescription)"); return
                }

                // 输出重定向到文件而不是 Pipe：程序打印很多时 Pipe 缓冲满了会卡死
                let outLog = tmpDir.appendingPathComponent("stdout.log")
                let errLog = tmpDir.appendingPathComponent("stderr.log")
                FileManager.default.createFile(atPath: outLog.path, contents: nil)
                FileManager.default.createFile(atPath: errLog.path, contents: nil)

                DispatchQueue.global(qos: .userInitiated).async {
                    let task = ExportCommand.process(template: cmd, source: srcUrl, output: outUrl,
                                                     name: stem, directory: dir, ext: ext)
                    // 拿不到日志句柄就丢到 /dev/null，别让它继承终端管道
                    let oh = FileHandle(forWritingAtPath: outLog.path) ?? FileHandle.nullDevice
                    let eh = FileHandle(forWritingAtPath: errLog.path) ?? FileHandle.nullDevice
                    task.standardOutput = oh
                    task.standardError = eh
                    var launchErr: String? = nil
                    do { try task.run() } catch { launchErr = error.localizedDescription }
                    if let le = launchErr {
                        try? oh.close(); try? eh.close()
                        DispatchQueue.main.async {
                            try? FileManager.default.removeItem(at: tmpDir)
                            self.respond(id, false, L("启动失败：") + le)
                        }
                        return
                    }
                    task.waitUntilExit()
                    let code = task.terminationStatus
                    try? oh.close(); try? eh.close()
                    let so = (try? String(contentsOf: outLog, encoding: .utf8)) ?? ""
                    let se = (try? String(contentsOf: errLog, encoding: .utf8)) ?? ""
                    try? FileManager.default.removeItem(at: tmpDir)
                    DispatchQueue.main.async {
                        if code == 0 {
                            self.respond(id, true, ["path": outUrl.path, "log": so])
                        } else {
                            var msg = L("命令退出码 ") + "\(code)"
                            let tail = se.trimmingCharacters(in: .whitespacesAndNewlines)
                            if !tail.isEmpty { msg += "\n" + String(tail.suffix(600)) }
                            // 最常见的两种失败：程序没装、输出目录写不进去
                            if code == 127 {
                                let bin = cmd.split(separator: " ").first.map(String.init) ?? ""
                                msg = L("找不到程序「") + "\(bin)" + L("」\n") + (bin == "pandoc"
                                    ? L("先装一下：brew install pandoc") : L("请确认已安装且已加入 PATH"))
                            }
                            self.respond(id, false, msg)
                        }
                    }
                }
            }

        case "newWindow":
            if let bundle = Bundle.main.bundlePath as String? {
                let task = Process()
                task.executableURL = URL(fileURLWithPath: "/usr/bin/open")
                task.arguments = ["-n", "-a", bundle]
                if let p = params["path"] as? String { task.arguments = ["-n", "-a", bundle, p] }
                try? task.run()
            }
            respond(id, true, NSNull())

        case "print":
            if pendingPrintId != nil {
                respond(id, false, L("正在打印")); return
            }
            let info = NSPrintInfo.shared
            info.orientation = .portrait
            info.topMargin = 36; info.bottomMargin = 36
            info.leftMargin = 36; info.rightMargin = 36
            let op = webView.printOperation(with: info)
            op.showsPrintPanel = true
            op.showsProgressPanel = true
            pendingPrintId = id
            op.runModal(for: self.window, delegate: self,
                        didRun: #selector(printOperationDidRun(_:success:contextInfo:)),
                        contextInfo: nil)

        case "quit":
            NSApp.terminate(nil)

        case "setDragHoles":
            // [[x, y, w, h], …]，网页坐标（左上角原点）
            let raw = (params["rects"] as? [[Any]]) ?? []
            dragStrip?.holes = raw.compactMap { a in
                let n = a.compactMap { ($0 as? NSNumber)?.doubleValue }
                return n.count == 4 ? CGRect(x: n[0], y: n[1], width: n[2], height: n[3]) : nil
            }
            respond(id, true, NSNull())

        case "spellLanguages":
            respond(id, true, ["languages": NSSpellChecker.shared.availableLanguages])

        case "setNativePrefs":
            // 前端偏好里交给原生侧的两项；启动时前端会再发一次，这里不落盘
            if let k = params["keepEncoding"] as? Bool { keepEncoding = k }
            if let d = params["exportDir"] as? String { exportDirMode = (d == "doc") ? "doc" : "last" }
            respond(id, true, NSNull())

        case "setKeymap":
            // 偏好设置 → 快捷键：存起来（下次启动建菜单时就用），并立刻改当前菜单
            var map: [String: String] = [:]
            if let raw = params["map"] as? [String: Any] {
                for (k, v) in raw { if let s = v as? String { map[k] = s } }
            }
            UserDefaults.standard.set(map, forKey: "ScripleafKeymap")
            applyKeymap(map)
            respond(id, true, NSNull())

        case "setKeyRecording":
            keyRecording = (params["on"] as? Bool) ?? false
            respond(id, true, NSNull())

        case "setLanguage":
            // 前端偏好面板里改的界面语言：system | zh | en。菜单在启动时按它构建，所以改完要重启
            let lang = (params["lang"] as? String) ?? "system"
            UserDefaults.standard.set(["zh", "en"].contains(lang) ? lang : "system", forKey: "ScripleafLanguage")
            respond(id, true, NSNull())

        case "relaunch":
            // 退出后再打开自己；有未保存修改时照常询问，用户取消就不重启
            relaunchOnExit = true
            respond(id, true, NSNull())
            DispatchQueue.main.async { NSApp.terminate(nil) }

        default:
            respond(id, false, L("未知方法 ") + "\(method)")
        }
    }

    // ---------- 辅助 ----------
    func readCSS() -> String? {
        guard let res = Bundle.main.resourceURL else { return nil }
        var parts: [String] = []
        if let s = try? String(contentsOf: res.appendingPathComponent("app/css/app.css"), encoding: .utf8) {
            parts.append(s)
        }
        // 单文件 HTML 导出时公式字体必须跟着走，否则 ∑ / ∫ 会掉字形。
        // katex 的 css 按 url(fonts/x.woff2) 引用字体，这里逐个内联成 data URI。
        let katexDir = res.appendingPathComponent("app/vendor/katex")
        if var kcss = try? String(contentsOf: katexDir.appendingPathComponent("katex.min.css"), encoding: .utf8) {
            let fontDir = katexDir.appendingPathComponent("fonts")
            if let names = try? FileManager.default.contentsOfDirectory(atPath: fontDir.path) {
                for n in names where n.hasSuffix(".woff2") {
                    guard let data = try? Data(contentsOf: fontDir.appendingPathComponent(n)) else { continue }
                    kcss = kcss.replacingOccurrences(
                        of: "url(fonts/\(n))",
                        with: "url(data:font/woff2;base64,\(data.base64EncodedString()))")
                }
            }
            parts.append(kcss)
        }
        return parts.isEmpty ? nil : parts.joined(separator: "\n")
    }

    @objc func printOperationDidRun(_ op: NSPrintOperation, success: Bool, contextInfo: UnsafeMutableRawPointer?) {
        if let id = pendingPrintId {
            pendingPrintId = nil
            respond(id, true, NSNull())
        }
    }

    func renderPDF(to url: URL, id: String, opts: [String: Any]) {
        let info = NSPrintInfo(dictionary: [:])
        let paper = (opts["paper"] as? String) ?? "a4"
        switch paper {
        case "letter": info.paperSize = NSSize(width: 612, height: 792)
        case "a3": info.paperSize = NSSize(width: 841.89, height: 1190.55)
        case "a5": info.paperSize = NSSize(width: 419.53, height: 595.28)
        default: info.paperSize = NSSize(width: 595.28, height: 841.89)   // A4
        }
        let margin = CGFloat((opts["margin"] as? Double) ?? 42)
        info.topMargin = margin; info.bottomMargin = margin
        info.leftMargin = max(24, margin + 6); info.rightMargin = max(24, margin + 6)
        if (opts["headerFooter"] as? Bool) == true {
            info.dictionary()[NSPrintInfo.AttributeKey(rawValue: "NSPrintHeaderAndFooter")] = true
        }
        // h1 分页：前端已在 body 上加了 pdf-h1page，打印样式里 break-before: page
        if (opts["h1page"] as? Bool) == true {
            webView.evaluateJavaScript("document.body.classList.add('pdf-h1page')", completionHandler: nil)
        }
        info.horizontalPagination = .fit
        info.verticalPagination = .automatic
        info.jobDisposition = .save
        info.dictionary()[NSPrintInfo.AttributeKey(rawValue: "NSJobSavingURL")] = url

        let op = webView.printOperation(with: info)
        op.showsPrintPanel = false
        op.showsProgressPanel = false
        let ok = op.run()
        webView.evaluateJavaScript("document.body.classList.remove('pdf-h1page')", completionHandler: nil)
        if ok, FileManager.default.fileExists(atPath: url.path) {
            // 书签：前端给的标题层级，PrintOperation 落盘之后再用 PDFKit 补 outline
            let heads = (opts["outline"] as? [[String: Any]]) ?? []
            let marks = heads.isEmpty ? 0 : PDFBookmarks.attach(to: url, headings: heads)
            respond(id, true, ["path": url.path, "bookmarks": marks])
        } else {
            respond(id, false, L("PDF 生成失败"))
        }
    }

    // 整页快照（导出图片）：临时把 WebView 撑到全文高度，截完再还原
    // width：偏好「导出 → 图片导出 → 宽度」，0 = 当前窗口宽；quality：JPEG 压缩质量 0–1
    func snapshotPage(format: String, to url: URL, id: String, width reqWidth: Double = 0, quality: Double = 0.92) {
        let saved = webView.frame
        let width: CGFloat = reqWidth >= 320 ? CGFloat(reqWidth) : saved.width
        // 指定了宽度：先按这个宽度重新排版，等布局稳定后再量全文高度
        let relayout = abs(width - saved.width) > 0.5
        if relayout { webView.setFrameSize(NSSize(width: width, height: saved.height)) }
        DispatchQueue.main.asyncAfter(deadline: .now() + (relayout ? 0.3 : 0)) {
        self.webView.evaluateJavaScript("document.body.classList.add('printing', 'snapshotting'); document.body.scrollHeight") { res, _ in
            let height = max(400, ((res as? NSNumber)?.doubleValue ?? 800) + 40)
            self.webView.setFrameSize(NSSize(width: width, height: CGFloat(height)))
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                let cfg = WKSnapshotConfiguration()
                cfg.rect = CGRect(x: 0, y: 0, width: width, height: CGFloat(height))
                cfg.snapshotWidth = NSNumber(value: Double(width))
                self.webView.takeSnapshot(with: cfg) { image, err in
                    self.webView.frame = saved
                    self.webView.evaluateJavaScript("document.body.classList.remove('printing', 'snapshotting')", completionHandler: nil)
                    guard err == nil, let image = image,
                          let tiff = image.tiffRepresentation,
                          let rep = NSBitmapImageRep(data: tiff) else {
                        self.respond(id, false, L("截图失败"))
                        return
                    }
                    let data = format == "jpeg"
                        ? rep.representation(using: .jpeg, properties: [.compressionFactor: max(0.1, min(1.0, quality))])
                        : rep.representation(using: .png, properties: [:])
                    guard let out = data else { self.respond(id, false, L("编码失败")); return }
                    do {
                        try out.write(to: url)
                        self.respond(id, true, ["path": url.path])
                    } catch {
                        self.respond(id, false, error.localizedDescription)
                    }
                }
            }
        }
        }
    }

    func decodeDataURL(_ s: String) -> (data: Data, ext: String)? {
        guard let comma = s.firstIndex(of: ",") else { return nil }
        let head = String(s[s.startIndex..<comma])
        let b64 = String(s[s.index(after: comma)...])
        let ext: String
        if head.contains("jpeg") || head.contains("jpg") { ext = "jpg" }
        else if head.contains("gif") { ext = "gif" }
        else if head.contains("webp") { ext = "webp" }
        else { ext = "png" }
        guard let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else { return nil }
        return (data, ext)
    }

    // ---------- WKUIDelegate（支持 alert/confirm） ----------
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: L("好"))
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: L("确定"))
        alert.addButton(withTitle: L("取消"))
        alert.beginSheetModal(for: window) { resp in
            completionHandler(resp == .alertFirstButtonReturn)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        js("window.__native = true;")
        // 网页要成为第一响应者，里面的光标才会闪；不然启动后得先点一下才有光标
        if let w = window, w.firstResponder !== webView { w.makeFirstResponder(webView) }
    }
}

// MARK: - 脚本消息
extension AppController: WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.webView === webView, message.frameInfo.isMainFrame,
              isFrontend(message.frameInfo.request.url),
              let body = message.body as? [String: Any],
              let id = body["id"] as? String,
              let method = body["method"] as? String else { return }
        let params = (body["params"] as? [String: Any]) ?? [:]
        handle(id: id, method: method, params: params)
    }
}

// MARK: - 旧版数据迁移（应用改名 Typoleaf → Scripleaf）
// bundle id 没变，所以前端 localStorage（偏好、会话、最近文件）原样保留，由前端 migrate.js 换键名；
// 这里搬原生侧的两样：Application Support 目录（自定义主题、草稿恢复）与 UserDefaults 里的键位 / 语言。
func migrateLegacyData() {
    if let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first {
        let old = base.appendingPathComponent("Typoleaf", isDirectory: true)
        let new = base.appendingPathComponent("Scripleaf", isDirectory: true)
        LegacyDataMigration.merge(from: old, into: new)
    }
    let d = UserDefaults.standard
    for (old, new) in [("TypoleafKeymap", "ScripleafKeymap"), ("TypoleafLanguage", "ScripleafLanguage")] {
        if d.object(forKey: new) == nil, let v = d.object(forKey: old) { d.set(v, forKey: new) }
    }
}
migrateLegacyData()

// MARK: - 入口
let app = NSApplication.shared
let controller = AppController()
app.delegate = controller
app.setActivationPolicy(.regular)
app.run()
