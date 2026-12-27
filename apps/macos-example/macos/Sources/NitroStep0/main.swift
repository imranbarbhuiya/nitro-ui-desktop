import Foundation
import NitroUIRuntime

@main
struct NitroStep0 {
  @MainActor
  static func main() {
    let runtime = JSRuntime(modules: .app)
    let script = """
    (function() {
      const Platform = globalThis.NitroModulesProxy.getHybridClass("core.Platform");
      const Performance = globalThis.NitroModulesProxy.getHybridClass("core.Performance");
      const perf = new Performance();
      const now = perf.now();
      const layoutKeys = Object.keys(globalThis.nitroLayout || {});
      return JSON.stringify({
        os: Platform.OS,
        perfNowType: typeof now,
        perfNowNonNegative: now >= 0,
        layoutKeysCount: layoutKeys.length,
        hasNLSolve: typeof globalThis.nitroLayout.NLSolve === "function",
      });
    })();
    """
    let tempURL = FileManager.default.temporaryDirectory
      .appendingPathComponent("nitro-step0-\(UUID().uuidString).js")
    do {
      try script.write(to: tempURL, atomically: true, encoding: .utf8)
      defer { try? FileManager.default.removeItem(at: tempURL) }
      let result = try runtime.runJavaScript(fromFileURL: tempURL, sourceURL: tempURL)
      print("STEP0_RESULT:", result)
    } catch {
      fputs("STEP0_ERROR: \(error)\n", stderr)
      exit(1)
    }
  }
}
