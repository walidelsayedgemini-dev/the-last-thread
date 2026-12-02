import type { AtlasLocation } from './types'

const KEY_SITE_ACTIONS: Record<string, string> = {
  'ch01-p01': 'افحص الظرف',
  'ch01-p10': 'افحص الكعب',
  'ch01-p20': 'رتّب القطع',
  'ch02-p01': 'افحص بطاقة الوزن',
  'ch02-p10': 'قارن الكفّتين',
  'ch02-p20': 'راجع دفتر المطبعة',
  'ch03-p01': 'افحص القصاصة',
  'ch03-p10': 'راجع دفتر التذاكر',
  'ch03-p20': 'طابق سطر التسليم',
  'ch04-p01': 'افحص القصاصة',
  'ch04-p10': 'افحص الظرف',
  'ch04-p20': 'راجع إيصال المرمّمة',
  'ch05-p01': 'افحص ظهر الصورة',
  'ch05-p10': 'قارن الإيصال',
  'ch05-p20': 'راجع صفحة الدفتر',
  'ch06-p01': 'افحص طرف القماش',
  'ch06-p10': 'اقلب طرف القماش',
  'ch06-p20': 'رتّب كشف الركّاب',
  'ch07-p01': 'راجع بطاقة الاتجاهين',
  'ch07-p10': 'قارن ظهر الصورة',
  'ch07-p20': 'اسمع الشريط',
  'ch08-p01': 'اسمع الشريط',
  'ch08-p10': 'رتّب سجل الوصول',
  'ch08-p20': 'راجع دفتر التسليم',
  'ch09-p01': 'افحص ظرف العُهدة',
  'ch09-p10': 'راجع شروط الوديعة',
  'ch09-p20': 'راجع أصل التفويض',
  'ch10-p01': 'افحص إيصال الختم',
  'ch10-p10': 'قارن الإيصالين',
  'ch10-p20': 'راجع غلاف الرجوع',
}

export function keySiteAction(location: Pick<AtlasLocation, 'id'>): string {
  return KEY_SITE_ACTIONS[location.id] ?? 'افحص الأثر'
}

function focusWithin(root: HTMLElement, selector: string): void {
  const target = root.querySelector<HTMLElement>(selector)
  if (!target) return
  target.scrollIntoView({ block: 'start', behavior: scrollBehavior() })
  const focusTarget = target.querySelector<HTMLElement>('[data-atlas="site"]:not(:disabled), [data-atlas="chapter-choice"]') ?? target
  if (focusTarget === target && !target.hasAttribute('tabindex')) target.tabIndex = -1
  focusTarget.focus({ preventScroll: true })
}

function scrollBehavior(): ScrollBehavior {
  return document.body.classList.contains('reduced-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
}

export function focusAtlasSites(siteList: HTMLElement, onEmpty?: () => void): void {
  let grid = siteList.querySelector<HTMLElement>('.atlas-site-grid')
  if (!grid) {
    onEmpty?.()
    grid = siteList.querySelector<HTMLElement>('.atlas-site-grid')
  }
  if (!grid) return
  grid.scrollIntoView({ block: 'start', behavior: scrollBehavior() })
  siteList.querySelector<HTMLButtonElement>('[data-atlas="site"]:not(:disabled)')?.focus({ preventScroll: true })
}

export function focusAtlasConclusion(root: HTMLElement): void {
  focusWithin(root, '[data-atlas="conclusion"], .atlas-conclusion')
}
