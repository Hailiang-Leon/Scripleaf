import Foundation

// MARK: - 文件树节点
final class Node {
    let name: String
    let path: String
    let isDir: Bool
    var children: [Node] = []
    var mtime: Double = 0
    var size: Int = 0
    init(name: String, path: String, isDir: Bool) {
        self.name = name; self.path = path; self.isDir = isDir
    }
    func json() -> [String: Any] {
        var d: [String: Any] = [
            "name": name,
            "path": path,
            "type": isDir ? "dir" : "file",
            "mtime": mtime,
            "size": size
        ]
        if isDir { d["children"] = children.map { $0.json() } }
        return d
    }
}

enum WorkspaceTree {
    static func scan(_ url: URL, keepEmpty: Set<String> = []) -> [Node] {
        var ancestors = Set<String>()
        return scan(url, keepEmpty: keepEmpty, ancestors: &ancestors)
    }

    private static func scan(_ url: URL, keepEmpty: Set<String>, ancestors: inout Set<String>) -> [Node] {
        let canonical = url.resolvingSymlinksInPath().standardizedFileURL.path
        guard ancestors.insert(canonical).inserted else { return [] }
        defer { ancestors.remove(canonical) }
        var dirs: [Node] = [], files: [Node] = []
        let fm = FileManager.default
        guard let entries = try? fm.contentsOfDirectory(at: url, includingPropertiesForKeys: [.isDirectoryKey, .contentModificationDateKey, .fileSizeKey], options: [.skipsHiddenFiles]) else { return [] }
        for e in entries.sorted(by: { $0.lastPathComponent.lowercased() < $1.lastPathComponent.lowercased() }) {
            let name = e.lastPathComponent
            if name.hasPrefix(".") || name == "node_modules" { continue }
            var isDir: ObjCBool = false
            fm.fileExists(atPath: e.path, isDirectory: &isDir)
            let vals = try? e.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
            if isDir.boolValue {
                let kids = scan(e, keepEmpty: keepEmpty, ancestors: &ancestors)
                if !kids.isEmpty || keepEmpty.contains(e.standardizedFileURL.path) {
                    let n = Node(name: name, path: e.path, isDir: true)
                    n.children = kids
                    n.mtime = vals?.contentModificationDate?.timeIntervalSince1970 ?? 0
                    dirs.append(n)
                }
            } else if ["md", "markdown", "mdown", "txt"].contains(e.pathExtension.lowercased()) {
                let n = Node(name: name, path: e.path, isDir: false)
                n.mtime = vals?.contentModificationDate?.timeIntervalSince1970 ?? 0
                n.size = vals?.fileSize ?? 0
                files.append(n)
            }
        }
        return dirs + files
    }
}
