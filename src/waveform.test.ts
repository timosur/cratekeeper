import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawLevels } from './waveform.ts'

test('live levels end at the right edge, newest last, on a fixed scale', () => {
  const bars: number[][] = []
  const ctx = { scale() {}, fillRect: (...bar: number[]) => bars.push(bar) }
  const canvas = { clientWidth: 3, clientHeight: 100, getContext: () => ctx } as unknown as HTMLCanvasElement
  Object.assign(globalThis, { window: { devicePixelRatio: 1 }, getComputedStyle: () => ({ color: '' }) })

  drawLevels(canvas, [0, -20])
  assert.deepEqual(bars.map(([x, , , h]) => [x, Math.round(h)]), [[1, 100], [2, 10]])

  bars.length = 0
  drawLevels(canvas, [0, 0, 0, 6, -100])
  assert.deepEqual(bars.map(([x, , , h]) => [x, Math.round(h)]), [[0, 100], [1, 100], [2, 1]])
})
