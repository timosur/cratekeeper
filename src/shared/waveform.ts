// Port of rbxport's centred 3-band drawing (src/canvas/waveform.ts, GPL), for rekordbox's PWV6 bytes.

/** `track_waveform`'s answer: 1,200 columns of low/mid/high, and the audio's length. */
export type Waveform = { bands: number[]; seconds: number }

// rekordbox's colour per combination of bands reaching a pixel: low, mid, low+mid, high, low+high, mid+high, all.
const COLOURS = ['#0055E1', '#0055E1', '#FFA600', '#B4690A', '#FFFFFF', '#D2DCFA', '#FFF0D7', '#F5EBD7']

export function drawBands(canvas: HTMLCanvasElement, data: Uint8Array) {
  const ratio = window.devicePixelRatio || 1
  const width = Math.round(canvas.clientWidth * ratio)
  const height = Math.round(canvas.clientHeight * ratio)
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  const columns = Math.floor(data.length / 3)
  if (!ctx || columns === 0 || width === 0) return

  // Scale to the track's loudest band so the waveform always spans the full height.
  const peak = Math.max(1, ...data)
  const centre = height / 2
  const step = columns / width
  for (let x = 0; x < width; x++) {
    // Loudest column under this pixel per band, so transients survive downsampling.
    let low = 0
    let mid = 0
    let high = 0
    const last = Math.max(Math.floor(x * step) + 1, Math.floor((x + 1) * step))
    for (let i = Math.floor(x * step); i < last && i < columns; i++) {
      low = Math.max(low, data[i * 3]!)
      mid = Math.max(mid, data[i * 3 + 1]!)
      high = Math.max(high, data[i * 3 + 2]!)
    }
    // Furthest-reaching band first as the envelope, nearer stretches over it in the colour of every band reaching that far.
    const levels: [number, number][] = [
      [low, 1],
      [mid, 2],
      [high, 4],
    ]
    const reaches = levels
      .filter(([value]) => value > 0)
      .map(([value, bit]): [number, number] => [Math.max(0.5, (value / peak) * centre), bit])
      .sort((a, b) => b[0] - a[0])
    let combination = 0
    for (const [reach, bit] of reaches) {
      combination |= bit
      ctx.fillStyle = COLOURS[combination]!
      ctx.fillRect(x, centre - reach, 1, reach * 2)
    }
  }
}

// Live recording: the newest peak levels (dBFS) scroll in from the right, one per 1px column, on a fixed scale so quiet input looks quiet.
export function drawLevels(canvas: HTMLCanvasElement, levels: number[]) {
  const ratio = window.devicePixelRatio || 1
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  const ctx = canvas.getContext('2d')
  if (!ctx || width === 0) return
  ctx.scale(ratio, ratio)
  ctx.fillStyle = getComputedStyle(canvas).color
  const visible = levels.slice(-Math.floor(width))
  visible.forEach((db, i) => {
    const bar = Math.max(1, Math.min(1, 10 ** (db / 20)) * height)
    ctx.fillRect(width - visible.length + i, (height - bar) / 2, 1, bar)
  })
}
