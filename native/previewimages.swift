import Foundation
import WebKit

/// The editor page can only read its bundle. Document images use a separate,
/// read-only scheme limited to image files in opened locations.
final class PreviewImages: NSObject, WKURLSchemeHandler {
    static let scheme = "scripleaf-media"
    private static let mimeTypes = [
        "png": "image/png", "apng": "image/apng", "jpg": "image/jpeg", "jpeg": "image/jpeg",
        "gif": "image/gif", "webp": "image/webp", "svg": "image/svg+xml", "bmp": "image/bmp",
        "tif": "image/tiff", "tiff": "image/tiff", "heic": "image/heic", "heif": "image/heif",
        "avif": "image/avif", "ico": "image/x-icon"
    ]
    private var directories = Set<String>()
    private var files = Set<String>()

    func allowDirectory(_ url: URL) {
        let path = canonicalPath(url)
        if path != "/" { directories.insert(path) }
    }

    func allowFile(_ url: URL) {
        files.insert(canonicalPath(url))
    }

    private func canonicalPath(_ url: URL) -> String {
        url.resolvingSymlinksInPath().standardizedFileURL.path
    }

    func imageFile(at url: URL) throws -> (file: URL, mime: String) {
        guard url.scheme == Self.scheme, url.host == "local", url.path.hasPrefix("/") else {
            throw URLError(.badURL)
        }
        let path = canonicalPath(URL(fileURLWithPath: url.path))
        guard files.contains(path) || directories.contains(where: { path.hasPrefix($0 + "/") }) else {
            throw URLError(.noPermissionsToReadFile)
        }
        let file = URL(fileURLWithPath: path)
        guard let mime = Self.mimeTypes[file.pathExtension.lowercased()],
              let values = try? file.resourceValues(forKeys: [.isRegularFileKey]), values.isRegularFile == true else {
            throw URLError(.resourceUnavailable)
        }
        return (file, mime)
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard task.request.httpMethod == "GET", let url = task.request.url else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        do {
            let (file, mime) = try imageFile(at: url)
            let bytes = try Data(contentsOf: file, options: .mappedIfSafe)
            task.didReceive(URLResponse(url: url, mimeType: mime, expectedContentLength: bytes.count, textEncodingName: nil))
            task.didReceive(bytes)
            task.didFinish()
        } catch {
            task.didFailWithError(error)
        }
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}
