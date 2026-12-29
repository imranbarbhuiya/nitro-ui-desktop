import AppKit
import Foundation
@_spi(Testing) import NitroUIRenderer
import QuartzCore

/// Core renderer views, text, gestures, animation, shadows and the animation frame scheduler.
/// Fixtures live in `src/checks/viewFixesFixture.tsx`.
extension SelfTestRunner {
  func runViewFixesChecks(window: NSWindow, contentView: NSView) async {
    await runShadowVariantResizeChecks(window: window, contentView: contentView)

    guard evalJS("globalThis.__nitroMountViewFixes(true); 'ok'") == "ok" else {
      record("viewFixes.mount", passed: false, detail: "Could not mount the view fix fixtures")
      return
    }
    await sleepMs(400)
    contentView.layoutSubtreeIfNeeded()
    window.displayIfNeeded()

    await runTapInsidePanChecks(window: window, contentView: contentView)
    await runMaskTextChecks(window: window, contentView: contentView)
    await runMaskGeometryChecks(contentView: contentView)
    await runMaskedContentOrderCheck(contentView: contentView)
    await runGestureCountChecks()
    await runPressLocationCheck(contentView: contentView)
    runTabFromNativeViewCheck(window: window, contentView: contentView)
    await runAnimatedFrameChecks(contentView: contentView)
    await runAnimatedCornerRadiusCheck(contentView: contentView)
    await runMoveDuringOtherAnimationCheck(contentView: contentView)
    await runCornerRadiusStoppedPastFitChecks(contentView: contentView)
    await runRejectedAnimatedShadowsCheck(contentView: contentView)
    await runPresentedControllerTeardownCheck(contentView: contentView)
    await runDroppedAnimatorChecks(contentView: contentView)
    await runAnimationFrameOverrunCheck()
    await runAnimationFramesPauseWhileHiddenCheck(window: window)

    _ = evalJS("globalThis.__nitroMountViewFixes(false); 'ok'")
    await sleepMs(300)
  }

  // MARK: - Box shadows

  /// Mounts 100 cards per shadow variant and resizes the window 30 times. Every variant must draw
  /// with `shadowPath` on the GPU instead of a CPU bitmap rebuilt on each geometry change.
  private func runShadowVariantResizeChecks(window: NSWindow, contentView: NSView) async {
    let originalFrame = window.frame
    for variant in ["outset", "inset", "translucent"] {
      guard evalJS("globalThis.__nitroMountShadowBench(100, '\(variant)'); 'ok'") == "ok" else {
        record("viewFixes.shadowResize.\(variant)", passed: false, detail: "Could not mount the shadow bench")
        continue
      }
      await sleepMs(300)
      window.setContentSize(NSSize(width: 620, height: 480))
      contentView.layoutSubtreeIfNeeded()
      window.displayIfNeeded()

      let shadowLayers = collectLayers(contentView.layer).filter { $0.zPosition == -1 }
      let gpuLayers = shadowLayers.filter { $0.shadowPath != nil && $0.contents == nil }.count
      let rasterLayers = shadowLayers.filter { $0.contents != nil }.count

      let steps = 30
      let start = CACurrentMediaTime()
      for i in 0 ..< steps {
        window.setContentSize(NSSize(width: CGFloat(620 + i * 10), height: CGFloat(480 + i * 5)))
        contentView.layoutSubtreeIfNeeded()
        window.displayIfNeeded()
      }
      let avgMs = (CACurrentMediaTime() - start) * 1000 / Double(steps)
      record(
        "viewFixes.shadowResize.\(variant)",
        passed: gpuLayers >= 100 && rasterLayers == 0,
        detail: String(format: "avgMs=%.2f gpuLayers=%d rasterLayers=%d", avgMs, gpuLayers, rasterLayers)
      )
    }
    _ = evalJS("globalThis.__nitroMountShadowBench(0); 'ok'")
    window.setFrame(originalFrame, display: true)
    await sleepMs(300)
  }

  // MARK: - Gestures

  /// The JS `gestureRecognizerShouldBegin` callback runs once per click, and a click that wobbles a
  /// few points still reaches a tappable child of a pannable view.
  private func runTapInsidePanChecks(window: NSWindow, contentView: NSView) async {
    guard let tapLabel = findTextView(in: contentView, prefix: "VF Tap:"), let button = tapLabel.superview else {
      record("viewFixes.tapInsidePan", passed: false, detail: "Missing tap fixture")
      return
    }
    let center = button.convert(NSPoint(x: button.bounds.midX, y: button.bounds.midY), to: nil)
    sendDrag(in: window, from: center, through: [])
    await sleepMs(120)
    let clickText = findText(in: contentView, prefix: "VF Tap:") ?? "<missing>"
    let panAskedOnClick = findText(in: contentView, prefix: "VF PanSB:") ?? "<missing>"
    record("viewFixes.shouldBeginOncePerClick", passed: clickText == "VF Tap: 1 SB: 1", detail: clickText)
    record(
      "viewFixes.panShouldBeginNotAskedOnClick",
      passed: panAskedOnClick == "VF PanSB: 0",
      detail: panAskedOnClick
    )

    sendDrag(in: window, from: center, through: [NSPoint(x: center.x + 2, y: center.y), NSPoint(x: center.x + 4, y: center.y + 1)])
    await sleepMs(120)
    let tapText = findText(in: contentView, prefix: "VF Tap:") ?? "<missing>"
    let panText = findText(in: contentView, prefix: "VF Pan:") ?? "<missing>"
    record(
      "viewFixes.tapInsidePan.wobbleStillTaps",
      passed: tapText.hasPrefix("VF Tap: 2 ") && panText == "VF Pan: idle",
      detail: "\(tapText), \(panText)"
    )

    // A tap that declines in `gestureRecognizerShouldBegin` leaves the click to its ancestor.
    if let declineLabel = findTextView(in: contentView, prefix: "VF Decline:") {
      let point = declineLabel.convert(NSPoint(x: declineLabel.bounds.midX, y: declineLabel.bounds.midY), to: nil)
      sendDrag(in: window, from: point, through: [])
      await sleepMs(120)
    }
    let declined = findText(in: contentView, prefix: "VF Decline:") ?? "<missing>"
    record(
      "viewFixes.declinedTapGoesToAncestor",
      passed: declined == "VF Decline: outer=1 inner=0",
      detail: declined
    )

    // A real drag on the pannable area still begins the pan.
    guard let panLabel = findTextView(in: contentView, prefix: "VF Pan:") else { return }
    let start = panLabel.convert(NSPoint(x: panLabel.bounds.midX, y: panLabel.bounds.midY), to: nil)
    let path = (1 ... 6).map { NSPoint(x: start.x + CGFloat($0 * 6), y: start.y) }
    sendDrag(in: window, from: start, through: path)
    await sleepMs(120)
    let dragged = findText(in: contentView, prefix: "VF Pan:") ?? "<missing>"
    record("viewFixes.panBeginsPastThreshold", passed: dragged == "VF Pan: ended", detail: dragged)
    // The pan asks once, as it crosses its threshold, with the translation so far.
    let asked = findText(in: contentView, prefix: "VF PanSB:") ?? "<missing>"
    let askedDx = asked.components(separatedBy: "dx=").last.flatMap { Int($0) } ?? 0
    record(
      "viewFixes.panShouldBeginSeesTranslation",
      passed: asked.hasPrefix("VF PanSB: 1 ") && askedDx >= 10,
      detail: asked
    )
  }

  /// Gesture count and length setters reject NaN with an error instead of trapping, and keep the
  /// last value.
  private func runGestureCountChecks() async {
    var reported: [String] = []
    let previousObserver = UIErrorHandler.observer
    UIErrorHandler.observer = { error in
      reported.append(String(describing: error))
      previousObserver?(error)
    }
    let result = evalJS("globalThis.__nitroViewFixes.setNaNCounts()") ?? "<nil>"
    UIErrorHandler.observer = previousObserver
    let nanErrors = reported.filter { $0.contains("NaN") }.count
    record(
      "viewFixes.gestureCountsRejectNaN",
      passed: result == "taps=2 press=0.5 move=10" && nanErrors == 6,
      detail: "result=\(result) nanErrors=\(nanErrors)"
    )
  }

  private func sendDrag(in window: NSWindow, from start: NSPoint, through points: [NSPoint]) {
    let base = ProcessInfo.processInfo.systemUptime
    func event(_ type: NSEvent.EventType, _ point: NSPoint, _ step: Int) -> NSEvent? {
      NSEvent.mouseEvent(
        with: type,
        location: point,
        modifierFlags: [],
        timestamp: base + 0.015 * Double(step),
        windowNumber: window.windowNumber,
        context: nil,
        eventNumber: 0,
        clickCount: 1,
        pressure: type == .leftMouseUp ? 0 : 1
      )
    }
    if let down = event(.leftMouseDown, start, 0) { window.sendEvent(down) }
    for (index, point) in points.enumerated() {
      if let drag = event(.leftMouseDragged, point, index + 1) { window.sendEvent(drag) }
    }
    if let up = event(.leftMouseUp, points.last ?? start, points.count + 1) { window.sendEvent(up) }
  }

  // MARK: - MaskedView

  /// Changing the text of a label inside a mask element redraws the mask, even when the label
  /// keeps its size and no layout pass runs.
  private func runMaskTextChecks(window: NSWindow, contentView: NSView) async {
    guard let masked = allSubviews(in: contentView).first(where: { String(describing: type(of: $0)) == "NitroMaskedView" }) else {
      record("viewFixes.maskTextUpdates", passed: false, detail: "Missing MaskedView fixture")
      return
    }
    func maskBitmaps() -> [ObjectIdentifier] {
      collectLayers(masked.layer?.mask).compactMap { layer in
        layer.contents.map { ObjectIdentifier($0 as AnyObject) }
      }
    }
    let before = maskBitmaps()
    _ = evalJS("globalThis.__nitroViewFixes.setMaskText('MASK 2'); 'ok'")
    // No forced layout: the window's own update cycle must rebuild the mask.
    await sleepMs(250)
    let after = maskBitmaps()
    record(
      "viewFixes.maskTextUpdates",
      passed: !before.isEmpty && !after.isEmpty && Set(before).isDisjoint(with: after),
      detail: "bitmapsBefore=\(before.count) bitmapsAfter=\(after.count) reused=\(Set(before).intersection(after).count)"
    )
  }

  /// Runs `script` with the renderer's native classes and `stage`, the fixture's empty view, in scope, and returns the
  /// views it added to the stage. What it puts in `keep` stays alive until the next call.
  private func buildOnStage(_ script: String, in contentView: NSView) async -> [NSView] {
    guard let stage = findTextView(in: contentView, prefix: "VF Stage")?.superview else { return [] }
    let before = stage.subviews
    let result = evalJS("""
    (function() {
      const native = (name) => NitroModulesProxy.getHybridClass('renderer.' + name);
      const Application = native('Application');
      const stage = globalThis.__nitroViewFixes.stage;
      const keep = globalThis.__vfKeep = {};
      const box = (x, y, width, height, color) => {
        const view = Application.createView();
        view.setFrame({ x, y, width, height });
        if (color !== undefined) view.setBackgroundColor(color);
        return view;
      };
      \(script)
      return 'ok';
    })();
    """)
    guard result == "ok" else { return [] }
    await sleepMs(100)
    contentView.layoutSubtreeIfNeeded()
    return stage.subviews.filter { !before.contains($0) }
  }

  private func clearStage(_ views: [NSView]) {
    for view in views {
      view.removeFromSuperview()
    }
    _ = evalJS("globalThis.__vfKeep = undefined; 'ok'")
  }

  /// Scaled, turned and moved views inside a mask element keep their size and transform in the mask.
  private func runMaskGeometryChecks(contentView: NSView) async {
    let views = await buildOnStage("""
      const masked = new (native('MaskedView'))();
      masked.setFrame({ x: 0, y: 0, width: 200, height: 200 });
      const mask = box(0, 0, 200, 200);
      const scaled = box(50, 50, 100, 100, 0x000000ff);
      scaled.setScale(0.5, 0.5, 1);
      const turned = box(10, 10, 40, 20, 0x000000ff);
      turned.setRotation(90);
      const moved = box(150, 150, 20, 20, 0x000000ff);
      moved.setTranslation(10, -20, 0);
      for (const shape of [scaled, turned, moved]) mask.appendChild(shape);
      masked.appendChild(mask);
      masked.appendChild(box(0, 0, 200, 200, 0xff0000ff));
      stage.appendChild(masked);
      Object.assign(keep, { masked, mask, scaled, turned, moved });
      """, in: contentView)
    defer { clearStage(views) }
    let shapes = views.first?.layer?.mask?.sublayers ?? []
    func rounded(_ rect: CGRect) -> [Int] {
      [rect.minX, rect.minY, rect.width, rect.height].map { Int($0.rounded()) }
    }
    let shown = shapes.map { rounded($0.frame) }
    let sizes = shapes.map { rounded($0.bounds) }
    record(
      "viewFixes.maskKeepsTransforms",
      passed: shown == [[75, 75, 50, 50], [20, 0, 20, 40], [160, 130, 20, 20]]
        && sizes == [[0, 0, 100, 100], [0, 0, 40, 20], [0, 0, 20, 20]],
      detail: "shown=\(shown) bounds=\(sizes)"
    )
  }

  /// Content children of a MaskedView are drawn in their React order after inserts and moves.
  private func runMaskedContentOrderCheck(contentView: NSView) async {
    let views = await buildOnStage("""
      const masked = new (native('MaskedView'))();
      masked.setFrame({ x: 0, y: 0, width: 100, height: 100 });
      // The widths tell the children apart.
      const [a, b, c] = [10, 20, 30].map((width) => box(0, 0, width, 10, 0xff0000ff));
      const mask = box(0, 0, 100, 100, 0x000000ff);
      masked.appendChild(mask);
      masked.appendChild(a);
      masked.appendChild(b);
      stage.appendChild(masked);
      Object.assign(keep, { masked, mask, a, b, c });
      """, in: contentView)
    defer { clearStage(views) }
    func order(after script: String) -> [Int] {
      _ = evalJS("(function() { const { masked, mask, a, b, c } = globalThis.__vfKeep; \(script); return 'ok'; })()")
      return (views.first?.subviews ?? []).map { Int($0.frame.width) }
    }
    let orders = [
      order(after: "masked.insertBefore(c, b)"),
      order(after: "masked.insertBefore(b, a)"),
      order(after: "masked.appendChild(b)"),
    ]
    record(
      "viewFixes.maskedContentOrder",
      passed: orders == [[10, 30, 20], [20, 10, 30], [10, 30, 20]],
      detail: "insertC=\(orders[0]) moveBFirst=\(orders[1]) moveBLast=\(orders[2])"
    )
  }

  // MARK: - Keyboard and accessibility presses

  /// `gestureRecognizerShouldBegin` of an accessibility or keyboard press sees the point `onTap` reports.
  private func runPressLocationCheck(contentView: NSView) async {
    let views = await buildOnStage("""
      const button = box(0, 0, 60, 40);
      const tap = new (native('TapGestureRecognizer'))();
      const at = (recognizer, view) => {
        const point = recognizer.location(view);
        return `${Math.round(point.x)},${Math.round(point.y)}`;
      };
      keep.points = [];
      tap.gestureRecognizerShouldBegin = (recognizer, view) => {
        keep.points.push(at(recognizer, view));
        return true;
      };
      tap.onTap = (recognizer, view) => { keep.points.push(at(recognizer, view)); };
      button.setGestureRecognizers([tap]);
      stage.appendChild(button);
      Object.assign(keep, { button, tap });
      """, in: contentView)
    defer { clearStage(views) }
    let pressed = views.first?.accessibilityPerformPress() ?? false
    let points = evalJS("globalThis.__vfKeep.points.join(' ')") ?? "<nil>"
    record("viewFixes.pressLocation", passed: pressed && points == "30,20 30,20", detail: "pressed=\(pressed) points=\(points)")
  }

  /// Tab in a native view that passes its keys to `interpretKeyEvents` goes up the responder chain without an exception.
  private func runTabFromNativeViewCheck(window: NSWindow, contentView: NSView) {
    let name = "viewFixes.tabFromNativeView"
    guard let stage = findTextView(in: contentView, prefix: "VF Stage")?.superview else {
      record(name, passed: false, detail: "Missing stage")
      return
    }
    let keyView = KeyInterpretingView(frame: NSRect(x: 0, y: 0, width: 20, height: 20))
    stage.addSubview(keyView)
    let focused = window.makeFirstResponder(keyView)
    sendKeyDown(in: window, characters: "\t", keyCode: 48)
    sendKeyDown(in: window, characters: "\u{19}", keyCode: 48, modifiers: .shift)
    record(name, passed: focused && keyView.keyDowns == 2, detail: "focused=\(focused) keyDowns=\(keyView.keyDowns)")
    _ = window.makeFirstResponder(nil)
    keyView.removeFromSuperview()
  }

  // MARK: - Animations of a view's own layers

  /// The last part of the animator's key, which is the animated property, of each animation on `layer`.
  private func animatedProperties(of layer: CALayer?) -> Set<String> {
    Set((layer?.animationKeys() ?? []).filter { $0.hasPrefix("nitro.anim.") }.compactMap { $0.split(separator: ".").last.map(String.init) })
  }

  /// A gradient, the fill and shadow of a view with shadows, and an image's picture resize together with their view
  /// inside `View.animate`, and stop at its size when the animation stops in place.
  private func runAnimatedFrameChecks(contentView: NSView) async {
    let views = await buildOnStage("""
      const gradient = box(0, 20, 40, 20);
      gradient.setBackgroundGradient({ colors: [0xff0000ff, 0x0000ffff] });
      const card = box(100, 20, 40, 20, 0xffffffff);
      card.setBoxShadows([{ offsetX: 0, offsetY: 4, blurRadius: 8, spreadDistance: 0, color: 0x00000088, inset: false }]);
      const glassy = box(200, 20, 40, 20, 0xffffff88);
      glassy.setBoxShadows([{ offsetX: 0, offsetY: 4, blurRadius: 8, spreadDistance: 0, color: 0x00000088, inset: false }]);
      const picture = new (native('ImageView'))();
      picture.setFrame({ x: 300, y: 20, width: 40, height: 20 });
      picture.image = native('ImageFactory').createBlankImage(8, 8, true, undefined);
      picture.afterUpdate();
      const all = [gradient, card, glassy, picture];
      for (const view of all) stage.appendChild(view);
      Object.assign(keep, { all });
      """, in: contentView)
    defer { clearStage(views) }
    guard views.count == 4 else {
      record("viewFixes.animatedFrame", passed: false, detail: "views=\(views.count)")
      return
    }
    _ = evalJS("""
    (function() {
      const keep = globalThis.__vfKeep;
      keep.animator = keep.all[0].animate(30, 0, () => {
        for (const view of keep.all) view.setFrame({ ...view.getFrame(), width: 80, height: 60 });
      });
      keep.animator.startAnimation();
      return 'ok';
    })();
    """)
    let parts: [(name: String, view: NSView, layer: CALayer?)] = [
      ("gradient", views[0], collectLayers(views[0].layer).first { $0 is CAGradientLayer }),
      ("fill", views[1], views[1].subviews.first?.layer),
      ("translucentFill", views[2], views[2].subviews.first?.layer),
      ("picture", views[3], collectLayers(views[3].layer).first { $0.contents != nil }),
    ]
    CATransaction.flush()
    await sleepMs(150)
    var problems: [String] = []
    for part in parts {
      if !animatedProperties(of: part.layer).contains("bounds") {
        problems.append("\(part.name) not animated")
      }
      if let shown = part.layer?.presentation()?.bounds.width, let viewWidth = part.view.layer?.presentation()?.bounds.width,
         abs(shown - viewWidth) > 2 {
        problems.append("\(part.name) shows \(shown) in \(viewWidth)")
      }
    }
    let shadows = views[1 ... 2].compactMap { collectLayers($0.layer).first { $0.shadowPath != nil } }
    if shadows.count != 2 || !shadows.allSatisfy({ animatedProperties(of: $0).contains("shadowPath") }) {
      problems.append("shadow not animated")
    }
    if shadows.last?.mask == nil || !animatedProperties(of: shadows.last?.mask).contains("path") {
      problems.append("shadow mask not animated")
    }
    _ = evalJS("globalThis.__vfKeep.animator.stopAnimation(true); 'ok'")
    for part in parts {
      let size = part.view.bounds.size
      if part.layer?.bounds.size != size || size.width > 60 || !animatedProperties(of: part.layer).isEmpty {
        problems.append("\(part.name) stopped at \(part.layer?.bounds.size ?? .zero) in \(size)")
      }
    }
    record("viewFixes.animatedFrame", passed: problems.isEmpty, detail: problems.isEmpty ? "ok" : "\(problems)")
  }

  /// The gradient of a container and the picture of an image animate their corners with the view.
  private func runAnimatedCornerRadiusCheck(contentView: NSView) async {
    let views = await buildOnStage("""
      const gradient = box(0, 20, 80, 80);
      gradient.setBackgroundGradient({ colors: [0xff0000ff, 0x0000ffff] });
      const picture = new (native('ImageView'))();
      picture.setFrame({ x: 100, y: 20, width: 80, height: 80 });
      picture.image = native('ImageFactory').createBlankImage(8, 8, true, undefined);
      picture.afterUpdate();
      const all = [gradient, picture];
      for (const view of all) {
        view.cornerRadius = 6;
        stage.appendChild(view);
      }
      Object.assign(keep, { all });
      """, in: contentView)
    defer { clearStage(views) }
    guard views.count == 2 else {
      record("viewFixes.animatedCornerRadius", passed: false, detail: "views=\(views.count)")
      return
    }
    _ = evalJS("""
    (function() {
      const keep = globalThis.__vfKeep;
      keep.animator = keep.all[0].animate(30, 0, () => {
        for (const view of keep.all) view.cornerRadius = 24;
      });
      keep.animator.startAnimation();
      return 'ok';
    })();
    """)
    let layers = [
      collectLayers(views[0].layer).first { $0 is CAGradientLayer },
      collectLayers(views[1].layer).first { $0.contents != nil },
    ]
    let animated = layers.map { animatedProperties(of: $0).contains("cornerRadius") }
    let ends = layers.map { $0?.cornerRadius ?? -1 }
    let radii = evalJS("globalThis.__vfKeep.all.map((view) => view.cornerRadius).join(' ')") ?? "<nil>"
    _ = evalJS("globalThis.__vfKeep.animator.stopAnimation(false); 'ok'")
    record(
      "viewFixes.animatedCornerRadius",
      passed: animated == [true, true] && ends == [24, 24] && radii == "24 24",
      detail: "gradient,picture animated=\(animated) ends=\(ends) radii=\(radii)"
    )
  }

  /// An animator that only moves a view leaves the corner radius and shadow animation of another one running, and takes
  /// a gradient along when it takes over the size.
  private func runMoveDuringOtherAnimationCheck(contentView: NSView) async {
    let views = await buildOnStage("""
      const shadow = { offsetX: 0, offsetY: 4, blurRadius: 8, spreadDistance: 0, color: 0x00000088, inset: false };
      const card = box(0, 20, 80, 80);
      card.setBackgroundGradient({ colors: [0xff0000ff, 0x0000ffff] });
      card.setBoxShadows([shadow]);
      const resized = box(150, 20, 40, 40);
      resized.setBackgroundGradient({ colors: [0xff0000ff, 0x0000ffff] });
      for (const view of [card, resized]) stage.appendChild(view);
      keep.animators = [];
      keep.run = (change) => {
        const animator = card.animate(30, 0, change);
        keep.animators.push(animator);
        animator.startAnimation();
      };
      keep.changeShape = () => keep.run(() => {
        card.cornerRadius = 24;
        resized.setFrame({ x: 150, y: 20, width: 80, height: 80 });
      });
      keep.move = () => keep.run(() => {
        card.setFrame({ x: 30, y: 60, width: 80, height: 80 });
        resized.setFrame({ x: 180, y: 60, width: 80, height: 80 });
      });
      Object.assign(keep, { card, resized });
      """, in: contentView)
    defer { clearStage(views) }
    let name = "viewFixes.moveKeepsOtherAnimations"
    guard views.count == 2 else {
      record(name, passed: false, detail: "views=\(views.count)")
      return
    }
    // The key of the animation on a property, which names its animator.
    func key(_ layer: CALayer?, _ property: String) -> String {
      let keys = (layer?.animationKeys() ?? []).filter { $0.hasPrefix("nitro.anim.") && $0.hasSuffix("." + property) }
      return keys.joined(separator: "+")
    }
    let cardLayers = collectLayers(views[0].layer)
    let cardGradient = cardLayers.first { $0 is CAGradientLayer }
    let resizedGradient = collectLayers(views[1].layer).first { $0 is CAGradientLayer }
    func shapeKeys() -> [String] {
      [
        key(views[0].subviews.first?.layer, "cornerRadius"), key(cardGradient, "cornerRadius"),
        key(cardLayers.first { $0.shadowPath != nil }, "shadowPath"),
      ]
    }
    func animator(_ key: String) -> String { key.split(separator: ".").dropLast().joined(separator: ".") }

    _ = evalJS("globalThis.__vfKeep.changeShape(); 'ok'")
    CATransaction.flush()
    await sleepMs(100)
    let before = shapeKeys()
    let resizeBefore = key(resizedGradient, "bounds")
    _ = evalJS("globalThis.__vfKeep.move(); 'ok'")
    let after = shapeKeys()
    let mover = animator(key(views[0].layer, "position"))
    let resizeAfter = [key(views[1].layer, "bounds"), key(resizedGradient, "bounds")]
    _ = evalJS("for (const animator of globalThis.__vfKeep.animators) animator.stopAnimation(false); 'ok'")
    record(
      name,
      passed: !before.contains("") && after == before && !mover.isEmpty && mover != animator(before[0])
        && !resizeBefore.isEmpty && resizeAfter.map(animator) == [mover, mover],
      detail: "shape=\(before)->\(after) mover=\(mover) resize=\(resizeBefore)->\(resizeAfter)"
    )
  }

  /// A corner radius animation stopped past half the view's size stays there, whether its spring overshoots or another
  /// animator shrinks the view. After the spring, the shadow takes the shape of the view instead of keeping the path
  /// Core Animation drew beyond its end.
  private func runCornerRadiusStoppedPastFitChecks(contentView: NSView) async {
    let name = "viewFixes.cornerRadiusStoppedInOvershoot"
    let views = await buildOnStage("""
      const shadow = { offsetX: 0, offsetY: 4, blurRadius: 8, spreadDistance: 0, color: 0x00000088, inset: false };
      const [card, round] = [box(0, 20, 80, 80, 0xffffffff), box(100, 20, 80, 80, 0xffffffff)];
      card.cornerRadius = 10;
      round.cornerRadius = 40;
      for (const view of [card, round]) {
        view.setBoxShadows([shadow]);
        stage.appendChild(view);
      }
      Object.assign(keep, { card, round });
      """, in: contentView)
    defer { clearStage(views) }
    let fill = views.first?.subviews.first?.layer
    let shadowLayers = views.compactMap { collectLayers($0.layer).first { $0.shadowPath != nil } }
    guard let fill, shadowLayers.count == 2 else {
      record(name, passed: false, detail: "views=\(views.count) shadows=\(shadowLayers.count)")
      return
    }
    _ = evalJS("""
    (function() {
      const keep = globalThis.__vfKeep;
      keep.animator = keep.card.animateSpring(10, 0.2, () => { keep.card.cornerRadius = 40; });
      keep.animator.startAnimation();
      return 'ok';
    })();
    """)
    var shown: CGFloat = 0
    for _ in 0 ..< 150 where shown < 48 {
      await sleepMs(20)
      shown = fill.presentation()?.cornerRadius ?? 0
    }
    _ = evalJS("globalThis.__vfKeep.animator.stopAnimation(true); 'ok'")
    let stopped = fill.cornerRadius
    let shadowFits = shadowLayers[0].shadowPath == shadowLayers[1].shadowPath
    record(
      name,
      passed: shown >= 48 && abs(stopped - shown) < 4 && shadowFits,
      detail: "shown=\(shown) stopped=\(stopped) shadowFits=\(shadowFits)"
    )

    _ = evalJS("""
    (function() {
      const keep = globalThis.__vfKeep;
      const { round } = keep;
      keep.shape = round.animate(30, 0, () => { round.cornerRadius = 20; });
      keep.shape.startAnimation();
      keep.resize = round.animate(30, 0, () => { round.setFrame({ x: 100, y: 20, width: 40, height: 40 }); });
      keep.resize.startAnimation();
      return 'ok';
    })();
    """)
    await sleepMs(100)
    let roundFill = views[1].subviews.first?.layer
    let shownInResize = roundFill?.presentation()?.cornerRadius ?? 0
    _ = evalJS("globalThis.__vfKeep.shape.stopAnimation(true); 'ok'")
    let stoppedInResize = roundFill?.cornerRadius ?? 0
    _ = evalJS("globalThis.__vfKeep.resize.stopAnimation(false); 'ok'")
    record(
      "viewFixes.cornerRadiusStoppedDuringResize",
      passed: shownInResize > 30 && abs(stoppedInResize - shownInResize) < 2,
      detail: "shown=\(shownInResize) stopped=\(stoppedInResize)"
    )
  }

  /// A shadow list with an invalid shadow changes nothing inside `View.animate`, and a valid one applies after it.
  private func runRejectedAnimatedShadowsCheck(contentView: NSView) async {
    let views = await buildOnStage("""
      const card = box(0, 20, 40, 20, 0xffffffff);
      const picture = new (native('ImageView'))();
      picture.setFrame({ x: 100, y: 20, width: 40, height: 20 });
      keep.boxShadows = (...radii) => card.setBoxShadows(radii.map((blurRadius) => (
        { offsetX: 0, offsetY: 0, blurRadius, spreadDistance: 0, color: 0x000000ff, inset: false }
      )));
      keep.dropShadows = (...deviations) => picture.setDropShadows(deviations.map((standardDeviation) => (
        { offsetX: 0, offsetY: 0, standardDeviation, color: 0x000000ff }
      )));
      keep.boxShadows(2, 4);
      keep.dropShadows(1, 2);
      stage.appendChild(card);
      stage.appendChild(picture);
      Object.assign(keep, { card, picture });
      """, in: contentView)
    defer { clearStage(views) }
    // The radii Core Animation has, from the shadow nearest the content outwards. A box shadow's is half its blur.
    func radii() -> [[CGFloat]] {
      views.map { collectLayers($0.layer).filter { $0.shadowOpacity > 0 }.map(\.shadowRadius).sorted() }
    }
    func animate(_ first: Double, _ second: Double) {
      _ = evalJS("""
      (function() {
        const keep = globalThis.__vfKeep;
        for (const change of [
          () => keep.boxShadows(\(first * 2), \(second * 2)),
          () => keep.dropShadows(\(first), \(second)),
        ]) {
          keep.card.animate(0.01, 0, () => {
            try { change(); } catch (error) {}
          }).startAnimation();
        }
        return 'ok';
      })();
      """)
    }
    let before = radii()
    animate(8, -1)
    let afterInvalid = radii()
    // One of the shadows as it was, the other as in the rejected list.
    animate(8, 2)
    let afterValid = radii()
    record(
      "viewFixes.rejectedAnimatedShadows",
      passed: before == [[1, 2], [1, 2]] && afterInvalid == before && afterValid == [[2, 8], [2, 8]],
      detail: "before=\(before) afterInvalid=\(afterInvalid) afterValid=\(afterValid)"
    )
    await sleepMs(60)
  }

  // MARK: - Teardown

  /// Tearing a window down also strips the controllers inside a presented controller.
  private func runPresentedControllerTeardownCheck(contentView: NSView) async {
    let name = "viewFixes.teardownReachesPresentedControllers"
    let views = await buildOnStage("""
      const ViewController = native('ViewController');
      const controllers = ['root', 'modal', 'inner'].map(() => new ViewController());
      const tap = new (native('TapGestureRecognizer'))();
      controllers[2].view.setGestureRecognizers([tap]);
      for (const controller of controllers) stage.appendChild(controller.view);
      Object.assign(keep, { controllers, tap });
      """, in: contentView)
    let controllers = views.compactMap { $0.nextResponder as? NSViewController }
    guard controllers.count == 3 else {
      record(name, passed: false, detail: "controllers=\(controllers.count)")
      clearStage(views)
      return
    }
    for view in views {
      view.removeFromSuperview()
    }
    let (root, modal, inner) = (controllers[0], controllers[1], controllers[2])
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 200, height: 200), styleMask: [.titled], backing: .buffered, defer: true
    )
    window.isReleasedWhenClosed = false
    window.contentViewController = root
    modal.addChild(inner)
    modal.view.addSubview(inner.view)
    _ = evalJS("""
    (function() {
      const [root, modal] = globalThis.__vfKeep.controllers;
      root.present(modal, false, () => {});
      return 'ok';
    })();
    """)
    await sleepMs(60)
    let presented = root.presentedViewControllers?.contains(modal) ?? false
    let recognizersBefore = inner.view.gestureRecognizers.count
    NitroWindowTeardown.teardown(window)
    let recognizersAfter = inner.view.gestureRecognizers.count
    let stillPresented = !(root.presentedViewControllers ?? []).isEmpty
    record(
      name,
      passed: presented && recognizersBefore == 1 && recognizersAfter == 0 && !stillPresented,
      detail: "presented=\(presented) recognizers=\(recognizersBefore)->\(recognizersAfter) stillPresented=\(stillPresented)"
    )
    _ = evalJS("globalThis.__vfKeep = undefined; 'ok'")
  }

  // MARK: - Animator

  /// A delayed animator that JS drops still runs, and a paused animator that JS drops releases
  /// the layer it held. Garbage collection runs before the delay ends, so the native animators
  /// are only kept alive by native code.
  private func runDroppedAnimatorChecks(contentView: NSView) async {
    guard let runtime = delegate.activeRuntime,
          let delayedBox = findTextView(in: contentView, prefix: "VF Delayed")?.superview,
          let pausedBox = findTextView(in: contentView, prefix: "VF Paused")?.superview else {
      record("viewFixes.droppedAnimators", passed: false, detail: "Missing runtime or animator fixtures")
      return
    }
    _ = evalJS("globalThis.__nitroViewFixes.startDropped(0.6); globalThis.__nitroViewFixes.pauseAndDrop(); 'ok'")
    for _ in 0 ..< 5 {
      runtime.handleMemoryPressure()
      await sleepMs(40)
    }
    await sleepMs(700)
    let alpha = delayedBox.alphaValue
    record(
      "viewFixes.droppedDelayedAnimatorRuns",
      passed: abs(alpha - 0.25) < 0.01,
      detail: "alpha=\(alpha)"
    )
    let holds = (pausedBox.layer?.animationKeys() ?? []).filter { $0.hasPrefix("nitro.anim.") }
    record("viewFixes.droppedPausedAnimatorReleasesLayer", passed: holds.isEmpty, detail: "holds=\(holds)")
  }

  // MARK: - Animation frames

  /// Frames that overrun the display refresh get the newest timestamp, not a growing backlog.
  private func runAnimationFrameOverrunCheck() async {
    let script = """
    (function() {
      if (typeof requestAnimationFrame !== 'function') return 'no-raf';
      const state = { stamps: [], walls: [], done: false };
      globalThis.__vfRaf = state;
      const tick = (timestamp) => {
        state.stamps.push(timestamp);
        state.walls.push(Date.now());
        const until = Date.now() + 40;
        while (Date.now() < until) {}
        if (state.stamps.length < 15) requestAnimationFrame(tick);
        else state.done = true;
      };
      requestAnimationFrame(tick);
      return 'ok';
    })();
    """
    guard evalJS(script) == "ok" else {
      record("viewFixes.animationFrameOverrun", passed: false, detail: "requestAnimationFrame is missing")
      return
    }
    var waits = 0
    while evalJS("String(globalThis.__vfRaf.done)") != "true", waits < 60 {
      waits += 1
      await sleepMs(50)
    }
    let summary = evalJS("""
    (function() {
      const s = globalThis.__vfRaf;
      let lag = 0;
      for (let i = 1; i < s.stamps.length; i++) {
        lag = Math.max(lag, (s.walls[i] - s.walls[0]) - (s.stamps[i] - s.stamps[0]));
      }
      return `${s.done} ${s.stamps.length} ${Math.round(lag)}`;
    })();
    """)?.split(separator: " ").map(String.init) ?? []
    let done = summary.first == "true"
    let frames = summary.count > 1 ? Int(summary[1]) ?? 0 : 0
    let maxLag = summary.count > 2 ? Double(summary[2]) ?? .infinity : .infinity
    record(
      "viewFixes.animationFrameOverrun",
      passed: done && frames == 15 && maxLag < 100,
      detail: "frames=\(frames) maxTimestampLagMs=\(maxLag)"
    )
  }

  /// Animation frames stop while the app is hidden and resume when it is shown again.
  private func runAnimationFramesPauseWhileHiddenCheck(window: NSWindow) async {
    NSApp.hide(nil)
    var waits = 0
    while !NSApp.isHidden, waits < 40 {
      waits += 1
      await sleepMs(50)
    }
    _ = evalJS("""
    (function() {
      globalThis.__vfFrames = 0;
      globalThis.__vfStopFrames = false;
      const tick = () => {
        if (globalThis.__vfStopFrames) return;
        globalThis.__vfFrames += 1;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      return 'ok';
    })();
    """)
    await sleepMs(300)
    let whileHidden = evalJS("String(globalThis.__vfFrames)") ?? "<nil>"
    NSApp.unhide(nil)
    waits = 0
    while NSApp.isHidden, waits < 40 {
      waits += 1
      await sleepMs(50)
    }
    window.makeKeyAndOrderFront(nil)
    await sleepMs(300)
    let afterShown = Int(evalJS("String(globalThis.__vfFrames)") ?? "") ?? 0
    _ = evalJS("globalThis.__vfStopFrames = true; 'ok'")
    record(
      "viewFixes.animationFramesPauseWhileHidden",
      passed: whileHidden == "0" && afterShown > 0,
      detail: "framesWhileHidden=\(whileHidden) framesAfterShown=\(afterShown)"
    )
  }
}

/// A native view that sends its keys through `interpretKeyEvents`, as text views and terminals do, without handling Tab.
private final class KeyInterpretingView: NSView {
  private(set) var keyDowns = 0

  override var acceptsFirstResponder: Bool { true }

  override func keyDown(with event: NSEvent) {
    keyDowns += 1
    interpretKeyEvents([event])
  }
}
