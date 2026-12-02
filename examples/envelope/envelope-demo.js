import { attachLens } from '../../src/atlas/lens.js'

const viewport = document.querySelector('#envelope-viewport')
const surface = document.querySelector('#envelope-surface')
const image = document.querySelector('#envelope-image')
const sideStatus = document.querySelector('#side-status')
const sideReadout = document.querySelector('#side-readout')
const instructionSide = document.querySelector('#instruction-side')
const zoomReadout = document.querySelector('#zoom-readout')
const flipButton = document.querySelector('[data-action="flip"]')

const sides = {
  front: {
    src: '../../src/atlas/objects/envelope-front.webp',
    alt: 'الوجه الأمامي لظرف ورقي بني ملفوف بخيط أحمر',
    label: 'الوجه الأمامي',
    shortLabel: 'أمام',
  },
  back: {
    src: '../../src/atlas/objects/envelope-back.webp',
    alt: 'الوجه الخلفي لظرف ورقي بني تظهر عليه عقدة الخيط وآثار الورق',
    label: 'الوجه الخلفي',
    shortLabel: 'خلف',
  },
}

let currentSide = 'front'
const lens = attachLens(viewport, surface)

function syncReadout() {
  const { scale } = lens.getState()
  zoomReadout.textContent = `${formatScale(scale)}×`
}

function formatScale(scale) {
  return Number.isInteger(scale) ? String(scale) : scale.toFixed(1)
}

function setSide(side) {
  currentSide = side
  const copy = sides[side]
  surface.classList.add('is-changing')
  image.src = copy.src
  image.alt = copy.alt
  sideStatus.textContent = copy.label
  sideReadout.textContent = copy.shortLabel
  instructionSide.textContent = copy.label.replace('الوجه ', '')
  flipButton.setAttribute('aria-label', `قلب إلى ${side === 'front' ? 'الوجه الخلفي' : 'الوجه الأمامي'}`)
  window.setTimeout(() => surface.classList.remove('is-changing'), 380)
}

function flip() {
  setSide(currentSide === 'front' ? 'back' : 'front')
  lens.reset()
  syncReadout()
}

document.querySelector('[data-action="zoom-in"]').addEventListener('click', () => {
  lens.zoomBy(1.25)
  syncReadout()
})

document.querySelector('[data-action="zoom-out"]').addEventListener('click', () => {
  lens.zoomBy(0.8)
  syncReadout()
})

document.querySelector('[data-action="reset"]').addEventListener('click', () => {
  lens.reset()
  syncReadout()
})

flipButton.addEventListener('click', flip)

viewport.addEventListener('wheel', (event) => {
  event.preventDefault()
  lens.zoomBy(event.deltaY < 0 ? 1.12 : 0.89)
  syncReadout()
}, { passive: false })

viewport.addEventListener('keydown', syncReadout)

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLButtonElement) return
  if (event.key.toLowerCase() === 'f') {
    event.preventDefault()
    flip()
  }
})

viewport.addEventListener('pointerup', syncReadout)
viewport.addEventListener('pointercancel', syncReadout)

// Keep the small status badge in step with pointer/pinch interaction from attachLens.
function watchZoom() {
  syncReadout()
  window.requestAnimationFrame(watchZoom)
}
watchZoom()
