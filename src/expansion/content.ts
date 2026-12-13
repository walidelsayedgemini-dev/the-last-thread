import type { EpisodeMeta, ExpeditionEpisode } from './types'

const loaders = import.meta.glob<ExpeditionEpisode>('./episodes/exp*.json', { import: 'default' })
const definitions = [
  ['exp01', 'عهد أبيس', 'أبيس وطريق المدينة'],
  ['exp02', 'الحبر الثاني', 'وسط الإسكندرية'],
  ['exp03', 'محطة بلا موعد', 'الرمل وشرق المدينة'],
  ['exp04', 'ذاكرة الساحل', 'المنتزه والساحل الشرقي'],
  ['exp05', 'أسماء بلا أثمان', 'غرب الإسكندرية والعودة لأبيس'],
] as const
export const episodeManifest: readonly EpisodeMeta[] = definitions.map(([id, title, district]) => ({
  id, title, district, count: 100, released: Boolean(loaders[`./episodes/${id}.json`]),
}))
const cache = new Map<string, Promise<ExpeditionEpisode>>()
export function loadEpisode(id: string): Promise<ExpeditionEpisode> {
  const loader = loaders[`./episodes/${id}.json`]
  if (!loader) return Promise.reject(new Error('الدفعة دي لسه ما اتنشرتش. تقدمك محفوظ؛ اختار دفعة متاحة.'))
  const previous = cache.get(id)
  if (previous) return previous
  const request = loader().catch(error => { cache.delete(id); throw error })
  cache.set(id, request)
  return request
}
