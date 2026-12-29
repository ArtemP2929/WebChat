import React, { useRef, useState, useEffect } from 'react'

const RATES = [1, 1.5, 2]

// Deterministic pseudo-waveform bars from the URL so it looks stable per file
function barsFor(src, n = 36) {
  let h = 0
  for (const c of src) h = (h * 31 + c.charCodeAt(0)) >>> 0
  const out = []
  for (let i = 0; i < n; i++) {
    h = (h * 1103515245 + 12345) >>> 0
    out.push(20 + (h % 80))
  }
  return out
}

export default function VoicePlayer({ src }) {
  const audioRef = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [progress, setProgress] = useState(0)
  const [duration, setDuration] = useState(0)
  const [rateIdx, setRateIdx] = useState(0)
  const bars = useRef(barsFor(src)).current

  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    const onTime = () => setProgress(a.duration ? a.currentTime / a.duration : 0)
    const onMeta = () => setDuration(a.duration || 0)
    const onEnd = () => { setPlaying(false); setProgress(0) }
    a.addEventListener('timeupdate', onTime)
    a.addEventListener('loadedmetadata', onMeta)
    a.addEventListener('ended', onEnd)
    return () => {
      a.removeEventListener('timeupdate', onTime)
      a.removeEventListener('loadedmetadata', onMeta)
      a.removeEventListener('ended', onEnd)
    }
  }, [src])

  const toggle = () => {
    const a = audioRef.current
    if (!a) return
    if (playing) { a.pause() } else { a.play().catch(() => {}) }
    setPlaying(!playing)
  }

  const cycleRate = () => {
    const next = (rateIdx + 1) % RATES.length
    setRateIdx(next)
    if (audioRef.current) audioRef.current.playbackRate = RATES[next]
  }

  const seek = (e) => {
    const a = audioRef.current
    if (!a || !a.duration) return
    const rect = e.currentTarget.getBoundingClientRect()
    a.currentTime = ((e.clientX - rect.left) / rect.width) * a.duration
  }

  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

  return (
    <div className="flex items-center gap-2 min-w-[220px] max-w-[300px] py-0.5">
      <audio ref={audioRef} src={src} preload="metadata" />
      <button onClick={toggle}
        className="w-9 h-9 rounded-full bg-[#53bdeb]/90 hover:bg-[#53bdeb] text-[#0e1621] flex items-center justify-center shrink-0 transition">
        {playing ? (
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>
        ) : (
          <svg viewBox="0 0 24 24" className="w-4 h-4 translate-x-0.5" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
        )}
      </button>
      <div className="flex-1">
        <div className="flex items-center gap-1 h-6 cursor-pointer" onClick={seek}>
          {bars.map((h, i) => {
            const filled = i / bars.length <= progress
            return (
              <div key={i}
                className={`flex-1 rounded-sm transition-colors ${filled ? 'bg-[#53bdeb]' : 'bg-white/30'}`}
                style={{ height: `${h}%` }} />
            )
          })}
        </div>
        <div className="flex justify-between text-[10px] text-slate-400 mt-0.5">
          <span>{fmt(audioRef.current?.currentTime || 0)}</span>
          <span>{duration ? fmt(duration) : '…'}</span>
        </div>
      </div>
      <button onClick={cycleRate}
        className="text-[11px] font-semibold text-[#53bdeb] px-1.5 py-0.5 rounded hover:bg-[#53bdeb]/15 shrink-0">
        {RATES[rateIdx]}x
      </button>
    </div>
  )
}
