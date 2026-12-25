// Embedded pictures as `data:` URLs: a cache of the last 200, and at most 3 reads at a time. No React, so it can be tested on its own.
import { call } from './backend.ts'

export type Cover = { mime: string; data: string }

export function createCovers(load: (path: string) => Promise<Cover | null>, size = 200, parallel = 3) {
  /** Oldest first; a hit moves the entry to the end. */
  const cache = new Map<string, string | null>()
  const pending = new Map<string, Promise<string | null>>()
  const waiting: (() => void)[] = []
  let running = 0

  const read = async (path: string, wanted: () => boolean) => {
    if (running < parallel) running++
    else await new Promise<void>((resolve) => waiting.push(resolve)) // takes over the finished read's slot
    try {
      if (!wanted()) return undefined
      const found = await load(path)
      return found ? `data:${found.mime};base64,${found.data}` : null
    } catch {
      // A picture that can't be read is shown as none; it is asked for again next time.
      return undefined
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }

  /** The picture's address, or null when the track has none or it can't be read. `wanted` says whether the row is still on screen. */
  return async (path: string, wanted: () => boolean = () => true): Promise<string | null> => {
    if (cache.has(path)) {
      const hit = cache.get(path) ?? null
      cache.delete(path)
      cache.set(path, hit)
      return hit
    }
    let reading = pending.get(path)
    if (!reading) {
      reading = read(path, wanted).then((src) => {
        pending.delete(path)
        if (src === undefined) return null
        cache.set(path, src)
        if (cache.size > size) cache.delete(cache.keys().next().value!)
        return src
      })
      pending.set(path, reading)
    }
    return reading
  }
}

export const getCover = createCovers((path) => call<Cover | null>('track_cover', { path }))
