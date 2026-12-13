import { arabicDigits } from '../core/clock'
import { defaultPreferences, serviceUrl, type Settings } from '../engine/save'
import { OFFLINE_PACK_REQUEST_EVENT, OFFLINE_PACK_STATE_EVENT, type OfflinePackFailure, type OfflinePackProgress, type OfflinePackStatus } from '../services/offlineProtocol'
import { h } from './dom'

export type SettingsPageActions = {
  data(): Settings
  update(patch: Partial<Settings>): void
  back(): void
  tutorial(): void
  testSound(): void
}

export function offlinePackStatusMessage(caseId: string | undefined, status?: OfflinePackStatus): string {
  if (!caseId) return 'ابدأ تحقيقًا أو استأنف ملفًا محفوظًا أولًا علشان تختار قضيته للتنزيل.'
  if (status?.ready) return `القضية جاهزة للعمل دون اتصال (${arabicDigits(status.count ?? 0)} ملفًا).`
  return 'القضية غير جاهزة للعمل دون اتصال.'
}

export function offlinePackProgressMessage(progress: OfflinePackProgress): string {
  return `جارٍ تنزيل ملفات القضية: ${arabicDigits(progress.completed)} من ${arabicDigits(progress.total)}.`
}

export function offlinePackFailureMessage(reason: OfflinePackFailure = 'unknown'): string {
  const messages: Record<OfflinePackFailure, string> = {
    unsupported: 'المتصفح لا يدعم تنزيل الحزم دون إنترنت. افتح اللعبة عبر HTTPS في متصفح حديث.',
    network: 'تعذّر تنزيل أحد الملفات. تحقق من الاتصال ثم أعد المحاولة؛ لن تُعلَن الحزمة جاهزة قبل اكتمالها.',
    storage: 'مساحة التخزين المتاحة لا تكفي أو رفض المتصفح الحفظ. أفرغ مساحة ثم أعد المحاولة.',
    worker: 'تعذّر التواصل مع مكوّن التخزين دون إنترنت. أعد تحميل اللعبة ثم حاول مرة أخرى.',
    unknown: 'تعذّر تجهيز القضية دون إنترنت. حاول مرة أخرى.',
  }
  return messages[reason]
}

/** Settings are applied in place: changing text size must not discard focus or reset scrolling. */
export function createSettingsPage(actions: SettingsPageActions): HTMLElement {
  const d = actions.data()
  const status = h('p', { class: 'settings-status', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }, 'التغييرات بتتطبق تلقائيًا، من غير زر حفظ.')
  const controls: (HTMLInputElement | HTMLSelectElement)[] = []
  const volumes: { key: 'musicVolume' | 'ambientVolume' | 'sfxVolume' | 'voiceVolume'; input: HTMLInputElement; output: HTMLOutputElement }[] = []
  const percent = (value: number) => `${arabicDigits(Math.round(value * 100))}٪`
  const update = (patch: Partial<Settings>) => {
    actions.update(patch)
    status.textContent = 'تم تطبيق التغيير.'
  }
  const group = (title: string, description: string, ...children: HTMLElement[]) =>
    h('fieldset', { class: 'settings-group' }, h('legend', null, title), h('p', { class: 'settings-group-note' }, description), ...children)
  const slider = (label: string, key: typeof volumes[number]['key']) => {
    const id = `setting-${key}`
    const output = h('output', { class: 'settings-volume', for: id, 'aria-hidden': 'true' }, percent(d[key]))
    const input = h('input', { id, type: 'range', min: 0, max: 1, step: 0.05, value: d[key], 'data-setting': key, 'aria-label': label, 'aria-valuetext': percent(d[key]), oninput: (e: Event) => {
      const value = Number((e.target as HTMLInputElement).value)
      update({ [key]: value })
      output.textContent = percent(value)
      input.setAttribute('aria-valuetext', percent(value))
    } })
    controls.push(input)
    volumes.push({ key, input, output })
    return h('label', { class: 'set settings-slider', for: id }, h('span', { class: 'settings-slider-head' }, label, output), input)
  }
  const check = (label: string, key: 'muted' | 'voiceEnabled' | 'reducedMotion' | 'clearFont' | 'simpleMode' | 'highContrast' | 'crashReportsEnabled', description?: string) => {
    const input = h('input', { type: 'checkbox', checked: d[key], 'data-setting': key, 'aria-label': label, 'aria-describedby': description ? `setting-note-${key}` : undefined, onchange: (e: Event) => {
      update({ [key]: (e.target as HTMLInputElement).checked })
      refreshAudioNote()
    } })
    controls.push(input)
    return h('label', { class: 'set row settings-toggle' }, input,
      h('span', { class: 'settings-toggle-copy' }, h('b', null, label), description && h('small', { id: `setting-note-${key}` }, description)))
  }
  const audioNote = h('p', { class: 'settings-audio-note', role: 'note' })
  const refreshAudioNote = () => {
    const data = actions.data()
    audioNote.textContent = data.muted ? 'كل الأصوات مكتومة. المستويات محفوظة لحد ما تلغي الكتم.'
      : !data.voiceEnabled ? 'الصوت المنطوق والقراءة بصوت عالي متوقفين. باقي الأصوات شغالة حسب مستوياتها.'
        : 'الصوت المنطوق يشمل الحوار المسجّل وزر «اقرا لي». الكتم يوقف كل الأصوات.'
  }
  refreshAudioNote()

  const sizes: [Settings['textSize'], string][] = [['normal', 'عادي'], ['large', 'كبير'], ['xlarge', 'كبير جدًا']]
  const radioButtons: HTMLButtonElement[] = []
  const selectSize = (id: Settings['textSize']) => {
    update({ textSize: id })
    syncSizes()
  }
  const syncSizes = () => {
    for (const button of radioButtons) {
      const selected = button.dataset.size === actions.data().textSize
      button.classList.toggle('on', selected)
      button.setAttribute('aria-checked', String(selected))
      button.tabIndex = selected ? 0 : -1
    }
  }
  const textSize = h('div', { class: 'set size-set', role: 'radiogroup', 'aria-label': 'حجم الخط' },
    h('span', null, 'حجم الخط'), h('div', { class: 'size-options' }, sizes.map(([id, label], index) => {
      const button = h('button', { type: 'button', class: 'size-opt', role: 'radio', 'data-size': id, onclick: () => selectSize(id), onkeydown: (e: KeyboardEvent) => {
        let next = index
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = (index + 1) % sizes.length
        else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = (index + sizes.length - 1) % sizes.length
        else if (e.key === 'Home') next = 0
        else if (e.key === 'End') next = sizes.length - 1
        else return
        e.preventDefault()
        selectSize(sizes[next][0])
        radioButtons[next].focus()
      } }, h('b', { 'aria-hidden': 'true' }, 'أ'), label)
      radioButtons.push(button)
      return button
    })))
  syncSizes()
  const speeds: [Settings['dialogueSpeed'], string][] = [['slow', 'هادية'], ['normal', 'عادية'], ['fast', 'سريعة'], ['instant', 'فورية']]
  const speedSelect = h('select', { 'aria-label': 'سرعة ظهور الحوار', 'data-setting': 'dialogueSpeed', onchange: (e: Event) => update({ dialogueSpeed: (e.target as HTMLSelectElement).value as Settings['dialogueSpeed'] }) },
    speeds.map(([id, label]) => h('option', { value: id }, label)))
  speedSelect.value = d.dialogueSpeed
  controls.push(speedSelect)
  const speed = h('label', { class: 'set dialogue-speed-set' }, 'سرعة ظهور النص', speedSelect, h('small', null, 'مستقلة عن تقليل الحركة. «فورية» بتعرض السطر كله مرة واحدة.'))
  const sample = h('div', { class: 'settings-reading-preview', role: 'region', 'aria-label': 'معاينة القراءة' },
    h('small', null, 'معاينة القراءة'), h('b', null, 'لسه فيه خيط ما اتفكّش.'), h('p', null, 'راجع الجواب، واربط الكلام بالدليل. خُد وقتك؛ التحقيق مش سباق.'))

  const url = (label: string, key: 'hintEndpoint' | 'eventsUrl', placeholder: string) => {
    const error = h('small', { id: `setting-error-${key}`, class: 'settings-field-error', hidden: true, role: 'status' })
    const input = h('input', { type: 'url', dir: 'ltr', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', maxlength: 300, placeholder, value: d[key], 'data-setting': key, 'aria-label': label, 'aria-describedby': error.id, onchange: () => {
      const raw = input.value.trim()
      const valid = serviceUrl(raw)
      if (raw && !valid) {
        input.setAttribute('aria-invalid', 'true')
        error.hidden = false
        error.textContent = 'اكتب رابط HTTPS صالح، من غير بيانات دخول أو معاملات بعد ? أو جزء #. الرابط ده ما اتحفظش؛ الإعداد السابق زي ما هو.'
        return
      }
      input.removeAttribute('aria-invalid')
      error.hidden = true
      input.value = valid
      update({ [key]: valid })
    } })
    controls.push(input)
    return h('label', { class: 'set settings-service' }, label, input, error)
  }

  const resetButton = h('button', { type: 'button', class: 'btn ghost settings-reset', 'aria-expanded': 'false', 'aria-controls': 'settings-reset-confirm', onclick: () => {
    resetConfirm.hidden = false
    resetButton.setAttribute('aria-expanded', 'true')
    cancelReset.focus()
  } }, 'استعادة افتراضيات الصوت والإتاحة')
  const dismissReset = () => {
    resetConfirm.hidden = true
    resetButton.setAttribute('aria-expanded', 'false')
    resetButton.focus()
  }
  const cancelReset = h('button', { type: 'button', class: 'btn ghost', onclick: dismissReset }, 'لا، خلّيها زي ما هي')
  const resetConfirm = h('div', { id: 'settings-reset-confirm', class: 'settings-reset-confirm', hidden: true, role: 'group', 'aria-label': 'تأكيد استعادة الإعدادات' },
    h('p', null, 'هنرجّع الصوت وحجم الخط وخيارات الراحة للافتراضيات. ملفات التحقيق والجوابات وروابط الخدمات وموافقة مشاركة الأعطال مش هتتغير.'),
    h('div', { class: 'settings-actions' }, cancelReset, h('button', { type: 'button', class: 'btn primary', onclick: () => {
      const preferences = defaultPreferences()
      update(preferences)
      const data = actions.data()
      for (const input of controls) {
        if (!(input.dataset.setting! in preferences)) continue
        const value = data[input.dataset.setting as keyof Settings]
        if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = Boolean(value)
        else input.value = String(value)
      }
      for (const volume of volumes) {
        volume.output.textContent = percent(data[volume.key])
        volume.input.setAttribute('aria-valuetext', percent(data[volume.key]))
      }
      syncSizes()
      refreshAudioNote()
      status.textContent = 'رجّعنا افتراضيات الصوت والإتاحة. ملفاتك وإعدادات الخصوصية زي ما هي.'
      dismissReset()
    } }, 'أيوه، استعد الافتراضيات')))

  let activeCaseId: string | undefined
  const offlineStatus = h('p', { class: 'settings-offline-status', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }, 'جارٍ التحقق من جاهزية التنزيل…')
  const offlineProgress = h('progress', { class: 'settings-offline-progress', max: 1, value: 0, hidden: true, 'aria-label': 'تقدّم تنزيل أصول القضية' })
  const offlineButton = h('button', { type: 'button', class: 'btn primary settings-offline-download', disabled: true, onclick: () => {
    if (!activeCaseId || offlineButton.disabled) return
    offlineButton.disabled = true
    offlineButton.textContent = 'جارٍ تجهيز الطلب…'
    window.dispatchEvent(new CustomEvent(OFFLINE_PACK_REQUEST_EVENT, { detail: { action: 'download' } }))
  } }, 'جارٍ التحقق…')
  const offlineGroup = group('اللعب دون إنترنت',
    'نزّل ملفات اللعبة المشتركة وأصول القضية الحالية فقط. التنزيل اختياري ولا يبدأ تلقائيًا، ويمكنك مواصلة اللعب أثناءه.',
    offlineStatus, offlineProgress, offlineButton)

  const page = h('section', { class: 'page settings' },
    h('header', { class: 'settings-heading' }, h('small', null, 'على راحتك'), h('h2', null, 'الإعدادات'), status),
    offlineGroup,
    group('الصوت', 'ظبط كل نوع لوحده؛ الكتم مش بيمسح اختيارك.',
      h('div', { class: 'grid' }, slider('صوت المزيكا', 'musicVolume'), slider('صوت الأجواء', 'ambientVolume'), slider('صوت المؤثرات', 'sfxVolume'), slider('صوت الحوار', 'voiceVolume')),
      h('div', { class: 'grid' }, check('كتم الصوت', 'muted'), check('الصوت المنطوق', 'voiceEnabled', 'الحوار المسجّل وزر «اقرا لي».')), audioNote,
      h('button', { type: 'button', class: 'btn ghost settings-test-sound', onclick: () => {
        if (actions.data().muted) { status.textContent = 'الصوت مكتوم؛ الغِ الكتم الأول علشان تسمع التجربة.'; return }
        if (actions.data().sfxVolume === 0) { status.textContent = 'ارفع صوت المؤثرات علشان تسمع التجربة.'; return }
        actions.testSound()
        status.textContent = 'دي تجربة صوت المؤثرات بالمستوى الحالي.'
      } }, 'جرّب صوت المؤثرات')),
    group('القراءة والإتاحة', 'خلي التفاصيل أوضح وأريح لعينيك.', textSize, sample,
      h('div', { class: 'grid' }, check('خط واضح للعناوين (أسهل في القراءة)', 'clearFont'), check('تباين عالي (أوضح في الشمس)', 'highContrast'), check('تقليل الحركة', 'reducedMotion', 'بيقلّل الانتقالات والمؤثرات المتحركة.')), speed),
    group('طريقة الاستخدام', 'خيارات بتسهّل الوصول للمعلومات، من غير تغيير قواعد القضية.',
      check('وضع مبسّط لكل الأعمار (تبويبات أقل وأزرار أكبر)', 'simpleMode'),
      h('div', { class: 'settings-tutorial' }, h('b', null, 'شرح البداية'), h('p', { class: 'note' }, 'لو عندك تحقيق مفتوح، تقدر تشغّل العلامات الإرشادية تاني.'), h('button', { type: 'button', class: 'btn ghost', onclick: actions.tutorial }, 'اعرض الشرح تاني'))),
    group('الخصوصية والخدمات', 'الخدمات دي اختيارية؛ القصة والتلميحات المحلية مش محتاجة الروابط.',
      check('مشاركة تقارير الأعطال (اختياري)', 'crashReportsEnabled'),
      h('p', { class: 'settings-group-note' }, 'الأعطال بتتسجل محليًا. تفعيل المشاركة يسمح بإرسال رسالة الخطأ وتتبّعه ومسار الصفحة لجهة التقارير لو متاحة في النسخة دي.'),
      h('details', { class: 'settings-services' }, h('summary', null, 'الخدمات المتقدمة (اختياري)'),
        h('p', { class: 'note' }, 'التلميحات الذكية بترسل عنوان وتفاصيل الهدف وعناوين الأدلة للرابط اللي تختاره. قاعدة الأحداث بتنزّل بيانات من رابطها. استخدم جهة تثق فيها وروابط HTTPS فقط، من غير معاملات بعد ?؛ ما تحطّش مفاتيح API أو كلمات سر هنا.'),
        url('رابط التلميحات الذكية (ChatGPT)', 'hintEndpoint', 'https://your-proxy.example/hint'),
        url('رابط قاعدة الأحداث الواقعية', 'eventsUrl', 'https://your-host.example/events.json'),
        h('p', { class: 'settings-group-note' }, 'تغيير رابط الأحداث بيتطبق لما تفتح التطبيق من جديد. امسح الرابط لو عايز تستخدم البيانات المحلية بس.'))),
    h('div', { class: 'settings-tutorial settings-update-note', role: 'note' }, h('b', null, 'تحديث تطبيق Android'), h('p', { class: 'note' }, 'التطبيق لا يتحدّث تلقائيًا. عند صدور تحديث جديد، نزّل أحدث APK وثبّته يدويًا. ملفات التحقيق محفوظة على الجهاز؛ صدّر نسخة احتياطية من ملفات التحقيق قبل تغيير الجهاز أو مسح بيانات التطبيق.')),
    h('footer', { class: 'settings-footer' }, h('p', { class: 'note' }, 'تفضيلاتك خاصة بالجهاز ده. الاستعادة هنا مش بتمسح التحقيق.'), resetButton, resetConfirm,
      h('button', { type: 'button', class: 'btn primary back', onclick: actions.back }, 'رجوع')))

  const stateListener = (event: Event) => {
    // Settings pages are rebuilt by the shell; discard their listener after navigation.
    if (!page.isConnected) {
      window.removeEventListener(OFFLINE_PACK_STATE_EVENT, stateListener)
      return
    }
    const detail = (event as CustomEvent<{ kind: 'status' | 'progress' | 'ready' | 'error'; caseId?: string; status?: OfflinePackStatus; progress?: OfflinePackProgress; reason?: OfflinePackFailure }>).detail
    if (detail.kind === 'status') {
      activeCaseId = detail.caseId
      offlineProgress.hidden = true
      offlineProgress.value = 0
      offlineButton.disabled = !activeCaseId
      if (!activeCaseId) {
        offlineStatus.textContent = offlinePackStatusMessage(undefined)
        offlineButton.textContent = 'لا توجد قضية نشطة'
      } else if (detail.status?.ready) {
        offlineStatus.textContent = offlinePackStatusMessage(activeCaseId, detail.status)
        offlineButton.textContent = 'تحديث حزمة القضية'
      } else {
        offlineStatus.textContent = offlinePackStatusMessage(activeCaseId, detail.status)
        offlineButton.textContent = 'تنزيل القضية للاستخدام دون إنترنت'
      }
      return
    }
    if (detail.kind === 'error' && detail.caseId && !activeCaseId) {
      activeCaseId = detail.caseId
      offlineButton.disabled = false
    }
    if (!activeCaseId || detail.caseId !== activeCaseId) return
    if (detail.kind === 'progress' && detail.progress) {
      const { completed, total } = detail.progress
      offlineProgress.hidden = false
      offlineProgress.max = Math.max(1, total)
      offlineProgress.value = completed
      offlineStatus.textContent = offlinePackProgressMessage({ completed, total })
      offlineButton.disabled = true
      offlineButton.textContent = 'جارٍ التنزيل…'
    } else if (detail.kind === 'ready') {
      offlineProgress.hidden = true
      offlineStatus.textContent = offlinePackStatusMessage(activeCaseId, detail.status)
      offlineButton.disabled = false
      offlineButton.textContent = 'تحديث حزمة القضية'
    } else if (detail.kind === 'error') {
      offlineProgress.hidden = true
      offlineStatus.textContent = offlinePackFailureMessage(detail.reason)
      offlineButton.disabled = false
      offlineButton.textContent = 'إعادة المحاولة'
    }
  }
  window.addEventListener(OFFLINE_PACK_STATE_EVENT, stateListener)
  window.setTimeout(() => {
    if (page.isConnected) window.dispatchEvent(new CustomEvent(OFFLINE_PACK_REQUEST_EVENT, { detail: { action: 'status' } }))
    else window.removeEventListener(OFFLINE_PACK_STATE_EVENT, stateListener)
  }, 0)
  return page
}
