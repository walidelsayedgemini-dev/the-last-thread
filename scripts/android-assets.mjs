import sharp from 'sharp'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
export const REPOSITORY_ROOT = resolve(SCRIPT_DIR, '..')
export const SOURCE_ICON = join(REPOSITORY_ROOT, 'assets', 'icon.png')
export const ANDROID_RESOURCE_ROOT = join(REPOSITORY_ROOT, 'android', 'app', 'src', 'main', 'res')
export const ICON_BACKGROUND = '#0a0807'
export const DARK_SPLASH_BACKGROUND = '#111111'

const DENSITIES = [
  ['ldpi', 36, 81],
  ['mdpi', 48, 108],
  ['hdpi', 72, 162],
  ['xhdpi', 96, 216],
  ['xxhdpi', 144, 324],
  ['xxxhdpi', 192, 432],
]

const SPLASHES = [
  ['drawable', 320, 480],
  ['drawable-land-ldpi', 320, 240],
  ['drawable-land-mdpi', 480, 320],
  ['drawable-land-hdpi', 800, 480],
  ['drawable-land-xhdpi', 1280, 720],
  ['drawable-land-xxhdpi', 1600, 960],
  ['drawable-land-xxxhdpi', 1920, 1280],
  ['drawable-port-ldpi', 240, 320],
  ['drawable-port-mdpi', 320, 480],
  ['drawable-port-hdpi', 480, 800],
  ['drawable-port-xhdpi', 720, 1280],
  ['drawable-port-xxhdpi', 960, 1600],
  ['drawable-port-xxxhdpi', 1280, 1920],
  ['drawable-night', 320, 240],
  ['drawable-land-night-ldpi', 320, 240],
  ['drawable-land-night-mdpi', 480, 320],
  ['drawable-land-night-hdpi', 800, 480],
  ['drawable-land-night-xhdpi', 1280, 720],
  ['drawable-land-night-xxhdpi', 1600, 960],
  ['drawable-land-night-xxxhdpi', 1920, 1280],
  ['drawable-port-night-ldpi', 240, 320],
  ['drawable-port-night-mdpi', 320, 480],
  ['drawable-port-night-hdpi', 480, 800],
  ['drawable-port-night-xhdpi', 720, 1280],
  ['drawable-port-night-xxhdpi', 960, 1600],
  ['drawable-port-night-xxxhdpi', 1280, 1920],
]

export const IMAGE_SPECS = [
  ...DENSITIES.flatMap(([density, icon, adaptive]) => [
    { relativePath: `mipmap-${density}/ic_launcher.png`, kind: 'legacy', width: icon, height: icon, density },
    { relativePath: `mipmap-${density}/ic_launcher_round.png`, kind: 'round', width: icon, height: icon, density },
    { relativePath: `mipmap-${density}/ic_launcher_foreground.png`, kind: 'foreground', width: adaptive, height: adaptive, density },
    { relativePath: `mipmap-${density}/ic_launcher_background.png`, kind: 'background', width: adaptive, height: adaptive, density },
  ]),
  ...SPLASHES.map(([directory, width, height]) => ({
    relativePath: `${directory}/splash.png`, kind: 'splash', width, height, directory,
  })),
]

const ADAPTIVE_XML_PATHS = ['mipmap-anydpi-v26/ic_launcher.xml', 'mipmap-anydpi-v26/ic_launcher_round.xml']

function expectedAdaptiveXml() {
  return /<adaptive-icon\b[\s\S]*<background>[\s\S]*@mipmap\/ic_launcher_background[\s\S]*<foreground>[\s\S]*@mipmap\/ic_launcher_foreground[\s\S]*16\.7%[\s\S]*<\/adaptive-icon>/
}

async function renderedPixels(buffer) {
  return sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
}

async function samePixels(expected, actual) {
  const [expectedPixels, actualPixels] = await Promise.all([renderedPixels(expected), renderedPixels(actual)])
  return expectedPixels.info.width === actualPixels.info.width
    && expectedPixels.info.height === actualPixels.info.height
    && expectedPixels.data.equals(actualPixels.data)
}

async function renderImage(spec, sourcePath) {
  if (spec.kind === 'background') {
    return sharp({
      create: { width: spec.width, height: spec.height, channels: 4, background: ICON_BACKGROUND },
    }).png().toBuffer()
  }

  if (spec.kind === 'foreground') {
    return sharp(sourcePath).resize(spec.width, spec.height).png().toBuffer()
  }

  if (spec.kind === 'legacy' || spec.kind === 'round') {
    const resized = await sharp(sourcePath).resize(spec.width, spec.height).toBuffer()
    if (spec.kind === 'round') {
      const circle = `<svg width="${spec.width}" height="${spec.height}"><circle cx="${spec.width / 2}" cy="${spec.height / 2}" r="${spec.width / 2}" fill="#ffffff"/></svg>`
      return sharp(resized).composite([{ input: Buffer.from(circle), blend: 'dest-in' }]).png().toBuffer()
    }
    const padded = await sharp(resized)
      .resize(spec.width - 16, spec.height - 16)
      .extend({ top: 8, bottom: 8, left: 8, right: 8, background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .toBuffer()
    return sharp(padded).png().toBuffer()
  }

  const logoWidth = Math.floor(spec.width * 0.2)
  const logo = await sharp(sourcePath).resize(logoWidth).toBuffer()
  return sharp({
    create: { width: spec.width, height: spec.height, channels: 4, background: spec.directory.includes('night') ? DARK_SPLASH_BACKGROUND : ICON_BACKGROUND },
  }).composite([{ input: logo, gravity: 'center' }]).png().toBuffer()
}

async function ensureDirectory(path) {
  await mkdir(dirname(path), { recursive: true })
}

export async function generateAndroidAssets(outputRoot, { sourcePath = SOURCE_ICON } = {}) {
  const sourceMetadata = await sharp(sourcePath).metadata()
  if (sourceMetadata.width !== 1024 || sourceMetadata.height !== 1024) {
    throw new Error(`Android source logo must remain 1024x1024: ${sourcePath}`)
  }
  for (const spec of IMAGE_SPECS) {
    const destination = join(outputRoot, spec.relativePath)
    await ensureDirectory(destination)
    await writeFile(destination, await renderImage(spec, sourcePath))
  }
  return IMAGE_SPECS.length
}

export async function validateAndroidResources({
  resourceRoot = ANDROID_RESOURCE_ROOT,
  sourcePath = SOURCE_ICON,
} = {}) {
  const issues = []
  try {
    const sourceMetadata = await sharp(sourcePath).metadata()
    if (sourceMetadata.width !== 1024 || sourceMetadata.height !== 1024) {
      issues.push(`source logo is ${sourceMetadata.width ?? '?'}x${sourceMetadata.height ?? '?'}, expected 1024x1024`)
    }
  } catch (error) {
    issues.push(`source logo is unreadable: ${sourcePath} (${error.message})`)
  }

  for (const spec of IMAGE_SPECS) {
    const path = join(resourceRoot, spec.relativePath)
    let actual
    try {
      actual = await readFile(path)
    } catch {
      issues.push(`missing ${spec.relativePath}`)
      continue
    }
    try {
      const metadata = await sharp(actual).metadata()
      if (metadata.format !== 'png') issues.push(`${spec.relativePath} is ${metadata.format ?? 'unknown'}, expected png`)
      if (metadata.width !== spec.width || metadata.height !== spec.height) {
        issues.push(`${spec.relativePath} is ${metadata.width ?? '?'}x${metadata.height ?? '?'}, expected ${spec.width}x${spec.height}`)
      }
      const expected = await renderImage(spec, sourcePath)
      if (!(await samePixels(expected, actual))) issues.push(`${spec.relativePath} no longer matches assets/icon.png semantics`)
    } catch (error) {
      issues.push(`${spec.relativePath} is not a readable PNG (${error.message})`)
    }
  }

  for (const relativePath of ADAPTIVE_XML_PATHS) {
    const path = join(resourceRoot, relativePath)
    try {
      const xml = await readFile(path, 'utf8')
      if (!expectedAdaptiveXml().test(xml)) issues.push(`${relativePath} must preserve the branded adaptive foreground/background references`)
    } catch {
      issues.push(`missing ${relativePath}`)
    }
  }

  if (issues.length) throw new Error(`Android resource validation failed:\n- ${issues.join('\n- ')}`)
  return { imageCount: IMAGE_SPECS.length, adaptiveXmlCount: ADAPTIVE_XML_PATHS.length }
}

export async function compareGeneratedToTracked(generatedRoot, trackedRoot = ANDROID_RESOURCE_ROOT) {
  const mismatches = []
  for (const spec of IMAGE_SPECS) {
    const [generated, tracked] = await Promise.all([
      readFile(join(generatedRoot, spec.relativePath)),
      readFile(join(trackedRoot, spec.relativePath)),
    ])
    if (!(await samePixels(generated, tracked))) mismatches.push(spec.relativePath)
  }
  return mismatches
}

async function runCli() {
  const args = process.argv.slice(2)
  const checkOnly = args.includes('--check')
  const write = args.includes('--write')
  const outputFlag = args.indexOf('--output')
  const requestedOutput = outputFlag >= 0 ? args[outputFlag + 1] : undefined
  if (outputFlag >= 0 && !requestedOutput) throw new Error('--output requires a directory')

  if (checkOnly) {
    const result = await validateAndroidResources()
    console.log(`Android resources valid: ${result.imageCount} PNGs and ${result.adaptiveXmlCount} adaptive XML files checked.`)
    return
  }

  const temporaryRoot = requestedOutput ? undefined : await mkdtemp(join(tmpdir(), 'the-last-thread-android-assets-'))
  const outputRoot = resolve(requestedOutput ?? temporaryRoot)
  try {
    await generateAndroidAssets(outputRoot)
    const mismatches = await compareGeneratedToTracked(outputRoot)
    if (mismatches.length && !write) {
      throw new Error(`Generated resources differ from checked-in artwork (no files changed):\n- ${mismatches.join('\n- ')}\nUse --write only when intentionally updating Android artwork.`)
    }
    if (write) {
      for (const spec of IMAGE_SPECS) {
        const destination = join(ANDROID_RESOURCE_ROOT, spec.relativePath)
        await ensureDirectory(destination)
        await copyFile(join(outputRoot, spec.relativePath), destination)
      }
      await validateAndroidResources()
      console.log(`Android resources regenerated from assets/icon.png: ${IMAGE_SPECS.length} PNGs written; XML untouched.`)
    } else {
      console.log(`Android asset regeneration verified non-destructively: ${IMAGE_SPECS.length} PNGs match checked-in resources.`)
    }
  } finally {
    if (temporaryRoot) await rm(temporaryRoot, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await runCli()
