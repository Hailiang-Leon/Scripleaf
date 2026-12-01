import Foundation
import ImageIO

final class RemoteImageDownload: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    struct Image: Sendable {
        let data: Data
        let extensions: [String]

        func fileName(requested: String) throws -> String {
            guard FileTargets.isFileName(requested) else { throw CocoaError(.fileWriteInvalidFileName) }
            let name = requested as NSString
            if extensions.contains(name.pathExtension.lowercased()) { return requested }
            return name.deletingPathExtension + "." + extensions[0]
        }
    }

    enum Failure: LocalizedError {
        case invalidResponse, http(Int), tooLarge, invalidImage, redirect

        var errorDescription: String? {
            switch self {
            case .invalidResponse: return L("无效的 HTTP 响应")
            case .http(let status): return "HTTP \(status)"
            case .tooLarge: return L("图片超过下载大小限制")
            case .invalidImage: return L("服务器未返回受支持的图片")
            case .redirect: return L("图片下载重定向过多或地址无效")
            }
        }
    }

    private let maximumBytes: Int
    private let completion: @Sendable (Result<Image, Error>) -> Void
    private var bytes = Data()
    private var failure: Failure?
    private var redirects = 0

    private init(maximumBytes: Int,
                 completion: @escaping @Sendable (Result<Image, Error>) -> Void) {
        self.maximumBytes = maximumBytes
        self.completion = completion
    }

    static func accepts(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), let host = url.host, !host.isEmpty else { return false }
        return scheme == "http" || scheme == "https"
    }

    static func start(_ url: URL, maximumBytes: Int = 50 * 1024 * 1024,
                      timeout: TimeInterval = 30,
                      configuration: URLSessionConfiguration = .ephemeral,
                      completion: @escaping @Sendable (Result<Image, Error>) -> Void) {
        guard accepts(url) else { completion(.failure(Failure.invalidResponse)); return }
        let delegate = RemoteImageDownload(maximumBytes: maximumBytes,
                                           completion: completion)
        configuration.timeoutIntervalForRequest = timeout
        configuration.timeoutIntervalForResource = timeout
        var request = URLRequest(url: url)
        // Some image hosts refuse the default URLSession user agent.
        request.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", forHTTPHeaderField: "User-Agent")
        let session = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
        session.dataTask(with: request).resume()
        session.finishTasksAndInvalidate()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        guard redirects < 5, let url = request.url, Self.accepts(url) else {
            failure = .redirect
            completionHandler(nil)
            task.cancel()
            return
        }
        redirects += 1
        completionHandler(request)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void) {
        if let http = response as? HTTPURLResponse {
            if !(200..<300).contains(http.statusCode) { failure = .http(http.statusCode) }
            else if response.expectedContentLength > maximumBytes { failure = .tooLarge }
            else if let type = response.mimeType?.lowercased(),
                    !type.hasPrefix("image/"), type != "application/octet-stream" {
                failure = .invalidImage
            }
        } else {
            failure = .invalidResponse
        }
        completionHandler(failure == nil ? .allow : .cancel)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard failure == nil else { return }
        guard data.count <= maximumBytes - bytes.count else {
            failure = .tooLarge
            dataTask.cancel()
            return
        }
        bytes.append(data)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let error = failure ?? error { completion(.failure(error)); return }
        guard let extensions = Self.imageExtensions(bytes) else { completion(.failure(Failure.invalidImage)); return }
        completion(.success(Image(data: bytes, extensions: extensions)))
    }

    static func imageExtensions(_ data: Data) -> [String]? {
        if let source = CGImageSourceCreateWithData(data as CFData, nil),
           CGImageSourceGetCount(source) > 0, CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete,
           let type = CGImageSourceGetType(source) as String? {
            let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
            guard let width = properties?[kCGImagePropertyPixelWidth] as? Int, width > 0,
                  let height = properties?[kCGImagePropertyPixelHeight] as? Int, height > 0,
                  width <= 100_000_000 / height else { return nil }
            switch type {
            case "public.png": return ["png", "apng"]
            case "public.jpeg": return ["jpg", "jpeg"]
            case "com.compuserve.gif": return ["gif"]
            case "org.webmproject.webp": return ["webp"]
            case "com.microsoft.bmp": return ["bmp"]
            case "public.tiff": return ["tiff", "tif"]
            case "public.heic": return ["heic"]
            case "public.heif": return ["heif"]
            case "public.avif": return ["avif"]
            case "com.microsoft.ico": return ["ico"]
            default: return nil
            }
        }
        let parser = XMLParser(data: data)
        let root = SVGRoot()
        parser.shouldProcessNamespaces = true
        parser.shouldResolveExternalEntities = false
        parser.delegate = root
        return parser.parse() && root.isSVG == true ? ["svg"] : nil
    }

    private final class SVGRoot: NSObject, XMLParserDelegate {
        var isSVG: Bool?

        func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?,
                    qualifiedName qName: String?, attributes attributeDict: [String: String]) {
            guard isSVG == nil else { return }
            isSVG = elementName == "svg" && (namespaceURI == "" || namespaceURI == "http://www.w3.org/2000/svg")
            if isSVG == false { parser.abortParsing() }
        }
    }
}
