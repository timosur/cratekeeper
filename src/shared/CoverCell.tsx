import { useEffect, useRef, useState } from 'react'
import { getCover } from './covers'
import styles from './CoverCell.module.css'

/** A picture, or a plain placeholder when there is none or it can't be shown. */
export function CoverImage({ src, className = '' }: { src: string | null; className?: string }) {
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [src])
  return <div className={`${styles.cover} ${className}`}>{src && !broken && <img src={src} alt="" onError={() => setBroken(true)} />}</div>
}

/** The track's embedded picture, read once the row has been on screen for a moment. */
export function CoverCell({ path }: { path: string }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    const cell = ref.current
    if (!cell) return
    let timer = 0
    let wanted = true
    setSrc(null)
    const observer = new IntersectionObserver(([entry]) => {
      window.clearTimeout(timer)
      if (!entry?.isIntersecting) return
      timer = window.setTimeout(() => {
        observer.disconnect()
        void getCover(path, () => wanted).then((found) => wanted && setSrc(found))
      }, 150)
    })
    observer.observe(cell)
    return () => {
      wanted = false
      window.clearTimeout(timer)
      observer.disconnect()
    }
  }, [path])
  return (
    <div ref={ref}>
      <CoverImage src={src} />
    </div>
  )
}
