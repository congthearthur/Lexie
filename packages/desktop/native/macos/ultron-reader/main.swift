import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import ImageIO
import Carbon.HIToolbox
import Vision

// ultron-reader: prints one JSON object describing what is on screen.
//   front --ignore-pid N  names the top window that does not belong to process N (no text)
//   read --ignore-pid N   reads the top window that does not belong to process N
//   ocr                   recognises text in image bytes read from stdin
//   displays              lists each screen's id and its camera cutout (no permissions needed)
// Nothing is written to disk. Output contract: see packages/desktop/src/screen/reader.ts.

let maxChars = 20_000
let maxNodes = 3_000
let maxDepth = 12
let timeBudget: TimeInterval = 3.5
let messagingTimeout: Float = 0.3
// One deadline for the whole run, so a warm-up retry cannot push past the caller's kill timeout.
let deadline = Date().addingTimeInterval(timeBudget)

func emit(_ object: [String: Any]) -> Never {
    let data = (try? JSONSerialization.data(withJSONObject: object)) ?? Data("{\"ok\":false,\"reason\":\"failed\"}".utf8)
    FileHandle.standardOutput.write(data)
    exit(0)
}

func fail(_ reason: String) -> Never { emit(["ok": false, "reason": reason]) }

func appInfo(pid: pid_t, fallbackName: String) -> [String: Any] {
    let running = NSRunningApplication(processIdentifier: pid)
    return [
        "name": running?.localizedName ?? fallbackName,
        "bundleId": running?.bundleIdentifier ?? NSNull(),
    ]
}

// MARK: - Accessibility text

struct Collector {
    var lines: [String] = []
    var chars = 0
    var nodes = 0
    var truncated = false
    var hasSecureField = false
    var url: String?

    var isFull: Bool { chars >= maxChars || nodes >= maxNodes || Date() > deadline }

    mutating func add(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed != lines.last else { return }
        lines.append(trimmed)
        chars += trimmed.count + 1
    }
}

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    let status = AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return status == .success ? value : nil
}

let valueRoles: Set<String> = ["AXStaticText", "AXTextField", "AXTextArea", "AXComboBox"]
// Tabs and menu items are browser chrome: they would leak other tabs' titles and pad out thin pages.
let titleRoles: Set<String> = ["AXButton", "AXLink", "AXHeading", "AXRadioButton", "AXCheckBox"]

func walk(_ element: AXUIElement, depth: Int, into collector: inout Collector) {
    if collector.isFull { collector.truncated = true; return }
    collector.nodes += 1
    let role = attribute(element, kAXRoleAttribute as String) as? String ?? ""
    let subrole = attribute(element, kAXSubroleAttribute as String) as? String ?? ""
    if role == "AXSecureTextField" || subrole == "AXSecureTextField" {
        collector.hasSecureField = true // never read the value
        return
    }
    if valueRoles.contains(role), let value = attribute(element, kAXValueAttribute as String) as? String {
        collector.add(value)
    } else if titleRoles.contains(role), let title = attribute(element, kAXTitleAttribute as String) as? String {
        collector.add(title)
    }
    if role == "AXWebArea", collector.url == nil,
       let address = attribute(element, "AXURL") as? URL {
        collector.url = address.absoluteString
    }
    // Page content sits below the browser chrome, so depth is counted from the web area.
    let childDepth = role == "AXWebArea" ? 0 : depth + 1
    guard depth < maxDepth, let children = attribute(element, kAXChildrenAttribute as String) as? [AXUIElement] else { return }
    for child in children {
        if collector.isFull { collector.truncated = true; return }
        walk(child, depth: childDepth, into: &collector)
    }
}

// MARK: - windows

/// On-screen windows (front to back) that count: not Ultron's own, not tiny, not invisible.
/// `read` and `front` both use this, so they always look at the same window.
func eligibleWindows(ignorePid: pid_t) -> [[String: Any]]? {
    let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    guard let windows = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else { return nil }
    let ownPid = getpid()
    return windows.filter { window in
        guard let pid = window[kCGWindowOwnerPID as String] as? pid_t, pid != ignorePid, pid != ownPid else { return false }
        let bounds = window[kCGWindowBounds as String] as? [String: Any]
        let isTiny = ((bounds?["Width"] as? Double) ?? 0) < 4 || ((bounds?["Height"] as? Double) ?? 0) < 4
        let isInvisible = ((window[kCGWindowAlpha as String] as? Double) ?? 1) <= 0
        return !(isTiny || isInvisible)
    }
}

/// The window to read: the first normal (layer 0) one.
func topWindow(_ windows: [[String: Any]]) -> [String: Any]? {
    windows.first { ($0[kCGWindowLayer as String] as? Int) == 0 }
}

// MARK: - front

/// Which window is in front, without walking its Accessibility tree. Cheap enough to poll.
func runFront(ignorePid: pid_t) -> Never {
    guard CGPreflightScreenCaptureAccess() else { fail("screen_denied") }
    guard let windows = eligibleWindows(ignorePid: ignorePid) else { fail("failed") }
    guard let top = topWindow(windows), let pid = top[kCGWindowOwnerPID as String] as? pid_t else { fail("no_window") }
    var app = appInfo(pid: pid, fallbackName: top[kCGWindowOwnerName as String] as? String ?? "")
    app["pid"] = Int(pid)
    emit([
        "ok": true,
        "app": app,
        "windowTitle": top[kCGWindowName as String] as? String ?? "",
        "secureInput": IsSecureEventInputEnabled(),
    ])
}

// MARK: - read

func runRead(ignorePid: pid_t) -> Never {
    guard CGPreflightScreenCaptureAccess() else { fail("screen_denied") }
    guard AXIsProcessTrusted() else { fail("accessibility_denied") }
    guard let windows = eligibleWindows(ignorePid: ignorePid) else { fail("failed") }

    var visible: [[String: Any]] = []
    var seenWindows = Set<String>()
    for window in windows {
        guard let pid = window[kCGWindowOwnerPID as String] as? pid_t else { continue }
        let title = window[kCGWindowName as String] as? String ?? ""
        // Every on-screen window counts for exclusions, whatever its level (floating panels, popovers).
        if seenWindows.insert("\(pid)|\(title)").inserted, visible.count < 80 {
            var entry = appInfo(pid: pid, fallbackName: window[kCGWindowOwnerName as String] as? String ?? "")
            entry["title"] = title
            visible.append(entry)
        }
    }
    let target = topWindow(windows)
    guard let top = target, let pid = top[kCGWindowOwnerPID as String] as? pid_t else { fail("no_window") }

    let appElement = AXUIElementCreateApplication(pid)
    // A frozen app must not stall a whole read: give each Accessibility call a short leash.
    AXUIElementSetMessagingTimeout(appElement, messagingTimeout)
    // Chrome and Electron apps only build their accessibility tree once asked.
    AXUIElementSetAttributeValue(appElement, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    let windowValue = attribute(appElement, kAXFocusedWindowAttribute as String)
        ?? attribute(appElement, kAXMainWindowAttribute as String)
    guard let value = windowValue, CFGetTypeID(value) == AXUIElementGetTypeID() else { fail("no_window") }
    let root = value as! AXUIElement

    var collector = Collector()
    walk(root, depth: 0, into: &collector)
    if collector.chars < 20 {
        // Chrome and Electron build their tree on first request; give it a moment and look once more.
        usleep(400_000)
        collector = Collector()
        walk(root, depth: 0, into: &collector)
    }
    var text = collector.lines.joined(separator: "\n")
    if text.count > maxChars { text = String(text.prefix(maxChars)); collector.truncated = true }

    let ownerName = top[kCGWindowOwnerName as String] as? String ?? ""
    let title = (top[kCGWindowName as String] as? String)
        ?? (attribute(root, kAXTitleAttribute as String) as? String) ?? ""
    var app = appInfo(pid: pid, fallbackName: ownerName)
    app["pid"] = Int(pid)
    let documentUrl = collector.url ?? (attribute(root, kAXDocumentAttribute as String) as? String)
    let pageUrl: Any = documentUrl ?? NSNull()
    emit([
        "ok": true,
        "app": app,
        "windowTitle": title,
        "url": pageUrl,
        "source": "ax",
        "text": text,
        "truncated": collector.truncated,
        "hasSecureField": collector.hasSecureField,
        "visibleWindows": visible,
    ])
}

// MARK: - ocr

func runOcr() -> Never {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard !data.isEmpty, let source = CGImageSourceCreateWithData(data as CFData, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { fail("failed") }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    if #available(macOS 13.0, *) { request.automaticallyDetectsLanguage = true } // mixed French/English pages
    do { try VNImageRequestHandler(cgImage: image).perform([request]) } catch { fail("failed") }
    let observations = (request.results ?? []).sorted {
        let a = $0.boundingBox, b = $1.boundingBox
        return abs(a.midY - b.midY) > 0.01 ? a.midY > b.midY : a.minX < b.minX
    }
    var text = observations.compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
    var truncated = false
    if text.count > maxChars { text = String(text.prefix(maxChars)); truncated = true }
    emit([
        "ok": true,
        "app": ["name": "", "bundleId": NSNull(), "pid": 0],
        "windowTitle": "",
        "url": NSNull(),
        "source": "ocr",
        "text": text,
        "truncated": truncated,
        "hasSecureField": false,
        "visibleWindows": [],
    ])
}

// MARK: - displays

/// Each screen's NSScreenNumber (equal to Electron's display.id) and the camera cutout, in points from
/// the screen's left edge. The cutout is the gap between the two auxiliary top areas; it has no pixels.
func runDisplays() -> Never {
    let displays: [[String: Any]] = NSScreen.screens.map { screen in
        let id = (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.intValue ?? 0
        var notch: Any = NSNull()
        if #available(macOS 12.0, *), screen.safeAreaInsets.top > 0,
           let left = screen.auxiliaryTopLeftArea, let right = screen.auxiliaryTopRightArea {
            notch = [
                "left": left.width,
                "width": screen.frame.width - left.width - right.width,
                "height": screen.safeAreaInsets.top,
            ]
        }
        return ["id": id, "notch": notch]
    }
    emit(["ok": true, "displays": displays])
}

// MARK: - entry

let args = CommandLine.arguments
guard args.count >= 2 else { fail("failed") }
switch args[1] {
case "read":
    guard let flag = args.firstIndex(of: "--ignore-pid"), flag + 1 < args.count,
          let pid = Int32(args[flag + 1]) else { fail("failed") }
    runRead(ignorePid: pid)
case "front":
    guard let flag = args.firstIndex(of: "--ignore-pid"), flag + 1 < args.count,
          let pid = Int32(args[flag + 1]) else { fail("failed") }
    runFront(ignorePid: pid)
case "displays":
    runDisplays()
case "ocr":
    runOcr()
default:
    fail("failed")
}
