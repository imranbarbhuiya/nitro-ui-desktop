import AppKit
import CoreGraphics
import Foundation

// Procedural CoreGraphics icon generator for "NitroUI Desktop Lab".
// Original geometric frosted-lens / lab-grid artwork; no third-party art or brand logos.

guard CommandLine.arguments.count >= 2 else {
  fputs("Usage: generate-icon.swift <output-iconset-dir>\n", stderr)
  exit(1)
}

let outputDir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: outputDir, withIntermediateDirectories: true)

func renderIcon(pixelSize: Int) -> Data {
  let s = CGFloat(pixelSize)
  let colorSpace = CGColorSpaceCreateDeviceRGB()
  let bitmapInfo = CGImageAlphaInfo.premultipliedLast.rawValue
  guard let ctx = CGContext(
    data: nil,
    width: pixelSize,
    height: pixelSize,
    bitsPerComponent: 8,
    bytesPerRow: pixelSize * 4,
    space: colorSpace,
    bitmapInfo: bitmapInfo
  ) else {
    fatalError("Failed to create CGContext")
  }

  ctx.setAllowsAntialiasing(true)
  ctx.setShouldAntialias(true)
  ctx.interpolationQuality = .high

  // Standard macOS icon inset & continuous-style squircle rounding.
  let inset = s * 0.088
  let rect = CGRect(x: inset, y: inset, width: s - inset * 2, height: s - inset * 2)
  let radius = rect.width * 0.225
  let squircle = CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)

  // Soft outer drop shadow.
  ctx.saveGState()
  ctx.setShadow(offset: CGSize(width: 0, height: -s * 0.025), blur: s * 0.055, color: CGColor(red: 0.02, green: 0.04, blue: 0.12, alpha: 0.42))
  ctx.setFillColor(CGColor(red: 0.08, green: 0.12, blue: 0.26, alpha: 1.0))
  ctx.addPath(squircle)
  ctx.fillPath()
  ctx.restoreGState()

  // Clip inside squircle for layered interior artwork.
  ctx.saveGState()
  ctx.addPath(squircle)
  ctx.clip()

  // Deep slate-indigo to ocean-teal diagonal gradient backdrop.
  let bgColors = [
    CGColor(red: 0.07, green: 0.10, blue: 0.23, alpha: 1.0),
    CGColor(red: 0.10, green: 0.23, blue: 0.46, alpha: 1.0),
    CGColor(red: 0.06, green: 0.45, blue: 0.56, alpha: 1.0),
  ] as CFArray
  if let bgGradient = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 0.55, 1.0]) {
    ctx.drawLinearGradient(
      bgGradient,
      start: CGPoint(x: rect.minX, y: rect.maxY),
      end: CGPoint(x: rect.maxX, y: rect.minY),
      options: []
    )
  }

  // Subtle ambient radial glow behind the lenses.
  let glowColors = [
    CGColor(red: 0.35, green: 0.85, blue: 0.98, alpha: 0.48),
    CGColor(red: 0.45, green: 0.42, blue: 0.96, alpha: 0.22),
    CGColor(red: 0.10, green: 0.20, blue: 0.45, alpha: 0.0),
  ] as CFArray
  if let glow = CGGradient(colorsSpace: colorSpace, colors: glowColors, locations: [0.0, 0.45, 1.0]) {
    let center = CGPoint(x: rect.midX, y: rect.midY + rect.height * 0.03)
    ctx.drawRadialGradient(
      glow,
      startCenter: center,
      startRadius: 0,
      endCenter: center,
      endRadius: rect.width * 0.54,
      options: []
    )
  }

  // Precision lab grid lines in the background.
  ctx.saveGState()
  ctx.setStrokeColor(CGColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.09))
  ctx.setLineWidth(max(0.75, s * 0.004))
  let step = rect.width / 6.0
  for i in 1 ..< 6 {
    let offset = CGFloat(i) * step
    ctx.move(to: CGPoint(x: rect.minX + offset, y: rect.minY))
    ctx.addLine(to: CGPoint(x: rect.minX + offset, y: rect.maxY))
    ctx.move(to: CGPoint(x: rect.minX, y: rect.minY + offset))
    ctx.addLine(to: CGPoint(x: rect.maxX, y: rect.minY + offset))
  }
  ctx.strokePath()
  ctx.restoreGState()

  // Two overlapping frosted optical discs evoking desktop materials & Liquid Glass merging.
  func drawGlassDisc(center: CGPoint, discRadius: CGFloat, tint: (CGFloat, CGFloat, CGFloat)) {
    let discRect = CGRect(
      x: center.x - discRadius,
      y: center.y - discRadius,
      width: discRadius * 2,
      height: discRadius * 2
    )
    let discPath = CGPath(ellipseIn: discRect, transform: nil)

    ctx.saveGState()
    ctx.addPath(discPath)
    ctx.clip()

    let fillColors = [
      CGColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.52),
      CGColor(red: tint.0, green: tint.1, blue: tint.2, alpha: 0.34),
      CGColor(red: tint.0 * 0.6, green: tint.1 * 0.7, blue: tint.2, alpha: 0.18),
    ] as CFArray
    if let fillGrad = CGGradient(colorsSpace: colorSpace, colors: fillColors, locations: [0.0, 0.52, 1.0]) {
      ctx.drawLinearGradient(
        fillGrad,
        start: CGPoint(x: discRect.minX, y: discRect.maxY),
        end: CGPoint(x: discRect.maxX, y: discRect.minY),
        options: []
      )
    }

    // Specular highlight arc at top-left.
    let specCenter = CGPoint(x: center.x - discRadius * 0.28, y: center.y + discRadius * 0.32)
    let specColors = [
      CGColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.65),
      CGColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.0),
    ] as CFArray
    if let specGrad = CGGradient(colorsSpace: colorSpace, colors: specColors, locations: [0.0, 1.0]) {
      ctx.drawRadialGradient(
        specGrad,
        startCenter: specCenter,
        startRadius: 0,
        endCenter: specCenter,
        endRadius: discRadius * 0.75,
        options: []
      )
    }
    ctx.restoreGState()

    // Crisp specular rim.
    ctx.saveGState()
    ctx.addPath(discPath)
    ctx.setStrokeColor(CGColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.62))
    ctx.setLineWidth(max(1.0, s * 0.012))
    ctx.strokePath()
    ctx.restoreGState()
  }

  let discR = rect.width * 0.255
  drawGlassDisc(
    center: CGPoint(x: rect.midX - rect.width * 0.135, y: rect.midY + rect.height * 0.065),
    discRadius: discR,
    tint: (0.45, 0.85, 1.0)
  )
  drawGlassDisc(
    center: CGPoint(x: rect.midX + rect.width * 0.145, y: rect.midY - rect.height * 0.065),
    discRadius: discR,
    tint: (0.72, 0.58, 1.0)
  )

  // Minimalist rounded window-chrome bar accent at top of squircle.
  let barW = rect.width * 0.42
  let barH = rect.height * 0.052
  let barRect = CGRect(
    x: rect.midX - barW / 2,
    y: rect.maxY - rect.height * 0.145,
    width: barW,
    height: barH
  )
  let barPath = CGPath(roundedRect: barRect, cornerWidth: barH / 2, cornerHeight: barH / 2, transform: nil)
  ctx.setFillColor(CGColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.24))
  ctx.addPath(barPath)
  ctx.fillPath()

  // Subtle inner squircle bevel border.
  ctx.addPath(squircle)
  ctx.setStrokeColor(CGColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.24))
  ctx.setLineWidth(max(1.0, s * 0.014))
  ctx.strokePath()

  ctx.restoreGState()

  guard let cgImage = ctx.makeImage() else {
    fatalError("Failed to create CGImage")
  }
  let rep = NSBitmapImageRep(cgImage: cgImage)
  guard let png = rep.representation(using: .png, properties: [:]) else {
    fatalError("Failed to encode PNG")
  }
  return png
}

let sizes: [(String, Int)] = [
  ("icon_16x16.png", 16),
  ("icon_16x16@2x.png", 32),
  ("icon_32x32.png", 32),
  ("icon_32x32@2x.png", 64),
  ("icon_128x128.png", 128),
  ("icon_128x128@2x.png", 256),
  ("icon_256x256.png", 256),
  ("icon_256x256@2x.png", 512),
  ("icon_512x512.png", 512),
  ("icon_512x512@2x.png", 1024),
]

for (filename, px) in sizes {
  let data = renderIcon(pixelSize: px)
  try data.write(to: outputDir.appendingPathComponent(filename))
}
