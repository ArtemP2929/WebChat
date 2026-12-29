import React, { useEffect, useRef } from 'react'

export default function ContextMenu({ x, y, items, onClose, reactions, onReact }) {
  const ref = useRef(null)

  useEffect(() => {
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose() }
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    const onCtx = (e) => { e.preventDefault(); onClose() }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('touchstart', onDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('contextmenu', onCtx)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('touchstart', onDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('contextmenu', onCtx)
    }
  }, [onClose])

  // keep menu inside viewport
  const style = {
    left: Math.min(x, window.innerWidth - 230),
    top: Math.min(y, window.innerHeight - items.length * 42 - 16),
  }

  return (
    <div ref={ref} style={style}
         className="fixed z-[70] w-56 bg-[#17212b] border border-[#2b5278]/60 rounded-xl shadow-2xl py-1.5 msg-in">
      {reactions && (
        <div className="flex gap-1 px-3 pb-2">
          {reactions.map(em => (
            <button key={em} onClick={() => { onClose(); onReact?.(em) }}
              className="text-xl p-1.5 rounded-full hover:bg-[#2b5278]/60 hover:scale-110 transition">
              {em}
            </button>
          ))}
        </div>
      )}
      {items.filter(Boolean).map((it, i) =>
        it.divider ? (
          <div key={i} className="my-1 border-t border-[#2b5278]/40" />
        ) : (
          <button
            key={i}
            onClick={() => { onClose(); it.onClick?.() }}
            className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-slate-200 hover:bg-[#2b5278]/50 text-left transition"
          >
            {it.icon && <span className="w-5 text-center">{it.icon}</span>}
            {it.danger && <span className="w-5 text-center text-red-400">{it.icon}</span>}
            <span className={it.danger ? 'text-red-400' : ''}>{it.label}</span>
          </button>
        )
      )}
    </div>
  )
}
