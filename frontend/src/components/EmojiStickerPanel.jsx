import React, { useEffect, useState } from 'react'
import { api } from '../api'

const EMOJIS = [
  '😀','😃','😄','😁','😆','😅','😂','🤣','😊','😇','🙂','🙃','😉','😌','😍','🥰',
  '😘','😗','😙','😚','😋','😛','😝','😜','🤪','🤨','🧐','🤓','😎','🥸','🤩','🥳',
  '😏','😒','😞','😔','😟','😕','🙁','☹️','😣','😖','😫','😩','🥺','😢','😭','😤',
  '😠','😡','🤬','🤯','😳','🥵','🥶','😱','😨','😰','😥','😓','🤗','🤔','🤭','🤫',
  '🤥','😶','😐','😑','😬','🙄','😯','😦','😧','😮','😲','🥱','😴','🤤','😪','😵',
  '🤐','🥴','🤢','🤮','🤧','😷','🤒','🤕','🤑','🤠','😈','👿','👹','👺','🤡','💩',
  '👍','👎','👌','✌️','🤞','🤟','🤘','🤙','👈','👉','👆','👇','☝️','✋','🤚','🖐️',
  '👏','🙌','👐','🤲','🤝','🙏','💪','🦾','❤️','🧡','💛','💚','💙','💜','🖤','🤍',
  '🤎','💔','❣️','💕','💞','💓','💗','💖','💘','💝','💯','💢','💥','💫','💦','💨',
  '🕳️','💬','👋','🤚','🖖','✋','👌','👋','🙏','💅','🤳','👀','🧠','👅','👄','🦷',
  '🎉','🎊','🎈','🎁','🏆','🥇','🥈','🥉','⚽','🏀','🏈','⚾','🎾','🎮','🎲','🧩',
]

export default function EmojiStickerPanel({ onEmoji, onSticker, onClose }) {
  const [tab, setTab] = useState('emoji')
  const [stickers, setStickers] = useState([])

  useEffect(() => {
    if (tab === 'stickers' && stickers.length === 0) {
      api('/api/stickers').then(d => setStickers(Array.isArray(d) ? d : (d.stickers || []))).catch(() => {})
    }
  }, [tab, stickers.length])

  return (
    <div className="absolute bottom-full right-0 mb-2 w-[340px] max-w-[86vw] bg-[#17212b] border border-[#2b5278]/60 rounded-2xl shadow-2xl msg-in z-30 overflow-hidden">
      <div className="flex border-b border-[#2b5278]/50">
        {['emoji', 'stickers'].map(t => (
          <button key={t} onClick={() => setTab(t)}
            className={`flex-1 py-2.5 text-sm font-medium capitalize transition ${
              tab === t ? 'text-[#53bdeb] border-b-2 border-[#53bdeb]' : 'text-slate-400 hover:text-slate-200'
            }`}>
            {t === 'emoji' ? '😀 Emoji' : '🎭 Stickers'}
          </button>
        ))}
      </div>
      <div className="h-64 overflow-y-auto p-3">
        {tab === 'emoji' ? (
          <div className="grid grid-cols-8 gap-0.5">
            {EMOJIS.map((e, i) => (
              <button key={i} onClick={() => onEmoji(e)}
                className="text-2xl p-1.5 rounded-lg hover:bg-[#2b5278]/60 transition">
                {e}
              </button>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-4 gap-2">
            {stickers.map(s => (
              <button key={s.url || s.name} onClick={() => onSticker(s.url || s)}
                className="p-2 rounded-xl hover:bg-[#2b5278]/60 transition">
                <img src={s.url || s} alt="sticker" className="w-16 h-16 object-contain" draggable={false} />
              </button>
            ))}
            {stickers.length === 0 && (
              <div className="col-span-4 text-center text-slate-500 text-sm py-8">
                No stickers yet — add PNG/WEBP files to <code>static/stickers/</code>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
