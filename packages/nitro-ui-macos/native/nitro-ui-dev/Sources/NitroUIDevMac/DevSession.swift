#if DEBUG
import AppKit
import Foundation
import NitroUIRuntime

/// The server a Debug runtime loaded from, and the bundle it runs.
struct DevSessionState {
  let serverURL: String
  /// Missing when an older dev server sent no versions.
  let bundleID: String?
  /// Whether the stored bundle runs because the server didn't answer.
  let isOffline: Bool
  var isAppLoaded = false
}

/// Owns the Debug runtime and the selected server across reloads.
@MainActor
public final class DevSession {
  public static let shared = DevSession()

  private var runtime: JSRuntime?
  private var loadTask: Task<Void, Never>?
  private var loadGeneration = 0
  private var modules: [RuntimeModule] = []
  private var onAppLoaded: ((JSRuntime) -> Void)?
  var pendingServer: String?
  var session: DevSessionState?
  var isReloading = false {
    didSet { if isReloading == false { ErrorSheet.shared.present() } }
  }

  private init() {}

  public func handleMemoryPressure() {
    runtime?.handleMemoryPressure()
  }

  public func beforeReload() {
    loadTask?.cancel()
    loadGeneration += 1
    ErrorSheet.shared.hide()
    DevMenu.shared.hide()
    Toast.shared.hide()
    // These call into the runtime that is about to go away.
    ErrorSheet.shared.onReload = nil
    DevMenu.shared.onSwitchServer = nil
    keepCurrentServer()
    runtime = nil
  }

  /// Reloads from the same server, whoever started the reload, unless another server was picked.
  private func keepCurrentServer() {
    if pendingServer == nil, let current = session?.serverURL {
      pendingServer = current
    }
  }

  /// Tells the app delegate the app did not load, so it stops treating its window as mid-reload.
  private static func reportLoadFailure() {
    (NSApp.delegate as? NitroUIAppDelegate)?.runtimeLoadDidFail()
  }

  public func triggerReload() {
    if let onReload = ErrorSheet.shared.onReload {
      onReload()
      return
    }
    if let delegate = NSApp.delegate as? NitroUIAppDelegate {
      delegate.reloadRuntime()
    } else if let loaded = onAppLoaded {
      keepCurrentServer()
      showLauncher(modules: modules, onAppLoaded: loaded)
    }
  }

  public func showLauncher(
    modules: [RuntimeModule],
    onAppLoaded: @escaping (JSRuntime) -> Void
  ) {
    self.modules = modules
    self.onAppLoaded = onAppLoaded
    DevShortcuts.shared.install()
    loadTask?.cancel()
    loadGeneration += 1
    DevLauncher.show { [weak self] url in
      self?.load(from: url)
    }
  }

  private func load(from serverURL: String) {
    loadTask?.cancel()
    loadGeneration += 1
    let generation = loadGeneration
    // The request starts now instead of once the main actor is free, so it overlaps the app's launch work.
    let download = Task.detached(priority: .userInitiated) { try await DevBundleLoader.load(from: serverURL) }
    // The launcher may be the app's only window; closing it while loading must not quit the app.
    (NSApp.delegate as? NitroUIAppDelegate)?.runtimeLoadDidStart()
    DevLauncher.hide()
    DevLauncher.showLoading()
    loadTask = Task { [weak self] in
      guard let self else {
        download.cancel()
        return
      }
      do {
        let load = try await withTaskCancellationHandler {
          try await download.value
        } onCancel: {
          download.cancel()
        }
        guard Task.isCancelled == false, generation == self.loadGeneration else { return }
        guard let base = URL(string: serverURL) else { throw URLError(.badURL) }
        let next = JSRuntime(modules: self.modules)
        DevLauncher.prepareSession(serverURL: serverURL, bundleID: load.bundleID, isOffline: load.isOffline)
        ErrorSheet.shared.serverURL = base
        do {
          _ = try next.runJavaScript(fromFileURL: load.client, sourceURL: base.appendingPathComponent("client.js"))
        } catch {
          DevLauncher.hideLoading()
          Self.reportLoadFailure()
          Launcher.shared.showWithError(
            "Dev client failed to start: \(error.localizedDescription). If it names a missing module, "
              + "add the app's modules to your NitroUIAppDelegate's runtimeModules or registerAppModules().",
            attemptedURL: serverURL,
            onOpen: { [weak self] url in self?.load(from: url) }
          )
          return
        }
        guard Task.isCancelled == false, generation == self.loadGeneration else { return }
        self.runtime = next
        switch load {
        case .ready(_, let app, _):
          do {
            _ = try next.runJavaScript(fromFileURL: app, sourceURL: base.appendingPathComponent("app.js"))
            DevLauncher.markAppLoaded()
            DevLauncher.hideLoading()
            self.onAppLoaded?(next)
          } catch {
            DevLauncher.hideLoading()
            Self.reportLoadFailure()
            ErrorSheet.shared.showLoadError(error.localizedDescription, title: "Bundle Error")
            return
          }
          // A test run's server is the harness's own, so its bundle stays out of the stored list.
          guard serverURL != Launcher.testServerURL else { return }
          do {
            try await DevBundleLoader.save(load, from: serverURL)
          } catch {
            ErrorSheet.shared.show("Could not cache the Debug bundle: \(error.localizedDescription)", title: "Warning")
          }
        case .buildError(_, let title, let message):
          DevLauncher.hideLoading()
          Self.reportLoadFailure()
          DevLauncher.showBuildError(message, title: title)
        }
      } catch {
        guard Task.isCancelled == false, generation == self.loadGeneration else { return }
        DevLauncher.hideLoading()
        Self.reportLoadFailure()
        Launcher.shared.showWithError(
          "Could not connect to \(serverURL): \(error.localizedDescription)",
          attemptedURL: serverURL,
          onOpen: { [weak self] url in self?.load(from: url) }
        )
      }
    }
  }
}
#endif
