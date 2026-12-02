import { Platform } from 'nitro-ui-core'
import {
  AnimationCurve,
  getViewLayoutNode,
  ViewController,
  type ViewSpec,
  type Window as HybridWindow,
} from 'nitro-ui-renderer'
import { Application, Fonts, ImageFactory, ImageLoader, Label, ScrollView } from 'nitro-ui-renderer/hybrids'

export interface CheckOutcome {
  name: string
  passed: boolean
  detail: string
}

function approxEqual(actual: number, expected: number, epsilon: number = 0.5): boolean {
  return Math.abs(actual - expected) <= epsilon
}

export async function runProgrammaticChecks(
  windowRef: HybridWindow,
  rootView: ViewSpec,
  bundledImageLoader: ImageLoader,
): Promise<CheckOutcome[]> {
  const outcomes: CheckOutcome[] = []

  // Part A #1: Center-pivoted transforms, resize stability, setScale(0) recovery, getFrameInWindow
  {
    const box = Application.createView()
    box.setFrame({ x: 50, y: 40, width: 100, height: 60 })
    rootView.appendChild(box)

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

    rootView.removeChild(box)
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

  // Part A #3: HybridScreen.brightness is NaN (not invented 1.0)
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
  }

  // Part A #10: Platform.select runtime error when macos key is omitted dynamically
  {
    const dynamicMap: { ios: string; android: string } = { ios: 'iOS', android: 'Android' }
    let errorMessage = ''
    try {
      Platform.select(dynamicMap)
    } catch (error) {
      errorMessage = String(error)
    }
    const macValue = Platform.select({ ios: 'iOS', android: 'Android', macos: 'macOS-ok' })
    outcomes.push({
      name: 'partA.10.platformSelectMacOS',
      passed: macValue === 'macOS-ok' && errorMessage.includes("without a 'macos' value"),
      detail: `macValue=${macValue}, missingKeyError=${errorMessage}`,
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

    const imageOk =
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
      detail: `raw=${raw.width}x${raw.height}/${raw.pixelFormat}, rot=${rotated.width}x${rotated.height}, crop=${cropped.width}x${cropped.height}, sym=${symbol.width.toFixed(0)}x${symbol.height.toFixed(0)}, bundled=${bundled.width.toFixed(0)}x${bundled.height.toFixed(0)}, file=${fromFile.width}x${fromFile.height}`,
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

  // Part B: Animator curve + spring start/pause/stop
  {
    const animView = Application.createView()
    animView.setFrame({ x: 0, y: 0, width: 40, height: 40 })
    rootView.appendChild(animView)

    const curveAnim = animView.animate(0.2, AnimationCurve.EaseInOut, () => {
      animView.setTranslation(80, 0, 0)
      animView.opacity = 0.5
    })
    curveAnim.startAnimation()
    curveAnim.pauseAnimation()
    curveAnim.startAnimation()
    curveAnim.stopAnimation(false)

    const springAnim = animView.animateSpring(0.25, 0.7, () => {
      animView.setTranslation(0, 0, 0)
      animView.opacity = 1
    })
    springAnim.startAnimation()
    springAnim.stopAnimation(true)

    const afterStopTx = animView.translation.x
    rootView.removeChild(animView)
    outcomes.push({
      name: 'partB.animatorLifecycle',
      passed: Number.isFinite(afterStopTx),
      detail: `afterStopTx=${afterStopTx.toFixed(2)}`,
    })
  }

  return outcomes
}
