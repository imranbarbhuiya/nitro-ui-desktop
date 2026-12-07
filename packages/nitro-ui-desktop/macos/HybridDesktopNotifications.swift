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
  private let clickEvents = EventQueue<NotificationClickEvent>()

  private override init() {
    super.init()
    DesktopLifecycleCoordinator.shared.addReloadHook { [weak self] in
      self?.listeners.removeAll()
      self?.clickEvents.removeAll()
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
    if !clickEvents.isEmpty {
      // Deliver after `onClick` returns, like a click that arrives later.
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        self.clickEvents.flush(hasListeners: { !self.listeners.isEmpty }, emit: self.emit)
      }
    }
    return DesktopSubscription(remove: .native { [weak self] in
      self?.listeners.removeValue(forKey: token)
    })
  }

  @MainActor
  func dispatchClickEvent(_ event: NotificationClickEvent) {
    clickEvents.send(event, hasListeners: !listeners.isEmpty, emit: emit)
  }

  @MainActor
  private func emit(_ event: NotificationClickEvent) {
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

/// Registers notification categories for action buttons and adds the requests that use them.
/// Notifications with the same actions share one category, and categories no pending or delivered
/// notification uses are removed, so the set the system persists for the app stays small. Each
/// category update and the request that uses it run as one step, one step at a time, so pruning
/// for a later notification never removes a category an earlier request is about to use.
private actor NotificationCategoryStore {
  static let shared = NotificationCategoryStore()
  private static let identifierPrefix = "nitro.desktop.category."

  private var lastUpdate: Task<Void, Never>?
  /// Categories this process added recently. A request shown right away is briefly neither pending
  /// nor delivered after `add` returns, so these are kept even when the system does not list them.
  private static let recentCapacity = 32
  private var recentCategoryIDs: [String] = []

  static func category(for actions: [NotificationAction]) -> UNNotificationCategory {
    let unActions = actions.map { action in
      let options: UNNotificationActionOptions = action.destructive == true ? [.destructive, .foreground] : [.foreground]
      return UNNotificationAction(identifier: action.id, title: action.title, options: options)
    }
    return UNNotificationCategory(
      identifier: identifierPrefix + "actions-" + stableDigest(of: actions),
      actions: unActions,
      intentIdentifiers: [],
      options: []
    )
  }

  func add(_ request: UNNotificationRequest, category: UNNotificationCategory?) async throws {
    let previous = lastUpdate
    if let category {
      recentCategoryIDs.removeAll { $0 == category.identifier }
      recentCategoryIDs.append(category.identifier)
      if recentCategoryIDs.count > Self.recentCapacity {
        recentCategoryIDs.removeFirst(recentCategoryIDs.count - Self.recentCapacity)
      }
    }
    let keep = Set(recentCategoryIDs)
    let step = Task { () -> Result<Void, any Error> in
      await previous?.value
      if let category {
        await Self.replaceUnusedCategories(adding: category, keeping: keep)
      }
      do {
        try await UNUserNotificationCenter.current().add(request)
        return .success(())
      } catch {
        return .failure(error)
      }
    }
    lastUpdate = Task { _ = await step.value }
    try await step.value.get()
  }

  private static func replaceUnusedCategories(adding category: UNNotificationCategory, keeping recent: Set<String>) async {
    let center = UNUserNotificationCenter.current()
    let existing = await center.notificationCategories()
    var inUse = recent
    inUse.formUnion(await center.deliveredNotifications().map(\.request.content.categoryIdentifier))
    inUse.formUnion(await center.pendingNotificationRequests().map(\.content.categoryIdentifier))
    var updated = existing.filter { !$0.identifier.hasPrefix(identifierPrefix) || inUse.contains($0.identifier) }
    updated.update(with: category)
    center.setNotificationCategories(updated)
  }

  /// FNV-1a over the action fields, stable across launches (unlike `Hasher`).
  private static func stableDigest(of actions: [NotificationAction]) -> String {
    var hash: UInt64 = 0xcbf2_9ce4_8422_2325
    for action in actions {
      let fields = [action.id, action.title, action.destructive == true ? "1" : "0"]
      for byte in (fields.joined(separator: "\u{1F}") + "\u{1E}").utf8 {
        hash = (hash ^ UInt64(byte)) &* 0x0000_0100_0000_01b3
      }
    }
    return String(hash, radix: 16)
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
      let settings = await center.notificationSettings()
      guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else {
        throw RuntimeError(
          "Notification delivery blocked: authorizationStatus=\(settings.authorizationStatus.rawValue). "
            + "Grant notification permission first (ad-hoc signed .app bundles require explicit user authorization)."
        )
      }

      let id = (options.id?.isEmpty == false ? options.id : nil) ?? UUID().uuidString
      let content = UNMutableNotificationContent()
      content.title = options.title
      if let subtitle = options.subtitle { content.subtitle = subtitle }
      if let body = options.body { content.body = body }
      var category: UNNotificationCategory?
      if let actions = options.actions, !actions.isEmpty {
        category = NotificationCategoryStore.category(for: actions)
        content.categoryIdentifier = category?.identifier ?? ""
      }
      let request = UNNotificationRequest(identifier: id, content: content, trigger: nil)
      try await NotificationCategoryStore.shared.add(request, category: category)
      return id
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
