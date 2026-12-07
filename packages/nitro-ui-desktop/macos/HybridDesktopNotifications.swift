internal import AppKit
internal import Foundation
internal import NitroModules
@preconcurrency internal import UserNotifications

// Declared on a base class without UNUserNotificationCenterDelegate conformance because
// Swift 6.4 with C++ interop imports the optional protocol requirement's block parameter as
// `(Int) -> Void` instead of `(UNNotificationPresentationOptions) -> Void`, causing a direct
// extension method to miss protocol witness matching and omit the Objective-C selector.
private class DesktopNotificationCenterDelegateBase: NSObject {
  @objc(userNotificationCenter:willPresentNotification:withCompletionHandler:)
  func handleWillPresent(
    _ center: UNUserNotificationCenter,
    notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([.banner, .list])
  }
}

private final class DesktopNotificationCenterDelegate: DesktopNotificationCenterDelegateBase {
  nonisolated(unsafe) static let shared = DesktopNotificationCenterDelegate()

  private var listeners: [UUID: any Callback<NotificationClickEvent, Void>] = [:]
  /// Clicks that arrived while no listener was registered, such as the click that launched the app.
  private var pendingClicks: [NotificationClickEvent] = []

  private override init() {
    super.init()
    DesktopLifecycleCoordinator.shared.addReloadHook { [weak self] in
      self?.listeners.removeAll()
    }
  }

  static var isCenterAvailable: Bool {
    guard let bundleID = Bundle.main.bundleIdentifier, !bundleID.isEmpty else {
      return false
    }
    return Bundle.main.bundleURL.pathExtension == "app"
  }

  @MainActor
  func ensureInstalled() {
    guard Self.isCenterAvailable else { return }
    let center = UNUserNotificationCenter.current()
    if center.delegate !== self {
      center.delegate = self
    }
    DesktopLifecycleCoordinator.shared.ensureInstalled()
  }

  @MainActor
  func addListener(_ listener: any Callback<NotificationClickEvent, Void>) -> DesktopSubscription {
    ensureInstalled()
    let token = UUID()
    listeners[token] = listener
    if !pendingClicks.isEmpty {
      // Deliver after `onClick` returns, like a click that arrives later.
      DispatchQueue.main.async { [weak self] in
        guard let self, !self.listeners.isEmpty else { return }
        let pending = self.pendingClicks
        self.pendingClicks.removeAll()
        for event in pending {
          self.dispatchClickEvent(event)
        }
      }
    }
    return DesktopSubscription(remove: .native { [weak self] in
      self?.listeners.removeValue(forKey: token)
    })
  }

  @MainActor
  func dispatchClickEvent(_ event: NotificationClickEvent) {
    guard !listeners.isEmpty else {
      pendingClicks.append(event)
      return
    }
    for listener in listeners.values {
      do {
        try listener.callSync(event)
      } catch {
        DesktopErrorHandler.report(error)
      }
    }
  }

  @MainActor
  static func inspectForTesting() -> (
    isCenterAvailable: Bool,
    isDelegateInstalled: Bool,
    respondsToWillPresent: Bool,
    respondsToDidReceive: Bool,
    willPresentOptionsRaw: UInt
  ) {
    guard isCenterAvailable else {
      return (false, false, false, false, 0)
    }
    shared.ensureInstalled()
    let center = UNUserNotificationCenter.current()
    guard let delegate = center.delegate as? NSObject else {
      return (true, false, false, false, 0)
    }
    let willPresentSel = NSSelectorFromString("userNotificationCenter:willPresentNotification:withCompletionHandler:")
    let didReceiveSel = NSSelectorFromString("userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:")
    let respondsWillPresent = delegate.responds(to: willPresentSel)
    let respondsDidReceive = delegate.responds(to: didReceiveSel)
    var optionsRaw: UInt = 0
    if respondsWillPresent, let imp = delegate.method(for: willPresentSel) {
      typealias WillPresentFn = @convention(c) (AnyObject, Selector, AnyObject?, AnyObject?, AnyObject) -> Void
      let completionBlock: @convention(block) (UInt) -> Void = { options in
        optionsRaw = options
      }
      unsafeBitCast(imp, to: WillPresentFn.self)(delegate, willPresentSel, center, nil, completionBlock as AnyObject)
    }
    return (true, delegate === shared, respondsWillPresent, respondsDidReceive, optionsRaw)
  }
}

extension DesktopNotificationCenterDelegate: UNUserNotificationCenterDelegate {
  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    let event = NotificationClickEvent(
      id: response.notification.request.identifier,
      actionId: response.actionIdentifier == UNNotificationDefaultActionIdentifier ? "default" : response.actionIdentifier
    )
    DispatchQueue.main.async {
      self.dispatchClickEvent(event)
      completionHandler()
    }
  }
}

final class HybridDesktopNotifications: HybridNativeDesktopNotificationsSpec {
  private static func mapStatus(_ status: UNAuthorizationStatus) -> NotificationPermission {
    switch status {
    case .notDetermined: return .notdetermined
    case .denied: return .denied
    case .authorized: return .authorized
    case .provisional: return .provisional
    default: return .unavailable
    }
  }

  @MainActor
  static func inspectDelegateForTesting() -> (
    isCenterAvailable: Bool,
    isDelegateInstalled: Bool,
    respondsToWillPresent: Bool,
    respondsToDidReceive: Bool,
    willPresentOptionsRaw: UInt
  ) {
    return DesktopNotificationCenterDelegate.inspectForTesting()
  }

  @MainActor
  static func dispatchClickForTesting(id: String, actionId: String) {
    DesktopNotificationCenterDelegate.shared.dispatchClickEvent(
      NotificationClickEvent(id: id, actionId: actionId)
    )
  }

  static func getPermissionStatus() throws -> any Promise<NotificationPermission> {
    return .async {
      guard DesktopNotificationCenterDelegate.isCenterAvailable else {
        return .unavailable
      }
      await MainActor.run {
        DesktopNotificationCenterDelegate.shared.ensureInstalled()
      }
      return await withCheckedContinuation { continuation in
        UNUserNotificationCenter.current().getNotificationSettings { settings in
          continuation.resume(returning: Self.mapStatus(settings.authorizationStatus))
        }
      }
    }
  }

  static func requestPermission() throws -> any Promise<NotificationPermission> {
    return .async {
      guard DesktopNotificationCenterDelegate.isCenterAvailable else {
        return .unavailable
      }
      await MainActor.run {
        DesktopNotificationCenterDelegate.shared.ensureInstalled()
      }
      return try await withCheckedThrowingContinuation { continuation in
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, error in
          if let error {
            continuation.resume(throwing: error)
            return
          }
          UNUserNotificationCenter.current().getNotificationSettings { settings in
            continuation.resume(returning: Self.mapStatus(settings.authorizationStatus))
          }
        }
      }
    }
  }

  static func show(options: NotificationOptions) throws -> any Promise<String> {
    return .async {
      guard DesktopNotificationCenterDelegate.isCenterAvailable else {
        throw RuntimeError(
          "Local notifications require running from a macOS .app bundle with a valid CFBundleIdentifier."
        )
      }

      await MainActor.run {
        DesktopNotificationCenterDelegate.shared.ensureInstalled()
      }
      let center = UNUserNotificationCenter.current()
      return try await withCheckedThrowingContinuation { continuation in
        center.getNotificationSettings { settings in
          guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else {
            continuation.resume(
              throwing: RuntimeError(
                "Notification delivery blocked: authorizationStatus=\(settings.authorizationStatus.rawValue). "
                  + "Grant notification permission first (ad-hoc signed .app bundles require explicit user authorization)."
              )
            )
            return
          }

          let id = (options.id?.isEmpty == false ? options.id : nil) ?? UUID().uuidString
          let content = UNMutableNotificationContent()
          content.title = options.title
          if let subtitle = options.subtitle { content.subtitle = subtitle }
          if let body = options.body { content.body = body }

          if let actions = options.actions, !actions.isEmpty {
            let categoryID = "nitro.desktop.category.\(id)"
            let unActions = actions.map { action in
              let opts: UNNotificationActionOptions = action.destructive == true ? [.destructive, .foreground] : [.foreground]
              return UNNotificationAction(identifier: action.id, title: action.title, options: opts)
            }
            let category = UNNotificationCategory(
              identifier: categoryID,
              actions: unActions,
              intentIdentifiers: [],
              options: []
            )
            center.getNotificationCategories { existing in
              var updated = existing
              updated.update(with: category)
              center.setNotificationCategories(updated)
              content.categoryIdentifier = categoryID
              let request = UNNotificationRequest(identifier: id, content: content, trigger: nil)
              center.add(request) { error in
                if let error {
                  continuation.resume(throwing: error)
                } else {
                  continuation.resume(returning: id)
                }
              }
            }
          } else {
            let request = UNNotificationRequest(identifier: id, content: content, trigger: nil)
            center.add(request) { error in
              if let error {
                continuation.resume(throwing: error)
              } else {
                continuation.resume(returning: id)
              }
            }
          }
        }
      }
    }
  }

  static func cancel(id: String) throws {
    guard DesktopNotificationCenterDelegate.isCenterAvailable else { return }
    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: [id])
    center.removeDeliveredNotifications(withIdentifiers: [id])
  }

  static func addOnClickListener(listener: any Callback<NotificationClickEvent, Void>) throws -> DesktopSubscription {
    return MainActor.assumeIsolated {
      DesktopNotificationCenterDelegate.shared.addListener(listener)
    }
  }
}
