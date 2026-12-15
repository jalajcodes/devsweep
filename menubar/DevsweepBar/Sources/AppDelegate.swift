import AppKit
import SwiftUI
import Combine

final class FloatingWindow: NSWindow {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem!
    private var window: FloatingWindow!
    private let scanner = ScanRunner()
    private var badgeSub: AnyCancellable?
    private var scanSub: AnyCancellable?
    private var localMonitor: Any?
    private var globalMonitor: Any?

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)

        if let button = statusItem.button {
            let icon = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { _ in
                let path = NSBezierPath()
                path.move(to: NSPoint(x: 1.0, y: 15.8))
                path.line(to: NSPoint(x: 7.9, y: 2.1))
                path.line(to: NSPoint(x: 10.1, y: 6.7))
                path.line(to: NSPoint(x: 17.0, y: 2.1))
                path.line(to: NSPoint(x: 12.4, y: 15.8))
                path.close()
                NSColor.labelColor.setFill()
                path.fill()
                return true
            }
            icon.isTemplate = true
            button.image = icon
            button.action = #selector(toggleWindow)
            button.target = self
        }

        window = FloatingWindow(
            contentRect: NSRect(x: 0, y: 0, width: 420, height: 520),
            styleMask: [.titled, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.level = .floating
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = false
        window.isReleasedWhenClosed = false
        window.backgroundColor = .windowBackgroundColor
        window.hasShadow = true
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]

        let hostingController = NSHostingController(rootView: PopoverView(scanner: scanner))
        if #available(macOS 13.3, *) {
            hostingController.safeAreaRegions = []
        }
        window.contentViewController = hostingController

        badgeSub = scanner.$items.receive(on: RunLoop.main).sink { [weak self] _ in
            self?.updateBadge()
        }

        scanSub = scanner.$isScanning.receive(on: RunLoop.main).sink { [weak self] scanning in
            guard let self, self.window.isVisible else { return }
            if scanning {
                self.removeGlobalMonitor()
            } else {
                self.addGlobalMonitor()
            }
        }

        scanner.loadCachedScan()
    }

    @objc private func toggleWindow() {
        if window.isVisible {
            closeWindow()
        } else {
            openWindow()
        }
    }

    private func openWindow() {
        guard let button = statusItem.button,
              let buttonWindow = button.window else { return }

        let buttonFrame = buttonWindow.convertToScreen(button.convert(button.bounds, to: nil))
        let x = buttonFrame.midX - window.frame.width / 2
        let y = buttonFrame.minY - window.frame.height - 4

        window.setFrameOrigin(NSPoint(x: x, y: y))
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        // First open with nothing to show: scan instead of asking for a click. A failed scan waits for the refresh button.
        if scanner.lastScanDate == nil && scanner.error == nil {
            scanner.scan()
        }

        if !scanner.isScanning {
            addGlobalMonitor()
        }

        localMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            if event.keyCode == 53 {
                self?.closeWindow()
                return nil
            }
            return event
        }
    }

    private func closeWindow() {
        window.orderOut(nil)
        removeGlobalMonitor()
        if let localMonitor { NSEvent.removeMonitor(localMonitor) }
        localMonitor = nil
    }

    private func addGlobalMonitor() {
        guard globalMonitor == nil else { return }
        globalMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
            guard let self, self.window.isVisible else { return }
            self.closeWindow()
        }
    }

    private func removeGlobalMonitor() {
        if let globalMonitor { NSEvent.removeMonitor(globalMonitor) }
        globalMonitor = nil
    }

    private func updateBadge() {
        guard let button = statusItem.button else { return }
        let total = scanner.items.reduce(0) { $0 + $1.bytes }
        if total > 0 {
            button.title = " \(ScanItem.formatBytes(total))"
        } else {
            button.title = ""
        }
    }
}
