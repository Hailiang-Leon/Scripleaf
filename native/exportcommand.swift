import Foundation

enum ExportCommand {
    static func process(template: String, source: URL, output: URL, name: String,
                        directory: String, ext: String) -> Process {
        let task = Process()
        let outputDirectory = output.deletingLastPathComponent().path
        let resourceDirectory = directory.isEmpty ? outputDirectory : directory
        task.currentDirectoryURL = directory.isEmpty
            ? FileManager.default.temporaryDirectory : URL(fileURLWithPath: directory)

        // Match the shipped templates exactly so an edited preset remains a shell command.
        for format in ["icml", "docbook5", "asciidoc"] {
            if template == "pandoc -f markdown -t \(format) --resource-path=\"{dir}\" \"{src}\" -o \"{out}\"" {
                task.executableURL = URL(fileURLWithPath: "/usr/bin/env")
                task.arguments = ["pandoc", "-f", "markdown", "-t", format,
                                  "--resource-path=" + resourceDirectory, source.path, "-o", output.path]
                return task
            }
        }

        let values = ["src": source.path, "out": output.path, "name": name,
                      "dir": resourceDirectory, "ext": ext]
        let aliases = ["currentFilePath": "src", "outputPath": "out"]
        let references = Dictionary(uniqueKeysWithValues: values.keys.map { ($0, $0) })
            .merging(aliases) { current, _ in current }
        // Shell code comes only from the saved template. Path values reach the
        // shell through its environment, so their contents are never scanned as code.
        let prefix = "SCRIPLEAF_EXPORT_" + UUID().uuidString.replacingOccurrences(of: "-", with: "") + "_"
        var environment = ProcessInfo.processInfo.environment
        for (key, value) in values { environment[prefix + key] = value }
        task.environment = environment
        task.executableURL = URL(fileURLWithPath: "/bin/sh")
        task.arguments = ["-c", bind(template, names: references, prefix: prefix)]
        return task
    }

    private static func bind(_ template: String, names: [String: String], prefix: String) -> String {
        var result = ""
        var quote: Character?
        // Command substitutions start a new quoting context, even in double quotes.
        var substitutions: [(end: Character, outerQuote: Character?)] = []
        var atWordStart = true
        var i = template.startIndex
        while i < template.endIndex {
            let ch = template[i]
            let next = template.index(after: i)
            if ch == "#" && quote == nil && atWordStart {
                let end = template[i...].firstIndex(of: "\n") ?? template.endIndex
                result += template[i..<end]
                i = end
                continue
            }
            if ch == "\\" && quote != "'", next < template.endIndex {
                let escaped = template[next]
                if quote == nil || "\\\"$`\n".contains(escaped) {
                    result += template[i...next]
                    i = template.index(after: next)
                    if escaped != "\n" { atWordStart = false }
                    continue
                }
            }
            if ch == "{", let end = template[next...].firstIndex(of: "}") {
                let name = String(template[next..<end])
                if let alias = names[name] {
                    let reference = "${" + prefix + alias + "}"
                    switch quote {
                    case "'": result += "'\"" + reference + "\"'"
                    case "\"": result += reference
                    default: result += "\"" + reference + "\""
                    }
                    atWordStart = false
                    i = template.index(after: end)
                    continue
                }
            }
            if quote == nil, ch == substitutions.last?.end {
                quote = substitutions.removeLast().outerQuote
            } else if ch == "$", quote != "'", next < template.endIndex, template[next] == "(" {
                substitutions.append((end: ")", outerQuote: quote))
                quote = nil
                atWordStart = true
                result += "$("
                i = template.index(after: next)
                continue
            } else if ch == "`", quote != "'" {
                substitutions.append((end: "`", outerQuote: quote))
                quote = nil
                atWordStart = true
                result.append(ch)
                i = next
                continue
            } else if ch == "(", quote == nil, !substitutions.isEmpty {
                substitutions.append((end: ")", outerQuote: nil))
            } else if ch == "'" || ch == "\"" {
                if quote == ch { quote = nil }
                else if quote == nil { quote = ch }
            }
            result.append(ch)
            atWordStart = quote == nil && (ch.isWhitespace || "|&;()<>".contains(ch))
            i = next
        }
        return result
    }
}
