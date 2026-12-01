import Foundation
import CoreFoundation
import CryptoKit

enum FileTargets {
    private static let fm = FileManager.default

    // Foundation's atomic write replaces a final symlink. Resolve an existing
    // document first so saving through an alias keeps the alias and updates its target.
    static func text(_ url: URL, requireExisting: Bool) throws -> URL {
        let target = url.resolvingSymlinksInPath().standardizedFileURL
        if fm.fileExists(atPath: target.path) {
            let values = try target.resourceValues(forKeys: [.isRegularFileKey])
            guard values.isRegularFile == true else { throw CocoaError(.fileWriteInvalidFileName) }
            guard fm.isWritableFile(atPath: target.path) else { throw CocoaError(.fileWriteNoPermission) }
        } else if requireExisting || (try? fm.destinationOfSymbolicLink(atPath: url.path)) != nil {
            throw CocoaError(.fileNoSuchFile)
        }
        return target
    }

    struct RevisionConflict: LocalizedError {
        let current: String
        var errorDescription: String? { L("磁盘上的文件已变化，请手动保存以处理冲突。") }
    }

    static let gb18030 = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(
        CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue)))

    static func readText(_ url: URL) throws -> (String, String.Encoding) {
        let data = try Data(contentsOf: url)
        if let text = String(data: data, encoding: .utf8) { return (text, .utf8) }
        let bytes = [UInt8](data.prefix(2))
        if bytes.count == 2 && ((bytes[0] == 0xFF && bytes[1] == 0xFE) || (bytes[0] == 0xFE && bytes[1] == 0xFF)),
           let text = String(data: data, encoding: .utf16) { return (text, .utf16) }
        if let text = String(data: data, encoding: gb18030) { return (text, gb18030) }
        throw NSError(domain: "Scripleaf", code: 1,
                      userInfo: [NSLocalizedDescriptionKey: L("无法识别文件的文本编码")])
    }

    static func revision(_ content: String) -> String {
        SHA256.hash(data: Data(content.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    // A nil expected revision is unchecked only for intentional creation or Save As.
    // An empty revision explicitly means the target was absent when overwrite was confirmed.
    static func writeText(_ content: String, to url: URL, encoding: String.Encoding,
                          requireExisting: Bool, expectedRevision: String?,
                          presenter: NSFilePresenter? = nil) throws {
        let target = try text(url, requireExisting: false)
        if expectedRevision == nil && !requireExisting {
            try content.write(to: target, atomically: true, encoding: encoding)
            return
        }

        let coordinator = NSFileCoordinator(filePresenter: presenter)
        var coordinationError: NSError?
        var writeError: Error?
        coordinator.coordinate(writingItemAt: target, options: .forReplacing, error: &coordinationError) { selected in
            do {
                let current: String
                do { current = revision(try readText(selected).0) }
                catch let error as CocoaError where error.code == .fileReadNoSuchFile || error.code == .fileNoSuchFile {
                    current = ""
                }
                guard current == expectedRevision else { throw RevisionConflict(current: current) }
                try content.write(to: selected, atomically: true, encoding: encoding)
            } catch { writeError = error }
        }
        if let writeError { throw writeError }
        if let coordinationError { throw coordinationError }
    }

    static func sameFile(_ a: URL, _ b: URL) -> Bool {
        if a.resolvingSymlinksInPath().standardizedFileURL == b.resolvingSymlinksInPath().standardizedFileURL {
            return true
        }
        guard let aID = (try? a.resourceValues(forKeys: [.fileResourceIdentifierKey]))?.fileResourceIdentifier as? NSObject,
              let bID = (try? b.resourceValues(forKeys: [.fileResourceIdentifierKey]))?.fileResourceIdentifier as? NSObject else {
            return false
        }
        return aID == bID
    }

    static func assetDirectory(docPath: String, destination: String) throws -> URL {
        guard !docPath.isEmpty else {
            return try canonicalDirectory(fm.temporaryDirectory.appendingPathComponent("scripleaf-assets"))
        }
        let document = URL(fileURLWithPath: docPath)
        let parent = document.deletingLastPathComponent()
        let base = try canonicalDirectory(parent)
        var isDirectory: ObjCBool = false
        guard fm.fileExists(atPath: base.path, isDirectory: &isDirectory), isDirectory.boolValue else {
            throw CocoaError(.fileNoSuchFile)
        }
        let defaultFolder = parent.appendingPathComponent("assets")
        let requested: URL
        if destination.isEmpty { requested = defaultFolder }
        else if destination.hasPrefix("/") { requested = URL(fileURLWithPath: destination) }
        else { requested = parent.appendingPathComponent(destination) }

        let resolved = try canonicalDirectory(requested)
        // An explicitly configured directory may be elsewhere. A redirected
        // default assets folder must stay beside (or under) the document.
        if requested.standardizedFileURL.path == defaultFolder.standardizedFileURL.path,
           !resolved.path.hasPrefix(base.path == "/" ? "/" : base.path + "/") {
            throw CocoaError(.fileWriteNoPermission)
        }
        return resolved
    }

    // Resolve symlinks in the existing prefix even if the destination folder
    // does not exist yet. A broken symlink is an error rather than a new folder.
    private static func canonicalDirectory(_ url: URL) throws -> URL {
        if fm.fileExists(atPath: url.path) {
            return url.resolvingSymlinksInPath().standardizedFileURL
        }
        if (try? fm.destinationOfSymbolicLink(atPath: url.path)) != nil {
            throw CocoaError(.fileNoSuchFile)
        }
        let parent = url.deletingLastPathComponent()
        guard parent.path != url.path else { throw CocoaError(.fileNoSuchFile) }
        return try canonicalDirectory(parent).appendingPathComponent(url.lastPathComponent).standardizedFileURL
    }

    static func isFileName(_ name: String) -> Bool {
        !name.isEmpty && name != "." && name != ".." && !name.contains("/") && !name.contains("\0")
    }

    static func copyDroppedText(_ content: String, named name: String, forDocument docPath: String) throws -> URL {
        guard docPath.hasPrefix("/") else { throw CocoaError(.fileWriteInvalidFileName) }
        let folder = try assetDirectory(docPath: docPath, destination: "")
        return try newFile(in: folder, named: name) {
            try Data(content.utf8).write(to: $0, options: .withoutOverwriting)
        }
    }

    static func newFile(in folder: URL, named name: String, write: (URL) throws -> Void) throws -> URL {
        guard isFileName(name) else { throw CocoaError(.fileWriteInvalidFileName) }
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = URL(fileURLWithPath: name, relativeTo: folder).lastPathComponent as NSString
        let ext = file.pathExtension
        let stem = file.deletingPathExtension
        var candidate = folder.appendingPathComponent(name)
        var suffix = 2
        while true {
            do {
                try write(candidate)
                return candidate
            } catch let error as CocoaError where error.code == .fileWriteFileExists {
                candidate = folder.appendingPathComponent(stem + "-\(suffix)" + (ext.isEmpty ? "" : "." + ext))
                suffix += 1
            }
        }
    }
}
