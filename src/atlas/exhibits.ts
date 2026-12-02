import './exhibits.css'

export const EXHIBIT_LOCATION_IDS = ['ch04-p01', 'ch06-p10', 'ch08-p20'] as const

type Placement = Array<number | null>

type ExhibitSpec = {
  title: string
  eyebrow: string
  description: string
  build: (root: HTMLElement) => void
}

const EXHIBIT_SPECS: Record<(typeof EXHIBIT_LOCATION_IDS)[number], ExhibitSpec> = {
  'ch04-p01': {
    eyebrow: 'الفصل الرابع · رصيف فَجْر الخشب',
    title: 'ختم قصاصة الرحلة',
    description: 'قصاصة فيها 07→12، والساعة 18:20، ونقطة حبر زرقا ناحية 12. ركّب كل علامة في موضعها من غير ما تحوّل الزوج لمبلغ.',
    build: buildTicketPunch,
  },
  'ch06-p10': {
    eyebrow: 'الفصل السادس · مخزن الغزل المقلوب',
    title: 'فكّ شبكة الغزل',
    description: 'الشبكة المنسوجة فيها أزرق وطوبي ونيلي. وزّع الخيوط على مفاتيحها: خط السير، أربع محطات، وأسماء الركّاب.',
    build: buildTextileStrands,
  },
  'ch08-p20': {
    eyebrow: 'الفصل الثامن · دار حفظ المدينة',
    title: 'سُلّم أدلة المحطة',
    description: 'رتّب الأدلة من الأقدم للأحدث: الشريط، الشهادة، القصاصة، ثم إيصال جمع الوحدات. الأسماء محجوبة؛ الساعة هي اللي تقود الترتيب.',
    build: buildStationTimeline,
  },
}

/** Pure check for the three positions on the ch04 ticket. */
export function evaluateTicketPunch(placement: readonly (number | null)[]): boolean {
  return placement.length === 3 && placement.every((value, index) => value === index)
}

/** Pure check for the ch06 colour-to-function mapping. */
export function evaluateTextileStrands(placement: readonly (number | null)[]): boolean {
  return placement.length === 3 && placement.every((value, index) => value === index)
}

/** Pure check for the ch08 chronological evidence order. */
export function evaluateStationChronology(order: readonly string[]): boolean {
  return order.join('|') === '18:40|19:03|19:08|19:12'
}

/**
 * Creates an optional field-test exhibit. It never imports chapter content or changes game progress.
 * Unknown locations deliberately return null so callers can attach this only where wanted.
 */
export function makeExhibit(locationId: string): HTMLElement | null {
  const spec = EXHIBIT_SPECS[locationId as keyof typeof EXHIBIT_SPECS]
  if (!spec || typeof document === 'undefined') return null

  const root = document.createElement('section')
  root.className = 'atlas-exhibit'
  root.dataset.locationId = locationId
  root.dataset.state = 'idle'
  root.dir = 'rtl'

  const titleId = `atlas-exhibit-title-${locationId}`
  const statusId = `atlas-exhibit-status-${locationId}`
  root.setAttribute('aria-labelledby', titleId)
  root.setAttribute('aria-describedby', statusId)

  const header = document.createElement('header')
  header.className = 'atlas-exhibit-header'
  const eyebrow = document.createElement('p')
  eyebrow.className = 'atlas-exhibit-eyebrow'
  eyebrow.textContent = spec.eyebrow
  const title = document.createElement('h2')
  title.className = 'atlas-exhibit-title'
  title.id = titleId
  title.textContent = spec.title
  header.append(eyebrow, title)

  const optional = document.createElement('p')
  optional.className = 'atlas-exhibit-optional'
  optional.textContent = 'اختياري · تمرين ميداني صغير — مش بوابة للتقدم وممكن تتجاهله في أي وقت.'

  const description = document.createElement('p')
  description.className = 'atlas-exhibit-description'
  description.textContent = spec.description

  const stage = document.createElement('div')
  stage.className = 'atlas-exhibit-stage'
  stage.setAttribute('aria-label', 'مساحة التمرين')
  root.append(header, optional, description, stage)

  const status = document.createElement('p')
  status.className = 'atlas-exhibit-status'
  status.id = statusId
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.textContent = 'لسه ما بدأتش. اختار علامة أو دليل، وبعدها استخدم الخانة المناسبة.'
  root.append(status)

  spec.build(root)
  return root
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  if (className) element.className = className
  if (text !== undefined) element.textContent = text
  return element
}

function action(label: string, className = 'atlas-exhibit-button'): HTMLButtonElement {
  const button = node('button', className, label)
  button.type = 'button'
  return button
}

function statusOf(root: HTMLElement, text: string, state: 'idle' | 'active' | 'retry' | 'solved' = 'active'): void {
  root.dataset.state = state
  const status = root.querySelector<HTMLElement>('.atlas-exhibit-status')
  if (status) status.textContent = text
}

function controlBar(
  root: HTMLElement,
  check: () => void,
  retry: () => void,
  reset: () => void,
): void {
  const controls = node('div', 'atlas-exhibit-controls')
  const checkButton = action('راجِع الترتيب', 'atlas-exhibit-button atlas-exhibit-button-primary')
  const retryButton = action('جرّب تاني', 'atlas-exhibit-button')
  const resetButton = action('ابدأ من الأول', 'atlas-exhibit-button atlas-exhibit-button-quiet')
  checkButton.addEventListener('click', check)
  retryButton.addEventListener('click', retry)
  resetButton.addEventListener('click', reset)
  controls.append(checkButton, retryButton, resetButton)
  root.append(controls)
}

function clearPressed(root: HTMLElement, selector: string): void {
  root.querySelectorAll<HTMLButtonElement>(selector).forEach(button => button.setAttribute('aria-pressed', 'false'))
}

function buildTicketPunch(root: HTMLElement): void {
  const placement: Placement = [null, null, null]
  let selectedPiece: number | null = null
  const stage = root.querySelector<HTMLElement>('.atlas-exhibit-stage')!

  const instruction = node('p', 'atlas-exhibit-instruction', 'اختار قصاصة من الرف، وبعدها دوس على خانة الورقة اللي تناسبها.')
  const workspace = node('div', 'atlas-exhibit-workspace atlas-exhibit-ticket')
  const pieces = node('div', 'atlas-exhibit-pieces')
  pieces.setAttribute('role', 'list')
  pieces.setAttribute('aria-label', 'علامات القصاصة')
  const pieceLabels = ['نقطة الحبر الزرقا', 'الزوج 07→12', 'الساعة 18:20']
  const slots = node('div', 'atlas-exhibit-slots')
  slots.setAttribute('role', 'list')
  slots.setAttribute('aria-label', 'خانات القصاصة')
  const slotLabels = ['طرف 12', 'جسم القصاصة', 'سطر الوقت']
  const slotButtons: HTMLButtonElement[] = []
  const pieceButtons: HTMLButtonElement[] = []

  const render = (): void => {
    pieceButtons.forEach((button, index) => {
      const placed = placement.includes(index)
      button.setAttribute('aria-pressed', String(selectedPiece === index))
      button.classList.toggle('is-placed', placed)
      button.textContent = placed ? `✓ ${pieceLabels[index]}` : pieceLabels[index]
    })
    slotButtons.forEach((button, index) => {
      const piece = placement[index]
      button.textContent = piece === null ? `حط هنا: ${slotLabels[index]}` : `${slotLabels[index]} · ${pieceLabels[piece]}`
      button.dataset.piece = piece === null ? '' : String(piece)
      button.setAttribute('aria-label', piece === null ? `خانة ${slotLabels[index]} فاضية` : `خانة ${slotLabels[index]} فيها ${pieceLabels[piece]}`)
    })
    root.dataset.placement = placement.map(value => value === null ? 'empty' : String(value)).join('|')
  }

  pieceLabels.forEach((label, index) => {
    const button = action(label, 'atlas-exhibit-piece')
    button.setAttribute('aria-pressed', 'false')
    button.setAttribute('aria-label', `اختار ${label} من القصاصة`)
    button.addEventListener('click', () => {
      selectedPiece = selectedPiece === index ? null : index
      clearPressed(root, '.atlas-exhibit-piece')
      if (selectedPiece !== null) pieceButtons[selectedPiece].setAttribute('aria-pressed', 'true')
      statusOf(root, selectedPiece === null ? 'اختار علامة، وبعدها خانتها.' : `${label} اتحدد. دلوقتي اختار خانتها في الورقة.`)
      render()
    })
    pieceButtons.push(button)
    pieces.append(button)
  })

  slotLabels.forEach((label, index) => {
    const button = action(`حط هنا: ${label}`, 'atlas-exhibit-slot')
    button.setAttribute('aria-label', `خانة ${label} فاضية`)
    button.addEventListener('click', () => {
      if (selectedPiece === null) {
        statusOf(root, `اختار علامة الأول عشان تحطها في خانة ${label}.`)
        return
      }
      const previousSlot = placement.indexOf(selectedPiece)
      if (previousSlot >= 0) placement[previousSlot] = null
      const displaced = placement[index]
      placement[index] = selectedPiece
      selectedPiece = displaced
      statusOf(root, displaced === null ? `${pieceLabels[placement[index]!]} اتحطت في خانة ${label}.` : `الخانة اتبدلت. اختار الخيط اللي اتشال وحطه في مكانه.`)
      render()
    })
    slotButtons.push(button)
    slots.append(button)
  })

  workspace.append(pieces, slots)
  stage.append(instruction, workspace)
  const reset = (): void => {
    placement.fill(null)
    selectedPiece = null
    clearPressed(root, '.atlas-exhibit-piece')
    render()
    statusOf(root, 'اتمسحت المحاولة. اختار علامة وبعدين خانتها.', 'idle')
  }
  const check = (): void => {
    if (evaluateTicketPunch(placement)) {
      statusOf(root, 'تمام — الأزرق ناحية 12، والزوج رحلة، والساعة 18:20. التمرين اتقفل على قراءة متماسكة.', 'solved')
    } else {
      statusOf(root, 'لسه مش راكب كله، بس مفيش خصم ولا عقوبة. جرّب تاني أو ابدأ من الأول.', 'retry')
    }
  }
  controlBar(root, check, reset, reset)
  render()
}

function buildTextileStrands(root: HTMLElement): void {
  const placement: Placement = [null, null, null]
  let selectedStrand: number | null = null
  const stage = root.querySelector<HTMLElement>('.atlas-exhibit-stage')!
  const instruction = node('p', 'atlas-exhibit-instruction', 'اختار لون الخيط، وبعدها دوس على وظيفته في مفتاح الشبكة. تقدر تبدّل أي خيط قبل المراجعة.')
  const workspace = node('div', 'atlas-exhibit-workspace atlas-exhibit-textile')
  const strands = node('div', 'atlas-exhibit-pieces')
  strands.setAttribute('role', 'list')
  strands.setAttribute('aria-label', 'خيوط الشبكة')
  const strandLabels = ['الخيط الأزرق', 'الخيط الطوبي', 'الخيط النيلي']
  const roleLabels = ['خط السير', 'أربع محطات', 'أسماء الركّاب']
  const strandButtons: HTMLButtonElement[] = []
  const roleButtons: HTMLButtonElement[] = []

  const render = (): void => {
    strandButtons.forEach((button, index) => {
      const placed = placement.includes(index)
      button.setAttribute('aria-pressed', String(selectedStrand === index))
      button.classList.toggle('is-placed', placed)
      button.textContent = placed ? `✓ ${strandLabels[index]}` : strandLabels[index]
    })
    roleButtons.forEach((button, index) => {
      const strand = placement[index]
      button.textContent = strand === null ? `الخانة: ${roleLabels[index]}` : `${roleLabels[index]} · ${strandLabels[strand]}`
      button.dataset.strand = strand === null ? '' : String(strand)
      button.setAttribute('aria-label', strand === null ? `خانة ${roleLabels[index]} فاضية` : `خانة ${roleLabels[index]} فيها ${strandLabels[strand]}`)
    })
    root.dataset.placement = placement.map(value => value === null ? 'empty' : String(value)).join('|')
  }

  strandLabels.forEach((label, index) => {
    const button = action(label, `atlas-exhibit-piece atlas-exhibit-strand strand-${index}`)
    button.setAttribute('aria-pressed', 'false')
    button.setAttribute('aria-label', `اختار ${label} من شبكة الغزل`)
    button.addEventListener('click', () => {
      selectedStrand = selectedStrand === index ? null : index
      clearPressed(root, '.atlas-exhibit-strand')
      if (selectedStrand !== null) strandButtons[selectedStrand].setAttribute('aria-pressed', 'true')
      statusOf(root, selectedStrand === null ? 'اختار لون، وبعدها وظيفته.' : `${label} اتحدد. اختار وظيفته في مفتاح الشبكة.`)
      render()
    })
    strandButtons.push(button)
    strands.append(button)
  })

  roleLabels.forEach((label, index) => {
    const button = action(`الخانة: ${label}`, 'atlas-exhibit-slot atlas-exhibit-role')
    button.setAttribute('aria-label', `خانة ${label} فاضية`)
    button.addEventListener('click', () => {
      if (selectedStrand === null) {
        statusOf(root, `اختار خيط الأول عشان تحطه في خانة ${label}.`)
        return
      }
      const previousSlot = placement.indexOf(selectedStrand)
      if (previousSlot >= 0) placement[previousSlot] = null
      const displaced = placement[index]
      placement[index] = selectedStrand
      selectedStrand = displaced
      statusOf(root, displaced === null ? `${strandLabels[placement[index]!]} اتحط في خانة ${label}.` : 'الخانة اتبدلت. كمّل ترتيب الخيوط بهدوء.')
      render()
    })
    roleButtons.push(button)
    workspace.append(button)
  })

  workspace.prepend(strands)
  stage.append(instruction, workspace)
  const reset = (): void => {
    placement.fill(null)
    selectedStrand = null
    clearPressed(root, '.atlas-exhibit-strand')
    render()
    statusOf(root, 'اتمسحت المحاولة. ارجع فكّ مفتاح الألوان واحدة واحدة.', 'idle')
  }
  const check = (): void => {
    if (evaluateTextileStrands(placement)) {
      statusOf(root, 'تمام — الأزرق للسير، الطوبي للمحطات الأربع، والنيلي لأسماء الركّاب. الشبكة اتقرت من غير تخمين أسماء.', 'solved')
    } else {
      statusOf(root, 'في خيط أو أكتر لسه في غير مكانه. ولا حاجة ضاعت؛ جرّب تاني أو ابدأ من الأول.', 'retry')
    }
  }
  controlBar(root, check, reset, reset)
  render()
}

function buildStationTimeline(root: HTMLElement): void {
  const initialOrder = ['19:12', '19:08', '19:03', '18:40']
  let order = [...initialOrder]
  const evidence: Record<string, string> = {
    '18:40': 'الشريط — سكتة سبع نبضات بعد كلمة «الاسم»',
    '19:03': 'الشهادة — أول بطاقة في سجل الوصول',
    '19:08': 'القصاصة — وصلت بعد الشهادة',
    '19:12': 'الإيصال — جمع الوحدات وحجب الأسماء',
  }
  const stage = root.querySelector<HTMLElement>('.atlas-exhibit-stage')!
  const instruction = node('p', 'atlas-exhibit-instruction', 'اختار بطاقة، وحرّكها لفوق أو لتحت بالزرار. ده بديل لمس/كيبورد كامل، مش محتاج سحب.')
  const list = node('div', 'atlas-exhibit-timeline')
  list.setAttribute('role', 'list')
  list.setAttribute('aria-label', 'أدلة مرتبة زمنياً')
  stage.append(instruction, list)

  const render = (): void => {
    list.replaceChildren()
    order.forEach((time, index) => {
      const row = node('article', 'atlas-exhibit-evidence')
      row.dataset.time = time
      row.setAttribute('role', 'listitem')
      const rank = node('span', 'atlas-exhibit-rank', String(index + 1))
      rank.setAttribute('aria-hidden', 'true')
      const card = node('button', 'atlas-exhibit-evidence-card')
      card.type = 'button'
      card.setAttribute('aria-label', `اختار دليل الساعة ${time}: ${evidence[time]}`)
      card.setAttribute('aria-pressed', 'false')
      card.append(node('strong', undefined, time), node('span', undefined, evidence[time]))
      const movement = node('div', 'atlas-exhibit-movement')
      const up = action('طلّعه قبل', 'atlas-exhibit-move')
      const down = action('نزّله بعد', 'atlas-exhibit-move')
      up.disabled = index === 0
      down.disabled = index === order.length - 1
      up.setAttribute('aria-label', `حرّك دليل ${time} قبل`)
      down.setAttribute('aria-label', `حرّك دليل ${time} بعد`)
      up.addEventListener('click', () => move(index, -1))
      down.addEventListener('click', () => move(index, 1))
      card.addEventListener('click', () => {
        clearPressed(root, '.atlas-exhibit-evidence-card')
        card.setAttribute('aria-pressed', 'true')
        statusOf(root, `دليل ${time} اتحدد. استخدم طلّعه قبل أو نزّله بعد لو محتاج.`)
      })
      movement.append(up, down)
      row.append(rank, card, movement)
      list.append(row)
    })
    root.dataset.order = order.join('|')
  }

  const move = (index: number, delta: number): void => {
    const destination = index + delta
    if (destination < 0 || destination >= order.length) return
    const moved = order[index]
    const next = order[destination]
    ;[order[index], order[destination]] = [next, moved]
    render()
    statusOf(root, `دليل ${moved} اتحرك. ${next} بقى في مكانه الجديد؛ راجع السلم لما تخلص.`)
  }

  const reset = (): void => {
    order = [...initialOrder]
    render()
    statusOf(root, 'اتمسح الترتيب ورجعنا للبطاقات المختلطة. جرّب من غير استعجال.', 'idle')
  }
  const check = (): void => {
    if (evaluateStationChronology(order)) {
      statusOf(root, 'تمام — 18:40 ثم 19:03 ثم 19:08 ثم 19:12. الترتيب يحفظ الأدلة من غير ما يخترع اسم.', 'solved')
    } else {
      statusOf(root, 'الزمن لسه مش متسلسل. مفيش عقوبة؛ حرّك بطاقة أو اضغط جرّب تاني.', 'retry')
    }
  }
  controlBar(root, check, reset, reset)
  render()
}
