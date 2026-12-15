import SwiftUI

struct PopoverView: View {
    @ObservedObject var scanner: ScanRunner

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            if scanner.items.isEmpty && scanner.isScanning {
                scanningState
            } else if scanner.items.isEmpty {
                emptyState
            } else {
                selectionBar
                Divider()
                itemList
            }
            Divider()
            footer
        }
        .frame(width: 420, height: 520)
    }

    private var header: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text("devsweep")
                    .font(.headline)
                if scanner.totalBytes > 0 {
                    Text("\(ScanItem.formatBytes(scanner.totalBytes)) reclaimable")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer()
            if scanner.isScanning {
                ProgressView()
                    .scaleEffect(0.7)
                    .frame(width: 20, height: 20)
            }
            Button(action: { scanner.scan() }) {
                Image(systemName: "arrow.clockwise")
            }
            .disabled(scanner.isScanning)
            .help("Scan now")
        }
        .padding(14)
    }

    private var selectionBar: some View {
        HStack(spacing: 12) {
            Text("\(scanner.selected.count) selected, \(ScanItem.formatBytes(scanner.selectedBytes))")
                .font(.caption)
                .foregroundStyle(.secondary)
            Spacer()
            Button("Safe") { scanner.selectAllSafe() }
                .buttonStyle(.plain)
                .font(.caption)
                .foregroundStyle(.blue)
            Button("All") { scanner.selectAll() }
                .buttonStyle(.plain)
                .font(.caption)
                .foregroundStyle(.blue)
            Button("None") { scanner.selectNone() }
                .buttonStyle(.plain)
                .font(.caption)
                .foregroundStyle(.blue)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .background(Color(nsColor: .controlBackgroundColor))
    }

    private var scanningState: some View {
        VStack(spacing: 12) {
            Spacer()
            ProgressView()
            Text("Scanning your Mac")
                .font(.headline)
            Text("Looking for caches, simulators, SDKs and projects. This can take a minute.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 260)
            Spacer()
        }
        .padding()
    }

    private var emptyState: some View {
        VStack(spacing: 12) {
            Spacer()
            Image(systemName: "sparkles")
                .font(.system(size: 32))
                .foregroundStyle(.secondary)
            Text("No scan results yet")
                .font(.headline)
            Text("Click the refresh button to scan your Mac for reclaimable space.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 260)
            if let error = scanner.error {
                Text(error)
                    .font(.caption)
                    .foregroundStyle(.red)
                    .padding(.top, 4)
            }
            Spacer()
        }
        .padding()
    }

    private var itemList: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(scanner.groupedItems, id: \.group) { group in
                    groupSection(group.group, items: group.items)
                }
            }
        }
    }

    private func groupSection(_ name: String, items: [ScanItem]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(name)
                .font(.caption)
                .fontWeight(.semibold)
                .foregroundStyle(.secondary)
                .textCase(.uppercase)
                .padding(.horizontal, 14)
                .padding(.top, 10)
                .padding(.bottom, 4)

            ForEach(items) { item in
                itemRow(item)
            }
        }
    }

    private func itemRow(_ item: ScanItem) -> some View {
        let isSelected = scanner.selected.contains(item.id)
        return HStack(spacing: 10) {
            Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                .foregroundStyle(isSelected ? (item.isSafe ? .green : .orange) : .secondary)
                .font(.system(size: 16))

            VStack(alignment: .leading, spacing: 1) {
                Text(item.title)
                    .font(.system(size: 13))
                    .lineLimit(1)
                if let hint = item.hint {
                    Text(hint)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }

            Spacer()

            Text(item.formattedSize)
                .font(.system(size: 12, design: .monospaced))
                .foregroundStyle(.secondary)

            Text(item.isSafe ? "safe" : "review")
                .font(.system(size: 10, weight: .semibold, design: .monospaced))
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(item.isSafe ? Color.green.opacity(0.15) : Color.orange.opacity(0.15))
                .foregroundStyle(item.isSafe ? .green : .orange)
                .clipShape(RoundedRectangle(cornerRadius: 4))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .background(isSelected ? Color.accentColor.opacity(0.06) : Color.clear)
        .contentShape(Rectangle())
        .onTapGesture { scanner.toggle(item.id) }
        .help(itemTooltip(item))
    }

    private func itemTooltip(_ item: ScanItem) -> String {
        var lines = [item.why]
        if let hint = item.hint { lines.append(hint) }
        if let paths = item.paths, !paths.isEmpty {
            lines.append("")
            lines.append(contentsOf: paths)
        }
        return lines.joined(separator: "\n")
    }

    private var footer: some View {
        VStack(spacing: 8) {
            if scanner.trashedItems {
                HStack(spacing: 4) {
                    Image(systemName: "trash")
                        .font(.caption)
                    Text("Some items were moved to Trash. Empty Trash to free disk space.")
                        .font(.caption)
                }
                .foregroundStyle(.orange)
                .padding(.bottom, 2)
            }
            HStack {
                if let date = scanner.lastScanDate {
                    Text("Scanned \(date, style: .relative) ago")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()

                if !scanner.selected.isEmpty {
                    Button("Clean selected (\(ScanItem.formatBytes(scanner.selectedBytes)))") {
                        scanner.cleanSelected()
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.green)
                    .controlSize(.small)
                    .disabled(scanner.isScanning)
                }

                Button("Quit") {
                    NSApp.terminate(nil)
                }
                .controlSize(.small)
            }
            HStack {
                Link("Made by @jalajcodes", destination: URL(string: "https://github.com/jalajcodes")!)
                    .font(.caption2)
                    .foregroundStyle(.tertiary)
                Spacer()
            }
        }
        .padding(14)
    }
}
