import Foundation

struct ScanItem: Codable, Identifiable {
    let id: String
    let group: String
    let title: String
    let why: String
    let safety: String
    let bytes: Int
    let hint: String?
    let keep: Bool
    let paths: [String]?
    let command: [String]?

    var isSafe: Bool { safety == "safe" }
    var formattedSize: String { Self.formatBytes(bytes) }

    static func formatBytes(_ bytes: Int) -> String {
        let units = ["B", "KB", "MB", "GB", "TB"]
        var n = Double(bytes)
        var i = 0
        while n >= 1000 && i < units.count - 1 {
            n /= 1000
            i += 1
        }
        if n >= 100 || i == 0 {
            return "\(Int(n)) \(units[i])"
        }
        return String(format: "%.1f \(units[i])", n)
    }
}
