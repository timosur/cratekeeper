import { useState } from 'react'
import styles from './RatingStars.module.css'

// Clicking the current star count clears the rating.
export function RatingStars({ rating, disabled, onRate }: { rating: number; disabled?: boolean; onRate: (stars: number) => void }) {
  const [hover, setHover] = useState(0)
  return (
    <div className={styles.stars} role="group" aria-label="Rating" onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((stars) => (
        <button
          key={stars}
          type="button"
          className={(hover || rating) >= stars ? `${styles.star} ${styles.lit}` : styles.star}
          aria-label={`${stars} star${stars > 1 ? 's' : ''}`}
          aria-pressed={rating >= stars}
          disabled={disabled}
          title={
            disabled
              ? 'Ratings can only be saved to MP3 files'
              : stars === 5
                ? '5 stars: goes into Alltime Favs when first exported to rekordbox'
                : undefined
          }
          // A tap would leave the stars lit after clearing the rating.
          onPointerEnter={(event) => event.pointerType === 'mouse' && setHover(stars)}
          onClick={() => onRate(rating === stars ? 0 : stars)}
        >
          {(hover || rating) >= stars ? '★' : '☆'}
        </button>
      ))}
    </div>
  )
}
