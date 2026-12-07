#if DEBUG
import AppKit
import Foundation
import NitroUIRuntime

/// Owns the Debug runtime and the selected server across reloads.
@MainActor
public final class DevSession {
  public static let shared = DevSession()

  private var runtime: JSRuntime?
  private var loadTask: Task<Void, Never>?
  private var loadGeneration = 0
  private var registerAppModules: (() -> Void)?
  private var onAppLoaded: ((JSRuntime) -> Void)?
  var pendingServer: (url: String, useSavedBundle: Bool)?
  var session: (serverURL: String, fromCache: Bool, appLoaded: Bool)?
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
      pendingServer = (current, false)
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
    } else if let register = registerAppModules, let loaded = onAppLoaded {
      keepCurrentServer()
      showLauncher(registerAppModules: register, onAppLoaded: loaded)
    }
  }

  public func showLauncher(
    registerAppModules: @escaping () -> Void,
    onAppLoaded: @escaping (JSRuntime) -> Void
  ) {
    self.registerAppModules = registerAppModules
    self.onAppLoaded = onAppLoaded
    DevShortcuts.shared.install()
    loadTask?.cancel()
    loadGeneration += 1
    DevLauncher.show { [weak self] url, useSavedBundle in
      self?.load(from: url, useSavedBundle: useSavedBundle)
    }
  }

  private func load(from serverURL: String, useSavedBundle: Bool) {
    loadTask?.cancel()
    loadGeneration += 1
    let generation = loadGeneration
    // The launcher may be the app's only window; closing it while loading must not quit the app.
    (NSApp.delegate as? NitroUIAppDelegate)?.runtimeLoadDidStart()
    DevLauncher.hide()
    DevLauncher.showLoading()
    loadTask = Task { [weak self] in
      guard let self else { return }
      do {
        let load = try await DevBundleLoader.load(from: serverURL, useSavedBundle: useSavedBundle)
        guard Task.isCancelled == false, generation == self.loadGeneration else {
          DevBundleLoader.discard(load)
          return
        }
        guard let base = URL(string: serverURL) else { throw URLError(.badURL) }
        let next = JSRuntime()
        self.registerAppModules?()
        let client: URL
        let fromCache: Bool
        switch load {
        case .ready(let file, _, let saved):
          client = file
          fromCache = saved
        case .buildError(let file, _, _):
          client = file
          fromCache = false
        }
        DevLauncher.prepareSession(serverURL: serverURL, fromCache: fromCache)
        ErrorSheet.shared.serverURL = base
        do {
          _ = try next.runJavaScript(fromFileURL: client, sourceURL: base.appendingPathComponent("client.js"))
        } catch {
          DevBundleLoader.discard(load)
          DevLauncher.hideLoading()
          Self.reportLoadFailure()
          Launcher.shared.showWithError(
            "Dev client failed to start: \(error.localizedDescription). If it names a missing module, "
              + "register the app's modules in your NitroUIAppDelegate's registerAppModules().",
            attemptedURL: serverURL,
            onOpen: { [weak self] url, saved in self?.load(from: url, useSavedBundle: saved) }
          )
          return
        }
        guard Task.isCancelled == false, generation == self.loadGeneration else {
          DevBundleLoader.discard(load)
          return
        }
        self.runtime = next
        switch load {
        case .ready(_, let app, _):
          do {
            _ = try next.runJavaScript(fromFileURL: app, sourceURL: base.appendingPathComponent("app.js"))
            DevLauncher.markAppLoaded()
            DevLauncher.hideLoading()
            self.onAppLoaded?(next)
          } catch {
            DevBundleLoader.discard(load)
            DevLauncher.hideLoading()
            Self.reportLoadFailure()
            ErrorSheet.shared.showLoadError(error.localizedDescription, title: "Bundle Error")
            return
          }
          guard serverURL != Launcher.testServerURL else {
            DevBundleLoader.discard(load)
            return
          }
          do {
            try await DevBundleLoader.save(load, from: serverURL)
          } catch {
            ErrorSheet.shared.show("Could not cache the Debug bundle: \(error.localizedDescription)", title: "Warning")
          }
        case .buildError(_, let title, let message):
          DevBundleLoader.discard(load)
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
          onOpen: { [weak self] url, saved in self?.load(from: url, useSavedBundle: saved) }
        )
      }
    }
  }
}
#endif
