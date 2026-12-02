// Inline archive stamps: a distinct object and printed folio number for every chapter.
// The shapes are illustrative wayfinding, never an answer or a progress flag.
const marks: Record<string, readonly [string, string, string]> = {
  ch01: ['٠١','الساقية','M12 3a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm0 0v16M4 11h16M6.4 5.4l11.2 11.2m0-11.2L6.4 16.6M8 21h8'],
  ch02: ['٠٢','العربية','M3 7h11v9H3zM14 10h4l3 3v3h-7M6 16a2 2 0 1 0 .1 0m10 0a2 2 0 1 0 .1 0'],
  ch03: ['٠٣','المطبعة','M6 3h12v4H6zM4 10h16v7h-3m-10 0H4zM7 14h10v7H7zM10 17h4'],
  ch04: ['٠٤','الترام','M7 3h10M12 3v3M5 9q0-3 3-3h8q3 0 3 3v7q0 3-3 3H8q-3 0-3-3zM5 12h14M12 6v6M8 16h1m6 0h1M8 19l-2 3m10-3 2 3'],
  ch05: ['٠٥','الكاميرا','M3 8h5l1.5-3h5L16 8h5v12H3zM12 10a3.5 3.5 0 1 0 .01 0M17.5 10h1'],
  ch06: ['٠٦','النول','M4 4h16v16H4zM8 4v16M12 4v16M16 4v16M4 9l16 3M4 13l16 3'],
  ch07: ['٠٧','المعدّية','M3 14h18l-4 5H7zM8 13V8h7v5M11 8V4h4M2 21q3-2 5 0t5 0 5 0 5 0'],
  ch08: ['٠٨','الشريط','M3 5h18v14H3zM7 8a2 2 0 1 0 .01 0m10 0a2 2 0 1 0 .01 0M6 19l2-4h8l2 4M9 10h6'],
  ch09: ['٠٩','الدولاب','M5 3h14v18H5zM5 12h14M9 6h6v3H9zM9 15h6v3H9z'],
  ch10: ['١٠','الإيصال','M6 3l2 1.5L10 3l2 1.5L14 3l2 1.5L18 3v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21zM9 9h6M9 13h6M9 17h3'],
}
export function chapterMark(id: string) { return marks[id] ?? ['—','الدفتر','M5 4h14v16H5zM8 8h8M8 12h6'] as const }
export function visitState(visited: boolean, solved: boolean) {
  if (solved) return { key: 'solved', symbol: '✓', label: 'الدليل اتثبّت' } as const
  if (visited) return { key: 'visited', symbol: '◐', label: 'زرته' } as const
  return { key: 'new', symbol: '○', label: 'لسه ما زرتوش' } as const
}
export function chapterStamp(id: string, placement: 'rail'|'cover'|'card'|'evidence'): HTMLElement {
  const [number,name,path] = chapterMark(id), el = document.createElement('span')
  el.className = `folio-stamp stamp-${placement}`; el.dataset.chapterStamp = id
  const label = `ختم الفصل ${number} · ${name}`
  el.title = label; el.setAttribute('aria-label',label); el.setAttribute('role','img')
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns,'svg'), ink = document.createElementNS(ns,'path')
  svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('aria-hidden','true'); svg.setAttribute('focusable','false'); ink.setAttribute('d',path); svg.append(ink)
  const n=document.createElement('bdi'); n.textContent=number; n.dir='ltr'; el.append(svg,n); return el
}
