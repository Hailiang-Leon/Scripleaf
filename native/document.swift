// document.swift — 让窗口带上一个 NSDocument，换来 macOS 的「文稿标题弹窗」
//
// 点标题栏中间的文件名，系统弹出 名称 / 标签 / 位置 / 锁定 —— 和 TextEdit、Pages、Typora 同一个弹窗。
// 这个弹窗只有在窗口绑定了 NSDocument 时才会出现，所以这里做一个很薄的 NSDocument：
//
//   * 内容的唯一真源仍是前端（编辑器里的原文）；保存仍走前端 ⌘S → Bridge.save。
//   * 文稿对象自己永远是「干净」的（changeCount 不动），系统就不会自动保存、退出时也不会替我们弹「要保存吗」。
//     「— 已编辑」由前端的脏标记直接设到 window.isDocumentEdited 上。
//   * 改名、换位置：系统调 move(to:)，这里只在磁盘上移动文件，再通知前端改路径（内容、撤销栈都不动）。
//   * 未保存的文稿在弹窗里填了名称和位置：系统调 save(to:…)，这里先向前端要当前原文再写盘，绝不写旧内容。
import Cocoa

let MARKDOWN_TYPE = "net.daringfireball.markdown"

final class ScripleafDocument: NSDocument {
    var tabId = ""
    weak var controller: AppController?
    /// 未保存文稿在标题栏上显示的名字（前端给的，例如「未命名」）
    var untitledName = ""

    override class var autosavesInPlace: Bool { true }

    // 系统不会从这里读写内容（保存走前端），实现成显式失败，防止哪条系统路径意外写入
    override func data(ofType typeName: String) throws -> Data {
        throw NSError(domain: NSCocoaErrorDomain, code: NSFeatureUnsupportedError)
    }
    override func read(from data: Data, ofType typeName: String) throws {}

    // 永远没有「未自动保存的改动」：系统的自动保存 / 版本快照不会触发
    override var hasUnautosavedChanges: Bool { false }
    override func autosave(withImplicitCancellability autosavingIsImplicitlyCancellable: Bool,
                           completionHandler: @escaping (Error?) -> Void) {
        completionHandler(nil)
    }

    // 系统弹窗「要保留这个新文稿吗？」里点「删除」会走到这里：未保存的新文稿被丢弃，
    // 前端的标签页和恢复草稿也要一起清掉，否则 Dock 重开仍在、退出仍提示未保存、下次启动还要恢复
    /// 应用自己换绑文稿（切标签 / 重新显示窗口）时置位：那种关闭不是用户点了「删除」
    var rebinding = false

    override func close() {
        let discard = fileURL == nil && !tabId.isEmpty && !rebinding
        super.close()
        if discard { controller?.documentDiscarded(tabId: tabId) }
    }

    override func fileNameExtension(forType typeName: String, saveOperation: NSDocument.SaveOperationType) -> String? {
        if let ext = fileURL?.pathExtension, !ext.isEmpty { return ext }
        return "md"
    }
    override func writableTypes(for saveOperation: NSDocument.SaveOperationType) -> [String] {
        [fileType ?? MARKDOWN_TYPE]
    }

    // 标题栏显示的名字：和 Typora 一样不带 .md
    override var displayName: String! {
        get {
            if let url = fileURL { return url.deletingPathExtension().lastPathComponent }
            if !untitledName.isEmpty { return untitledName }
            return super.displayName
        }
        set { super.displayName = newValue }
    }

    // 标题弹窗里改「名称」或「位置」、文件菜单「移动到…」都会走到这里
    override func move(to url: URL, completionHandler: ((Error?) -> Void)? = nil) {
        guard let from = fileURL else {
            completionHandler?(NSError(domain: NSCocoaErrorDomain, code: NSFileNoSuchFileError))
            return
        }
        if from.standardizedFileURL.path == url.standardizedFileURL.path {
            completionHandler?(nil)
            return
        }
        var coordErr: NSError?
        var moveErr: Error?
        let coord = NSFileCoordinator(filePresenter: nil)
        coord.coordinate(writingItemAt: from, options: .forMoving,
                         writingItemAt: url, options: .forReplacing, error: &coordErr) { src, dst in
            do {
                if FileManager.default.fileExists(atPath: dst.path) {
                    throw NSError(domain: NSCocoaErrorDomain, code: NSFileWriteFileExistsError,
                                  userInfo: [NSFilePathErrorKey: dst.path])
                }
                try FileManager.default.moveItem(at: src, to: dst)
                coord.item(at: src, didMoveTo: dst)
            } catch {
                moveErr = error
            }
        }
        if let e = coordErr ?? (moveErr as NSError?) {
            completionHandler?(e)
            return
        }
        fileURL = url
        fileModificationDate = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        controller?.documentDidMove(self, from: from, to: url)
        completionHandler?(nil)
    }

    // 未保存的文稿在弹窗里选了位置 / 文件菜单另存：先拿前端当前原文，再写盘
    override func save(to url: URL, ofType typeName: String, for saveOperation: NSDocument.SaveOperationType,
                       completionHandler: @escaping (Error?) -> Void) {
        switch saveOperation {
        case .autosaveElsewhereOperation, .autosaveInPlaceOperation, .autosaveAsOperation:
            completionHandler(nil)   // 自动保存交给前端自己的机制
            return
        default:
            break
        }
        guard let controller = controller else {
            completionHandler(NSError(domain: NSCocoaErrorDomain, code: NSFeatureUnsupportedError))
            return
        }
        controller.fetchSaveSnapshot(for: self) { snapshot in
            guard let snapshot = snapshot, let content = snapshot["content"] as? String else {
                completionHandler(NSError(domain: NSCocoaErrorDomain, code: NSFileWriteUnknownError))
                return
            }
            let source = snapshot["path"] as? String
            controller.writePreparedDocument(content, to: url, source: source,
                                             expectedRevision: snapshot["revision"] as? String,
                                             encodeLineEndings: true) { result in
                switch result {
                case .success(let disk):
                    if saveOperation != .saveToOperation {
                        self.fileURL = url
                        self.fileType = typeName
                        self.fileModificationDate = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
                        controller.documentDidSave(to: url, snapshot: snapshot, disk: disk)
                    }
                    completionHandler(nil)
                case .failure(let error):
                    completionHandler(error)
                }
            }
        }
    }
}
