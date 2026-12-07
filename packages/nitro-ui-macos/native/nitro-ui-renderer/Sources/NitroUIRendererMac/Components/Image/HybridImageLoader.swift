internal import AppKit
internal import Foundation
internal import NitroModules

private enum ImageLoaderSource {
  case image(any HybridImageSpec)
  case encoded(Data)
  case resource(String)
}

private final class ImageRequestToken {}

final class HybridImageLoader: HybridImageLoaderSpec {
  typealias LoadFunc = any Callback<(), any Promise<ImageSource>>

  private let load: LoadFunc
  private let allowCaching: Bool
  let decodeOnLoad: Bool
  private var sourceTask: Task<ImageLoaderSource, Error>?
  private var cached: (target: ImageDecodeTarget?, displayScale: CGFloat, result: any Promise<any HybridImageSpec>)?
  private var cacheToken = ImageRequestToken()
  private let requests = NSMapTable<NitroImageView, ImageRequestToken>.weakToStrongObjects()

  init(load: LoadFunc, options: ImageLoaderOptions?) throws {
    self.load = load
    self.allowCaching = options?.allowCaching ?? true
    self.decodeOnLoad = options?.decodeOnLoad ?? true
    try super.init()
  }

  @MainActor
  private func source() -> Task<ImageLoaderSource, Error> {
    if let sourceTask { return sourceTask }
    let callback = load
    let task = Task { @MainActor in
      try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<ImageLoaderSource, Error>) in
        do {
          let input = try callback.callSync()
          input.addOnResolvedListener { source in
            let value: ImageLoaderSource
            switch source {
            case .first(let image):
              value = .image(image)
            case .second(let bytes):
              let data = bytes.toData(copyIfNeeded: true)
              value = .encoded(data)
            case .third(let resource):
              value = .resource(resource.resourceName)
            }
            continuation.resume(returning: value)
          }
          input.addOnRejectedListener { error in
            continuation.resume(throwing: error)
          }
        } catch {
          continuation.resume(throwing: error)
        }
      }
    }
    if allowCaching { sourceTask = task }
    return task
  }

  func dispose() {
    cacheToken = ImageRequestToken()
    requests.removeAllObjects()
    sourceTask = nil
    cached = nil
  }

  func loadImage() throws -> any Promise<any HybridImageSpec> {
    return .async { @MainActor in
      let scale = NSScreen.main?.backingScaleFactor ?? 2
      let result = self.image(for: nil, displayScale: scale)
      return try await result.await()
    }
  }

  @MainActor
  private func image(for target: ImageDecodeTarget?, displayScale: CGFloat) -> any Promise<any HybridImageSpec> {
    if let cached, cached.target == target, cached.displayScale == displayScale {
      return cached.result
    }
    let input = source()
    let token = ImageRequestToken()
    cacheToken = token
    let prepare = decodeOnLoad
    let result: any Promise<any HybridImageSpec> = .async { @MainActor [weak self] in
      do {
        let resolved = try await input.value
        switch resolved {
        case .image(let image):
          // Keep the selected representation of a caller-supplied image; only decode a plain bitmap up front.
          if self?.cacheToken === token { self?.sourceTask = nil }
          guard prepare, image.nsImage.isPlainBitmap else { return image }
          return try await Self.prepared(image.nsImage, downsamplingTo: nil)
        case .encoded(let data):
          let decoded = try await ImageDecodeTarget.decode(data, target: target, prepare: prepare)
          return try HybridImage(nsImage: decoded)
        case .resource(let name):
          if BundledImage.isDataAsset(name) {
            let decoded = try await Self.decodedResource(
              named: name,
              displayScale: displayScale,
              target: target,
              prepare: prepare
            )
            return try HybridImage(nsImage: decoded)
          }
          guard let named = BundledImage.load(named: name, displayScale: displayScale) else {
            throw RuntimeError("Failed to load image resource \(name).")
          }
          // A plain bitmap can be scaled and decoded in the background. Asset-catalog images with appearance
          // variants, vector images, symbols and template images stay as they are, so the view resolves them.
          guard target != nil || prepare, named.isPlainBitmap else {
            return try HybridImage(nsImage: named)
          }
          return try await Self.prepared(named, downsamplingTo: target)
        }
      } catch {
        if self?.cacheToken === token {
          self?.sourceTask = nil
          self?.cached = nil
        }
        throw error
      }
    }
    if allowCaching { cached = (target, displayScale, result) }
    return result
  }

  @concurrent
  private static func decodedResource(
    named name: String,
    displayScale: CGFloat,
    target: ImageDecodeTarget?,
    prepare: Bool
  ) async throws -> NSImage {
    guard let asset = BundledImage.dataAsset(named: name, displayScale: displayScale) else {
      throw RuntimeError("Failed to load image resource \(name).")
    }
    return try await ImageDecodeTarget.decode(asset.data, target: target, prepare: prepare, scale: asset.scale)
  }

  /// Redraws a plain bitmap in the background, keeping its accessibility description.
  @MainActor
  private static func prepared(_ image: NSImage, downsamplingTo target: ImageDecodeTarget?) async throws -> HybridImage {
    let snapshot = try ImageSnapshot(image)
    let prepared = try await redraw(snapshot, downsamplingTo: target)
    prepared.accessibilityDescription = image.accessibilityDescription
    return try HybridImage(nsImage: prepared)
  }

  @concurrent
  private static func redraw(_ snapshot: ImageSnapshot, downsamplingTo target: ImageDecodeTarget?) async throws -> NSImage {
    return try snapshot.preparedForDisplay(downsamplingTo: target)
  }

  func requestImage(forView view: any HybridImageViewSpec) throws {
    let imageView = view.view
    let request = ImageRequestToken()
    requests.setObject(request, forKey: imageView)

    let scale = imageView.window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2
    var target: ImageDecodeTarget?
    if view.decodeSize != .original && view.resizeMode != .center {
      guard imageView.bounds.width > 0, imageView.bounds.height > 0 else { return }
      let width = ceil(imageView.bounds.width * scale)
      let height = ceil(imageView.bounds.height * scale)
      target = ImageDecodeTarget(width: width, height: height, contain: view.resizeMode == .contain)
    }

    Task { @MainActor [weak self, weak imageView] in
      let isCurrent = { imageView.map { self?.requests.object(forKey: $0) === request } == true }
      do {
        guard isCurrent(), let promise = self?.image(for: target, displayScale: scale) else { return }
        let loaded = try await promise.await()
        guard isCurrent() else { return }
        imageView?.image = loaded.nsImage
      } catch {
        guard isCurrent() else { return }
        UIErrorHandler.report(error)
      }
    }
  }

  func dropImage(forView view: any HybridImageViewSpec) throws {
    let imageView = view.view
    requests.removeObject(forKey: imageView)
    imageView.image = nil
  }
}
