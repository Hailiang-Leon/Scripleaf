import Foundation
import AppKit

struct RecoveryDraft: Codable {
    let id: String
    let content: String
    let name: String
    let path: String
    let ts: Double
    var baseRevision: String? = nil
    var owner: DraftOwner? = nil
}

struct DraftOwner: Codable {
    let pid: pid_t
    let launchedAt: Date

    var isRunning: Bool {
        guard let app = NSRunningApplication(processIdentifier: pid),
              let started = app.launchDate else { return false }
        return !app.isTerminated && started == launchedAt
    }
}

final class RecoveryDraftStore {
    private typealias Completion = (Result<Void, Error>) -> Void

    private final class WriteBatch {
        var draft: RecoveryDraft
        var completions: [Completion]

        init(draft: RecoveryDraft, completion: @escaping Completion) {
            self.draft = draft
            completions = [completion]
        }
    }

    private let queue = DispatchQueue(label: "app.scripleaf.recovery")
    private let pendingLock = NSLock()
    private var pending: [String: WriteBatch] = [:]
    private let directory: URL
    private let owner: DraftOwner?

    init(directory: URL) {
        self.directory = directory
        let app = NSRunningApplication.current
        owner = app.launchDate.map { DraftOwner(pid: app.processIdentifier, launchedAt: $0) }
    }

    private func file(_ id: String) throws -> URL {
        guard id.range(of: "^[a-zA-Z0-9-]{1,80}$", options: .regularExpression) != nil else {
            throw CocoaError(.fileWriteInvalidFileName)
        }
        return directory.appendingPathComponent(id).appendingPathExtension("json")
    }

    func enqueue(_ draft: RecoveryDraft, completion: @escaping (Result<Void, Error>) -> Void) {
        pendingLock.lock()
        defer { pendingLock.unlock() }
        if let batch = pending[draft.id] {
            batch.draft = draft
            batch.completions.append(completion)
            return
        }
        let batch = WriteBatch(draft: draft, completion: completion)
        pending[draft.id] = batch
        let id = draft.id
        queue.async {
            self.pendingLock.lock()
            if self.pending[id] === batch { self.pending.removeValue(forKey: id) }
            self.pendingLock.unlock()
            // Once dispatched, this batch is immutable. Arrivals during the write
            // join a new batch and are acknowledged only after that batch is durable.
            let result = Result { try self.write(batch.draft) }
            for receive in batch.completions { receive(result) }
        }
    }

    func afterWrites(_ operation: @escaping () -> Void) {
        pendingLock.lock()
        defer { pendingLock.unlock() }
        // Seal batches preceding this read/removal so later writes cannot be
        // folded into the earlier queue slots.
        pending.removeAll()
        queue.async { operation() }
    }

    private func write(_ incoming: RecoveryDraft) throws {
        var draft = incoming
        draft.owner = owner
        let url = try file(draft.id)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        try JSONEncoder().encode(draft).write(to: url, options: .atomic)
    }

    func remove(_ id: String) throws {
        do { try FileManager.default.removeItem(at: file(id)) }
        catch let error as CocoaError where error.code == .fileNoSuchFile { }
    }

    func list() throws -> [RecoveryDraft] {
        let files: [URL]
        do {
            files = try FileManager.default.contentsOfDirectory(at: directory,
                includingPropertiesForKeys: [.isRegularFileKey, .isSymbolicLinkKey], options: .skipsHiddenFiles)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return []
        }
        return files.compactMap { url in
            guard url.pathExtension == "json",
                  let keys = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
                  keys.isRegularFile == true, keys.isSymbolicLink != true,
                  let data = try? Data(contentsOf: url),
                  let draft = try? JSONDecoder().decode(RecoveryDraft.self, from: data),
                  draft.id == url.deletingPathExtension().lastPathComponent else { return nil }
            if let writer = draft.owner, writer.pid != owner?.pid, writer.isRunning { return nil }
            return draft
        }
    }
}


// Each retry has its own deadline. A late reply from an expired attempt
// cannot finish a later attempt or dismiss its failure prompt.
@MainActor
final class QuitDraftFlush {
    enum Outcome: Equatable { case written, failed, timedOut }

    private var attempt: UUID?

    func start(timeout: TimeInterval,
               write: (@escaping (Bool) -> Void) -> Void,
               completion: @escaping (Outcome) -> Void) {
        let id = UUID()
        attempt = id
        func finish(_ outcome: Outcome) {
            guard attempt == id else { return }
            attempt = nil
            completion(outcome)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { finish(.timedOut) }
        write { success in finish(success ? .written : .failed) }
    }
}
