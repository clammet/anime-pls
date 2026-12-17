import { useEffect, useRef, useState, type ReactNode } from 'react'
import { EyeOff, Image, Sparkles, Users, X } from 'lucide-react'
import { coverPath } from './cover-url.ts'

export function Cover({ url, detail = false }: { url: string; detail?: boolean }) {
  const src = coverPath(url)
  const [failedSrc, setFailedSrc] = useState<string>()
  return src && src !== failedSrc ? (
    <img
      className={detail ? 'detail-cover' : undefined}
      src={src}
      alt=""
      loading={detail ? undefined : 'lazy'}
      onError={() => setFailedSrc(src)}
    />
  ) : (
    <span className={detail ? 'cover-placeholder detail-cover' : 'cover-placeholder'} aria-hidden="true">
      <Image />
    </span>
  )
}
export function Anilist() {
  return (
    <svg width="23" height="20" viewBox="0 0 36 27" fill="currentColor" aria-hidden="true">
      <path d="M0 26 8.2 1h7.5l8.1 25h-6.5l-1.5-5H8l-1.5 5zm9.6-10.3h4.7L12 7.4zM20 1h6.2v19H35v6h-9.3L20 8.6z" />
    </svg>
  )
}
export function Switch({
  value,
  disabled,
  onChange,
  children,
}: {
  value: boolean
  disabled?: boolean
  onChange: (v: boolean) => void
  children: ReactNode
}) {
  return (
    <button
      role="switch"
      aria-checked={value}
      className="switch"
      disabled={disabled}
      onClick={() => onChange(!value)}
    >
      <span className="track" />
      {children}
    </button>
  )
}
export function Modal({
  close,
  children,
  label,
  className,
}: {
  close: () => void
  children: ReactNode
  label: string
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
    return () => ref.current?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={label}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="inside">
        <button className="close icon" aria-label="Close" onClick={close}>
          <X />
        </button>
        {children}
      </div>
    </dialog>
  )
}
export function SpoilerTags({ tags }: { tags: string[] }) {
  const [revealed, setRevealed] = useState(false)
  return (
    <div>
      <button className="inline" aria-expanded={revealed} onClick={() => setRevealed((value) => !value)}>
        {revealed ? 'Hide spoiler tags' : 'Show spoiler tags'}
      </button>
      {revealed && <p>{tags.join(' · ')}</p>}
    </div>
  )
}
export function Guide() {
  return (
    <>
      <h2>How it works</h2>
      <h3>
        <Sparkles />
        Taste Match
      </h3>
      <p>
        Your ratings and watch history shape your preferences for genres and tags. Genres and tags contribute
        equally when both are available. Taste fit contributes 45% and AniList’s average contributes 55%.
        Spoiler tags count toward the score. You can reveal them in the title details when Blind mode is off.
      </p>
      <h3>
        <Users />
        Community
      </h3>
      <p>
        We weigh AniList recommendation votes by how much you liked the shows behind them. The strongest
        connections earn up to 45 points, with up to 55 from AniList’s average.
      </p>
      <p>
        Both engines skip titles on your list. With no history or connections, we use AniList ratings. Open a
        card to see its breakdown.
      </p>
      <h3>
        <EyeOff />
        Blind mode
      </h3>
      <p>
        Hide scores and recommendation details. Bookmarks stay available, and signed-in users can still
        exclude titles.
      </p>
    </>
  )
}
