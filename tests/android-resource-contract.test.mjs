import { cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import {
  ANDROID_RESOURCE_ROOT,
  IMAGE_SPECS,
  generateAndroidAssets,
  validateAndroidResources,
} from '../scripts/android-assets.mjs'

describe('checked-in Android resources', () => {
  it('contains the complete branded resource matrix with source semantics', async () => {
    const result = await validateAndroidResources()
    expect(result.imageCount).toBe(IMAGE_SPECS.length)
    expect(result.adaptiveXmlCount).toBe(2)
  })

  it('regenerates into a temporary directory without changing tracked resources', async () => {
    const output = await mkdtemp(join(tmpdir(), 'the-last-thread-android-test-'))
    try {
      await generateAndroidAssets(output)
      const generated = await readFile(join(output, 'mipmap-mdpi', 'ic_launcher_foreground.png'))
      const tracked = await readFile(join(ANDROID_RESOURCE_ROOT, 'mipmap-mdpi', 'ic_launcher_foreground.png'))
      expect(generated).toEqual(tracked)
    } finally {
      await rm(output, { recursive: true, force: true })
    }
  })

  it('fails clearly when a checked-in resource is missing', async () => {
    const copy = await mkdtemp(join(tmpdir(), 'the-last-thread-android-missing-'))
    try {
      await cp(ANDROID_RESOURCE_ROOT, copy, { recursive: true })
      await rm(join(copy, 'mipmap-mdpi', 'ic_launcher_foreground.png'))
      await expect(validateAndroidResources({ resourceRoot: copy })).rejects.toThrow(
        'missing mipmap-mdpi/ic_launcher_foreground.png',
      )
    } finally {
      await rm(copy, { recursive: true, force: true })
    }
  })
})
