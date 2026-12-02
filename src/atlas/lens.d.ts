export interface LensState {
  /** Current zoom multiplier, clamped to 1–4. */
  readonly scale: number
  /** Current visual horizontal translation in CSS pixels. */
  readonly x: number
  /** Current visual vertical translation in CSS pixels. */
  readonly y: number
}

export interface LensController {
  /** Multiply the current zoom, anchored at the viewport center. */
  zoomBy(factor: number): void
  /** Return to 1× zoom and a centered surface. */
  reset(): void
  /** Move the surface by visual CSS pixels; movement is clamped to its bounds. */
  panBy(dx: number, dy: number): void
  /** Read a snapshot of the current zoom and pan state. */
  getState(): LensState
  /** Apply an exact zoom/pan snapshot, clamped to this viewport's bounds. */
  setState(state: LensState): void
  /** Listen for zoom/pan changes; returns an unsubscribe function. */
  subscribe(listener: (state: LensState) => void): () => void
  /** Remove listeners, observers, classes, and inline styles installed by the lens. */
  destroy(): void
}

/**
 * Attach native pointer, pinch, keyboard, and resize behavior to a direct-child surface.
 * The viewport receives the `evidence-lens` class and the surface receives
 * `evidence-lens__surface`.
 */
export function attachLens(viewport: HTMLElement, surface: HTMLElement): LensController
