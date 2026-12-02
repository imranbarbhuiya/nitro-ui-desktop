internal import AppKit
internal import Foundation
internal import NitroModules
@preconcurrency internal import UserNotifications

private final class DesktopNotificationCenterDelegate: NSObject {
  nonisolated(unsafe) static let shared = DesktopNotificationCenterDelegate()

  private var listeners: [UUID: any Callback<NotificationClickEvent, Void>] = [:]
  private var isInstalled = false

  private override init() {
    super.init()
  }

  static var isCenterAvailable: Bool {
    guard let bundleID = Bundle.main.bundleIdentifier, !bundleID.isEmpty else {
      return false
    }
    return Bundle.main.bundleURL.pathExtension == "app"
  }

  func ensureInstalled() {
    guard Self.isCenterAvailable, !isInstalled else { return }
    isInstalled = true
    UNUserNotificationCenter.current().delegate = self
    _ = DesktopLifecycleCoordinator.shared.registerCleanup { [weak self] in
      self?.listeners.removeAll()
    }
  }

  func addListener(_ listener: any Callback<NotificationClickEvent, Void>) -> DesktopSubscription {
    ensureInstalled()
    let token = UUID()
    listeners[token] = listener
    return DesktopSubscription(remove: .native { [weak self] in
      self?.listeners.removeValue(forKey: token)
    })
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
      for listener in self.listeners.values {
        do {
          try listener.callSync(event)
        } catch {
          DesktopErrorHandler.report(error)
        }
      }
      completionHandler()
    }
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([.banner, .list])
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

  static func getPermissionStatus() throws -> any Promise<NotificationPermission> {
    return .async {
      guard DesktopNotificationCenterDelegate.isCenterAvailable else {
        return .unavailable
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
      DesktopNotificationCenterDelegate.shared.ensureInstalled()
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

      DesktopNotificationCenterDelegate.shared.ensureInstalled()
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
    return DesktopNotificationCenterDelegate.shared.addListener(listener)
  }
}
