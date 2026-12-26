// Makes docs/tour.gif for the README and the pictures of the page in site/ from the app's screens with a made-up library (src/tour/). Needs ffmpeg.
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createServer } from 'vite'

const run = promisify(execFile)
const SECONDS_PER_STEP = 3
// The page's pictures are a step's screen without the caption above it, the top 64 of its 964 points.
const screen = (height = 900) => `crop=iw:ih*${height}/964:0:ih*64/964`
const PAGE_PICTURES = [
  ['02.png', `${screen()},scale=1920:-1:flags=lanczos`, 'site/public/sort.webp'],
  // Ends below the draft's card: the rest of the window is empty.
  ['06.png', `${screen(792)},scale=1920:-1:flags=lanczos`, 'site/public/vinyl.webp'],
  // What a link to the page shows when it is shared.
  ['02.png', `${screen()},scale=1200:-1:flags=lanczos,crop=1200:630:0:0`, 'site/public/og.png'],
] as const

const pictures = await mkdtemp(join(tmpdir(), 'cratekeeper-tour-'))
const server = await createServer({ server: { port: 5199, host: '127.0.0.1' }, logLevel: 'warn' })
try {
  await server.listen()
  await run('swift', ['scripts/tour.swift', `${server.resolvedUrls!.local[0]}tour.html`, pictures])
  // Every picture gets its own 256 colours; without dithering text stays sharp and the file small.
  const palette = 'scale=1440:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=single[p];[b][p]paletteuse=new=1:dither=none'
  await run('ffmpeg', ['-v', 'error', '-y', '-framerate', `1/${SECONDS_PER_STEP}`, '-i', join(pictures, '%02d.png'), '-vf', palette, 'docs/tour.gif'])
  for (const [step, filter, file] of PAGE_PICTURES) await run('ffmpeg', ['-v', 'error', '-y', '-i', join(pictures, step), '-vf', filter, file])
} finally {
  await server.close()
  await rm(pictures, { recursive: true })
}
