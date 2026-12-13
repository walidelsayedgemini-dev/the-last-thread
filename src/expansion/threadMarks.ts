const SVG_NS = 'http://www.w3.org/2000/svg'

const PAPER = '#efe2c8'
const PAPER_LIGHT = '#f6ecd8'
const PAPER_DARK = '#c8b99a'
const INK = '#41352c'
const INK_SOFT = '#756455'
const INK_FAINT = '#a89679'
const RED = '#963d32'
const RED_DARK = '#6d2b25'
const BLUE = '#376b82'
const BLUE_LIGHT = '#7da7ae'
const DUST = '#f9f0dd'

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string> = {}): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag)
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value)
  return node
}

function rect(parent: SVGElement, x: number, y: number, width: number, height: number, attrs: Record<string, string> = {}): SVGRectElement {
  const node = svg('rect', { x: String(x), y: String(y), width: String(width), height: String(height), ...attrs })
  parent.append(node)
  return node
}

function line(parent: SVGElement, x1: number, y1: number, x2: number, y2: number, attrs: Record<string, string> = {}): SVGLineElement {
  const node = svg('line', { x1: String(x1), y1: String(y1), x2: String(x2), y2: String(y2), ...attrs })
  parent.append(node)
  return node
}

function path(parent: SVGElement, d: string, attrs: Record<string, string> = {}): SVGPathElement {
  const node = svg('path', { d, ...attrs })
  parent.append(node)
  return node
}

function circle(parent: SVGElement, cx: number, cy: number, r: number, attrs: Record<string, string> = {}): SVGCircleElement {
  const node = svg('circle', { cx: String(cx), cy: String(cy), r: String(r), ...attrs })
  parent.append(node)
  return node
}

function text(parent: SVGElement, value: string, x: number, y: number, attrs: Record<string, string> = {}): SVGTextElement {
  const node = svg('text', {
    x: String(x), y: String(y), fill: INK, 'font-family': 'serif', 'font-size': '13',
    'text-anchor': 'middle', 'dominant-baseline': 'central', ...attrs,
  })
  node.textContent = value
  parent.append(node)
  return node
}

function paper(svgRoot: SVGSVGElement, kind: 'ledger' | 'ticket' | 'note' | 'stamp'): SVGGElement {
  const group = svg('g', { 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
  svgRoot.append(group)
  rect(group, 8, 8, 224, 104, {
    rx: kind === 'ticket' ? '4' : '2', fill: PAPER, stroke: PAPER_DARK, 'stroke-width': '1.2',
  })
  // Sparse fibre/grain is intentionally irregular, so it reads as a paper surface rather than a backdrop.
  for (const d of [
    'M17 19 C39 17 59 21 79 19 S118 20 137 18',
    'M154 29 C177 27 198 31 222 28',
    'M19 96 C42 94 64 98 91 95 S138 97 166 94',
    'M176 78 C194 76 210 79 224 77',
  ]) path(group, d, { fill: 'none', stroke: '#d8c9aa', 'stroke-width': '0.7', opacity: '0.72' })
  return group
}

function ledgerRules(group: SVGGElement, ys: number[], x1 = 24, x2 = 216): void {
  ys.forEach(y => line(group, x1, y, x2, y, { stroke: INK_FAINT, 'stroke-width': '0.9', opacity: '0.75' }))
}

function ledgerColumns(group: SVGGElement, xs: number[], y1 = 20, y2 = 101): void {
  xs.forEach(x => line(group, x, y1, x, y2, { stroke: INK_FAINT, 'stroke-width': '0.8', opacity: '0.65' }))
}

function inkStroke(group: SVGGElement, d: string, color = INK, width = 2, attrs: Record<string, string> = {}): void {
  path(group, d, { fill: 'none', stroke: color, 'stroke-width': String(width), ...attrs })
}

function dashedArrow(group: SVGGElement, x1: number, y1: number, x2: number, y2: number, color = INK): void {
  line(group, x1, y1, x2, y2, { stroke: color, 'stroke-width': '1.5', 'stroke-dasharray': '4 3' })
  const dx = x2 - x1
  const dy = y2 - y1
  const length = Math.hypot(dx, dy) || 1
  const ux = dx / length
  const uy = dy / length
  path(group, `M${x2} ${y2} l${-ux * 7 - uy * 3} ${-uy * 7 + ux * 3} M${x2} ${y2} l${-ux * 7 + uy * 3} ${-uy * 7 - ux * 3}`, {
    fill: 'none', stroke: color, 'stroke-width': '1.5',
  })
}

function knot(group: SVGGElement, cx: number, cy: number, color = RED): void {
  path(group, `M${cx - 15} ${cy - 9} C${cx - 6} ${cy - 20} ${cx + 9} ${cy - 15} ${cx + 6} ${cy - 3} C${cx + 3} ${cy + 8} ${cx - 10} ${cy + 6} ${cx - 5} ${cy - 4} C${cx} ${cy - 15} ${cx + 15} ${cy - 8} ${cx + 13} ${cy + 5}`, {
    fill: 'none', stroke: color, 'stroke-width': '3',
  })
  path(group, `M${cx - 3} ${cy + 5} C${cx - 13} ${cy + 13} ${cx - 20} ${cy + 8} ${cx - 24} ${cy + 13} M${cx + 5} ${cy - 5} C${cx + 14} ${cy - 12} ${cx + 18} ${cy - 4} ${cx + 23} ${cy - 9}`, {
    fill: 'none', stroke: color, 'stroke-width': '2.2',
  })
}

function embossedBox(group: SVGGElement, x: number, y: number, width: number, height: number, raised = true): void {
  const edge = raised ? RED_DARK : INK_FAINT
  rect(group, x + (raised ? 1.7 : 0), y + (raised ? 1.7 : 0), width, height, {
    fill: raised ? '#b36a55' : PAPER_LIGHT, stroke: edge, 'stroke-width': raised ? '1.5' : '0.9', opacity: raised ? '0.9' : '0.75',
  })
  if (raised) {
    line(group, x + 2, y + height + 2, x + width + 2, y + height + 2, { stroke: '#a48a6d', 'stroke-width': '1.3', opacity: '0.9' })
    line(group, x + width + 2, y + 2, x + width + 2, y + height + 2, { stroke: '#a48a6d', 'stroke-width': '1.3', opacity: '0.9' })
  }
}

function roughPatch(group: SVGGElement, x: number, y: number, width: number, height: number, color = INK_SOFT): void {
  const step = width / 8
  path(group, `M${x} ${y + 4} q${step / 2} -4 ${step} 0 t${step} 0 t${step} 0 t${step} 1 t${step} -1 t${step} 2 v${height - 6} q-${step * 0.625} 3 -${step * 1.25} 0 t-${step * 1.25} 1 t-${step * 1.25} -1 t-${step * 1.25} 1 t-${step * 1.25} -1 Z`, {
    fill: '#c5b393', stroke: color, 'stroke-width': '1', opacity: '0.85',
  })
  for (let i = 0; i < 5; i += 1) {
    line(group, x + 4 + i * (width / 6), y + 7, x + 1 + i * (width / 6), y + height - 2, { stroke: '#907d62', 'stroke-width': '0.8', opacity: '0.7' })
  }
}

function arrow(group: SVGGElement, x1: number, y1: number, x2: number, y2: number, attrs: Record<string, string> = {}): void {
  line(group, x1, y1, x2, y2, { stroke: INK, 'stroke-width': '1.8', ...attrs })
  path(group, `M${x2} ${y2} l-7 -4 M${x2} ${y2} l-4 7`, { fill: 'none', stroke: INK, 'stroke-width': '1.8', ...attrs })
}

function makeSvg(): SVGSVGElement {
  return svg('svg', {
    viewBox: '0 0 240 120', width: '100%', height: '120', preserveAspectRatio: 'xMidYMid meet',
    'aria-hidden': 'true', focusable: 'false', role: 'presentation',
    style: 'display:block;width:100%;height:auto;aspect-ratio:2 / 1;',
  })
}

function exp01p001(root: SVGSVGElement): void {
  const g = paper(root, 'ledger')
  ledgerRules(g, [34, 57, 80, 103])
  ledgerColumns(g, [70, 178], 20, 103)
  // The observed mark is a connected, filled red square; the line beneath remains unabraded.
  rect(g, 43, 42, 22, 22, { fill: RED, stroke: RED_DARK, 'stroke-width': '1.4', rx: '1' })
  text(g, '1', 54, 53, { fill: PAPER_LIGHT, 'font-size': '14', 'font-weight': '700' })
  inkStroke(g, 'M84 57 C104 55 121 59 143 57 S175 58 205 57', INK, 1.7)
  line(g, 84, 61, 205, 61, { stroke: INK, 'stroke-width': '0.55', opacity: '0.45' })
}

function exp01p005(root: SVGSVGElement): void {
  const g = paper(root, 'ticket')
  line(g, 22, 42, 218, 42, { stroke: INK_FAINT, 'stroke-width': '1' })
  // A rubbed title area is discontinuous and fibrous; the delivery phrase line stays continuous.
  roughPatch(g, 30, 51, 68, 25)
  for (const d of ['M38 57 l12 -2 M57 61 l17 -4 M78 57 l10 3']) inkStroke(g, d, '#8d7a60', 1.3, { 'stroke-dasharray': '3 3' })
  line(g, 30, 90, 210, 90, { stroke: INK, 'stroke-width': '1.8' })
  line(g, 111, 90, 182, 90, { stroke: INK, 'stroke-width': '2.1' })
}

function exp01p006(root: SVGSVGElement): void {
  const g = paper(root, 'stamp')
  rect(g, 19, 36, 82, 45, { fill: PAPER_LIGHT, stroke: PAPER_DARK, 'stroke-width': '1' })
  rect(g, 139, 36, 82, 45, { fill: PAPER_LIGHT, stroke: PAPER_DARK, 'stroke-width': '1' })
  inkStroke(g, 'M29 57 h48', INK_SOFT, 1.8)
  inkStroke(g, 'M151 57 h48', INK_SOFT, 1.8)
  line(g, 100, 58, 140, 58, { stroke: INK_FAINT, 'stroke-width': '1.2', 'stroke-dasharray': '3 3' })
  knot(g, 120, 58)
}

function exp02p001(root: SVGSVGElement): void {
  const g = paper(root, 'ledger')
  ledgerRules(g, [34, 57, 80, 103])
  ledgerColumns(g, [78, 176], 20, 103)
  // The name field is a depressed, empty square, unlike an inked mark.
  rect(g, 29, 40, 33, 24, { fill: '#d8c7a7', stroke: '#8d795f', 'stroke-width': '1.2' })
  line(g, 31, 62, 60, 62, { stroke: '#b39d7d', 'stroke-width': '1.4' })
  line(g, 60, 42, 60, 62, { stroke: '#b39d7d', 'stroke-width': '1.4' })
  rect(g, 183, 41, 20, 20, { fill: BLUE, stroke: '#264e61', 'stroke-width': '1.2' })
  inkStroke(g, 'M87 57 C111 54 132 59 158 56', INK, 1.8)
  line(g, 214, 21, 221, 95, { stroke: '#8a765c', 'stroke-width': '1.2' })
  line(g, 218, 22, 225, 96, { stroke: PAPER_DARK, 'stroke-width': '1', opacity: '0.7' })
}

function exp02p006(root: SVGSVGElement): void {
  const g = paper(root, 'note')
  ledgerRules(g, [31, 49, 67, 85, 103], 25, 196)
  line(g, 28, 48, 185, 48, { stroke: INK, 'stroke-width': '1.8' })
  // Raised, closed pocket: an outer lip and a folded flap make the boundary inspectable.
  path(g, 'M161 59 h47 v36 h-47 z', { fill: '#e4d4b5', stroke: INK_SOFT, 'stroke-width': '1.4' })
  path(g, 'M161 59 l23 16 24 -16', { fill: 'none', stroke: INK, 'stroke-width': '1.5' })
  line(g, 161, 59, 208, 59, { stroke: '#9f896a', 'stroke-width': '2.5' })
  circle(g, 184, 59, 2.2, { fill: PAPER_LIGHT, stroke: INK_SOFT, 'stroke-width': '1' })
}

function exp02p003(root: SVGSVGElement): void {
  const g = paper(root, 'note')
  for (let i = 0; i < 13; i += 1) circle(g, 13 + (i % 2) * 2, 21 + i * 6, 1 + (i % 3) * 0.3, { fill: DUST, stroke: '#d8c9aa', 'stroke-width': '0.4' })
  // Old writing remains legible below the newer correction stroke.
  inkStroke(g, 'M35 49 C62 45 79 52 106 48 S151 51 184 47', INK_SOFT, 1.5, { opacity: '0.8' })
  inkStroke(g, 'M35 52 C62 48 79 55 106 51 S151 54 184 50', '#9a876b', 1, { opacity: '0.62' })
  inkStroke(g, 'M35 49 C62 45 79 52 106 48 S151 51 184 47', PAPER_LIGHT, 2.8, { opacity: '0.9' })
  inkStroke(g, 'M35 71 C69 68 99 73 134 70 S172 72 204 69', INK, 1.3)
  // Detached blue cleaning-tool sleeve.
  path(g, 'M174 83 l25 -8 8 19 -25 8 z', { fill: BLUE_LIGHT, stroke: BLUE, 'stroke-width': '1.2' })
  line(g, 181, 82, 202, 90, { stroke: BLUE, 'stroke-width': '1.1' })
}

function exp03p001(root: SVGSVGElement): void {
  const g = paper(root, 'ledger')
  ledgerRules(g, [35, 58, 81, 104])
  ledgerColumns(g, [111, 174], 20, 104)
  // Raised rectangular perimeter around the stamp impression.
  rect(g, 47, 38, 52, 22, { fill: 'none', stroke: RED_DARK, 'stroke-width': '2.2', opacity: '0.88' })
  rect(g, 49, 40, 52, 22, { fill: 'none', stroke: '#b27b62', 'stroke-width': '1', opacity: '0.9' })
  line(g, 49, 62, 101, 62, { stroke: '#896d55', 'stroke-width': '1.4' })
  // Short fold at the lower edge, not an extra writing mark.
  path(g, 'M171 81 l13 10 h-13 z', { fill: '#d6c29f', stroke: '#907b60', 'stroke-width': '1.2' })
  line(g, 171, 81, 171, 91, { stroke: '#9a8467', 'stroke-width': '1' })
}

function exp03p003(root: SVGSVGElement): void {
  const g = paper(root, 'ticket')
  // Rough maintenance square.
  rect(g, 28, 28, 86, 64, { fill: '#e3d3b2', stroke: INK_SOFT, 'stroke-width': '1.4' })
  for (const [x, y] of [[38, 39], [56, 49], [76, 37], [94, 58], [46, 78], [84, 76]] as Array<[number, number]>) {
    circle(g, x, y, 2.1, { fill: '#b9a17d', stroke: '#857054', 'stroke-width': '0.7' })
  }
  // The arrow is a fine broken line heading toward the clock drawing.
  dashedArrow(g, 117, 60, 170, 60)
  circle(g, 194, 60, 24, { fill: PAPER_LIGHT, stroke: INK, 'stroke-width': '1.6' })
  line(g, 194, 60, 194, 44, { stroke: INK, 'stroke-width': '1.4' })
  line(g, 194, 60, 207, 67, { stroke: INK, 'stroke-width': '1.4' })
  circle(g, 194, 60, 2, { fill: INK })
}

function exp03p002(root: SVGSVGElement): void {
  const g = paper(root, 'stamp')
  ledgerColumns(g, [119], 25, 94)
  line(g, 28, 86, 212, 86, { stroke: INK, 'stroke-width': '3.2' })
  rect(g, 36, 36, 66, 24, { fill: '#d3b28f', stroke: RED_DARK, 'stroke-width': '2.1', rx: '2' })
  rect(g, 39, 39, 60, 18, { fill: 'none', stroke: '#b9785d', 'stroke-width': '1.1' })
  // A thick straight separator sits under the finger between the two time columns.
  line(g, 119, 29, 119, 94, { stroke: INK, 'stroke-width': '2.6' })
  line(g, 126, 41, 201, 41, { stroke: INK_SOFT, 'stroke-width': '1.5' })
  line(g, 126, 64, 201, 64, { stroke: INK_SOFT, 'stroke-width': '1.5' })
}

function exp04p001(root: SVGSVGElement): void {
  const g = paper(root, 'note')
  // Two circular pressure impressions in the upper row.
  circle(g, 70, 35, 13, { fill: '#e4d4b5', stroke: '#a48c6f', 'stroke-width': '1.5' })
  circle(g, 170, 35, 13, { fill: '#e4d4b5', stroke: '#a48c6f', 'stroke-width': '1.5' })
  circle(g, 70, 35, 8, { fill: 'none', stroke: '#c0a886', 'stroke-width': '0.9' })
  circle(g, 170, 35, 8, { fill: 'none', stroke: '#c0a886', 'stroke-width': '0.9' })
  // Two clean lines touch the lower boxes and visibly cross their interiors.
  rect(g, 39, 61, 61, 31, { fill: PAPER_LIGHT, stroke: INK_SOFT, 'stroke-width': '1' })
  rect(g, 140, 61, 61, 31, { fill: PAPER_LIGHT, stroke: INK_SOFT, 'stroke-width': '1' })
  line(g, 39, 70, 100, 70, { stroke: INK, 'stroke-width': '2' })
  line(g, 140, 70, 201, 70, { stroke: INK, 'stroke-width': '2' })
  line(g, 45, 84, 94, 84, { stroke: INK, 'stroke-width': '1.6' })
  line(g, 146, 84, 195, 84, { stroke: INK, 'stroke-width': '1.6' })
}

function exp04p002(root: SVGSVGElement): void {
  const g = paper(root, 'note')
  // A torn/cut edge with exactly three short terminal nubs.
  path(g, 'M190 18 L214 18 L212 34 l4 3 -5 5 4 5 -5 5 3 5 -5 5 3 5 -4 5 3 5 -4 7 3 8 L190 102 Z', {
    fill: PAPER_LIGHT, stroke: '#8c755a', 'stroke-width': '1.5',
  })
  line(g, 43, 48, 181, 48, { stroke: INK, 'stroke-width': '1.8' })
  for (const y of [43, 48, 53]) line(g, 180, y, 188, y, { stroke: RED_DARK, 'stroke-width': '1.4' })
  // The preservation signature below is flat and continuous, unlike the cut edge.
  line(g, 45, 80, 149, 80, { stroke: INK, 'stroke-width': '1.5' })
  line(g, 45, 84, 149, 84, { stroke: INK_SOFT, 'stroke-width': '0.8' })
}

function exp04p005(root: SVGSVGElement): void {
  const g = paper(root, 'ledger')
  ledgerRules(g, [93], 25, 215)
  // Same-sized adjacent cells: one ink-dense/raised, one nearly smooth at its edge.
  embossedBox(g, 37, 39, 61, 34, true)
  embossedBox(g, 140, 39, 61, 34, false)
  rect(g, 48, 50, 39, 12, { fill: RED, opacity: '0.7' })
  rect(g, 150, 50, 39, 12, { fill: '#e7d9bc', stroke: '#d3c19e', 'stroke-width': '0.5' })
}

function exp05p001(root: SVGSVGElement): void {
  const g = paper(root, 'ledger')
  ledgerRules(g, [35, 58, 81, 103])
  ledgerColumns(g, [86, 174], 20, 103)
  // The anonymized description remains readable while the original, audio, and name cells are redacted.
  rect(g, 27, 39, 49, 22, { fill: PAPER_LIGHT, stroke: INK_SOFT, 'stroke-width': '1.2' })
  line(g, 34, 46, 67, 46, { stroke: INK, 'stroke-width': '1.5' })
  line(g, 34, 52, 62, 52, { stroke: INK, 'stroke-width': '1.2' })
  path(g, 'M61 58 l4 4 8 -10', { fill: 'none', stroke: BLUE, 'stroke-width': '1.8' })
  roughPatch(g, 96, 39, 29, 22, INK_SOFT)
  roughPatch(g, 135, 39, 29, 22, INK_SOFT)
  roughPatch(g, 183, 39, 29, 22, INK_SOFT)
  // The display/sale authorization field stays empty: no signature opens the hidden material.
  rect(g, 31, 78, 178, 16, { fill: 'none', stroke: INK_FAINT, 'stroke-width': '1', 'stroke-dasharray': '3 3' })
  line(g, 43, 86, 111, 86, { stroke: INK_FAINT, 'stroke-width': '0.8', 'stroke-dasharray': '2 3' })
}

function exp05p002(root: SVGSVGElement): void {
  const g = paper(root, 'ticket')
  // A custody number and purpose field are present; the sale/value field remains blank and unsigned.
  rect(g, 23, 31, 47, 42, { fill: PAPER_LIGHT, stroke: INK_SOFT, 'stroke-width': '1.2' })
  text(g, '#', 46, 42, { 'font-size': '12', 'font-weight': '700' })
  text(g, '01', 46, 59, { 'font-size': '14', 'font-weight': '700' })
  rect(g, 81, 31, 73, 42, { fill: PAPER_LIGHT, stroke: INK_SOFT, 'stroke-width': '1.2' })
  // The card connects its custody number to its stated purpose, not to a sale amount.
  arrow(g, 70, 52, 80, 52, { stroke: INK_SOFT, 'stroke-width': '1' })
  line(g, 91, 45, 143, 45, { stroke: INK, 'stroke-width': '1.6' })
  line(g, 91, 56, 133, 56, { stroke: INK, 'stroke-width': '1.2' })
  line(g, 91, 66, 119, 66, { stroke: INK_SOFT, 'stroke-width': '1' })
  rect(g, 165, 31, 51, 42, { fill: 'none', stroke: INK_FAINT, 'stroke-width': '1', 'stroke-dasharray': '3 3' })
  line(g, 174, 41, 207, 64, { stroke: INK_FAINT, 'stroke-width': '1.2' })
  line(g, 207, 41, 174, 64, { stroke: INK_FAINT, 'stroke-width': '1.2' })
  line(g, 26, 88, 213, 88, { stroke: INK_FAINT, 'stroke-width': '1' })
  line(g, 69, 82, 69, 94, { stroke: INK_FAINT, 'stroke-width': '0.9' })
  line(g, 154, 82, 154, 94, { stroke: INK_FAINT, 'stroke-width': '0.9' })
}

function exp05p003(root: SVGSVGElement): void {
  const g = paper(root, 'stamp')
  ledgerColumns(g, [82, 160], 23, 99)
  // A single internal-review stamp is visible; opening, original, and author fields carry no proof.
  rect(g, 27, 38, 47, 27, { fill: PAPER_LIGHT, stroke: INK_SOFT, 'stroke-width': '1.2', rx: '2' })
  text(g, 'فحص', 50, 48, { 'font-size': '9', 'font-weight': '700' })
  text(g, 'داخلي', 50, 58, { 'font-size': '8' })
  rect(g, 94, 38, 47, 27, { fill: 'none', stroke: INK_FAINT, 'stroke-width': '1', 'stroke-dasharray': '3 3' })
  rect(g, 172, 38, 42, 27, { fill: 'none', stroke: INK_FAINT, 'stroke-width': '1', 'stroke-dasharray': '3 3' })
  line(g, 32, 81, 209, 81, { stroke: INK, 'stroke-width': '1.2' })
  line(g, 32, 92, 209, 92, { stroke: INK_SOFT, 'stroke-width': '0.9' })
  line(g, 82, 84, 82, 95, { stroke: INK_FAINT, 'stroke-width': '0.8' })
  line(g, 160, 84, 160, 95, { stroke: INK_FAINT, 'stroke-width': '0.8' })
}

const drawings: Record<string, (root: SVGSVGElement) => void> = {
  'exp01-p001': exp01p001,
  'exp01-p005': exp01p005,
  'exp01-p006': exp01p006,
  'exp02-p001': exp02p001,
  'exp02-p006': exp02p006,
  'exp02-p003': exp02p003,
  'exp03-p001': exp03p001,
  'exp03-p003': exp03p003,
  'exp03-p002': exp03p002,
  'exp04-p001': exp04p001,
  'exp04-p002': exp04p002,
  'exp04-p005': exp04p005,
  'exp05-p001': exp05p001,
  'exp05-p002': exp05p002,
  'exp05-p003': exp05p003,
}

/** Draw one inspectable evidence mark from the expansion dossier; unknown cards intentionally render nothing. */
export function drawThreadMark(placeId: string): SVGSVGElement | null {
  const draw = Object.prototype.hasOwnProperty.call(drawings, placeId) ? drawings[placeId] : undefined
  if (!draw) return null
  const root = makeSvg()
  draw(root)
  return root
}
