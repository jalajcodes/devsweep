import Foundation

@MainActor
final class ScanRunner: ObservableObject {
    @Published var items: [ScanItem] = []
    @Published var selected: Set<String> = []
    @Published var isScanning = false
    @Published var lastScanDate: Date?
    @Published var error: String?
    @Published var trashedItems = false

    private let cachedScanPath: String = {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return "\(home)/.devsweep-scan.json"
    }()

    var totalBytes: Int { items.reduce(0) { $0 + $1.bytes } }
    var selectedBytes: Int { items.filter { selected.contains($0.id) }.reduce(0) { $0 + $1.bytes } }

    func toggle(_ id: String) {
        if selected.contains(id) {
            selected.remove(id)
        } else {
            selected.insert(id)
        }
    }

    func selectAllSafe() {
        for item in items where item.isSafe {
            selected.insert(item.id)
        }
    }

    func selectAll() {
        selected = Set(items.map(\.id))
    }

    func selectNone() {
        selected.removeAll()
    }

    var groupedItems: [(group: String, items: [ScanItem])] {
        let groups = Dictionary(grouping: items) { $0.group }
        let order = ["Caches", "Xcode and simulators", "Android", "Containers", "Projects"]
        var result: [(group: String, items: [ScanItem])] = []
        for key in order where groups[key] != nil {
            result.append((group: key, items: groups[key]!))
        }
        for (key, val) in groups where !order.contains(key) {
            result.append((group: key, items: val))
        }
        return result
    }

    func loadCachedScan() {
        guard FileManager.default.fileExists(atPath: cachedScanPath),
              let data = FileManager.default.contents(atPath: cachedScanPath) else { return }
        do {
            items = try JSONDecoder().decode([ScanItem].self, from: data)
            selected = Set(items.filter(\.isSafe).map(\.id))
            if let attrs = try? FileManager.default.attributesOfItem(atPath: cachedScanPath),
               let mod = attrs[.modificationDate] as? Date {
                lastScanDate = mod
            }
        } catch {}
    }

    func scan() {
        guard !isScanning else { return }
        isScanning = true
        error = nil

        Task.detached { [weak self] in
            let result = await Self.runDevsweep()
            await MainActor.run {
                guard let self else { return }
                self.isScanning = false
                switch result {
                case .success(let newItems):
                    self.items = newItems
                    self.selected = Set(newItems.filter(\.isSafe).map(\.id))
                    self.lastScanDate = Date()
                    self.error = nil
                case .failure(let err):
                    self.error = err.localizedDescription
                }
            }
        }
    }

    func cleanSelected() {
        let ids = Array(selected)
        guard !isScanning, !ids.isEmpty else { return }
        let hasReviewItems = items.filter { ids.contains($0.id) }.contains { !$0.isSafe }
        isScanning = true
        error = nil
        trashedItems = false

        Task.detached { [weak self] in
            let result = await Self.runDevsweepClean(ids: ids)
            await MainActor.run {
                guard let self else { return }
                self.isScanning = false
                switch result {
                case .success:
                    self.trashedItems = hasReviewItems
                    self.scan()
                case .failure(let err):
                    self.error = err.localizedDescription
                }
            }
        }
    }

    private static func findDevsweep() -> String {
        let candidates = [
            "/opt/homebrew/bin/devsweep",
            "/usr/local/bin/devsweep",
            "\(FileManager.default.homeDirectoryForCurrentUser.path)/.local/bin/devsweep",
        ]
        for path in candidates {
            if FileManager.default.isExecutableFile(atPath: path) {
                return path
            }
        }
        return "npx"
    }

    private static func runDevsweep() async -> Result<[ScanItem], Error> {
        await withCheckedContinuation { cont in
            let proc = Process()
            let pipe = Pipe()
            let bin = findDevsweep()
            if bin == "npx" {
                proc.executableURL = URL(fileURLWithPath: "/usr/bin/env")
                proc.arguments = ["npx", "--yes", "@jalajcodes/devsweep", "scan", "--json"]
            } else {
                proc.executableURL = URL(fileURLWithPath: bin)
                proc.arguments = ["scan", "--json"]
            }
            proc.standardOutput = pipe
            proc.standardError = FileHandle.nullDevice
            proc.environment = ProcessInfo.processInfo.environment

            do {
                try proc.run()
                proc.waitUntilExit()
                let data = pipe.fileHandleForReading.readDataToEndOfFile()
                let items = try JSONDecoder().decode([ScanItem].self, from: data)
                cont.resume(returning: .success(items))
            } catch {
                cont.resume(returning: .failure(error))
            }
        }
    }

    private static func runDevsweepClean(ids: [String]) async -> Result<Void, Error> {
        await withCheckedContinuation { cont in
            let proc = Process()
            let bin = findDevsweep()
            if bin == "npx" {
                proc.executableURL = URL(fileURLWithPath: "/usr/bin/env")
                proc.arguments = ["npx", "--yes", "@jalajcodes/devsweep", "clean", "--yes"] + ids
            } else {
                proc.executableURL = URL(fileURLWithPath: bin)
                proc.arguments = ["clean", "--yes"] + ids
            }
            proc.standardOutput = FileHandle.nullDevice
            proc.standardError = FileHandle.nullDevice
            proc.environment = ProcessInfo.processInfo.environment

            do {
                try proc.run()
                proc.waitUntilExit()
                if proc.terminationStatus == 0 {
                    cont.resume(returning: .success(()))
                } else {
                    cont.resume(returning: .failure(NSError(domain: "devsweep", code: Int(proc.terminationStatus), userInfo: [NSLocalizedDescriptionKey: "devsweep exited with code \(proc.terminationStatus)"])))
                }
            } catch {
                cont.resume(returning: .failure(error))
            }
        }
    }
}
