import type { Placement } from '../data/photos'
import type { Panel } from './panel'

interface Row {
  start: number
  end: number
  height: number
  maxHeight: number
}

// 保持照片顺序，按累计宽度将相邻照片分组。每行至少一张，避免末行只剩零碎空位。
function split(ratios: number[], count: number, width: number, height: number, gap: number) {
  const preferred = (height - (count - 1) * gap) / count
  const weights = ratios.map((r) => Math.min(1.6, preferred * r) + gap)
  let remaining = weights.reduce((a, b) => a + b, 0)
  let start = 0
  const rows: Row[] = []
  for (let left = count; left > 0; left--) {
    const target = remaining / left
    let end = start + 1
    let used = weights[start]
    let ratio = ratios[start]
    while (end <= ratios.length - left && (left === 1 || used + weights[end] / 2 < target)) {
      used += weights[end]
      ratio += ratios[end++]
    }
    const maxHeight = (width - (end - start - 1) * gap) / ratio
    if (maxHeight <= 0) return []
    rows.push({ start, end, height: 0, maxHeight })
    remaining -= used
    start = end
  }
  return rows
}

// 先满足容易横向铺满的行，剩余高度尽量均分给较窄的行。
function fitRows(rows: Row[], height: number, gap: number) {
  let available = height - gap * (rows.length - 1)
  const sorted = rows.slice().sort((a, b) => a.maxHeight - b.maxHeight)
  for (const [i, row] of sorted.entries()) {
    row.height = Math.min(row.maxHeight, available / (rows.length - i))
    available -= row.height
  }
  return height - available
}

/** 在月份标牌下方试排不同的行数。仅在用户点击一键排版时调用。 */
export function arrange(panel: Panel, ratios: number[]): Placement[] {
  const n = ratios.length
  if (!n) return []
  const margin = Math.min(0.1, 0.26 / Math.sqrt(n))
  const width = 2 * panel.halfW - 2 * margin
  const height = panel.top + panel.halfH - 2 * margin
  const gap = Math.min(0.12, 0.31 / Math.sqrt(n), Math.min(width, height) / (3 * Math.sqrt(n)))
  const centerY = (panel.top - panel.halfH) / 2
  const maxRows = Math.min(n, Math.ceil(Math.sqrt((4 * n * height) / width)) + 1)
  let best: Placement[] = []
  let bestScore = -Infinity
  for (let count = 1; count <= maxRows && (count - 1) * gap < height; count++) {
    const rows = split(ratios, count, width, height, gap)
    if (!rows.length) continue
    const total = fitRows(rows, height, gap)
    const placements: Placement[] = []
    let top = centerY + total / 2
    let score = 0
    for (const row of rows) {
      const widths = ratios.slice(row.start, row.end).map((ratio) => Math.min(1.6, row.height * ratio))
      let x = -(widths.reduce((a, b) => a + b, 0) + (widths.length - 1) * gap) / 2
      for (const w of widths) {
        // 以面积的几何平均值选方案，防止为了放大少数照片而挤压其余照片。
        const h = w / ratios[placements.length]
        score += Math.log(w * h)
        placements.push({ x: (x + w / 2) * panel.sign, y: top - row.height / 2, width: w, rotation: 0 })
        x += w + gap
      }
      top -= row.height + gap
    }
    if (score > bestScore) {
      best = placements
      bestScore = score
    }
  }
  return best
}
