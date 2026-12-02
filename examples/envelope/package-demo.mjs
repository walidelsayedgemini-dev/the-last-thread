import { mkdir, readFile, rm, writeFile, cp } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const execFileAsync = promisify(execFile)
const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../..')
const dataDir = '/mnt/data'
const zipRoot = path.join(dataDir, 'thread-envelope-demo')
const arabicRoot = path.join(dataDir, 'الخيط')
const oneFilePath = path.join(dataDir, 'thread-envelope-demo.html')
const zipPath = path.join(dataDir, 'thread-envelope-demo.zip')

const sourceHtml = await readFile(path.join(here, 'index.html'), 'utf8')
const demoJs = await readFile(path.join(here, 'envelope-demo.js'), 'utf8')
const demoCss = await readFile(path.join(here, 'envelope-demo.css'), 'utf8')
const lensJs = await readFile(path.join(repoRoot, 'src/atlas/lens.js'), 'utf8')
const lensCss = await readFile(path.join(repoRoot, 'src/atlas/lens.css'), 'utf8')
const front = await readFile(path.join(repoRoot, 'src/atlas/objects/envelope-front.webp'))
const back = await readFile(path.join(repoRoot, 'src/atlas/objects/envelope-back.webp'))

const assetPaths = {
  front: '../../src/atlas/objects/envelope-front.webp',
  back: '../../src/atlas/objects/envelope-back.webp',
}
const assetData = {
  front: `data:image/webp;base64,${front.toString('base64')}`,
  back: `data:image/webp;base64,${back.toString('base64')}`,
}

// The production module has one named export. The exporter turns that declaration
// into a local function and keeps the demo itself as a classic, offline script.
const classicLensJs = lensJs.replace(/^export function attachLens/m, 'function attachLens')
const classicDemoJs = demoJs.replace(/^import \{ attachLens \} from ['"]\.\.\/\.\.\/src\/atlas\/lens\.js['"]\s*$/m, '')
const standaloneJs = `${classicLensJs.trim()}\n\n${classicDemoJs.trim()}\n`
const zipJs = replaceAllAssets(standaloneJs, {
  [assetPaths.front]: 'envelope-front.webp',
  [assetPaths.back]: 'envelope-back.webp',
})
const zipCss = `${lensCss.trim()}\n\n${demoCss.trim()}\n`

await rm(zipRoot, { recursive: true, force: true })
await rm(arabicRoot, { recursive: true, force: true })
await mkdir(zipRoot, { recursive: true })
await mkdir(arabicRoot, { recursive: true })

const zipHtml = makeExternalHtml(sourceHtml)
await writeFile(path.join(zipRoot, 'thread-envelope-demo.html'), zipHtml)
await writeFile(path.join(zipRoot, 'thread-envelope-demo.js'), zipJs)
await writeFile(path.join(zipRoot, 'thread-envelope-demo.css'), zipCss)
await writeFile(path.join(zipRoot, 'envelope-front.webp'), front)
await writeFile(path.join(zipRoot, 'envelope-back.webp'), back)

const embeddedHtml = makeEmbeddedHtml(sourceHtml, zipCss, replaceAllAssets(standaloneJs, {
  [assetPaths.front]: assetData.front,
  [assetPaths.back]: assetData.back,
}))
await writeFile(oneFilePath, embeddedHtml)
await writeFile(path.join(arabicRoot, 'index.html'), embeddedHtml)
await execFileAsync('zip', ['-qr', zipPath, '.'], { cwd: zipRoot })

console.log(`Wrote ${oneFilePath}`)
console.log(`Wrote ${path.join(arabicRoot, 'index.html')}`)
console.log(`Wrote ${zipPath}`)

function replaceAllAssets(value, replacements) {
  return Object.entries(replacements).reduce((result, [from, to]) => result.split(from).join(to), value)
}

function makeExternalHtml(html) {
  return html
    .replace('<link rel="stylesheet" href="../../src/atlas/lens.css">\n    ', '')
    .replace('<link rel="stylesheet" href="./envelope-demo.css">', '<link rel="stylesheet" href="./thread-envelope-demo.css">')
    .replace(assetPaths.front, 'envelope-front.webp')
    .replace(assetPaths.back, 'envelope-back.webp')
    .replace('<script type="module" src="./envelope-demo.js"></script>', '<script src="./thread-envelope-demo.js"></script>')
    .replace('<title>دليل الخيط — فحص الظرف</title>', '<title>دليل الخيط — فحص الظرف (نسخة دون اتصال)</title>')
}

function makeEmbeddedHtml(html, css, js) {
  return html
    .replace('<link rel="stylesheet" href="../../src/atlas/lens.css">\n    <link rel="stylesheet" href="./envelope-demo.css">', `<style>\n${css}\n    </style>`)
    .replace(assetPaths.front, assetData.front)
    .replace(assetPaths.back, assetData.back)
    .replace('<script type="module" src="./envelope-demo.js"></script>', `<script>\n${js}\n    </script>`)
    .replace('<title>دليل الخيط — فحص الظرف</title>', '<title>دليل الخيط — فحص الظرف (نسخة مضمّنة)</title>')
}
