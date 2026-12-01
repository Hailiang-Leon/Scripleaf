import Foundation

let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let workspace = root.appendingPathComponent("工作 区")
let outside = root.appendingPathComponent("outside")
let nested = workspace.appendingPathComponent("Project/Subfolder")
let fm = FileManager.default
try fm.createDirectory(at: nested, withIntermediateDirectories: true)
try fm.createDirectory(at: workspace.appendingPathComponent("Empty"), withIntermediateDirectories: true)
try fm.createDirectory(at: outside, withIntermediateDirectories: true)
let note = nested.appendingPathComponent("note.md")
try Data("# Note".utf8).write(to: note)
let image = nested.appendingPathComponent("插 图.png")
let outsideImage = outside.appendingPathComponent("image.png")
let linkedImage = workspace.appendingPathComponent("linked.png")
try Data().write(to: image)
try Data().write(to: outsideImage)
try fm.createSymbolicLink(at: linkedImage, withDestinationURL: outsideImage)

var pass = 0
var fail = 0
func check(_ name: String, _ condition: @autoclosure () -> Bool) {
    if condition() { pass += 1; print("✓ \(name)") }
    else { fail += 1; print("✗ \(name)") }
}

let tree = WorkspaceTree.scan(workspace)
check("keeps a parent containing only a subfolder", tree.first?.name == "Project")
check("keeps the nested note", tree.first?.children.first?.children.first?.name == "note.md")
check("omits empty directories and images", tree.count == 1)
let emptyDir = workspace.appendingPathComponent("Empty")
let treeWithCreatedEmpty = WorkspaceTree.scan(workspace, keepEmpty: [emptyDir.standardizedFileURL.path])
check("keeps explicitly created empty directory when requested", treeWithCreatedEmpty.contains(where: { $0.isDir && $0.name == "Empty" }))
let nestedEmpty = emptyDir.appendingPathComponent("NestedEmpty")
try fm.createDirectory(at: nestedEmpty, withIntermediateDirectories: true)
let treeWithNestedEmpty = WorkspaceTree.scan(workspace, keepEmpty: [nestedEmpty.standardizedFileURL.path])
check("keeps ancestor folder containing an explicitly created empty subfolder", treeWithNestedEmpty.first(where: { $0.name == "Empty" })?.children.first?.name == "NestedEmpty")

let deep = (1...9).reduce(workspace) { $0.appendingPathComponent("level-\($1)") }
try fm.createDirectory(at: deep, withIntermediateDirectories: true)
let deepNote = deep.appendingPathComponent("deep.md")
try Data().write(to: deepNote)
try fm.createSymbolicLink(at: deep.appendingPathComponent("cycle"), withDestinationURL: workspace)
func workspaceFiles(_ nodes: [Node]) -> [String] {
    nodes.flatMap { $0.isDir ? workspaceFiles($0.children) : [$0.path] }
}
let allWorkspaceFiles = workspaceFiles(WorkspaceTree.scan(workspace))
check("scans notes deeper than six directories without following ancestor cycles",
      allWorkspaceFiles.contains { URL(fileURLWithPath: $0).resolvingSymlinksInPath() == deepNote.resolvingSymlinksInPath() } &&
      allWorkspaceFiles.count == 2)

let media = PreviewImages()
media.allowDirectory(workspace)
func preview(_ file: URL) -> (file: URL, mime: String)? {
    var url = URLComponents()
    url.scheme = PreviewImages.scheme
    url.host = "local"
    url.path = file.path
    return try? media.imageFile(at: url.url!)
}
check("reads an authorized image path with spaces and Unicode", preview(image)?.mime == "image/png")
check("denies text even inside the authorized folder", preview(note) == nil)
check("denies an image outside the authorized folder", preview(outsideImage) == nil)
check("denies a symlink to an unauthorized folder", preview(linkedImage) == nil)
media.allowFile(outsideImage)
check("reads an individually selected image", preview(outsideImage)?.mime == "image/png")

let alias = workspace.appendingPathComponent("note alias.md")
try fm.createSymbolicLink(at: alias, withDestinationURL: note)
let saveTarget = try FileTargets.text(alias, requireExisting: true)
try "保留链接".write(to: saveTarget, atomically: true, encoding: .utf8)
check("saving via an existing symlink updates the target and preserves the link",
      (try? String(contentsOf: note, encoding: .utf8)) == "保留链接" &&
      (try? fm.destinationOfSymbolicLink(atPath: alias.path)) != nil)
check("Save As identifies the same file through an alias", FileTargets.sameFile(note, alias))
let alternateCase = note.deletingLastPathComponent().appendingPathComponent("NOTE.md")
check("Save As respects the volume’s case sensitivity",
      FileTargets.sameFile(note, alternateCase) == fm.fileExists(atPath: alternateCase.path))
let externalNote = outside.appendingPathComponent("外部 文档.md")
try "# Outside".write(to: externalNote, atomically: true, encoding: .utf8)
check("allows saving a separately opened document outside the workspace",
      (try? FileTargets.text(externalNote, requireExisting: true))?.lastPathComponent == externalNote.lastPathComponent)
let missingNote = nested.appendingPathComponent("removed.md")
check("does not recreate a missing autosave target", (try? FileTargets.text(missingNote, requireExisting: true)) == nil)
try fm.createSymbolicLink(at: missingNote, withDestinationURL: outside.appendingPathComponent("missing.md"))
check("does not write through a dangling document symlink", (try? FileTargets.text(missingNote, requireExisting: false)) == nil)
try fm.setAttributes([.posixPermissions: 0o444], ofItemAtPath: externalNote.path)
check("rejects a read-only save target even when its directory is writable",
      (try? FileTargets.text(externalNote, requireExisting: true)) == nil)

let defaultAssets = nested.appendingPathComponent("assets")
try fm.createSymbolicLink(at: defaultAssets, withDestinationURL: outside)
check("rejects the default assets directory redirected outside the document folder",
      (try? FileTargets.assetDirectory(docPath: note.path, destination: "")) == nil)
check("applies the same boundary when the default assets path is absolute",
      (try? FileTargets.assetDirectory(docPath: note.path, destination: defaultAssets.path)) == nil)
try fm.removeItem(at: defaultAssets)
let assets = try FileTargets.assetDirectory(docPath: note.path, destination: "")
check("normal assets directory is next to the document", assets.lastPathComponent == "assets")
let externalFolder = try FileTargets.assetDirectory(docPath: note.path, destination: "../../../outside/我 的目录")
check("honors an explicit relative image destination outside the workspace",
      externalFolder.deletingLastPathComponent().lastPathComponent == outside.lastPathComponent &&
      externalFolder.lastPathComponent == "我 的目录")
check("honors an explicit absolute image destination outside the workspace",
      (try? FileTargets.assetDirectory(docPath: note.path, destination: outside.path))?.path ==
      outside.resolvingSymlinksInPath().path)
check("does not recreate a missing document directory for an image",
      (try? FileTargets.assetDirectory(docPath: nested.appendingPathComponent("gone/doc.md").path, destination: "")) == nil)
func writeTestImage(_ name: String, to folder: URL) throws -> URL {
    try FileTargets.newFile(in: folder, named: name) { try Data("sample".utf8).write(to: $0, options: .withoutOverwriting) }
}
check("rejects image file names containing parent or directory components",
      (try? writeTestImage("../escape.png", to: assets)) == nil &&
      (try? writeTestImage("nested/escape.png", to: assets)) == nil)
try fm.createDirectory(at: assets, withIntermediateDirectories: true)
let imageAlias = assets.appendingPathComponent("图像 ' \".png")
let missingImageTarget = outside.appendingPathComponent("must-not-create.png")
try fm.createSymbolicLink(at: imageAlias, withDestinationURL: missingImageTarget)
let newImage = try writeTestImage(imageAlias.lastPathComponent, to: assets)
check("renames a new image on collision with a dangling symlink without following it",
      newImage.lastPathComponent == "图像 ' \"-2.png" && !fm.fileExists(atPath: missingImageTarget.path))
let nextImage = try writeTestImage(imageAlias.lastPathComponent, to: assets)
check("new image writes never overwrite a file created by another insertion", nextImage.lastPathComponent == "图像 ' \"-3.png")

let firstAttachment = try FileTargets.copyDroppedText("existing original", named: "同名.txt", forDocument: note.path)
DispatchQueue.concurrentPerform(iterations: 2) { index in
    _ = try? FileTargets.copyDroppedText("attachment \(index)", named: "同名.txt", forDocument: note.path)
}
let attachment2 = assets.appendingPathComponent("同名-2.txt")
let attachment3 = assets.appendingPathComponent("同名-3.txt")
let savedAttachments = [attachment2, attachment3].compactMap { try? String(contentsOf: $0, encoding: .utf8) }
check("simultaneous copies of identically named attachments keep both payloads",
      Set(savedAttachments) == Set(["attachment 0", "attachment 1"]))
check("simultaneous attachment copies do not overwrite the existing file",
      (try? String(contentsOf: firstAttachment, encoding: .utf8)) == "existing original")

let exportDir = root.appendingPathComponent("源 目录 ' \"")
let outputDir = root.appendingPathComponent("导出 目录 \" '")
try fm.createDirectory(at: exportDir, withIntermediateDirectories: true)
try fm.createDirectory(at: outputDir, withIntermediateDirectories: true)
let exportName = "文件 ' \" 中文 {out} $价格"
let source = exportDir.appendingPathComponent(exportName + ".md")
let output = outputDir.appendingPathComponent("结果 \" 引号 '.txt")
let document = "# 导出内容\n"
try document.write(to: source, atomically: true, encoding: .utf8)
func runExport(_ template: String, path: String? = nil) -> Bool {
    let process = ExportCommand.process(template: template, source: source, output: output,
                                        name: exportName, directory: exportDir.path, ext: "txt")
    if let path { process.environment = ["PATH": path] }
    let errors = Pipe()
    process.standardError = errors
    do { try process.run() }
    catch { print(error); return false }
    process.waitUntilExit()
    if process.terminationStatus != 0 { print(String(decoding: errors.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)) }
    return process.terminationStatus == 0
}
for template in ["/bin/cat {src} > {out}", #"/bin/cat "{src}" > "{out}""#,
                 "/bin/cat '{currentFilePath}' | /usr/bin/tee '{outputPath}' >/dev/null",
                 #"/bin/cat "$(printf '%s' "{src}")" > "{out}""#,
                 #"/bin/cat "`printf '%s' "{src}"`" > "{out}""#] {
    try? fm.removeItem(at: output)
    check("exports through shell template \(template)", runExport(template) &&
          (try? String(contentsOf: output, encoding: .utf8)) == document)
}
let shellTemplate = #"""
    # A comment with ' and "
    value="{name}"; export value
    printf '%s\n' "$value" '{dir}' {ext} > "{out}"
    """#
check("keeps shell variables and all metadata placeholders literal",
      runExport(shellTemplate) && (try? String(contentsOf: output, encoding: .utf8)) ==
      "\(exportName)\n\(exportDir.path)\ntxt\n")
let converter = exportDir.appendingPathComponent("pandoc")
let converterScript = #"""
    #!/bin/sh
    [ "$#" = 8 ] && [ "$1" = "-f" ] && [ "$2" = "markdown" ] &&
      [ "$3" = "-t" ] && [ "$4" = "docbook5" ] && [ "$5" = "--resource-path=${6%/*}" ] &&
      [ "$7" = "-o" ] && /bin/cp "$6" "$8"
    """#
try (converterScript + "\n").write(to: converter, atomically: true, encoding: .utf8)
try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: converter.path)
try? fm.removeItem(at: output)
let preset = #"pandoc -f markdown -t docbook5 --resource-path="{dir}" "{src}" -o "{out}""#
check("passes every preset argument intact to a real executable", runExport(preset, path: exportDir.path) &&
      (try? String(contentsOf: output, encoding: .utf8)) == document)

final class ImageFixtureProtocol: URLProtocol, @unchecked Sendable {
    static let png = Data(base64Encoded:
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==")!
    static let svg = Data(#"<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>"#.utf8)

    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "scripleaf.test" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url, let client else { return }
        var type = "image/png"
        var body = [Self.png]
        var headers: [String: String] = [:]
        var status = 200
        switch url.path {
        case "/html":
            type = "text/html"
            body = [Data("<html>Not an image</html>".utf8)]
        case "/fake-image":
            body = [Data("<html>Not an image</html>".utf8)]
        case "/svg":
            type = "application/octet-stream"
            body = [Self.svg]
        case "/too-large":
            headers["Content-Length"] = "4096"
            body = []
        case "/chunks":
            body = [Data(repeating: 0, count: 64), Data(repeating: 0, count: 64)]
        case "/status":
            status = 404
        case "/network-error":
            client.urlProtocol(self, didFailWithError: URLError(.timedOut))
            return
        default:
            break
        }
        headers["Content-Type"] = type
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        client.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        for chunk in body { client.urlProtocol(self, didLoad: chunk) }
        client.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

final class DownloadResult: @unchecked Sendable {
    var value: Result<RemoteImageDownload.Image, Error>?
    let ready = DispatchSemaphore(value: 0)

    func complete(_ result: Result<RemoteImageDownload.Image, Error>) {
        value = result
        ready.signal()
    }
}

func download(_ path: String, maxBytes: Int = 1024,
              base: String = "https://scripleaf.test", timeout: TimeInterval = 4) -> Result<RemoteImageDownload.Image, Error>? {
    let configuration = URLSessionConfiguration.ephemeral
    if base == "https://scripleaf.test" { configuration.protocolClasses = [ImageFixtureProtocol.self] }
    let result = DownloadResult()
    RemoteImageDownload.start(URL(string: base + path)!, maximumBytes: maxBytes,
                              timeout: timeout, configuration: configuration) {
        result.complete($0)
    }
    return result.ready.wait(timeout: .now() + 6) == .success ? result.value : nil
}

func failure(_ result: Result<RemoteImageDownload.Image, Error>?) -> Error? {
    guard case .failure(let error) = result else { return nil }
    return error
}

let downloaded = try download("/image")?.get()
check("downloads and verifies an actual PNG", downloaded?.data == ImageFixtureProtocol.png && downloaded?.extensions == ["png", "apng"])
check("normalizes an extension to the detected image format",
      (try? downloaded?.fileName(requested: "网 页 ' \".html")) == "网 页 ' \".png")
check("rejects a download name with directory components", (try? downloaded?.fileName(requested: "../evil.png")) == nil)
check("recognizes downloaded SVG data from a generic binary response",
      (try? download("/svg")?.get().extensions) == ["svg"])
if case .tooLarge? = failure(download("/too-large", maxBytes: 100)) as? RemoteImageDownload.Failure {
    check("rejects an excessive Content-Length before receiving the body", true)
} else { check("rejects an excessive Content-Length before receiving the body", false) }
if case .tooLarge? = failure(download("/chunks", maxBytes: 100)) as? RemoteImageDownload.Failure {
    check("cancels a streaming response over the limit without a Content-Length", true)
} else { check("cancels a streaming response over the limit without a Content-Length", false) }
if case .invalidImage? = failure(download("/html")) as? RemoteImageDownload.Failure {
    check("rejects HTML content type", true)
} else { check("rejects HTML content type", false) }
if case .invalidImage? = failure(download("/fake-image")) as? RemoteImageDownload.Failure {
    check("rejects HTML even when declared as image/png", true)
} else { check("rejects HTML even when declared as image/png", false) }
if case .http(404)? = failure(download("/status")) as? RemoteImageDownload.Failure {
    check("reports unsuccessful HTTP status", true)
} else { check("reports unsuccessful HTTP status", false) }
check("propagates URLSession timeout errors", (failure(download("/network-error")) as? URLError)?.code == .timedOut)
check("only accepts URLs with an HTTP(S) host",
      RemoteImageDownload.accepts(URL(string: "http://localhost/image")!) &&
      !RemoteImageDownload.accepts(URL(string: "file:///tmp/image")!) &&
      !RemoteImageDownload.accepts(URL(string: "https:example")!))

// Optional loopback fixture verifies URLSession redirect and timeout handling
// end-to-end when the test host permits binding a local port.
if let base = ProcessInfo.processInfo.environment["SCRIPLEAF_TEST_IMAGE_SERVER"], !base.isEmpty {
    check("follows a valid HTTP redirect", (try? download("/redirect/5", base: base)?.get().extensions) == ["svg"])
    if case .redirect? = failure(download("/redirect/6", base: base)) as? RemoteImageDownload.Failure {
        check("blocks an additional HTTP redirect after reaching the limit", true)
    } else { check("blocks an additional HTTP redirect after reaching the limit", false) }
    check("times out an actual stalled HTTP response",
          (failure(download("/stall", base: base, timeout: 1)) as? URLError)?.code == .timedOut)
}

let compressed = Data([0xcb, 0xcb, 0x2f, 0x49, 0x05, 0x00])
check("decodes raw ZIP deflate", ArchiveInflate.rawDeflate(compressed, expectedSize: 4) == Data("note".utf8))
check("rejects a ZIP size mismatch", ArchiveInflate.rawDeflate(compressed, expectedSize: 3) == nil)

let revisionFile = root.appendingPathComponent("same-metadata.md")
try "external-v1".write(to: revisionFile, atomically: true, encoding: .utf8)
try fm.setAttributes([.modificationDate: Date(timeIntervalSince1970: 1_700_000_000)], ofItemAtPath: revisionFile.path)
let originalStamp = try revisionFile.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
try "external-v2".write(to: revisionFile, atomically: true, encoding: .utf8)
try fm.setAttributes([.modificationDate: originalStamp.contentModificationDate!], ofItemAtPath: revisionFile.path)
let updatedStamp = try URL(fileURLWithPath: revisionFile.path).resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
check("fixture has unchanged file size and mtime", updatedStamp.contentModificationDate == originalStamp.contentModificationDate &&
    updatedStamp.fileSize == originalStamp.fileSize)

func attemptRevision(_ expected: String?) throws -> String? {
    do {
        try FileTargets.writeText("local edits", to: revisionFile, encoding: .utf8,
                                  requireExisting: true, expectedRevision: expected)
        return nil
    } catch let conflict as FileTargets.RevisionConflict { return conflict.current }
}
let rejected = try attemptRevision(FileTargets.revision("external-v1"))
check("native write rejects changed content even with unchanged metadata",
    rejected == FileTargets.revision("external-v2") && (try? FileTargets.readText(revisionFile).0) == "external-v2")
let untracked = try attemptRevision(nil)
check("an existing document cannot be written without a known baseline", untracked == rejected)
try "external-v3".write(to: revisionFile, atomically: true, encoding: .utf8)
let changedAgain = try attemptRevision(rejected)
check("a second competing edit invalidates the earlier overwrite confirmation",
    changedAgain == FileTargets.revision("external-v3") && (try? FileTargets.readText(revisionFile).0) == "external-v3")
let accepted = try attemptRevision(changedAgain)
check("an explicitly matched disk revision allows the write", accepted == nil &&
    (try? FileTargets.readText(revisionFile).0) == "local edits")
try fm.removeItem(at: revisionFile)
let deleted = try attemptRevision(FileTargets.revision("local edits"))
check("saving after external deletion requires confirmation before recreation", deleted == "" &&
    !fm.fileExists(atPath: revisionFile.path))
let recreated = try attemptRevision(deleted)
check("confirmed recreation succeeds only while the file is absent",
    recreated == nil && (try? FileTargets.readText(revisionFile).0) == "local edits")

let legacy = root.appendingPathComponent("Typoleaf")
let renamed = root.appendingPathComponent("Scripleaf")
for folder in [legacy, renamed] {
    for dir in ["Recovery", "themes"] {
        try fm.createDirectory(at: folder.appendingPathComponent(dir), withIntermediateDirectories: true)
    }
}
func seedLegacyDraft(_ id: String, _ content: String, in folder: URL) throws {
    let draft = RecoveryDraft(id: id, content: content, name: id + ".md", path: "/notes/" + id + ".md", ts: 100,
                              baseRevision: "base")
    let file = folder.appendingPathComponent("Recovery/" + id + ".json")
    try JSONEncoder().encode(draft).write(to: file)
}
try seedLegacyDraft("old-only", "旧草稿", in: legacy)
try seedLegacyDraft("collision", "旧冲突快照", in: legacy)
try seedLegacyDraft("collision", "新冲突快照", in: renamed)
try seedLegacyDraft("new-only", "新草稿", in: renamed)
let legacyTheme = legacy.appendingPathComponent("themes/对照.css")
let newTheme = renamed.appendingPathComponent("themes/对照.css")
try Data("old CSS".utf8).write(to: legacyTheme)
try Data("new CSS".utf8).write(to: newTheme)
try Data("extra CSS".utf8).write(to: legacy.appendingPathComponent("themes/legacy-only.css"))
LegacyDataMigration.merge(from: legacy, into: renamed)
LegacyDataMigration.merge(from: legacy, into: renamed)
let migrated = try RecoveryDraftStore(directory: renamed.appendingPathComponent("Recovery")).list()
check("merges old and new native drafts when both data directories existed", migrated.count == 4 &&
    migrated.contains { $0.id == "old-only" && $0.content == "旧草稿" } &&
    migrated.contains { $0.id == "new-only" && $0.content == "新草稿" })
check("preserves both snapshots from a draft ID collision, including the disk revision",
    migrated.contains { $0.id == "collision" && $0.content == "新冲突快照" } &&
    migrated.contains { $0.id.hasPrefix("legacy-") && $0.content == "旧冲突快照" &&
        $0.path == "/notes/collision.md" && $0.baseRevision == "base" })
check("merges custom themes and preserves both copies of a conflicting theme name",
    (try? Data(contentsOf: newTheme)) == Data("new CSS".utf8) &&
    (try? Data(contentsOf: renamed.appendingPathComponent("themes/对照 (Typoleaf).css"))) == Data("old CSS".utf8) &&
    (try? Data(contentsOf: renamed.appendingPathComponent("themes/legacy-only.css"))) == Data("extra CSS".utf8))
try Data("old CSS".utf8).write(to: legacyTheme)
LegacyDataMigration.merge(from: legacy, into: renamed)
let themeNames = try fm.contentsOfDirectory(atPath: renamed.appendingPathComponent("themes").path)
check("does not create another copy when migration retries the same theme", themeNames.count == 3)

let drafts = RecoveryDraftStore(directory: root.appendingPathComponent("drafts"))
let gate = DispatchSemaphore(value: 0)
let complete = DispatchSemaphore(value: 0)
var acknowledgedContent: [String] = []
var beforeRemove: [String: String] = [:]
var afterRemove: [String: String] = [:]

func enqueue(_ id: String, _ content: String) {
    drafts.enqueue(RecoveryDraft(id: id, content: content, name: "\(id).md", path: "", ts: 1)) { result in
        guard case .success = result, let written = try? drafts.list().first(where: { $0.id == id }) else { return }
        acknowledgedContent.append(written.content)
    }
}

// Hold the serial writer so the inputs deterministically arrive before any
// write. A removal is a barrier even if the same key is used again afterward.
drafts.afterWrites { _ = gate.wait(timeout: .now() + 5) }
enqueue("one", "旧 A")
enqueue("two", "旧 B")
enqueue("one", "新 A")
enqueue("two", "新 B")
drafts.afterWrites {
    beforeRemove = Dictionary(uniqueKeysWithValues: ((try? drafts.list()) ?? []).map { ($0.id, $0.content) })
    try? drafts.remove("one")
}
drafts.afterWrites {
    afterRemove = Dictionary(uniqueKeysWithValues: ((try? drafts.list()) ?? []).map { ($0.id, $0.content) })
}
enqueue("one", "重新写入 A")
drafts.afterWrites { complete.signal() }
gate.signal()

let finished = complete.wait(timeout: .now() + 5) == .success
check("coalesces only queued snapshots for each draft independently", finished &&
    acknowledgedContent == ["新 A", "新 A", "新 B", "新 B", "重新写入 A"])
check("lists the latest snapshot for each tab before removal", finished &&
    beforeRemove == ["one": "新 A", "two": "新 B"])
check("does not merge a new write across queued removal and read operations", finished &&
    afterRemove == ["two": "新 B"] && ((try? drafts.list()) ?? []).contains { $0.content == "重新写入 A" })

let quitTest = MainActor.assumeIsolated { QuitDraftFlush() }
var quitOutcomes: [QuitDraftFlush.Outcome] = []
var lateReply: ((Bool) -> Void)?
MainActor.assumeIsolated {
    quitTest.start(timeout: 1, write: { $0(false) }, completion: { quitOutcomes.append($0) })
    quitTest.start(timeout: 0.02, write: { lateReply = $0 }, completion: { quitOutcomes.append($0) })
}
let quitDeadline = Date().addingTimeInterval(1)
while quitOutcomes.count < 2 && Date() < quitDeadline {
    RunLoop.main.run(until: Date().addingTimeInterval(0.01))
}
check("a failed quit draft write and a timed-out write yield distinct outcomes",
      quitOutcomes == [.failed, .timedOut])
MainActor.assumeIsolated {
    quitTest.start(timeout: 1, write: { reply in
        lateReply?(true)
        check("late success from a timed-out attempt cannot authorize its retry",
              quitOutcomes == [.failed, .timedOut])
        reply(true)
    }, completion: { quitOutcomes.append($0) })
}
check("only the current confirmed attempt reports a successful quit flush",
      quitOutcomes == [.failed, .timedOut, .written])

print("\n\(fail == 0 ? "✅" : "❌") \(pass) passed, \(fail) failed")
exit(fail == 0 ? 0 : 1)
