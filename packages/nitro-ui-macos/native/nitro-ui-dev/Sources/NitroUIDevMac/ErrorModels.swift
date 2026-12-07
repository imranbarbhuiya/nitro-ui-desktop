#if DEBUG
import AppKit
import Foundation

struct ErrorSymbolication: Decodable {
  let message: String
  let frames: [ErrorStackFrame]
  let source: ErrorSource?
}

struct ErrorSource: Decodable {
  let fileName: String
  let code: String
  let firstLine: Int
  let line: Int
  let column: Int
  let editorLocation: String?
  let tokens: [[ErrorToken]]
}

struct ErrorStackFrame: Decodable {
  let name: String
  let file: String
  let line: Int
  let column: Int
  let `internal`: Bool
  let editorLocation: String?
}

struct ErrorToken: Decodable {
  let text: String
  let light: UInt32
  let dark: UInt32

  var color: NSColor {
    NSColor(name: nil) { appearance in
      let isDark = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
      let rgb = isDark ? dark : light
      return NSColor(
        srgbRed: CGFloat((rgb >> 16) & 255) / 255,
        green: CGFloat((rgb >> 8) & 255) / 255,
        blue: CGFloat(rgb & 255) / 255,
        alpha: 1
      )
    }
  }
}

struct ErrorReport {
  let id = UUID()
  let message: String
  let title: String
  var source: ErrorSource?
  var symbolicatedMessage: String?
  var occurrences = 1
  var frames: [ErrorStackFrame] = []
  /// Whether the server was already asked to symbolicate this report.
  var isSymbolicationRequested = false

  var displayMessage: String { symbolicatedMessage ?? message }
  var isWarning: Bool { title.hasSuffix("Warning") }
  var accentColor: NSColor { isWarning ? .systemOrange : .systemRed }

  mutating func apply(_ result: ErrorSymbolication) {
    source = result.source
    symbolicatedMessage = result.message
    frames = result.frames
  }

  var summary: String {
    let lines = displayMessage.components(separatedBy: .newlines)
    return lines
      .prefix { $0.trimmingCharacters(in: .whitespaces).hasPrefix("at ") == false }
      .joined(separator: "\n")
      .trimmingCharacters(in: .whitespacesAndNewlines)
  }
}

@MainActor
enum ErrorEditor {
  static func open(_ location: String) {
    guard let serverURL = ErrorSheet.shared.serverURL else { return }
    Task {
      do {
        var request = URLRequest(url: serverURL.appendingPathComponent("open-in-editor"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["location": location])
        let (_, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 204 else {
          throw URLError(.badServerResponse)
        }
      } catch {
        ErrorSheet.shared.show("Could not open the editor: \(error.localizedDescription)", title: "Error")
      }
    }
  }
}
#endif
