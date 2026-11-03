import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import ImageIO
import Vision

// ultron-reader: prints one JSON object describing what is on screen.
//   read --ignore-pid N   reads the top window that does not belong to process N
//   ocr                   recognises text in image bytes read from stdin
// Nothing is written to disk. Output contract: see packages/desktop/src/screen/reader.ts.

let maxChars = 20_000
let maxNodes = 3_000
let maxDepth = 12
let timeBudget: TimeInterval = 3.0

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
    let deadline = Date().addingTimeInterval(timeBudget)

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
let titleRoles: Set<String> = ["AXButton", "AXLink", "AXHeading", "AXRadioButton", "AXCheckBox", "AXTab", "AXMenuItem"]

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
    guard depth < maxDepth, let children = attribute(element, kAXChildrenAttribute as String) as? [AXUIElement] else { return }
    for child in children {
        if collector.isFull { collector.truncated = true; return }
        walk(child, depth: depth + 1, into: &collector)
    }
}

// MARK: - read

func runRead(ignorePid: pid_t) -> Never {
    guard CGPreflightScreenCaptureAccess() else { fail("screen_denied") }
    guard AXIsProcessTrusted() else { fail("accessibility_denied") }
    let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    guard let windows = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else { fail("failed") }
    let ownPid = getpid()

    var visible: [[String: Any]] = []
    var seen = Set<pid_t>()
    var target: [String: Any]?
    for window in windows where (window[kCGWindowLayer as String] as? Int) == 0 {
        guard let pid = window[kCGWindowOwnerPID as String] as? pid_t else { continue }
        let ownerName = window[kCGWindowOwnerName as String] as? String ?? ""
        if seen.insert(pid).inserted { visible.append(appInfo(pid: pid, fallbackName: ownerName)) }
        if target == nil && pid != ignorePid && pid != ownPid { target = window }
    }
    guard let top = target, let pid = top[kCGWindowOwnerPID as String] as? pid_t else { fail("no_window") }

    let appElement = AXUIElementCreateApplication(pid)
    // Chrome and Electron apps only build their accessibility tree once asked.
    AXUIElementSetAttributeValue(appElement, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    let windowElement = (attribute(appElement, kAXFocusedWindowAttribute as String)
        ?? attribute(appElement, kAXMainWindowAttribute as String)) as! AXUIElement?
    guard let root = windowElement else { fail("no_window") }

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
    emit([
        "ok": true,
        "app": app,
        "windowTitle": title,
        "url": (attribute(root, kAXDocumentAttribute as String) as? String) ?? NSNull(),
        "source": "ax",
        "text": text,
        "truncated": collector.truncated,
        "hasSecureField": collector.hasSecureField,
        "visibleApps": visible,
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
        "visibleApps": [],
    ])
}

// MARK: - entry

let args = CommandLine.arguments
guard args.count >= 2 else { fail("failed") }
switch args[1] {
case "read":
    guard let flag = args.firstIndex(of: "--ignore-pid"), flag + 1 < args.count,
          let pid = Int32(args[flag + 1]) else { fail("failed") }
    runRead(ignorePid: pid)
case "ocr":
    runOcr()
default:
    fail("failed")
}
