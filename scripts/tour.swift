// Opens the tour's page in WebKit, as the app's window does, and saves a picture of every step.
// Usage: swift scripts/tour.swift <address> <folder>
import WebKit

let size = NSSize(width: 1440, height: 964)

@MainActor func run() async throws {
  let configuration = WKWebViewConfiguration()
  configuration.websiteDataStore = .nonPersistent()
  // Timers of a page nobody sees are slowed down otherwise.
  configuration.preferences.inactiveSchedulingPolicy = .none
  configuration.mediaTypesRequiringUserActionForPlayback = []
  let page = WKWebView(frame: NSRect(origin: .zero, size: size), configuration: configuration)
  // WebKit draws only what is in a window; this one is never shown.
  let window = NSWindow(contentRect: page.frame, styleMask: .borderless, backing: .buffered, defer: false)
  window.contentView = page
  page.load(URLRequest(url: URL(string: CommandLine.arguments[1])!))

  var ready = false
  for _ in 0..<300 where !ready {
    try await Task.sleep(for: .milliseconds(100))
    ready = (try? await page.evaluateJavaScript("typeof window.show === 'function'") as? Bool) ?? false
  }
  guard ready else { throw NSError(domain: "tour", code: 1, userInfo: [NSLocalizedDescriptionKey: "The page did not start."]) }

  var step = 0
  while try await page.callAsyncJavaScript("return await window.show(step)", arguments: ["step": step], contentWorld: .page) as? Bool == true {
    let picture = try await page.takeSnapshot(configuration: nil)
    let png = NSBitmapImageRep(data: picture.tiffRepresentation!)!.representation(using: .png, properties: [:])!
    try png.write(to: URL(fileURLWithPath: "\(CommandLine.arguments[2])/\(String(format: "%02d", step)).png"))
    step += 1
  }
}

NSApplication.shared.setActivationPolicy(.prohibited)
Task { @MainActor in
  do {
    try await run()
    exit(0)
  } catch {
    FileHandle.standardError.write(Data("\((error as NSError).userInfo)\n".utf8))
    exit(1)
  }
}
NSApplication.shared.run()
