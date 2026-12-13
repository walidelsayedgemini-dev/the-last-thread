import { chapters, loadChapter } from './runtimeContent'
import { AtlasEngine } from './engine'
import { LocalStorageAdapter, MemoryStorage } from '../services/storage'
// Keep the memory fallback across exits/reopens if the browser refuses local storage.
const storage = new LocalStorageAdapter()
const preview = new MemoryStorage()
export class AtlasRun extends AtlasEngine {
  constructor(slot: string) { super(chapters, slot, slot === 'preview' ? preview : storage) }
  async loadChapter(id: string): Promise<void> {
    this.registerChapter(await loadChapter(id))
  }
}
