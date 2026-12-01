import Compression
import Foundation

enum ArchiveInflate {
    /// ZIP stores the decoded length in the central directory. Leave an extra byte
    /// so an entry that produces more than its declared length fails as well.
    static func rawDeflate(_ input: Data, expectedSize: Int) -> Data? {
        guard !input.isEmpty, (0...128 * 1024 * 1024).contains(expectedSize) else { return nil }
        let capacity = expectedSize + 1
        var output = Data(count: capacity)
        let written = output.withUnsafeMutableBytes { destination in
            input.withUnsafeBytes { source in
                compression_decode_buffer(destination.bindMemory(to: UInt8.self).baseAddress!, capacity,
                                          source.bindMemory(to: UInt8.self).baseAddress!, input.count,
                                          nil, COMPRESSION_ZLIB)
            }
        }
        guard written == expectedSize else { return nil }
        output.removeLast()
        return output
    }
}
