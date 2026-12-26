// Makes docs/tour.gif for the README from the app's screens with a made-up library (src/tour/). Needs ffmpeg.
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createServer } from 'vite'

const run = promisify(execFile)
const SECONDS_PER_STEP = 3

const pictures = await mkdtemp(join(tmpdir(), 'cratekeeper-tour-'))
const server = await createServer({ server: { port: 5199, host: '127.0.0.1' }, logLevel: 'warn' })
try {
  await server.listen()
  await run('swift', ['scripts/tour.swift', `${server.resolvedUrls!.local[0]}tour.html`, pictures])
  // Every picture gets its own 256 colours; without dithering text stays sharp and the file small.
  const palette = 'scale=1440:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=single[p];[b][p]paletteuse=new=1:dither=none'
  await run('ffmpeg', ['-v', 'error', '-y', '-framerate', `1/${SECONDS_PER_STEP}`, '-i', join(pictures, '%02d.png'), '-vf', palette, 'docs/tour.gif'])
} finally {
  await server.close()
  await rm(pictures, { recursive: true })
}
