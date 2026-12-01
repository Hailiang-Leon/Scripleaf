// Compile actual native methods, not a reimplementation of the permission policy.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(ROOT, 'native/main.swift'), 'utf8');
function method(name) {
  const start = source.indexOf('    func ' + name + '(');
  if (start < 0) return '';
  const open = source.indexOf('{', start);
  let depth = 1, end = open + 1;
  for (; end < source.length && depth; end++) {
    if (source[end] === '{') depth++;
    else if (source[end] === '}') depth--;
  }
  if (depth) throw new Error('Unterminated native method: ' + name);
  return source.slice(start, end);
}
// Retain the legacy dependencies when reproducing this test on a pre-fix source tree.
const regex = /    private static let markdownImageRegex[^\n]*\n[^\n]*/.exec(source);
const readBinaryStart = source.indexOf('        case "readBinary":');
const readBinaryEnd = source.indexOf('        case "importFile":', readBinaryStart);
if (readBinaryStart < 0 || readBinaryEnd < 0) throw new Error('Native image export reader not found');
const readBinary = source.slice(readBinaryStart, readBinaryEnd);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'scripleaf-media-safety-'));
try {
  const swift = `import Foundation
func L(_ text: String) -> String { text }
final class AppController {
    let previewImages = PreviewImages()
    var currentFile: String?
    var response: Any = NSNull()
    func respond(_ id: String, _ ok: Bool, _ payload: Any) { response = payload }
    func readBinary(_ path: String) {
        let params: [String: Any] = ["path": path]
        let id = "probe"
        switch "readBinary" {
${readBinary}
        default: break
        }
    }
${regex ? regex[0] : ''}
${method('allowMediaDirs')}
${method('allowDocumentMedia')}
}
var passed = 0, failed = 0
func check(_ name: String, _ condition: @autoclosure () -> Bool) {
    if condition() { passed += 1; print("✓ \\(name)") }
    else { failed += 1; print("✗ \\(name)") }
}
func preview(_ app: AppController, _ file: URL) -> Bool {
    var url = URLComponents()
    url.scheme = PreviewImages.scheme
    url.host = "local"
    url.path = file.path
    return (try? app.previewImages.imageFile(at: url.url!)) != nil
}
func exportable(_ app: AppController, _ file: URL) -> Bool {
    app.readBinary(file.path)
    return (app.response as? [String: Any])?["base64"] is String
}
let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let docs = root.appendingPathComponent("docs")
let assets = docs.appendingPathComponent("assets")
let outside = root.appendingPathComponent("private-pictures")
let sibling = root.appendingPathComponent("docs-private")
for directory in [assets, outside, sibling] {
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
}
let note = docs.appendingPathComponent("note.md")
let image = outside.appendingPathComponent("private image.png")
let neighbor = outside.appendingPathComponent("neighbor.png")
let local = assets.appendingPathComponent("图 像.png")
let siblingImage = sibling.appendingPathComponent("sibling.png")
for file in [image, neighbor, local, siblingImage] { try Data("image-fixture".utf8).write(to: file) }
try Data("document-fixture".utf8).write(to: note)
let app = AppController()
app.currentFile = note.path
app.allowDocumentMedia(filePath: note.path, content: "![outside](<\\(image.path)>)")
check("document image references cannot authorize external directories", !preview(app, image))
check("image export cannot bypass the preview allowlist", !exportable(app, image))
check("document-local assets with spaces and Unicode still preview", preview(app, local))
check("document-local assets still export", exportable(app, local))
app.readBinary("assets/图 像.png")
check("relative image exports still resolve against the document", app.response is [String: Any])
check("document-directory prefix does not authorize a sibling directory", !preview(app, siblingImage) && !exportable(app, siblingImage))
check("non-image files cannot be exported through the image reader", !exportable(app, note))
let linked = assets.appendingPathComponent("linked.png")
try FileManager.default.createSymbolicLink(at: linked, withDestinationURL: image)
check("preview blocks symlinks escaping the document directory", !preview(app, linked))
check("export blocks symlinks escaping the document directory", !exportable(app, linked))
let attempts: [(String, String)] = [
    ("absolute Markdown path", "![image](<\\(image.path)>)"),
    ("relative parent path", "![image](../private-pictures/neighbor.png)"),
    ("file URL", "![image](\\(image.absoluteString))"),
    ("absolute typora-root-url", "---\\ntypora-root-url: \\(outside.path)\\n---\\n![image](neighbor.png)"),
    ("relative typora-root-url", "---\\ntypora-root-url: ../private-pictures\\n---\\n![image](neighbor.png)"),
    ("typora-copy-images-to", "---\\ntypora-copy-images-to: \\(outside.path)\\n---\\n"),
    ("inline HTML image", "<img src=\\"\\(image.path)\\">"),
    ("reference image", "![image][x]\\n\\n[x]: <\\(image.path)>"),
    ("front matter with BOM", "\\u{FEFF}---\\ntypora-root-url: \\(outside.path)\\n---\\n")
]
for (name, content) in attempts {
    let fresh = AppController()
    fresh.currentFile = note.path
    fresh.allowDocumentMedia(filePath: note.path, content: content)
    check("\\(name) cannot grant image access", !preview(fresh, image) && !preview(fresh, neighbor))
    check("\\(name) cannot grant export access", !exportable(fresh, image) && !exportable(fresh, neighbor))
}
app.previewImages.allowFile(image)
check("explicitly selected image becomes previewable", preview(app, image))
check("explicitly selected image becomes exportable", exportable(app, image))
check("selecting one image does not authorize neighboring images", !preview(app, neighbor) && !exportable(app, neighbor))
app.previewImages.allowDirectory(outside)
check("explicitly selected image folder allows preview", preview(app, neighbor))
check("explicitly selected image folder allows export", exportable(app, neighbor))
let fresh = AppController()
fresh.previewImages.allowDirectory(URL(fileURLWithPath: "/"))
check("the filesystem root cannot become a blanket image grant", !preview(fresh, image))
check("grants do not persist into a new controller window", !preview(fresh, local))
print("\\(passed) passed, \\(failed) failed")
exit(failed == 0 ? 0 : 1)
`;
  const main = path.join(scratch, 'main.swift');
  fs.writeFileSync(main, swift);
  const binary = path.join(scratch, 'check-media');
  const compile = spawnSync('swiftc', ['-warnings-as-errors', '-target', 'arm64-apple-macos13.0', '-o', binary,
    path.join(ROOT, 'native/previewimages.swift'), main, '-framework', 'WebKit'], { encoding: 'utf8' });
  if (compile.status !== 0) {
    process.stderr.write(compile.stdout || ''); process.stderr.write(compile.stderr || String(compile.error || 'compile failed'));
    process.exitCode = 1;
  } else {
    const run = spawnSync(binary, [scratch], { encoding: 'utf8' });
    process.stdout.write(run.stdout || ''); process.stderr.write(run.stderr || '');
    process.exitCode = run.status == null ? 1 : run.status;
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
