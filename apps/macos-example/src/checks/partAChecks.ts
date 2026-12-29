import { Platform } from 'nitro-ui-macos'
import {
  AnimationCurve,
  getViewLayoutNode,
  ViewController,
  type ViewSpec,
  type Window as HybridWindow,
} from 'nitro-ui-renderer'
import { Application, Fonts, ImageFactory, ImageLoader, Label, ScrollView, type Image } from 'nitro-ui-renderer/hybrids'

export interface CheckOutcome {
  name: string
  passed: boolean
  detail: string
}

function approxEqual(actual: number, expected: number, epsilon: number = 0.5): boolean {
  return Math.abs(actual - expected) <= epsilon
}

/** The pixels of `image`, row by row: R is opaque red, B is opaque blue and - is anything else. */
function redAndBlue(image: Image): string {
  const raw = image.toRawPixelData()
  const bytes = new Uint8Array(raw.buffer)
  const [red, blue] = raw.pixelFormat === 'BGRA' ? [2, 0] : [0, 2]
  const letters = Array.from({ length: raw.width * raw.height }, (_, pixel) => {
    const [r = 0, g = 0, b = 0, a = 0] = [red, 1, blue, 3].map((channel) => bytes[pixel * 4 + channel])
    if (a < 250 || g > 60) return '-'
    if (r > 200 && b < 60) return 'R'
    return b > 200 && r < 60 ? 'B' : '-'
  }).join('')
  return Array.from({ length: raw.height }, (_, row) => letters.slice(row * raw.width, (row + 1) * raw.width)).join('/')
}

export async function runProgrammaticChecks(
  windowRef: HybridWindow,
  rootView: ViewSpec,
  bundledImageLoader: ImageLoader,
): Promise<CheckOutcome[]> {
  const outcomes: CheckOutcome[] = []
  // The views these checks make go in a transparent view of no size: they are in the window, so frames and animations
  // behave as they would anywhere, but they draw nothing over the app and take no clicks from it.
  const stage = Application.createView()
  stage.setFrame({ x: 0, y: 0, width: 0, height: 0 })
  stage.opacity = 0
  rootView.appendChild(stage)

  // Part A #1: Center-pivoted transforms, resize stability, setScale(0) recovery, getFrameInWindow
  {
    const box = Application.createView()
    box.setFrame({ x: 50, y: 40, width: 100, height: 60 })
    stage.appendChild(box)

    box.setScale(2, 2, 1)
    const scaledFrame = box.getFrameInWindow()
    outcomes.push({
      name: 'partA.1.scaleCenterPivot',
      passed:
        approxEqual(scaledFrame.x, 0) &&
        approxEqual(scaledFrame.y, 10) &&
        approxEqual(scaledFrame.width, 200) &&
        approxEqual(scaledFrame.height, 120),
      detail: `expected (0, 10, 200, 120), got (${scaledFrame.x.toFixed(2)}, ${scaledFrame.y.toFixed(2)}, ${scaledFrame.width.toFixed(2)}, ${scaledFrame.height.toFixed(2)})`,
    })

    box.setScale(1, 1, 1)
    box.setRotation(90)
    const rotatedFrame = box.getFrameInWindow()
    outcomes.push({
      name: 'partA.1.rotationCenterPivot',
      passed:
        approxEqual(rotatedFrame.x, 70) &&
        approxEqual(rotatedFrame.y, 20) &&
        approxEqual(rotatedFrame.width, 60) &&
        approxEqual(rotatedFrame.height, 100),
      detail: `expected (70, 20, 60, 100), got (${rotatedFrame.x.toFixed(2)}, ${rotatedFrame.y.toFixed(2)}, ${rotatedFrame.width.toFixed(2)}, ${rotatedFrame.height.toFixed(2)})`,
    })

    box.setRotation(0)
    box.setScale(2, 2, 1)
    box.setTranslation(10, -5, 0)
    box.setFrame({ x: 50, y: 40, width: 200, height: 80 })
    const resizedFrame = box.getFrameInWindow()
    outcomes.push({
      name: 'partA.1.transformAfterResize',
      passed:
        approxEqual(resizedFrame.x, -40) &&
        approxEqual(resizedFrame.y, -5) &&
        approxEqual(resizedFrame.width, 400) &&
        approxEqual(resizedFrame.height, 160),
      detail: `expected (-40, -5, 400, 160), got (${resizedFrame.x.toFixed(2)}, ${resizedFrame.y.toFixed(2)}, ${resizedFrame.width.toFixed(2)}, ${resizedFrame.height.toFixed(2)})`,
    })

    box.setScale(0, 0, 1)
    const zeroScale = box.scale
    box.setRotation(45)
    box.setScale(2, 2, 1)
    const recoveredScale = box.scale
    const recoveredRot = box.rotation
    outcomes.push({
      name: 'partA.1.zeroScaleRecovery',
      passed:
        approxEqual(zeroScale.x, 0.00001, 0.000005) &&
        approxEqual(zeroScale.y, 0.00001, 0.000005) &&
        approxEqual(recoveredScale.x, 2, 0.01) &&
        approxEqual(recoveredScale.y, 2, 0.01) &&
        approxEqual(recoveredRot, 45, 0.1),
      detail: `zeroScale=(${zeroScale.x}, ${zeroScale.y}), recoveredScale=(${recoveredScale.x}, ${recoveredScale.y}), rot=${recoveredRot.toFixed(2)}`,
    })

    stage.removeChild(box)
  }

  // Part A #2: getFrameInWindow outside a window is relative to topmost ancestor
  {
    const ancestor = Application.createView()
    ancestor.setFrame({ x: 10, y: 20, width: 300, height: 300 })
    const mid = Application.createView()
    mid.setFrame({ x: 30, y: 40, width: 100, height: 100 })
    mid.setTranslation(10, 5, 0)
    const leaf = Application.createView()
    leaf.setFrame({ x: 5, y: 10, width: 40, height: 20 })
    ancestor.appendChild(mid)
    mid.appendChild(leaf)

    const leafFrame = leaf.getFrameInWindow()
    outcomes.push({
      name: 'partA.2.getFrameInWindowDetached',
      passed:
        approxEqual(leafFrame.x, 45) &&
        approxEqual(leafFrame.y, 55) &&
        approxEqual(leafFrame.width, 40) &&
        approxEqual(leafFrame.height, 20),
      detail: `expected (45, 55, 40, 20), got (${leafFrame.x.toFixed(2)}, ${leafFrame.y.toFixed(2)}, ${leafFrame.width.toFixed(2)}, ${leafFrame.height.toFixed(2)})`,
    })
  }

  // Part A #3: HybridScreen.brightness is NaN: macOS has no brightness API here
  {
    const brightness = windowRef.screen.brightness
    outcomes.push({
      name: 'partA.3.screenBrightnessNotFake',
      passed: Number.isNaN(brightness),
      detail: `screen.brightness=${String(brightness)}`,
    })
  }

  // Part A #4: Label interaction defaults + non-FlippedView (ScrollView) isUserInteractionEnabled
  {
    const label = new Label()
    const defaultEnabled = label.isUserInteractionEnabled
    label.isUserInteractionEnabled = true
    const toggledEnabled = label.isUserInteractionEnabled

    const textInput = Application.createTextInput(false)
    textInput.isUserInteractionEnabled = false
    const inputDisabled = textInput.isUserInteractionEnabled

    const scrollView = new ScrollView()
    scrollView.isUserInteractionEnabled = false
    const scrollDisabled = scrollView.isUserInteractionEnabled

    outcomes.push({
      name: 'partA.4.interactionEnabled',
      passed:
        defaultEnabled === false &&
        toggledEnabled === true &&
        inputDisabled === false &&
        scrollDisabled === false,
      detail: `labelDefault=${String(defaultEnabled)}, labelTrue=${String(toggledEnabled)}, textInputFalse=${String(inputDisabled)}, scrollFalse=${String(scrollDisabled)}`,
    })
  }

  // Part A #6: present/dismiss animated timing and empty dismiss
  {
    const presenter = new ViewController()
    presenter.view.setFrame({ x: 0, y: 0, width: 300, height: 200 })
    const modal = new ViewController()
    modal.view.setFrame({ x: 0, y: 0, width: 300, height: 200 })

    let syncPresent = false
    const presentDone = new Promise<void>((resolve) => {
      presenter.present(modal, true, () => {
        syncPresent = true
        resolve()
      })
    })
    const wasSyncPresent = syncPresent
    await presentDone

    let syncDismiss = false
    const dismissDone = new Promise<void>((resolve) => {
      presenter.dismiss(true, () => {
        syncDismiss = true
        resolve()
      })
    })
    const wasSyncDismiss = syncDismiss
    await dismissDone

    const emptyDismissCompleted = await new Promise<boolean>((resolve) => {
      presenter.dismiss(false, () => {
        resolve(true)
      })
    })

    outcomes.push({
      name: 'partA.6.presentDismissLifecycle',
      passed: wasSyncPresent === false && wasSyncDismiss === false && emptyDismissCompleted,
      detail: `syncPresent=${String(wasSyncPresent)}, syncDismiss=${String(wasSyncDismiss)}, emptyDismiss=${String(emptyDismissCompleted)}`,
    })
  }

  // Part A #9: LabelView multiline wrapping, lineHeight, and fractional width stability
  {
    const single = new Label()
    single.text = 'Word1 Word2 Word3 Word4 Word5 Word6 Word7 Word8'
    single.fontSize = 16
    single.numberOfLines = 1
    single.ellipsizeMode = 'tail'
    single.afterUpdate()

    const doubleLine = new Label()
    doubleLine.text = 'Word1 Word2 Word3 Word4 Word5 Word6 Word7 Word8'
    doubleLine.fontSize = 16
    doubleLine.numberOfLines = 2
    doubleLine.ellipsizeMode = 'tail'
    doubleLine.afterUpdate()

    const tallLineHeight = new Label()
    tallLineHeight.text = 'Line height test'
    tallLineHeight.fontSize = 14
    tallLineHeight.lineHeight = 32
    tallLineHeight.afterUpdate()

    const nl = nitroLayout
    const n1 = getViewLayoutNode(single)
    const n2 = getViewLayoutNode(doubleLine)
    const n3 = getViewLayoutNode(tallLineHeight)
    nl.NLSolve(n1, 100.4, Number.NaN)
    nl.NLApplyLayout(n1)
    nl.NLSolve(n2, 100.4, Number.NaN)
    nl.NLApplyLayout(n2)
    nl.NLSolve(n3, 200, Number.NaN)
    nl.NLApplyLayout(n3)
    const f1 = single.getFrame()
    const f2 = doubleLine.getFrame()
    const f3 = tallLineHeight.getFrame()

    // Measure an unconstrained label and solve an identical label at that exact width -> must not wrap/grow.
    const selfFitText = 'Exact width measurement stability check'
    const selfFit = new Label()
    selfFit.text = selfFitText
    selfFit.fontSize = 15
    selfFit.numberOfLines = 0
    selfFit.afterUpdate()
    const nFit = getViewLayoutNode(selfFit)
    nl.NLSolve(nFit, Number.NaN, Number.NaN)
    nl.NLApplyLayout(nFit)
    const natural = selfFit.getFrame()

    const selfFitConstrained = new Label()
    selfFitConstrained.text = selfFitText
    selfFitConstrained.fontSize = 15
    selfFitConstrained.numberOfLines = 0
    selfFitConstrained.afterUpdate()
    const nFitConstrained = getViewLayoutNode(selfFitConstrained)
    nl.NLSolve(nFitConstrained, natural.width, Number.NaN)
    nl.NLApplyLayout(nFitConstrained)
    const atOwnWidth = selfFitConstrained.getFrame()
    const fitsWithoutWrapping = approxEqual(atOwnWidth.height, natural.height, 0.5)

    outcomes.push({
      name: 'partA.9.labelMeasureAndLineHeight',
      passed: f2.height > f1.height * 1.5 && approxEqual(f3.height, 32, 1.5) && fitsWithoutWrapping,
      detail: `1-line=${f1.height.toFixed(1)}, 2-line=${f2.height.toFixed(1)}, lineHeight32=${f3.height.toFixed(1)}, ownWidth=${natural.width.toFixed(1)}->h(${natural.height.toFixed(1)}/${atOwnWidth.height.toFixed(1)})`,
    })

    // Single-line NLMarkDirty skip must not leave stale cached widths in Starlight across multi-constraint solves.
    const multiConstraint = new Label()
    multiConstraint.text = 'Short'
    multiConstraint.fontSize = 15
    multiConstraint.numberOfLines = 1
    multiConstraint.afterUpdate()
    const nMulti = getViewLayoutNode(multiConstraint)
    nl.NLSolve(nMulti, Number.NaN, Number.NaN)
    nl.NLApplyLayout(nMulti)
    const shortNaturalW = multiConstraint.getFrame().width
    nl.NLSolve(nMulti, 30, Number.NaN)
    nl.NLApplyLayout(nMulti)
    const clampedW = multiConstraint.getFrame().width
    multiConstraint.text = 'Much longer single-line string that must invalidate cached unconstrained width'
    multiConstraint.afterUpdate()
    nl.NLSolve(nMulti, Number.NaN, Number.NaN)
    nl.NLApplyLayout(nMulti)
    const expandedNaturalW = multiConstraint.getFrame().width
    outcomes.push({
      name: 'partA.9.labelSingleLineMultiConstraintDirty',
      passed: expandedNaturalW > shortNaturalW * 3 && approxEqual(clampedW, 30, 1),
      detail: `shortW=${shortNaturalW.toFixed(1)}, clampedW=${clampedW.toFixed(1)}, expandedW=${expandedNaturalW.toFixed(1)}`,
    })
  }

  // Part A #9: Label.lineCount follows the label's width and line limit; iosRenderer keeps its constructor value
  {
    const nl = nitroLayout
    const layOut = (label: Label, width: number) => {
      const node = getViewLayoutNode(label)
      nl.NLSolve(node, width, Number.NaN)
      nl.NLApplyLayout(node)
    }
    const makeLabel = (text: string, lines: number, renderer?: 'label' | 'core-text') => {
      const label = renderer === undefined ? new Label() : new Label(renderer)
      label.text = text
      label.fontSize = 15
      label.numberOfLines = lines
      label.afterUpdate()
      return label
    }
    const longText = 'A sentence long enough to wrap onto several lines when the label is narrow enough'

    const short = makeLabel('Short', 0)
    const beforeLayout = short.lineCount
    layOut(short, 300)
    const shortLines = short.lineCount

    const wrapped = makeLabel(longText, 0)
    layOut(wrapped, 300)
    const wideLines = wrapped.lineCount
    layOut(wrapped, 120)
    const narrowLines = wrapped.lineCount

    const capped = makeLabel(longText, 2)
    layOut(capped, 120)
    const cappedLines = capped.lineCount

    const empty = makeLabel('', 0)
    layOut(empty, 300)
    const emptyLines = empty.lineCount

    const oneLine = makeLabel(longText, 1)
    layOut(oneLine, 120)
    const oneLineLines = oneLine.lineCount

    // A line break sends a one-line label through TextKit instead of the Core Text fast path.
    const oneLineBreak = makeLabel('First line\nSecond line', 1)
    layOut(oneLineBreak, 300)
    const oneLineBreakLines = oneLineBreak.lineCount

    // Padding narrows the text: 300 points wide with 90 on each side wraps like a 120-point label.
    const padded = makeLabel(longText, 0)
    nl.NLSetPadding(getViewLayoutNode(padded), nl.NLLeft, 90, nl.NLPoint)
    nl.NLSetPadding(getViewLayoutNode(padded), nl.NLRight, 90, nl.NLPoint)
    layOut(padded, 300)
    const paddedLines = padded.lineCount

    // A label shorter than one line still counts every line, on both paths.
    const short12 = makeLabel(longText, 0)
    nl.NLSetHeight(getViewLayoutNode(short12), 12, nl.NLPoint)
    layOut(short12, 120)
    const short12Lines = short12.lineCount
    const short12Break = makeLabel('First line\nSecond line', 1)
    nl.NLSetHeight(getViewLayoutNode(short12Break), 12, nl.NLPoint)
    layOut(short12Break, 300)
    const short12BreakLines = short12Break.lineCount

    outcomes.push({
      name: 'partA.9.labelLineCount',
      passed:
        beforeLayout === 0 &&
        shortLines === 1 &&
        wideLines > 1 &&
        narrowLines > wideLines &&
        cappedLines === 2 &&
        emptyLines === 0 &&
        oneLineLines === 1 &&
        oneLineBreakLines === 1 &&
        paddedLines === narrowLines &&
        short12Lines === narrowLines &&
        short12BreakLines === 1,
      detail:
        `beforeLayout=${beforeLayout}, short=${shortLines}, wide=${wideLines}, narrow=${narrowLines}, capped=${cappedLines}, ` +
        `empty=${emptyLines}, oneLine=${oneLineLines}, oneLineBreak=${oneLineBreakLines}, padded=${paddedLines}, ` +
        `height12=${short12Lines}, height12Break=${short12BreakLines}`,
    })

    const defaultRenderer = new Label().iosRenderer
    const coreText = makeLabel('Core Text line', 1, 'core-text')
    layOut(coreText, 300)
    const multiLineCoreText = new Label('core-text')
    multiLineCoreText.text = longText
    multiLineCoreText.numberOfLines = 0
    let multiLineError = ''
    try {
      multiLineCoreText.afterUpdate()
    } catch (error: unknown) {
      multiLineError = String(error)
    }
    outcomes.push({
      name: 'partA.9.labelIOSRenderer',
      passed:
        defaultRenderer === 'label' &&
        coreText.iosRenderer === 'core-text' &&
        coreText.lineCount === 1 &&
        multiLineError.includes('single line'),
      detail: `default=${defaultRenderer}, coreText=${coreText.iosRenderer} lines=${coreText.lineCount}, multiLineError=${multiLineError}`,
    })
  }

  // Part A #10: Platform.OS and Platform.select (macOS match + iOS fallback, static and dynamic)
  {
    const dynamicMap: { ios: string; android: string } = { ios: 'iOS', android: 'Android' }
    const dynamicWithMac: { ios: string; android: string; macos: string } = {
      ios: 'iOS',
      android: 'Android',
      macos: 'macOS-dyn',
    }
    const dynamicFallback = Platform.select(dynamicMap)
    const dynamicMac = Platform.select(dynamicWithMac)
    const staticMac = Platform.select({ ios: 'iOS', android: 'Android', macos: 'macOS-ok' })
    const staticFallback = Platform.select({ ios: 'iOS-static', android: 'Android' })
    const currentOS = Platform.OS
    outcomes.push({
      name: 'partA.10.platformSelectMacOS',
      passed:
        currentOS === 'macos' &&
        staticMac === 'macOS-ok' &&
        staticFallback === 'iOS-static' &&
        dynamicMac === 'macOS-dyn' &&
        dynamicFallback === 'iOS',
      detail: `os=${currentOS}, staticMac=${staticMac}, staticFallback=${staticFallback}, dynamicMac=${dynamicMac}, dynamicFallback=${dynamicFallback}`,
    })
  }

  // Part B: Image pixel data, encoding, resize, rotate, crop, mirror, renderInto, bundled resource
  {
    const blank = ImageFactory.createBlankImage(16, 12, true, { r: 0.25, g: 0.5, b: 0.75, a: 1 })
    const raw = blank.toRawPixelData()
    const roundTrip = ImageFactory.loadFromRawPixelData(raw)
    const encodedPng = blank.toEncodedImageData('png', 100)
    const decodedPng = ImageFactory.loadFromEncodedImageData(encodedPng.buffer)
    const resized = blank.resize(32, 24)
    const rotated = blank.rotate(90)
    const cropped = blank.crop(2, 2, 10, 8)
    const mirrored = blank.mirrorHorizontally()
    const composited = resized.renderInto(blank, 4, 4, 8, 6)
    const symbol = ImageFactory.loadFromSymbol('star.fill')
    const bundled = await bundledImageLoader.loadImage()
    const savedPath = await blank.saveToTemporaryFileAsync('png', 100)
    const fromFile = await ImageFactory.loadFromFileAsync(savedPath)

    // One red corner in a blue image shows which way each of them moves the pixels.
    const redPixel = [255, 0, 0, 255]
    const bluePixel = [0, 0, 255, 255]
    const corner = ImageFactory.loadFromRawPixelData({
      buffer: new Uint8Array([redPixel, bluePixel, bluePixel, bluePixel].flat()).buffer,
      width: 2,
      height: 2,
      pixelFormat: 'RGBA',
    })
    const blue = ImageFactory.createBlankImage(3, 3, true, { r: 0, g: 0, b: 1, a: 1 })
    const pixels = {
      raw: redAndBlue(corner),
      png: redAndBlue(ImageFactory.loadFromEncodedImageData(corner.toEncodedImageData('png', 100).buffer)),
      mirrored: redAndBlue(corner.mirrorHorizontally()),
      rotated: redAndBlue(corner.rotate(90)),
      cropped: redAndBlue(corner.crop(0, 0, 1, 2)),
      rendered: redAndBlue(blue.renderInto(corner.crop(0, 0, 1, 1), 2, 0, 1, 1)),
    }
    const pixelsOk =
      pixels.raw === 'RB/BB' &&
      pixels.png === 'RB/BB' &&
      pixels.mirrored === 'BR/BB' &&
      pixels.rotated === 'BR/BB' &&
      pixels.cropped === 'R/B' &&
      pixels.rendered === 'BBR/BBB/BBB'

    const imageOk =
      pixelsOk &&
      raw.width === 16 &&
      raw.height === 12 &&
      roundTrip.width === 16 &&
      roundTrip.height === 12 &&
      decodedPng.width === 16 &&
      decodedPng.height === 12 &&
      resized.width === 32 &&
      resized.height === 24 &&
      rotated.width === 12 &&
      rotated.height === 16 &&
      cropped.width === 8 &&
      cropped.height === 6 &&
      mirrored.width === 16 &&
      composited.width === 32 &&
      symbol.width > 0 &&
      bundled.width > 0 &&
      fromFile.width === 16 &&
      fromFile.height === 12
    outcomes.push({
      name: 'partB.imageAPI',
      passed: imageOk,
      detail: `raw=${raw.width}x${raw.height}/${raw.pixelFormat}, rot=${rotated.width}x${rotated.height}, crop=${cropped.width}x${cropped.height}, sym=${symbol.width.toFixed(0)}x${symbol.height.toFixed(0)}, bundled=${bundled.width.toFixed(0)}x${bundled.height.toFixed(0)}, file=${fromFile.width}x${fromFile.height}, pixels=${JSON.stringify(pixels)}`,
    })
  }

  // Part B: Fonts.registerFont invalid data rejects cleanly
  {
    let invalidRejected = false
    try {
      const badBytes = new Uint8Array([1, 2, 3, 4]).buffer
      Fonts.registerFont('InvalidFont', badBytes)
    } catch {
      invalidRejected = true
    }
    outcomes.push({
      name: 'partB.fontsValidation',
      passed: invalidRejected,
      detail: `invalidFontRejected=${String(invalidRejected)}`,
    })
  }

  // Part B: Animator curve + spring start/pause/stop + Part A.2 defect checks
  {
    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

    // 1. Retarget mid-animation starts from presentation value (not model value)
    {
      const box = Application.createView()
      box.setFrame({ x: 20, y: 20, width: 40, height: 40 })
      stage.appendChild(box)

      const a1 = box.animate(0.6, AnimationCurve.Linear, () => {
        box.setTranslation(200, 0, 0)
      })
      a1.startAnimation()
      await sleep(180)
      const midX = box.getFrameInWindow().x

      const a2 = box.animate(0.6, AnimationCurve.Linear, () => {
        box.setTranslation(0, 0, 0)
      })
      a2.startAnimation()
      await sleep(45)
      const afterReverseX = box.getFrameInWindow().x
      a2.stopAnimation(false)

      // Retarget to SAME target value (200) with shorter duration must not early-return
      box.setTranslation(0, 0, 0)
      await sleep(30)
      const a3 = box.animate(0.9, AnimationCurve.Linear, () => {
        box.setTranslation(200, 0, 0)
      })
      a3.startAnimation()
      await sleep(120)
      const sameTargetMidX = box.getFrameInWindow().x
      const a4 = box.animate(0.12, AnimationCurve.Linear, () => {
        box.setTranslation(200, 0, 0)
      })
      a4.startAnimation()
      await sleep(180)
      const sameTargetFinalX = box.getFrameInWindow().x
      a3.stopAnimation(false)
      a4.stopAnimation(false)
      stage.removeChild(box)

      const reverseFromPres = midX > 45 && midX < 195 && afterReverseX > 30 && afterReverseX <= midX + 8 && afterReverseX < 180
      const sameTargetRetargeted = sameTargetMidX < 150 && approxEqual(sameTargetFinalX, 220, 4)
      outcomes.push({
        name: 'partA2.retargetFromPresentation',
        passed: reverseFromPres && sameTargetRetargeted,
        detail: `midX=${midX.toFixed(1)}, afterReverseX=${afterReverseX.toFixed(1)}, sameMidX=${sameTargetMidX.toFixed(1)}, sameFinalX=${sameTargetFinalX.toFixed(1)}`,
      })
    }

    // 2. stopAnimation(withoutFinishing: true) syncs model state for transform, opacity, frame, colors, borderWidth, cornerRadius
    {
      const box = Application.createView()
      box.setFrame({ x: 10, y: 10, width: 60, height: 60 })
      box.setBackgroundColor(0xff0000ff)
      box.setBorderColor(0xff0000ff)
      box.borderWidth = 2
      box.cornerRadius = 2
      box.opacity = 1
      stage.appendChild(box)

      const anim = box.animate(0.6, AnimationCurve.Linear, () => {
        box.setTranslation(200, 0, 0)
        box.opacity = 0.1
        box.setFrame({ x: 150, y: 10, width: 100, height: 60 })
        box.setBackgroundColor(0x0000ffff)
        box.setBorderColor(0x00ff00ff)
        box.borderWidth = 12
        box.cornerRadius = 24
      })
      anim.startAnimation()
      await sleep(180)
      anim.stopAnimation(true)

      const stoppedTx = box.translation.x
      const stoppedFrameX = box.getFrame().x
      const stoppedWindowX = box.getFrameInWindow().x
      const stoppedOpacity = box.opacity
      const stoppedBg = box.backgroundColor
      const stoppedBorderColor = box.borderColor
      const stoppedBorderWidth = box.borderWidth ?? -1
      const stoppedCornerRadius = box.cornerRadius

      // Trigger another transform update; must NOT jump back to old target (200)
      box.setScale(1.01, 1, 1)
      const afterScaleWindowX = box.getFrameInWindow().x
      const noJumpAfterSet = Math.abs(afterScaleWindowX - stoppedWindowX) < 10

      stage.removeChild(box)

      const txOk = stoppedTx > 15 && stoppedTx < 185
      const frameOk = stoppedFrameX > 20 && stoppedFrameX < 140
      const opOk = stoppedOpacity > 0.15 && stoppedOpacity < 0.95
      const bgOk = stoppedBg !== undefined && stoppedBg !== 0xff0000ff && stoppedBg !== 0x0000ffff
      const bcOk = stoppedBorderColor !== undefined && stoppedBorderColor !== 0xff0000ff && stoppedBorderColor !== 0x00ff00ff
      const bwOk = stoppedBorderWidth > 2.5 && stoppedBorderWidth < 11.5
      const crOk = stoppedCornerRadius > 3 && stoppedCornerRadius < 23

      outcomes.push({
        name: 'partA2.stopWithoutFinishingSyncsModel',
        passed: txOk && frameOk && opOk && bgOk && bcOk && bwOk && crOk && noJumpAfterSet,
        detail: `tx=${stoppedTx.toFixed(1)}, fx=${stoppedFrameX.toFixed(1)}, op=${stoppedOpacity.toFixed(2)}, bg=${stoppedBg?.toString(16)}, bc=${stoppedBorderColor?.toString(16)}, bw=${stoppedBorderWidth.toFixed(1)}, cr=${stoppedCornerRadius.toFixed(1)}, jumpDelta=${Math.abs(afterScaleWindowX - stoppedWindowX).toFixed(1)}`,
      })
    }

    // 3. Two animators on the same layer: pausing one must not freeze the other
    {
      const box = Application.createView()
      box.setFrame({ x: 10, y: 10, width: 50, height: 50 })
      stage.appendChild(box)

      const a1 = box.animate(0.7, AnimationCurve.Linear, () => {
        box.setTranslation(210, 0, 0)
      })
      const a2 = box.animate(0.35, AnimationCurve.Linear, () => {
        box.setFrame({ x: 10, y: 210, width: 50, height: 50 })
      })
      a1.startAnimation()
      a2.startAnimation()
      await sleep(80)

      a1.pauseAnimation()
      const atPause = box.getFrameInWindow()
      await sleep(160)
      const whilePaused = box.getFrameInWindow()

      a1.startAnimation()
      await sleep(140)
      const afterResume = box.getFrameInWindow()

      a1.stopAnimation(false)
      a2.stopAnimation(false)
      stage.removeChild(box)

      const a1StayedPaused = Math.abs(whilePaused.x - atPause.x) < 10
      const a2KeptMoving = whilePaused.y - atPause.y > 40
      const a1ResumedForward = afterResume.x - atPause.x > 20
      outcomes.push({
        name: 'partA2.twoAnimatorsIndependentPause',
        passed: a1StayedPaused && a2KeptMoving && a1ResumedForward,
        detail: `atPause=(${atPause.x.toFixed(1)},${atPause.y.toFixed(1)}), whilePaused=(${whilePaused.x.toFixed(1)},${whilePaused.y.toFixed(1)}), afterResumeX=${afterResume.x.toFixed(1)}`,
      })
    }

    // 4. Spring duration & damping ratio match UIKit (finishes near requested duration, oscillates when underdamped)
    {
      const box = Application.createView()
      box.setFrame({ x: 10, y: 10, width: 40, height: 40 })
      stage.appendChild(box)

      // The first overshoot, to about 272, is above 218 for only 46 ms. The next one stays under 216. If the machine
      // stalls through the first, no sample can show it, so such a run says nothing about the spring and is made again.
      // A run sampled closely enough that never goes above 218 is a failure.
      const hidingGapMs = 40
      const runSpring = async () => {
        box.setTranslation(0, 0, 0)
        const spring = box.animateSpring(0.3, 0.35, () => {
          box.setTranslation(200, 0, 0)
        })
        spring.startAnimation()
        let maxX = 10
        let longestGapMs = 0
        let lastSample = Date.now()
        const samplingEnds = lastSample + 400
        while (Date.now() < samplingEnds) {
          await sleep(4)
          const now = Date.now()
          maxX = Math.max(maxX, box.getFrameInWindow().x)
          longestGapMs = Math.max(longestGapMs, now - lastSample)
          lastSample = now
        }
        return { spring, maxX, longestGapMs }
      }
      let run = await runSpring()
      let springRuns = 1
      while (run.maxX <= 218 && run.longestGapMs >= hidingGapMs && springRuns < 5) {
        run.spring.stopAnimation(false)
        run = await runSpring()
        springRuns++
      }
      const { spring: springUnder, maxX, longestGapMs } = run
      // At t ~ 350ms..475ms (past duration=300ms), spring must have settled near 210 with no remaining oscillation
      const postSamples: number[] = []
      for (let i = 0; i < 4; i++) {
        await sleep(40)
        postSamples.push(box.getFrameInWindow().x)
      }
      const maxPostDelta = Math.max(...postSamples.map((v) => Math.abs(v - 210)))
      springUnder.stopAnimation(false)

      // Critically damped spring (dampingRatio=1.0) should not overshoot below target 10
      const springCrit = box.animateSpring(0.3, 1.0, () => {
        box.setTranslation(0, 0, 0)
      })
      springCrit.startAnimation()
      let minX = 210
      for (let i = 0; i < 15; i++) {
        await sleep(25)
        const curX = box.getFrameInWindow().x
        if (curX < minX) minX = curX
      }
      const critSettledX = box.getFrameInWindow().x
      springCrit.stopAnimation(false)
      stage.removeChild(box)

      const overshot = maxX > 218
      const settledInTime = maxPostDelta < 2.5
      const critNoUndershoot = minX >= 7 && approxEqual(critSettledX, 10, 3)
      outcomes.push({
        name: 'partA2.springMatchesUIKit',
        passed: overshot && settledInTime && critNoUndershoot,
        detail: `underMaxX=${maxX.toFixed(1)}, longestGapMs=${longestGapMs}, springRuns=${springRuns}, maxPostDelta=${maxPostDelta.toFixed(2)}, critMinX=${minX.toFixed(1)}, critSettledX=${critSettledX.toFixed(1)}`,
      })
    }

    // 4b. Pause -> resume -> natural completion must not leak active entries
    {
      const box = Application.createView()
      box.setFrame({ x: 10, y: 10, width: 40, height: 40 })
      stage.appendChild(box)
      const anim = box.animate(0.2, AnimationCurve.Linear, () => {
        box.setTranslation(100, 0, 0)
      })
      anim.startAnimation()
      await sleep(60)
      anim.pauseAnimation()
      await sleep(60)
      anim.startAnimation()
      await sleep(220)
      const finishedX = box.getFrameInWindow().x
      stage.removeChild(box)
      outcomes.push({
        name: 'partA2.pauseResumeCompletes',
        passed: approxEqual(finishedX, 110, 3),
        detail: `finishedX=${finishedX.toFixed(1)}`,
      })
    }

    // 4c. Interrupting a transform animation returning to identity must allow resetting layer.transform to identity.
    {
      const box = Application.createView()
      box.setFrame({ x: 10, y: 10, width: 40, height: 40 })
      box.setTranslation(120, 0, 0)
      stage.appendChild(box)
      await sleep(30)
      const backAnim = box.animate(0.3, AnimationCurve.Linear, () => {
        box.setTranslation(0, 0, 0)
      })
      backAnim.startAnimation()
      await sleep(80)
      backAnim.stopAnimation(true)
      const frozenX = box.getFrameInWindow().x
      box.setTranslation(0, 0, 0)
      await sleep(20)
      const resetX = box.getFrameInWindow().x
      stage.removeChild(box)
      outcomes.push({
        name: 'partA2.interruptedTransformResetToIdentity',
        passed: frozenX > 25 && frozenX < 125 && approxEqual(resetX, 10, 1.5),
        detail: `frozenX=${frozenX.toFixed(1)}, resetX=${resetX.toFixed(1)}`,
      })
    }

    // 5. Layout-moved children (ContainerView + Label) animate inside animate()
    {
      const parent = Application.createView()
      parent.setFrame({ x: 0, y: 0, width: 320, height: 80 })
      const childBox = Application.createView()
      const childLabel = new Label()
      childLabel.text = 'MoveMe'
      childLabel.fontSize = 14
      childLabel.afterUpdate()
      parent.appendChild(childBox)
      parent.appendChild(childLabel)
      stage.appendChild(parent)

      const nl = nitroLayout
      const pNode = getViewLayoutNode(parent)
      const bNode = getViewLayoutNode(childBox)
      const lNode = getViewLayoutNode(childLabel)
      nl.NLSetFlexDirection(pNode, nl.NLRow)
      nl.NLSetWidth(pNode, 320, nl.NLPoint)
      nl.NLSetHeight(pNode, 80, nl.NLPoint)
      nl.NLSetWidth(bNode, 40, nl.NLPoint)
      nl.NLSetHeight(bNode, 40, nl.NLPoint)
      nl.NLAppendChild(pNode, bNode)
      nl.NLAppendChild(pNode, lNode)
      nl.NLSolve(pNode, 320, 80)
      nl.NLApplyLayout(pNode)

      const startBoxX = childBox.getFrameInWindow().x
      const startLabelX = childLabel.getFrameInWindow().x

      const layoutAnim = parent.animate(0.5, AnimationCurve.Linear, () => {
        nl.NLSetPadding(pNode, nl.NLLeft, 160, nl.NLPoint)
        nl.NLSolve(pNode, 320, 80)
        nl.NLApplyLayout(pNode)
      })
      layoutAnim.startAnimation()
      await sleep(160)
      const midBoxX = childBox.getFrameInWindow().x
      const midLabelX = childLabel.getFrameInWindow().x
      layoutAnim.stopAnimation(false)

      nl.NLRemoveChild(pNode, bNode)
      nl.NLRemoveChild(pNode, lNode)
      stage.removeChild(parent)

      const boxMovedMid = midBoxX > startBoxX + 15 && midBoxX < startBoxX + 145
      const labelMovedMid = midLabelX > startLabelX + 15 && midLabelX < startLabelX + 145
      outcomes.push({
        name: 'partA2.layoutChildrenAnimate',
        passed: boxMovedMid && labelMovedMid,
        detail: `boxX=${startBoxX.toFixed(1)}->${midBoxX.toFixed(1)}, labelX=${startLabelX.toFixed(1)}->${midLabelX.toFixed(1)}`,
      })
    }

    // 6. Error thrown by animations callback does not synchronously throw from startAnimation (matches iOS UIErrorHandler)
    {
      const box = Application.createView()
      box.setFrame({ x: 0, y: 0, width: 20, height: 20 })
      stage.appendChild(box)
      let threwSync = false
      try {
        const errAnim = box.animate(0.2, AnimationCurve.Linear, () => {
          throw new Error('NITRO_ANIM_TEST_ERROR')
        })
        errAnim.startAnimation()
      } catch {
        threwSync = true
      }
      stage.removeChild(box)
      outcomes.push({
        name: 'partA2.callbackErrorDoesNotThrowSync',
        passed: !threwSync,
        detail: `threwSync=${String(threwSync)}`,
      })
    }
  }

  // requestAnimationFrame fires consecutive frames, honors cancelAnimationFrame, and restarts after idle
  {
    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
    const timestamps: number[] = []
    let cancelledFired = false

    const cancelId = requestAnimationFrame(() => {
      cancelledFired = true
    })
    cancelAnimationFrame(cancelId)

    const waitNextFrame = (timeoutMs: number): Promise<number | undefined> =>
      new Promise((resolve) => {
        let settled = false
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true
            resolve(undefined)
          }
        }, timeoutMs)
        requestAnimationFrame((ts: number) => {
          if (!settled) {
            settled = true
            clearTimeout(timer)
            resolve(ts)
          }
        })
      })

    for (let i = 0; i < 3; i += 1) {
      const ts = await waitNextFrame(800)
      if (ts !== undefined) {
        timestamps.push(ts)
      }
    }

    // Let the scheduler go idle and verify a new rAF restarts the display link cleanly
    await sleep(80)
    const restartedTs = await waitNextFrame(800)
    if (restartedTs !== undefined) {
      timestamps.push(restartedTs)
    }

    let monotonic = timestamps.length === 4
    for (let i = 1; i < timestamps.length; i += 1) {
      const prev = timestamps[i - 1]
      const curr = timestamps[i]
      if (prev === undefined || curr === undefined || !Number.isFinite(curr) || curr < prev) {
        monotonic = false
      }
    }

    outcomes.push({
      name: 'parity.raf.framesCancelAndRestart',
      passed: !cancelledFired && timestamps.length === 4 && monotonic,
      detail: `frames=${timestamps.length}, cancelledFired=${String(cancelledFired)}, monotonic=${String(monotonic)}, ts=[${timestamps.map((t) => t.toFixed(1)).join(',')}]`,
    })
  }

  rootView.removeChild(stage)
  return outcomes
}
