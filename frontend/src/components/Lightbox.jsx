import React, { useEffect } from 'react'

export default function Lightbox({ src, name, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-6"
      onClick={onClose}
    >
      <button
        onClick={onClose}
        className="absolute top-4 right-4 p-2 rounded-full bg-white/10 text-white hover:bg-white/20 transition"
        title="Close"
      >
        <svg viewBox="0 0 24 24" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
        </svg>
      </button>
      {src ? (
        <img
          src={src}
          alt={name || 'image'}
          onClick={(e) => e.stopPropagation()}
          className="max-w-full max-h-full rounded-xl object-contain shadow-2xl"
        />
      ) : (
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-48 h-48 rounded-full bg-[#2b5278] flex items-center justify-center text-6xl font-bold text-white"
        >
          {(name || '?').replace(/^@/, '').slice(0, 2).toUpperCase()}
        </div>
      )}
    </div>
  )
}
