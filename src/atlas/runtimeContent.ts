import type { AtlasChapter, AtlasLocation } from './types'
export type { AtlasChapter, AtlasLocation, AtlasPuzzle, PuzzleKind } from './types'
export { keySites, KEY_POSITIONS } from './types'

type ChapterFile = Omit<AtlasChapter, 'id' | 'locations'> & {
  locations: Omit<AtlasLocation, 'id'>[]
}

type ChapterMeta = Pick<AtlasChapter, 'id' | 'title' | 'district'> & {
  locationCount: number
}

/**
 * The rail only needs these stable labels before a chapter is opened. Full authored text stays in
 * its own JSON chunk and is loaded on demand, while every location ID remains known to saves.
 */
export const chapterManifest: readonly ChapterMeta[] = [
  { id: 'ch01', title: 'ورق النَّدَى', district: 'أبيس الشرقية', locationCount: 20 },
  { id: 'ch02', title: 'آخر حمولة', district: 'طريق الجمع من أبيس', locationCount: 20 },
  { id: 'ch03', title: 'سطر خارج الهامش', district: 'حارة المطابع في المنشية', locationCount: 20 },
  { id: 'ch04', title: 'قيمة النص تذكرة', district: 'محطات خط الرمل', locationCount: 20 },
  { id: 'ch05', title: 'ظهر الصورة', district: 'حارات بحري', locationCount: 20 },
  { id: 'ch06', title: 'الطرف المقلوب', district: 'ورش النسيج في كرموز', locationCount: 20 },
  { id: 'ch07', title: 'على الناحية التانية', district: 'ضفتي المحمودية', locationCount: 20 },
  { id: 'ch08', title: 'سكتة في الشريط', district: 'ممرات محطة مصر', locationCount: 20 },
  { id: 'ch09', title: 'باب الوديعة', district: 'دور الحفظ في العطارين', locationCount: 20 },
  { id: 'ch10', title: 'إيصال للذاكرة', district: 'أبيس الغربية', locationCount: 20 },
]

const eagerFirst = import.meta.glob<ChapterFile>('./chapters/ch01.json', { eager: true, import: 'default' })
const lazyChapters = import.meta.glob<ChapterFile>([
  './chapters/ch02.json', './chapters/ch03.json', './chapters/ch04.json', './chapters/ch05.json',
  './chapters/ch06.json', './chapters/ch07.json', './chapters/ch08.json', './chapters/ch09.json',
  './chapters/ch10.json',
], { import: 'default' })

function hydrate(id: string, raw: ChapterFile): AtlasChapter {
  return { ...raw, id, locations: raw.locations.map((location, index) => ({
    ...location,
    id: `${id}-p${String(index + 1).padStart(2, '0')}`,
  })) }
}

function placeholder(meta: ChapterMeta): AtlasChapter {
  // These records are never rendered as an open chapter. They retain all authored IDs for save
  // validation and unlock checks until the corresponding JSON is requested.
  const locations = Array.from({ length: meta.locationCount }, (_, index) => ({
    id: `${meta.id}-p${String(index + 1).padStart(2, '0')}`,
  })) as AtlasLocation[]
  return {
    id: meta.id,
    title: meta.title,
    district: meta.district,
    intro: '',
    ending: '',
    locations,
    final: { question: '', choices: [], answer: -1, reason: '' },
  }
}

const first = hydrate('ch01', eagerFirst['./chapters/ch01.json'])
export const chapters: AtlasChapter[] = chapterManifest.map(meta => meta.id === 'ch01' ? first : placeholder(meta))

const pending = new Map<string, Promise<AtlasChapter>>()

/** Load and install one authored chapter without pulling the other nine into the first view. */
export function loadChapter(id: string): Promise<AtlasChapter> {
  const existing = chapters.find(chapter => chapter.id === id)
  if (existing && existing.locations[0]?.name) return Promise.resolve(existing)
  const cached = pending.get(id)
  if (cached) return cached
  const path = `./chapters/${id}.json`
  const loader = lazyChapters[path]
  if (!loader) return Promise.reject(new Error(`Unknown atlas chapter: ${id}`))

  // Start through a microtask so both synchronous loader failures and rejected imports use the same
  // cleanup path. Only remove this request: a newer retry must not be evicted by an older failure.
  let request: Promise<AtlasChapter>
  request = Promise.resolve().then(() => loader()).then(raw => {
    const chapter = hydrate(id, raw)
    const index = chapters.findIndex(item => item.id === id)
    if (index >= 0) chapters[index] = chapter
    return chapter
  }).catch(error => {
    if (pending.get(id) === request) pending.delete(id)
    throw error
  })
  pending.set(id, request)
  return request
}
