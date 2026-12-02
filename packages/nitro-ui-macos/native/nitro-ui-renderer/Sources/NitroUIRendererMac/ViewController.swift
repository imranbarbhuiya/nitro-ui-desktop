public import AppKit

public protocol ViewController {
  associatedtype ViewControllerType: NSViewController
  var viewController: ViewControllerType { get }
}
