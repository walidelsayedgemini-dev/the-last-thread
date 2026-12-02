const MIN_SCALE = 1
const MAX_SCALE = 4
const MOVE_THRESHOLD = 6
const KEYBOARD_PAN = 32

/**
 * Attach a bounded evidence zoom/pan interaction to a viewport and its direct-child surface.
 * The surface is transformed around its center; callers keep ownership of semantic hotspots.
 *
 * @param {HTMLElement} viewport
 * @param {HTMLElement} surface
 * @returns {LensController}
 */
export function attachLens(viewport, surface) {
  if (!isElement(viewport) || !isElement(surface)) {
    throw new TypeError('attachLens expects two HTMLElement elements')
  }
  if (surface.parentElement !== viewport) {
    throw new Error('The lens surface must be a direct child of the viewport')
  }

  const viewportHadClass = viewport.classList.contains('evidence-lens')
  const surfaceHadClass = surface.classList.contains('evidence-lens__surface')
  const previousTransform = surface.style.transform
  const previousTransformOrigin = surface.style.transformOrigin
  const viewportHadTabIndex = viewport.hasAttribute('tabindex')
  const previousTabIndex = viewport.getAttribute('tabindex')
  const windowRef = viewport.ownerDocument.defaultView

  viewport.classList.add('evidence-lens')
  surface.classList.add('evidence-lens__surface')
  surface.style.transformOrigin = 'center center'
  if (!viewportHadTabIndex) viewport.tabIndex = 0

  let scale = 1
  let x = 0
  let y = 0
  let destroyed = false
  let suppressNextClick = false
  let suppressTimer = 0
  let resizeObserver = null
  const listeners = new Set()

  /** @type {Map<number, PointerSnapshot>} */
  const pointers = new Map()
  /** @type {PinchSnapshot | null} */
  let pinch = null
  let moved = false
  let hadPinch = false

  const render = () => {
    if (destroyed) return
    surface.style.transform = `translate3d(${round(x)}px, ${round(y)}px, 0) scale(${round(scale, 5)})`
    surface.dataset.lensScale = String(round(scale, 5))
    const state = { scale, x, y }
    for (const listener of listeners) listener(state)
  }

  const viewportMetrics = () => {
    const viewportRect = viewport.getBoundingClientRect()
    const width = viewport.clientWidth || viewportRect.width
    const height = viewport.clientHeight || viewportRect.height
    const surfaceRect = surface.getBoundingClientRect()
    const surfaceWidth = surface.clientWidth || surface.offsetWidth || (surfaceRect.width ? surfaceRect.width / scale : width)
    const surfaceHeight = surface.clientHeight || surface.offsetHeight || (surfaceRect.height ? surfaceRect.height / scale : height)
    return {
      left: viewportRect.left,
      top: viewportRect.top,
      width: Math.max(0, width),
      height: Math.max(0, height),
      surfaceWidth: Math.max(0, surfaceWidth),
      surfaceHeight: Math.max(0, surfaceHeight),
    }
  }

  const clampTranslation = (nextX, nextY, nextScale = scale) => {
    const metrics = viewportMetrics()
    const maxX = Math.max(0, (metrics.surfaceWidth * nextScale - metrics.width) / 2)
    const maxY = Math.max(0, (metrics.surfaceHeight * nextScale - metrics.height) / 2)
    return {
      x: clamp(nextX, -maxX, maxX),
      y: clamp(nextY, -maxY, maxY),
    }
  }

  const commit = (nextScale, nextX, nextY) => {
    scale = clamp(nextScale, MIN_SCALE, MAX_SCALE)
    const translation = clampTranslation(nextX, nextY, scale)
    x = translation.x
    y = translation.y
    render()
  }

  const zoomAt = (nextScale, focalX, focalY) => {
    const metrics = viewportMetrics()
    const targetScale = clamp(nextScale, MIN_SCALE, MAX_SCALE)
    const ratio = targetScale / scale
    const localFocalX = focalX - metrics.left
    const localFocalY = focalY - metrics.top
    const centerX = metrics.width / 2
    const centerY = metrics.height / 2
    const nextX = localFocalX - centerX - ratio * (localFocalX - centerX - x)
    const nextY = localFocalY - centerY - ratio * (localFocalY - centerY - y)
    commit(targetScale, nextX, nextY)
  }

  const zoomAtViewportCenter = (nextScale) => {
    const metrics = viewportMetrics()
    zoomAt(nextScale, metrics.left + metrics.width / 2, metrics.top + metrics.height / 2)
  }

  const pan = (dx, dy) => {
    if (destroyed) return
    commit(scale, x + finiteOrZero(dx), y + finiteOrZero(dy))
  }

  const clearSuppression = () => {
    suppressNextClick = false
    if (suppressTimer) {
      clearTimeout(suppressTimer)
      suppressTimer = 0
    }
  }

  const suppressClick = () => {
    suppressNextClick = true
    if (suppressTimer) clearTimeout(suppressTimer)
    // A native click follows pointerup. Keep the guard briefly in case the browser dispatches it later,
    // then clear it so an unrelated caller-triggered click is never swallowed.
    suppressTimer = setTimeout(clearSuppression, 500)
  }

  const pointerPair = () => {
    const pair = [...pointers.values()].slice(0, 2)
    if (pair.length !== 2) return null
    const first = pair[0]
    const second = pair[1]
    const center = {
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
    }
    return {
      ids: [first.id, second.id],
      center,
      distance: Math.hypot(second.x - first.x, second.y - first.y),
    }
  }

  const markMovement = (distance) => {
    if (distance >= MOVE_THRESHOLD) moved = true
  }

  const onPointerDown = (event) => {
    if (destroyed || pointers.has(event.pointerId)) return
    if (event.button !== undefined && event.button !== 0) return
    if (pointers.size === 0) {
      moved = false
      hadPinch = false
      clearSuppression()
    }
    if (pointers.size >= 2) return

    pointers.set(event.pointerId, {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
    })
    try {
      viewport.setPointerCapture(event.pointerId)
    } catch {
      // Pointer capture can fail for synthetic events or a detached test fixture.
    }

    if (pointers.size === 2) {
      hadPinch = true
      pinch = pointerPair()
      if (event.cancelable) event.preventDefault()
    }
  }

  const onPointerMove = (event) => {
    const pointer = pointers.get(event.pointerId)
    if (!pointer || destroyed) return
    pointer.x = event.clientX
    pointer.y = event.clientY

    if (pointers.size >= 2) {
      const current = pointerPair()
      if (!current || !pinch) return
      const centerDelta = Math.hypot(current.center.x - pinch.center.x, current.center.y - pinch.center.y)
      markMovement(Math.max(centerDelta, Math.abs(current.distance - pinch.distance)))
      const metrics = viewportMetrics()
      const ratio = pinch.distance > 0 ? current.distance / pinch.distance : 1
      const targetScale = clamp(scale * ratio, MIN_SCALE, MAX_SCALE)
      const actualRatio = targetScale / scale
      const previousLocalX = pinch.center.x - metrics.left
      const previousLocalY = pinch.center.y - metrics.top
      const currentLocalX = current.center.x - metrics.left
      const currentLocalY = current.center.y - metrics.top
      const centerX = metrics.width / 2
      const centerY = metrics.height / 2
      const nextX = currentLocalX - centerX - actualRatio * (previousLocalX - centerX - x)
      const nextY = currentLocalY - centerY - actualRatio * (previousLocalY - centerY - y)
      commit(targetScale, nextX, nextY)
      pinch = current
      if (event.cancelable) event.preventDefault()
      return
    }

    // Use the previous point stored on the snapshot instead of the live pointer position.
    const previousX = pointer.lastX === undefined ? pointer.startX : pointer.lastX
    const previousY = pointer.lastY === undefined ? pointer.startY : pointer.lastY
    const totalDistance = Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY)
    markMovement(totalDistance)
    pointer.lastX = event.clientX
    pointer.lastY = event.clientY
    if (moved) {
      pan(event.clientX - previousX, event.clientY - previousY)
      if (event.cancelable) event.preventDefault()
    }
  }

  const finishPointer = (event) => {
    if (!pointers.has(event.pointerId)) return
    pointers.delete(event.pointerId)
    try {
      if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId)
    } catch {
      // The capture may already have been released by the browser.
    }

    if (moved || hadPinch) suppressClick()
    if (pointers.size >= 2) {
      pinch = pointerPair()
      return
    }
    if (pointers.size === 1) {
      // Rebase a remaining finger so lifting one finger never creates a pan jump.
      const remaining = pointers.values().next().value
      if (remaining) {
        remaining.lastX = remaining.x
        remaining.lastY = remaining.y
      }
      pinch = null
      return
    }

    pinch = null
    if (!moved && !hadPinch) clearSuppression()
  }

  const onClickCapture = (event) => {
    if (!suppressNextClick) return
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
    clearSuppression()
  }

  const onLostCapture = (event) => {
    finishPointer(event)
  }

  const onKeyDown = (event) => {
    if (destroyed || event.target !== viewport) return
    if (event.key === '+' || event.key === '=') {
      event.preventDefault()
      zoomAtViewportCenter(scale * 1.25)
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault()
      zoomAtViewportCenter(scale / 1.25)
    } else if (event.key === '0') {
      event.preventDefault()
      commit(1, 0, 0)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      pan(-KEYBOARD_PAN, 0)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      pan(KEYBOARD_PAN, 0)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      pan(0, -KEYBOARD_PAN)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      pan(0, KEYBOARD_PAN)
    }
  }

  const onResize = () => {
    if (destroyed) return
    const translation = clampTranslation(x, y, scale)
    x = translation.x
    y = translation.y
    render()
  }

  viewport.addEventListener('pointerdown', onPointerDown)
  viewport.addEventListener('pointermove', onPointerMove)
  viewport.addEventListener('pointerup', finishPointer)
  viewport.addEventListener('pointercancel', finishPointer)
  viewport.addEventListener('lostpointercapture', onLostCapture)
  viewport.addEventListener('click', onClickCapture, true)
  viewport.addEventListener('keydown', onKeyDown)

  const ResizeObserverCtor = windowRef?.ResizeObserver
  if (ResizeObserverCtor) {
    resizeObserver = new ResizeObserverCtor(onResize)
    resizeObserver.observe(viewport)
    resizeObserver.observe(surface)
  } else {
    windowRef?.addEventListener('resize', onResize)
  }

  render()

  /** @type {LensController} */
  const controller = {
    zoomBy(factor) {
      if (destroyed) return
      if (!Number.isFinite(factor) || factor <= 0) throw new RangeError('zoomBy factor must be a positive finite number')
      zoomAtViewportCenter(scale * factor)
    },
    reset() {
      if (!destroyed) commit(1, 0, 0)
    },
    panBy(dx, dy) {
      pan(dx, dy)
    },
    getState() {
      return { scale, x, y }
    },
    setState(state) {
      if (!destroyed) commit(state.scale, state.x, state.y)
    },
    subscribe(listener) {
      if (destroyed || typeof listener !== 'function') return () => {}
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      viewport.removeEventListener('pointerdown', onPointerDown)
      viewport.removeEventListener('pointermove', onPointerMove)
      viewport.removeEventListener('pointerup', finishPointer)
      viewport.removeEventListener('pointercancel', finishPointer)
      viewport.removeEventListener('lostpointercapture', onLostCapture)
      viewport.removeEventListener('click', onClickCapture, true)
      viewport.removeEventListener('keydown', onKeyDown)
      if (resizeObserver) resizeObserver.disconnect()
      else windowRef?.removeEventListener('resize', onResize)
      clearSuppression()
      for (const pointerId of pointers.keys()) {
        try {
          if (viewport.hasPointerCapture(pointerId)) viewport.releasePointerCapture(pointerId)
        } catch {
          // The browser may have released the capture already.
        }
      }
      pointers.clear()
      listeners.clear()
      surface.style.transform = previousTransform
      surface.style.transformOrigin = previousTransformOrigin
      delete surface.dataset.lensScale
      if (!viewportHadClass) viewport.classList.remove('evidence-lens')
      if (!surfaceHadClass) surface.classList.remove('evidence-lens__surface')
      if (!viewportHadTabIndex) {
        if (previousTabIndex === null) viewport.removeAttribute('tabindex')
        else viewport.setAttribute('tabindex', previousTabIndex)
      }
    },
  }

  return controller
}

function isElement(value) {
  return Boolean(value && value.nodeType === 1 && value.classList && value.style && typeof value.addEventListener === 'function')
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function finiteOrZero(value) {
  return Number.isFinite(value) ? value : 0
}

function round(value, digits = 2) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}
