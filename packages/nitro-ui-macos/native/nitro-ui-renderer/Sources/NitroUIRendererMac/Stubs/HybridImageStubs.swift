public import AppKit
internal import NitroModules

public protocol NativeImage {
  var nsImage: NSImage { get }
}

public protocol NativeImageView: View where ViewType == NSImageView {}

final class HybridImage: HybridImageSpec {
  var nsImage: NSImage {
    fatalError("Image is not implemented on macOS yet.")
  }

  var width: Double {
    fatalError("Image is not implemented on macOS yet.")
  }

  var height: Double {
    fatalError("Image is not implemented on macOS yet.")
  }

  override init() throws {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func toRawPixelData(allowGpu: Bool?) throws -> RawPixelData {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func toRawPixelDataAsync(allowGpu: Bool?) throws -> any Promise<RawPixelData> {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func toEncodedImageData(format: ImageFormat, quality: Double?) throws -> EncodedImageData {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func toEncodedImageDataAsync(format: ImageFormat, quality: Double?) throws -> any Promise<EncodedImageData> {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func toBase64Async(format: ImageFormat, quality: Double?) throws -> any Promise<String> {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func resize(width: Double, height: Double) throws -> any HybridImageSpec {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func resizeAsync(width: Double, height: Double) throws -> any Promise<any HybridImageSpec> {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func rotate(degrees: Double, allowFastFlagRotation: Bool?) throws -> any HybridImageSpec {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func rotateAsync(degrees: Double, allowFastFlagRotation: Bool?) throws -> any Promise<any HybridImageSpec> {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func crop(startX: Double, startY: Double, endX: Double, endY: Double) throws -> any HybridImageSpec {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func cropAsync(startX: Double, startY: Double, endX: Double, endY: Double) throws -> any Promise<any HybridImageSpec> {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func mirrorHorizontally() throws -> any HybridImageSpec {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func mirrorHorizontallyAsync() throws -> any Promise<any HybridImageSpec> {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func saveToFileAsync(path: String, format: ImageFormat, quality: Double?) throws -> any Promise<Void> {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func saveToTemporaryFileAsync(format: ImageFormat, quality: Double?) throws -> any Promise<String> {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func renderInto(
    image: any HybridImageSpec,
    x: Double,
    y: Double,
    width: Double,
    height: Double
  ) throws -> any HybridImageSpec {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }

  func renderIntoAsync(
    image: any HybridImageSpec,
    x: Double,
    y: Double,
    width: Double,
    height: Double
  ) throws -> any Promise<any HybridImageSpec> {
    throw RuntimeError("Image is not implemented on macOS yet.")
  }
}

final class HybridImageFactory: HybridImageFactorySpec {
  static func createBlankImage(width: Double, height: Double, enableAlpha: Bool, fill: Color?) throws -> any HybridImageSpec {
    throw RuntimeError("ImageFactory is not implemented on macOS yet.")
  }

  static func createBlankImageAsync(width: Double, height: Double, enableAlpha: Bool, fill: Color?) throws -> any Promise<any HybridImageSpec> {
    throw RuntimeError("ImageFactory is not implemented on macOS yet.")
  }

  static func loadFromFile(filePath: String) throws -> any HybridImageSpec {
    throw RuntimeError("ImageFactory is not implemented on macOS yet.")
  }

  static func loadFromFileAsync(filePath: String) throws -> any Promise<any HybridImageSpec> {
    throw RuntimeError("ImageFactory is not implemented on macOS yet.")
  }

  static func loadFromResources(name: String) throws -> any HybridImageSpec {
    throw RuntimeError("ImageFactory is not implemented on macOS yet.")
  }

  static func loadFromResourcesAsync(name: String) throws -> any Promise<any HybridImageSpec> {
    throw RuntimeError("ImageFactory is not implemented on macOS yet.")
  }

  static func hasResource(name: String) throws -> Bool {
    throw RuntimeError("ImageFactory is not implemented on macOS yet.")
  }

  static func loadFromSymbol(symbolName: String) throws -> any HybridImageSpec {
    throw RuntimeError("ImageFactory is not implemented on macOS yet.")
  }

  static func loadFromRawPixelData(data: RawPixelData, allowGpu: Bool?) throws -> any HybridImageSpec {
    throw RuntimeError("ImageFactory is not implemented on macOS yet.")
  }

  static func loadFromRawPixelDataAsync(data: RawPixelData, allowGpu: Bool?) throws -> any Promise<any HybridImageSpec> {
    throw RuntimeError("ImageFactory is not implemented on macOS yet.")
  }

  static func loadFromEncodedImageData(data: ArrayBuffer) throws -> any HybridImageSpec {
    throw RuntimeError("ImageFactory is not implemented on macOS yet.")
  }

  static func loadFromEncodedImageDataAsync(data: ArrayBuffer) throws -> any Promise<any HybridImageSpec> {
    throw RuntimeError("ImageFactory is not implemented on macOS yet.")
  }
}

final class HybridImageLoader: HybridImageLoaderSpec {
  init(load: any Callback<(), any Promise<ImageSource>>, options: ImageLoaderOptions?) throws {
    throw RuntimeError("ImageLoader is not implemented on macOS yet.")
  }

  func loadImage() throws -> any Promise<any HybridImageSpec> {
    throw RuntimeError("ImageLoader is not implemented on macOS yet.")
  }

  func requestImage(forView: any HybridImageViewSpec) throws {
    throw RuntimeError("ImageLoader is not implemented on macOS yet.")
  }

  func dropImage(forView: any HybridImageViewSpec) throws {
    throw RuntimeError("ImageLoader is not implemented on macOS yet.")
  }
}

final class HybridImageView: HybridImageViewSpec {
  typealias AllowedChildrenType = Never

  let view = NSImageView()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var image: Variant__any_HybridImageSpec___any_HybridImageLoaderSpec_? {
    get { fatalError("ImageView is not implemented on macOS yet.") }
    set { fatalError("ImageView is not implemented on macOS yet.") }
  }
  var resizeMode: ResizeMode? {
    get { fatalError("ImageView is not implemented on macOS yet.") }
    set { fatalError("ImageView is not implemented on macOS yet.") }
  }
  var decodeSize: ImageDecodeSize? {
    get { fatalError("ImageView is not implemented on macOS yet.") }
    set { fatalError("ImageView is not implemented on macOS yet.") }
  }
  var recyclingKey: String? {
    get { fatalError("ImageView is not implemented on macOS yet.") }
    set { fatalError("ImageView is not implemented on macOS yet.") }
  }

  override init() throws {
    throw RuntimeError("ImageView is not implemented on macOS yet.")
  }

  func setDropShadows(shadows: [DropShadowOptions]) throws {
    throw RuntimeError("ImageView is not implemented on macOS yet.")
  }

  func setTintColor(color: Double?) throws {
    throw RuntimeError("ImageView is not implemented on macOS yet.")
  }
}
