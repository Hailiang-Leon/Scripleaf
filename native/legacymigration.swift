import Foundation
import CryptoKit

enum LegacyDataMigration {
    static func merge(from old: URL, into new: URL) {
        let fm = FileManager.default
        for folder in ["Recovery", "themes"] {
            let source = old.appendingPathComponent(folder, isDirectory: true)
            let destination = new.appendingPathComponent(folder, isDirectory: true)
            guard let files = try? fm.contentsOfDirectory(at: source,
                includingPropertiesForKeys: [.isRegularFileKey, .isSymbolicLinkKey], options: .skipsHiddenFiles),
                  !files.isEmpty else { continue }
            do {
                try fm.createDirectory(at: destination, withIntermediateDirectories: true,
                                       attributes: folder == "Recovery" ? [.posixPermissions: 0o700] : nil)
                for file in files {
                    guard let attrs = try? file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
                          attrs.isRegularFile == true, attrs.isSymbolicLink != true else { continue }
                    do {
                        if folder == "Recovery" { try mergeDraft(file, into: destination) }
                        else if file.pathExtension.lowercased() == "css" { try mergeTheme(file, into: destination) }
                    } catch {
                        NSLog("Scripleaf: could not migrate legacy %@: %@", folder, error.localizedDescription)
                    }
                }
            } catch {
                NSLog("Scripleaf: could not create migration destination for %@: %@", folder, error.localizedDescription)
            }
        }
    }

    private static func mergeDraft(_ source: URL, into destination: URL) throws {
        guard source.pathExtension == "json" else { return }
        let bytes = try Data(contentsOf: source)
        guard var draft = try? JSONDecoder().decode(RecoveryDraft.self, from: bytes),
              draft.id == source.deletingPathExtension().lastPathComponent,
              draft.id.range(of: "^[a-zA-Z0-9-]{1,80}$", options: .regularExpression) != nil,
              draft.owner?.isRunning != true else { return }
        let original = destination.appendingPathComponent(source.lastPathComponent)
        let fm = FileManager.default
        if !fm.fileExists(atPath: original.path) {
            try fm.moveItem(at: source, to: original)
            return
        }
        if try Data(contentsOf: original) != bytes {
            // The recovery store derives the file name from id. Give a different
            // snapshot a stable id so an interrupted migration can safely retry.
            let digest = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
            draft = RecoveryDraft(id: "legacy-" + digest, content: draft.content, name: draft.name,
                                  path: draft.path, ts: draft.ts, baseRevision: draft.baseRevision)
            let preserved = destination.appendingPathComponent(draft.id).appendingPathExtension("json")
            let temporary = destination.appendingPathComponent("." + UUID().uuidString)
            if !fm.fileExists(atPath: preserved.path) {
                try JSONEncoder().encode(draft).write(to: temporary, options: .withoutOverwriting)
                defer { try? fm.removeItem(at: temporary) }
                try fm.moveItem(at: temporary, to: preserved)
            } else {
                let saved = try JSONDecoder().decode(RecoveryDraft.self, from: Data(contentsOf: preserved))
                guard saved.id == draft.id, saved.content == draft.content, saved.path == draft.path,
                      saved.name == draft.name, saved.ts == draft.ts, saved.baseRevision == draft.baseRevision else {
                    throw CocoaError(.fileWriteFileExists)
                }
            }
        }
        try fm.removeItem(at: source)
    }

    private static func mergeTheme(_ source: URL, into destination: URL) throws {
        let fm = FileManager.default
        let original = destination.appendingPathComponent(source.lastPathComponent)
        var target = original
        var suffix = 1
        while fm.fileExists(atPath: target.path) {
            if fm.contentsEqual(atPath: source.path, andPath: target.path) {
                try fm.removeItem(at: source)
                return
            }
            let label = suffix == 1 ? " (Typoleaf)" : " (Typoleaf \(suffix))"
            target = destination.appendingPathComponent(source.deletingPathExtension().lastPathComponent + label)
                .appendingPathExtension(source.pathExtension)
            suffix += 1
        }
        try fm.moveItem(at: source, to: target)
    }
}
