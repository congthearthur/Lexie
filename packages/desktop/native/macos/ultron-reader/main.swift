import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import ImageIO
import Carbon.HIToolbox
import EventKit
import Vision

// ultron-reader: prints one JSON object describing what is on screen.
//   front --ignore-pid N  names the top window that does not belong to process N (no text)
//   read --ignore-pid N   reads the top window that does not belong to process N
//   ocr                   recognises text in image bytes read from stdin
//   displays              lists each screen's id and its camera cutout (no permissions needed)
//   reminders-status|lists|list|get|create|complete   Apple Reminders through EventKit (see runReminders)
//   calendar-status|calendars|events|get|create|update|delete   Apple Calendar through EventKit (see runCalendar)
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

// MARK: - reminders

/// The system can report the answer to a permission prompt a moment after the request returns, so a refusal is
/// only believed once the status has stayed "not granted" for a short while.
func waitUntilGranted(_ status: () -> String) -> Bool {
    for _ in 0..<20 {
        if status() == "granted" { return true }
        if status() == "denied" || status() == "restricted" { break }
        Thread.sleep(forTimeInterval: 0.15)
    }
    return status() == "granted"
}

let reminderStore = EKEventStore()
let maxReminders = 50

func reminderStatus() -> String {
    switch EKEventStore.authorizationStatus(for: .reminder) {
    case .fullAccess: return "granted"
    case .notDetermined: return "not-determined"
    case .restricted: return "restricted"
    default: return "denied"
    }
}

/// Asks once when undetermined (this is what shows the macOS prompt); fails with "denied" otherwise.
func ensureReminderAccess() {
    if reminderStatus() == "not-determined" {
        let done = DispatchSemaphore(value: 0)
        reminderStore.requestFullAccessToReminders { _, _ in done.signal() }
        done.wait()
    }
    if !waitUntilGranted(reminderStatus) { fail("denied") }
}

/// Reads "--flag value" pairs after the command. A value is always the next argument, even if it starts with "--".
func flagValues(_ args: [String]) -> [String: String] {
    var values: [String: String] = [:]
    var index = 2
    while index + 1 < args.count {
        if values[args[index]] == nil { values[args[index]] = args[index + 1] }
        index += 2
    }
    return values
}

/// "YYYY-MM-DDTHH:mm" in the Mac's own time zone.
func parseLocal(_ text: String) -> DateComponents? {
    let parts = text.split(separator: "T").map(String.init)
    guard parts.count == 2 else { return nil }
    let day = parts[0].split(separator: "-").compactMap { Int($0) }
    let time = parts[1].split(separator: ":").compactMap { Int($0) }
    guard day.count == 3, time.count == 2 else { return nil }
    var out = DateComponents()
    out.calendar = Calendar.current
    out.timeZone = TimeZone.current
    out.year = day[0]; out.month = day[1]; out.day = day[2]
    out.hour = time[0]; out.minute = time[1]
    return out
}

func formatLocal(_ c: DateComponents?) -> Any {
    guard let c = c, let y = c.year, let m = c.month, let d = c.day else { return NSNull() }
    guard let h = c.hour, let min = c.minute else { return String(format: "%04d-%02d-%02d", y, m, d) }
    return String(format: "%04d-%02d-%02dT%02d:%02d", y, m, d, h, min)
}

func reminderCalendars() -> [EKCalendar] { reminderStore.calendars(for: .reminder) }

func findList(_ name: String) -> EKCalendar? {
    reminderCalendars().first { $0.title.caseInsensitiveCompare(name) == .orderedSame }
}

func describe(_ r: EKReminder) -> [String: Any] {
    [
        "id": r.calendarItemIdentifier,
        "title": r.title ?? "",
        "notes": r.notes ?? "",
        "due": formatLocal(r.dueDateComponents),
        "list": r.calendar?.title ?? "",
        "completed": r.isCompleted,
    ]
}

func runReminders(_ args: [String]) -> Never {
    let command = args[1]
    if command == "reminders-status" { emit(["ok": true, "status": reminderStatus()]) }
    ensureReminderAccess()
    let flags = flagValues(args)

    switch command {
    case "reminders-lists":
        let defaultId = reminderStore.defaultCalendarForNewReminders()?.calendarIdentifier
        emit(["ok": true, "lists": reminderCalendars().map {
            ["id": $0.calendarIdentifier, "name": $0.title, "source": $0.source?.title ?? "", "isDefault": $0.calendarIdentifier == defaultId]
        }])

    case "reminders-list":
        var calendars: [EKCalendar]? = nil
        if let name = flags["--list"] {
            guard let found = findList(name) else { fail("unknown_list") }
            calendars = [found]
        }
        let start = flags["--from"].flatMap(parseLocal)?.date
        let end = flags["--to"].flatMap(parseLocal)?.date
        let predicate = reminderStore.predicateForIncompleteReminders(withDueDateStarting: start, ending: end, calendars: calendars)
        let done = DispatchSemaphore(value: 0)
        var fetched: [EKReminder] = []
        reminderStore.fetchReminders(matching: predicate) { fetched = $0 ?? []; done.signal() }
        done.wait()
        let sorted = fetched.sorted {
            ($0.dueDateComponents?.date ?? .distantFuture) < ($1.dueDateComponents?.date ?? .distantFuture)
        }
        emit(["ok": true, "reminders": sorted.prefix(maxReminders).map(describe)])

    case "reminders-create":
        guard let title = flags["--title"], !title.trimmingCharacters(in: .whitespaces).isEmpty else { fail("failed") }
        var calendar = reminderStore.defaultCalendarForNewReminders()
        if let listId = flags["--list-id"] {
            guard let found = reminderCalendars().first(where: { $0.calendarIdentifier == listId }) else { fail("unknown_list") }
            calendar = found
        }
        guard let target = calendar else { fail("failed") }
        let reminder = EKReminder(eventStore: reminderStore)
        reminder.title = title
        reminder.notes = flags["--notes"]
        reminder.calendar = target
        if let due = flags["--due"] {
            guard let parts = parseLocal(due), let date = parts.date else { fail("failed") }
            reminder.dueDateComponents = parts
            reminder.addAlarm(EKAlarm(absoluteDate: date))
        }
        do {
            try reminderStore.save(reminder, commit: true)
            emit(["ok": true, "id": reminder.calendarItemIdentifier])
        } catch { fail("failed") }

    case "reminders-get":
        guard let id = flags["--id"] else { fail("failed") }
        guard let reminder = reminderStore.calendarItem(withIdentifier: id) as? EKReminder else { fail("not_found") }
        emit(["ok": true, "reminder": describe(reminder)])

    case "reminders-complete":
        guard let id = flags["--id"] else { fail("failed") }
        guard let reminder = reminderStore.calendarItem(withIdentifier: id) as? EKReminder else { fail("not_found") }
        reminder.isCompleted = true
        do {
            try reminderStore.save(reminder, commit: true)
            emit(["ok": true])
        } catch { fail("failed") }

    default:
        fail("failed")
    }
}

// MARK: - calendar

/// Created on first use, so the other commands (read, ocr, displays) never pay for it.
enum CalendarStore { static let shared = EKEventStore() }
let maxEvents = 30
/// Ultron-created events get this alert, in seconds before the start (negative = before).
let eventAlertOffset: TimeInterval = -15 * 60

func calendarStatus() -> String {
    switch EKEventStore.authorizationStatus(for: .event) {
    case .fullAccess: return "granted"
    case .notDetermined: return "not-determined"
    case .restricted: return "restricted"
    default: return "denied"
    }
}

func ensureCalendarAccess() {
    if calendarStatus() == "not-determined" {
        let done = DispatchSemaphore(value: 0)
        CalendarStore.shared.requestFullAccessToEvents { _, _ in done.signal() }
        done.wait()
    }
    if !waitUntilGranted(calendarStatus) { fail("denied") }
}

func eventCalendars() -> [EKCalendar] { CalendarStore.shared.calendars(for: .event) }

/// `YYYY-MM-DDTHH:mm` for a timed event, `YYYY-MM-DD` for an all-day one (whose end is the last day, inclusive).
func formatEventTime(_ date: Date, allDay: Bool, isEnd: Bool) -> String {
    var reference = date
    if allDay && isEnd && Calendar.current.startOfDay(for: date) == date { reference = date.addingTimeInterval(-1) }
    let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: reference)
    if allDay { return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0) }
    return formatLocal(parts) as? String ?? ""
}

func describeEvent(_ e: EKEvent, includeNotes: Bool) -> [String: Any] {
    var out: [String: Any] = [
        "id": e.eventIdentifier ?? "",
        "title": e.title ?? "",
        "start": formatEventTime(e.startDate, allDay: e.isAllDay, isEnd: false),
        "end": formatEventTime(e.endDate, allDay: e.isAllDay, isEnd: true),
        "allDay": e.isAllDay,
        "calendar": e.calendar?.title ?? "",
        "calendarId": e.calendar?.calendarIdentifier ?? "",
        "location": e.location ?? "",
        "recurring": e.hasRecurrenceRules,
        "hasGuests": e.hasAttendees,
        "organizedByOthers": e.organizer.map { !$0.isCurrentUser } ?? false,
    ]
    if includeNotes { out["notes"] = e.notes ?? "" }
    return out
}

/// The event to act on, or the reason Ultron must not touch it.
func editableEvent(_ id: String, allowAllDay: Bool) -> EKEvent {
    guard let event = CalendarStore.shared.event(withIdentifier: id) else { fail("not_found") }
    if event.calendar?.allowsContentModifications != true { fail("read_only") }
    if event.hasRecurrenceRules { fail("recurring") }
    if event.hasAttendees || (event.organizer.map { !$0.isCurrentUser } ?? false) { fail("guests") }
    if event.isAllDay && !allowAllDay { fail("all_day") }
    return event
}

func runCalendar(_ args: [String]) -> Never {
    let command = args[1]
    if command == "calendar-status" { emit(["ok": true, "status": calendarStatus()]) }
    ensureCalendarAccess()
    let flags = flagValues(args)
    let store = CalendarStore.shared

    switch command {
    case "calendar-calendars":
        let defaultId = store.defaultCalendarForNewEvents?.calendarIdentifier
        emit(["ok": true, "calendars": eventCalendars().map {
            [
                "id": $0.calendarIdentifier, "name": $0.title, "source": $0.source?.title ?? "",
                "isDefault": $0.calendarIdentifier == defaultId, "writable": $0.allowsContentModifications,
            ]
        }])

    case "calendar-events":
        guard let from = flags["--from"].flatMap(parseLocal)?.date, let to = flags["--to"].flatMap(parseLocal)?.date else { fail("failed") }
        var calendars: [EKCalendar]? = nil
        if let id = flags["--calendar-id"] {
            guard let found = eventCalendars().first(where: { $0.calendarIdentifier == id }) else { fail("unknown_calendar") }
            calendars = [found]
        }
        let events = store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: calendars))
            .sorted { $0.startDate < $1.startDate }
            .filter { $0.eventIdentifier != nil }
        emit(["ok": true, "events": events.prefix(maxEvents).map { describeEvent($0, includeNotes: false) }])

    case "calendar-get":
        guard let id = flags["--id"], let event = store.event(withIdentifier: id) else { fail("not_found") }
        emit(["ok": true, "event": describeEvent(event, includeNotes: true)])

    case "calendar-create":
        guard let title = flags["--title"], !title.trimmingCharacters(in: .whitespaces).isEmpty,
              let start = flags["--start"].flatMap(parseLocal)?.date,
              let end = flags["--end"].flatMap(parseLocal)?.date, end > start else { fail("failed") }
        var calendar = store.defaultCalendarForNewEvents
        if let id = flags["--calendar-id"] {
            guard let found = eventCalendars().first(where: { $0.calendarIdentifier == id }) else { fail("unknown_calendar") }
            calendar = found
        }
        guard let target = calendar else { fail("failed") }
        if !target.allowsContentModifications { fail("read_only") }
        let event = EKEvent(eventStore: store)
        event.title = title
        event.startDate = start
        event.endDate = end
        event.calendar = target
        if let location = flags["--location"], !location.isEmpty { event.location = location }
        if let notes = flags["--notes"], !notes.isEmpty { event.notes = notes }
        event.addAlarm(EKAlarm(relativeOffset: eventAlertOffset))
        do {
            try store.save(event, span: .thisEvent, commit: true)
            emit(["ok": true, "id": event.eventIdentifier ?? ""])
        } catch { fail("failed") }

    case "calendar-update":
        guard let id = flags["--id"] else { fail("failed") }
        let event = editableEvent(id, allowAllDay: false)
        if let title = flags["--title"] {
            if title.trimmingCharacters(in: .whitespaces).isEmpty { fail("failed") }
            event.title = title
        }
        if let text = flags["--start"] {
            guard let date = parseLocal(text)?.date else { fail("failed") }
            event.startDate = date
        }
        if let text = flags["--end"] {
            guard let date = parseLocal(text)?.date else { fail("failed") }
            event.endDate = date
        }
        if event.endDate <= event.startDate { fail("failed") }
        if let calendarId = flags["--calendar-id"] {
            guard let found = eventCalendars().first(where: { $0.calendarIdentifier == calendarId }) else { fail("unknown_calendar") }
            if !found.allowsContentModifications { fail("read_only") }
            event.calendar = found
        }
        if let location = flags["--location"] { event.location = location.isEmpty ? nil : location }
        if let notes = flags["--notes"] { event.notes = notes.isEmpty ? nil : notes }
        do {
            try store.save(event, span: .thisEvent, commit: true)
            emit(["ok": true])
        } catch { fail("failed") }

    case "calendar-delete":
        guard let id = flags["--id"] else { fail("failed") }
        let event = editableEvent(id, allowAllDay: true)
        do {
            try store.remove(event, span: .thisEvent, commit: true)
            emit(["ok": true])
        } catch { fail("failed") }

    default:
        fail("failed")
    }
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
case "reminders-status", "reminders-lists", "reminders-list", "reminders-get", "reminders-create", "reminders-complete":
    runReminders(args)
case "calendar-status", "calendar-calendars", "calendar-events", "calendar-get", "calendar-create", "calendar-update", "calendar-delete":
    runCalendar(args)
default:
    fail("failed")
}
