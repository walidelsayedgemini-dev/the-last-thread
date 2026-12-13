import type { ExpeditionEpisode, ExpeditionThreadBoard } from './types'
import type { ExpeditionRun } from './progress'
import type { ThreadDossier, ThreadCard } from './threadData'
import { drawThreadMark } from './threadMarks'
import './threadDesk.css'

type Feedback = { text: string; kind: 'info' | 'success' | 'error' }
type RenderState = { zoomed: boolean; feedback: Feedback | null }

type ThreadCallbacks = {
  visit: (placeId: string) => void
  back: () => void
  afterLink?: () => HTMLElement
}

const MAX_HINTS = 2
const KIND_LABELS: Record<ThreadCard['kind'], string> = {
  ledger: 'سجل',
  stamp: 'ختم',
  ticket: 'بطاقة',
  map: 'خريطة',
  note: 'مذكرة',
}

function boardFor(run: ExpeditionRun, episodeId: string): ExpeditionThreadBoard {
  return run.progress.threadBoards[episodeId] ?? {
    inspected: [],
    picks: {},
    linked: false,
    hints: 0,
  }
}

function placeName(episode: ExpeditionEpisode, placeId: string): string {
  return episode.places.find(place => place.id === placeId)?.name ?? placeId
}

function button(
  label: string,
  action: string,
  onClick: () => void,
  options: { disabled?: boolean; placeId?: string; line?: number; pressed?: boolean; className?: string; ariaLabel?: string } = {},
): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'
  element.className = options.className ?? 'thread-button'
  element.textContent = label
  element.dataset.threadAction = action
  if (options.placeId) element.dataset.placeId = options.placeId
  if (options.line !== undefined) element.dataset.line = String(options.line)
  if (options.disabled) element.disabled = true
  if (options.pressed !== undefined) element.setAttribute('aria-pressed', String(options.pressed))
  if (options.ariaLabel) element.setAttribute('aria-label', options.ariaLabel)
  element.addEventListener('click', onClick)
  return element
}

function feedbackNode(feedback: Feedback | null): HTMLElement | null {
  if (!feedback) return null
  const node = document.createElement('p')
  node.className = `thread-feedback thread-feedback-${feedback.kind}`
  node.setAttribute('role', feedback.kind === 'error' ? 'alert' : 'status')
  node.setAttribute('aria-live', 'polite')
  node.tabIndex = -1
  node.textContent = feedback.text
  return node
}

function focusKey(element: Element | null): string {
  if (!(element instanceof HTMLElement) || !element.dataset.threadAction) return ''
  return [element.dataset.threadAction, element.dataset.placeId ?? '', element.dataset.line ?? ''].join('|')
}

function restoreFocus(root: HTMLElement, key: string, fallback: HTMLElement | null): void {
  const [action, placeId, line] = key.split('|')
  const target = key
    ? [...root.querySelectorAll<HTMLElement>('[data-thread-action]')].find(element =>
      element.dataset.threadAction === action &&
      (element.dataset.placeId ?? '') === placeId &&
      (element.dataset.line ?? '') === line &&
      !element.hasAttribute('disabled'),
    )
    : null
  ;(target ?? fallback)?.focus({ preventScroll: true })
}

function authoredFigure(card: ThreadCard, zoomed: boolean): HTMLElement {
  const figure = document.createElement('figure')
  figure.className = `thread-mark-figure${zoomed ? ' is-zoomed' : ''}`
  const mark = drawThreadMark(card.placeId)
  if (mark) {
    mark.classList.add('thread-authored-mark')
    mark.setAttribute('role', 'img')
    mark.removeAttribute('aria-hidden')
    mark.setAttribute('aria-label', `العلامة الأصلية لورقة «${card.title}»: ${card.mark}`)
    mark.setAttribute('data-place-id', card.placeId)
    figure.append(mark)
    const caption = document.createElement('figcaption')
    caption.textContent = card.mark
    figure.append(caption)
  } else {
    const unavailable = document.createElement('figcaption')
    unavailable.textContent = 'لا يتوفر رسم مؤلف لهذه الورقة.'
    figure.append(unavailable)
  }
  return figure
}

function lineChoices(
  card: ThreadCard,
  selectedLine: number | undefined,
  selectedCount: number,
  linked: boolean,
  onPick: (line: number) => void,
  onRemove: () => void,
): HTMLElement {
  const fieldset = document.createElement('fieldset')
  fieldset.className = 'thread-lines'
  const legend = document.createElement('legend')
  legend.textContent = selectedCount >= 2 && selectedLine === undefined
    ? 'اكتملت القراءتان؛ بدّل قراءة مختارة بدل إضافة ثالثة.'
    : 'اختر القراءة الأقوى التي تجيب عن السؤال من هذه الورقة'
  fieldset.append(legend)
  const list = document.createElement('div')
  list.className = 'thread-line-list'
  card.lines.forEach((line, index) => {
    const isSelected = selectedLine === index
    const tooMany = selectedCount >= 2 && selectedLine === undefined
    list.append(button(`${index + 1}. ${line}`, 'line', () => onPick(index), {
      placeId: card.placeId,
      line: index,
      pressed: isSelected,
      disabled: linked || tooMany,
      className: `thread-line${isSelected ? ' is-selected' : ''}`,
      ariaLabel: `القراءة ${index + 1} من «${card.title}»: ${line}${isSelected ? '، مختارة' : ''}`,
    }))
  })
  fieldset.append(list)
  if (selectedLine !== undefined && !linked) {
    fieldset.append(button('امسح اختيار هذه الورقة', 'remove', onRemove, {
      placeId: card.placeId,
      className: 'thread-button thread-button-quiet thread-remove',
      ariaLabel: `امسح اختيار «${card.title}»`,
    }))
  }
  return fieldset
}

function selectedReadings(dossier: ThreadDossier, board: ExpeditionThreadBoard): HTMLElement | null {
  const selected = dossier.cards
    .map(card => ({ card, line: board.picks[card.placeId] }))
    .filter((item): item is { card: ThreadCard; line: number } => item.line !== undefined)
  if (selected.length !== 2) return null
  const section = document.createElement('section')
  section.className = 'thread-selected'
  section.setAttribute('aria-labelledby', 'thread-selected-title')
  const heading = document.createElement('h3')
  heading.id = 'thread-selected-title'
  heading.textContent = 'القراءتان المختارتان'
  section.append(heading)
  const readings = document.createElement('div')
  readings.className = 'thread-selected-readings'
  selected.forEach(({ card, line }) => {
    const item = document.createElement('article')
    item.className = 'thread-selected-reading'
    const title = document.createElement('h4')
    title.textContent = card.title
    const copy = document.createElement('p')
    copy.textContent = card.lines[line] ?? ''
    item.append(title, copy)
    readings.append(item)
  })
  const thread = document.createElement('span')
  thread.className = 'thread-red-thread'
  thread.setAttribute('aria-hidden', 'true')
  readings.append(thread)
  section.append(readings)
  return section
}

/** Render the archival evidence workbench for one expedition dossier. */
export function renderThreadDesk(
  episode: ExpeditionEpisode,
  dossier: ThreadDossier,
  run: ExpeditionRun,
  callbacks: ThreadCallbacks,
): HTMLElement {
  const state: RenderState = { zoomed: false, feedback: null }
  const root = document.createElement('section')
  root.className = 'thread-desk'
  root.dir = 'rtl'
  root.dataset.threadDesk = ''
  root.setAttribute('aria-labelledby', 'thread-desk-title')
  const content = document.createElement('div')
  content.className = 'thread-content-root'
  root.append(content)

  const placeVisited = (placeId: string): boolean => run.progress.visited.includes(placeId)
  const safely = (work: () => void, failure: string): boolean => {
    try { work(); return true } catch { state.feedback = { text: failure, kind: 'error' }; return false }
  }

  const render = (preserveFocus = true): void => {
    const key = preserveFocus ? focusKey(document.activeElement) : ''
    const scroller = root.closest('dialog')
    const scrollTop = scroller?.scrollTop ?? 0
    const board = boardFor(run, dossier.episodeId)
    if (board.linked) root.dataset.threadLinked = ''
    else delete root.dataset.threadLinked
    content.replaceChildren()

    const header = document.createElement('header')
    header.className = 'thread-header'
    const heading = document.createElement('h1')
    heading.id = 'thread-desk-title'
    heading.tabIndex = -1
    heading.dataset.expeditionHeading = ''
    heading.className = 'thread-heading'
    heading.textContent = dossier.title
    const dispatch = document.createElement('p')
    dispatch.className = 'thread-kicker'
    dispatch.textContent = dossier.dispatch
    const question = document.createElement('p')
    question.className = 'thread-question'
    question.textContent = dossier.question
    const headerActions = document.createElement('div')
    headerActions.className = 'thread-header-actions'
    headerActions.append(button('العودة إلى الرحلة', 'back', callbacks.back, { className: 'thread-button thread-button-quiet' }))
    header.append(dispatch, heading, question, headerActions)
    content.append(header)

    const instruction = document.createElement('p')
    instruction.className = 'thread-instruction'
    instruction.textContent = 'هذه السطور قراءات محتملة لا تصريحات حرفية كلها. افحص الأوراق، ثم اختر قراءتين قويتين تجيبان عن السؤال الدقيق؛ الوصلة الجيدة تنشأ من صلتهما معًا.'
    content.append(instruction)

    const workbench = document.createElement('div')
    workbench.className = `thread-workbench${state.zoomed ? ' is-zoomed' : ''}`
    const toolbar = document.createElement('div')
    toolbar.className = 'thread-toolbar'
    const inspected = dossier.cards.filter(card => board.inspected.includes(card.placeId)).length
    const picked = Object.keys(board.picks).length
    const status = document.createElement('p')
    status.className = 'thread-status'
    status.textContent = `${inspected} من ${dossier.cards.length} أوراق مفحوصة · ${picked} من قراءتين مختارتين`
    toolbar.append(status, button(state.zoomed ? 'الحجم الطبيعي' : 'كبّر العلامات', 'zoom', () => {
      state.zoomed = !state.zoomed
      render(true)
    }, { pressed: state.zoomed, className: 'thread-button thread-zoom-toggle', ariaLabel: state.zoomed ? 'أعد العلامات إلى الحجم الطبيعي' : 'كبّر العلامات لرؤية التفاصيل' }))
    workbench.append(toolbar)

    const cards = document.createElement('div')
    cards.className = 'thread-cards'
    dossier.cards.forEach((card, index) => {
      const visited = placeVisited(card.placeId)
      const inspectedCard = board.inspected.includes(card.placeId)
      const selectedLine = board.picks[card.placeId]
      const article = document.createElement('article')
      article.className = `thread-card${visited ? ' is-visited' : ' is-locked'}${inspectedCard ? ' is-inspected' : ''}${selectedLine !== undefined ? ' has-pick' : ''}`
      article.dataset.placeId = card.placeId
      const cardHeader = document.createElement('header')
      cardHeader.className = 'thread-card-header'
      const number = document.createElement('span')
      number.className = 'thread-card-number'
      number.setAttribute('aria-hidden', 'true')
      number.textContent = String(index + 1).padStart(2, '0')
      const label = document.createElement('div')
      const kind = document.createElement('p')
      kind.className = 'thread-card-kind'
      kind.textContent = KIND_LABELS[card.kind]
      const title = document.createElement('h2')
      title.textContent = card.title
      label.append(kind, title)
      cardHeader.append(number, label)
      article.append(cardHeader)
      const source = document.createElement('p')
      source.className = 'thread-source'
      source.textContent = `المصدر: ${placeName(episode, card.placeId)}`
      article.append(source)

      if (!visited) {
        const locked = document.createElement('div')
        locked.className = 'thread-locked'
        const copy = document.createElement('p')
        copy.textContent = `اذهب إلى «${placeName(episode, card.placeId)}» أولًا لفتح هذه الورقة.`
        locked.append(copy, button(`اذهب إلى ${placeName(episode, card.placeId)}`, 'visit', () => callbacks.visit(card.placeId), {
          placeId: card.placeId,
          className: 'thread-button thread-button-primary',
          ariaLabel: `اذهب إلى مكان المصدر ${placeName(episode, card.placeId)}`,
        }))
        article.append(locked)
      } else if (!inspectedCard) {
        const sealed = document.createElement('div')
        sealed.className = 'thread-sealed'
        const copy = document.createElement('p')
        copy.textContent = board.linked ? 'لسه تقدر تفحص الورقة دي وتقارنها باستنتاجك المحفوظ.' : 'افحص الورقة لقراءة سطورها.'
        sealed.append(copy, button('افحص الورقة', 'inspect', () => {
          if (safely(() => run.inspectThread(dossier.episodeId, card.placeId), 'تعذّر حفظ فحص الورقة.')) {
            state.feedback = { text: `أصبحت ورقة «${card.title}» مقروءة.`, kind: 'info' }
          }
          render(true)
        }, { placeId: card.placeId, className: 'thread-button thread-button-primary', ariaLabel: `افحص ورقة ${card.title}` }))
        article.append(sealed)
      } else {
        article.append(authoredFigure(card, state.zoomed))
        article.append(lineChoices(card, selectedLine, picked, board.linked, line => {
          if (safely(() => run.pickThread(dossier.episodeId, card.placeId, line), 'تعذّر حفظ القراءة.')) {
            state.feedback = { text: `حُفظت القراءة ${line + 1} من «${card.title}».`, kind: 'info' }
          }
          render(true)
        }, () => {
          if (safely(() => run.pickThread(dossier.episodeId, card.placeId, null), 'تعذّر مسح القراءة.')) {
            state.feedback = { text: `مُسحت قراءة «${card.title}» ويمكن اختيار غيرها.`, kind: 'info' }
          }
          render(true)
        }))
      }
      cards.append(article)
    })
    workbench.append(cards)

    const connect = document.createElement('section')
    connect.className = `thread-connect${board.linked ? ' is-linked' : ''}`
    connect.setAttribute('aria-labelledby', 'thread-connect-title')
    const connectHeading = document.createElement('h2')
    connectHeading.id = 'thread-connect-title'
    connectHeading.textContent = 'طاولة الوصل'
    const connectCopy = document.createElement('p')
    connectCopy.textContent = board.linked
      ? 'ثُبّتت الوصلة. يمكنك قراءة الأدلة، لكن لا يمكن تعديل الاختيارات.'
      : 'اختر قراءتين فقط تجيبان عن السؤال الدقيق. إذا فشلت الوصلة، سيظهر تلميح عام عمّا ينقصها دون كشف الإجابة.'
    connect.append(connectHeading, connectCopy)
    const readings = selectedReadings(dossier, board)
    if (readings) connect.append(readings)
    const actions = document.createElement('div')
    actions.className = 'thread-connect-actions'
    actions.append(button(board.linked ? 'الوصلة مثبتة' : 'اختبر الوصلة', 'link', () => {
      if (picked !== 2) {
        state.feedback = { text: 'اختر قراءتين مختلفتين بالضبط قبل اختبار الوصلة.', kind: 'error' }
      } else {
        let linked = false
        safely(() => { linked = run.linkThread(dossier.episodeId, dossier.solution) }, 'تعذّر اختبار الوصلة الآن.')
        state.feedback = linked
          ? { text: 'الوصلة صحيحة؛ ثُبّتت القراءتان في الملف.', kind: 'success' }
          : { text: 'هاتان القراءتان لا تجيبان عن السؤال معًا بعد. راجع ما الذي ينقصهما من صلة بالسؤال الدقيق، ثم بدّل إحدى القراءتين.', kind: 'error' }
      }
      render(true)
    }, { disabled: board.linked || picked !== 2, className: 'thread-button thread-button-primary', ariaLabel: board.linked ? 'الوصلة مثبتة' : 'اختبر الوصلة بين القراءتين' }))
    if (!board.linked && picked > 0) actions.append(button('امسح الاختيارات', 'remove', () => {
      safely(() => Object.keys(board.picks).forEach(placeId => run.pickThread(dossier.episodeId, placeId, null)), 'تعذّر مسح الاختيارات.')
      state.feedback = { text: 'مُسحت الاختيارات؛ يمكنك إعادة القراءة.', kind: 'info' }
      render(true)
    }, { className: 'thread-button thread-button-quiet', ariaLabel: 'امسح كل اختيارات الوصل' }))
    connect.append(actions)
    const feedback = feedbackNode(state.feedback)
    if (feedback) connect.append(feedback)
    if (board.linked) {
      const success = document.createElement('div')
      success.className = 'thread-success'
      const successHeading = document.createElement('h3')
      successHeading.textContent = 'خلاصة الوصلة'
      const reason = document.createElement('p')
      reason.textContent = dossier.reason
      success.append(successHeading, reason)
      const afterLink = callbacks.afterLink?.()
      if (afterLink) success.append(afterLink)
      connect.append(success)
    }
    workbench.append(connect)

    const hints = document.createElement('aside')
    hints.className = 'thread-hints'
    const hintsHeading = document.createElement('h2')
    hintsHeading.textContent = 'هامش المحقق'
    const hintsCopy = document.createElement('p')
    hintsCopy.textContent = board.hints ? `ظهر ${board.hints} من ${Math.min(MAX_HINTS, dossier.hints.length)} تلميحين.` : 'التلميحات اختيارية ولا تثبت الوصلة بدلًا منك.'
    hints.append(hintsHeading, hintsCopy)
    dossier.hints.slice(0, MAX_HINTS).forEach((hint, index) => {
      if (index < board.hints) {
        const shown = document.createElement('p')
        shown.className = 'thread-hint'
        shown.textContent = `التلميح ${index + 1}: ${hint}`
        hints.append(shown)
      }
    })
    hints.append(button(board.hints >= Math.min(MAX_HINTS, dossier.hints.length) ? 'اكتملت التلميحات' : `اطلب التلميح ${board.hints + 1}`, 'hint', () => {
      safely(() => run.hintThread(dossier.episodeId), 'تعذّر حفظ التلميح.')
      render(true)
    }, { disabled: board.linked || board.hints >= Math.min(MAX_HINTS, dossier.hints.length), className: 'thread-button thread-button-quiet', ariaLabel: 'اطلب تلميحًا' }))
    workbench.append(hints)
    content.append(workbench)

    const [action, id] = key.split('|')
    const local = id && content.querySelector<HTMLElement>(`.thread-card[data-place-id="${CSS.escape(id)}"]`)
    const focusTarget = action === 'inspect' && local ? local.querySelector<HTMLElement>('figure')
      : action === 'remove' && local ? local.querySelector<HTMLElement>('[data-thread-action="line"]:not(:disabled)')
        : content.querySelector<HTMLElement>('.thread-feedback, .thread-success')
    if (action === 'inspect' && focusTarget) focusTarget.tabIndex = -1
    if (preserveFocus) restoreFocus(root, key, focusTarget)
    if (scroller) scroller.scrollTop = scrollTop
  }

  render(false)
  return root
}
