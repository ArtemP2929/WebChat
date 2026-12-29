import React, { useState } from 'react'
import { Avatar, Checks, fmtTime, fmtSize, fileIcon } from './ui'
import VoicePlayer from './VoicePlayer'
import Lightbox from './Lightbox'

const QUICK_REACTIONS = ['👍', '👎', '❤️', '🔥', '😂', '😮', '😢', '🙏']

export const clipForShape = (shape) => {
  switch (shape) {
    case 'square': return 'inset(4% round 12px)'
    case 'heart': return 'url(#heart-clip)'
    case 'triangle': return 'polygon(50% 0%, 100% 100%, 0% 100%)'
    default: return 'circle(50%)'
  }
}

function ReplyQuote({ reply, isOut }) {
  if (!reply) return null
  return (
    <div className={`mb-1.5 pl-2.5 pr-2 py-1 rounded-lg border-l-2 ${
      isOut ? 'border-[#53bdeb] bg-white/10' : 'border-[#53bdeb] bg-[#0e1621]/60'
    }`}>
      <div className="text-[11px] font-medium text-[#53bdeb]">
        {reply.sender_display || reply.sender_username || 'Unknown'}
      </div>
      <div className="text-xs text-slate-300 truncate max-w-[240px]">
        {reply.kind === 'image' ? '📷 Photo' : reply.kind === 'voice' ? '🎤 Voice message' :
         reply.kind === 'video' ? '🎬 Video' : reply.kind === 'file' ? `📎 ${reply.file_name || 'File'}` :
         reply.kind === 'sticker' ? 'Sticker' : (reply.text || '')}
      </div>
    </div>
  )
}

function ReactionRow({ reactions, meId, onReact }) {
  if (!reactions?.length) return null
  return (
    <div className="flex flex-wrap gap-1 mt-1">
      {reactions.map(r => {
        const mine = r.user_ids?.includes(meId)
        return (
          <button key={r.emoji} onClick={() => onReact?.(r.emoji)}
            className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border transition ${
              mine ? 'bg-[#53bdeb]/25 border-[#53bdeb]/60' : 'bg-white/5 border-white/10 hover:bg-white/10'
            }`}>
            <span>{r.emoji}</span>
            {r.count > 1 && <span className="text-slate-300">{r.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

export default function MessageBubble({
  msg, isOut, isGroup, showSender, meId, peerReadId, conv,
  onContextMenu, onReact, onAvatarClick, onOpenUser,
  isEditing, editText, setEditText, onSaveEdit, onCancelEdit,
}) {
  const [lightbox, setLightbox] = useState(null)
  const isTextOnly = msg.kind === 'text' || !msg.kind
  const showChecks = isOut && conv.type !== 'saved' && conv.type !== 'general'
  const read = showChecks && peerReadId >= msg.id

  const handleContext = (e) => {
    e.preventDefault()
    onContextMenu?.(e.clientX, e.clientY, msg)
  }

  const submitEdit = () => {
    if (editText.trim()) onSaveEdit?.(editText.trim())
  }

  const media = (() => {
    switch (msg.kind) {
      case 'image':
        return (
          <img src={msg.media_url} alt={msg.file_name || 'photo'} loading="lazy"
            onClick={() => setLightbox(msg.media_url)}
            className="rounded-lg max-w-full max-h-80 cursor-zoom-in object-cover" />
        )
      case 'sticker':
        return (
          <img src={msg.media_url} alt="sticker" draggable={false}
            className="w-40 h-40 object-contain" />
        )
      case 'voice':
        return <VoicePlayer src={msg.media_url} />
      case 'video':
        return (
          <video src={msg.media_url} controls playsInline preload="metadata"
            className="rounded-lg max-w-full max-h-80"
            style={{ clipPath: clipForShape(msg.shape) }} />
        )
      case 'file': {
        const token = localStorage.getItem('webchat_token') || ''
        const dl = `/api/download?u=${encodeURIComponent(msg.media_url)}&token=${encodeURIComponent(token)}`
        return (
          <a href={dl} className="flex items-center gap-3 min-w-[200px] max-w-[300px] py-1">
            <span className="text-3xl">{fileIcon(msg.file_name)}</span>
            <span className="min-w-0">
              <span className="block text-sm font-medium truncate">{msg.file_name || 'File'}</span>
              <span className="block text-xs text-slate-400">{fmtSize(msg.file_size)}</span>
            </span>
            <svg viewBox="0 0 24 24" className="w-5 h-5 ml-auto text-[#53bdeb] shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 3v12m0 0l-4-4m4 4l4-4M4 21h16" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </a>
        )
      }
      default:
        return null
    }
  })()

  const isStickerOnly = msg.kind === 'sticker'

  return (
    <>
      <div className={`flex ${isOut ? 'justify-end' : 'justify-start'} ${isStickerOnly ? '' : 'px-3 sm:px-6'}`}>
        <div
          className={`msg-in flex gap-2 ${isOut ? 'flex-row-reverse' : ''} max-w-full`}
          onContextMenu={handleContext}
          onTouchStart={(e) => {
            // long-press on touch
            const t = setTimeout(() => onContextMenu?.(e.touches[0].clientX, e.touches[0].clientY + 40, msg), 500)
            const clear = () => { clearTimeout(t); window.removeEventListener('touchend', clear); window.removeEventListener('touchmove', clear) }
            window.addEventListener('touchend', clear)
            window.addEventListener('touchmove', clear)
          }}
        >
          {/* sender avatar in groups */}
          {isGroup && !isOut && showSender && (
            <button onClick={() => onOpenUser?.(msg)} className="self-end mb-1 shrink-0">
              <Avatar name={msg.sender_display || msg.sender_username} src={msg.sender_avatar} size="sm" />
            </button>
          )}

          <div className={`flex flex-col ${isOut ? 'items-end' : 'items-start'} max-w-full`}>
            {isStickerOnly ? (
              <div className="msg-in">{media}</div>
            ) : (
              <div className={`bubble ${isOut ? 'bubble-out' : 'bubble-in'} ${isEditing ? 'min-w-[220px]' : ''}`}>
                {msg.forwarded_from && (
                  <div className="text-[11px] text-[#53bdeb] mb-0.5 italic">
                    Forwarded from {msg.forwarded_from}
                  </div>
                )}
                <ReplyQuote reply={msg.reply_to} isOut={isOut} />
                {isGroup && !isOut && showSender && (
                  <div className="text-xs font-semibold text-[#53bdeb] mb-0.5">
                    {msg.sender_display || msg.sender_username}
                  </div>
                )}
                {isEditing ? (
                  <div>
                    <textarea
                      value={editText}
                      onChange={e => setEditText(e.target.value)}
                      rows={2}
                      autoFocus
                      className="w-full bg-black/20 rounded-lg px-2 py-1 text-sm outline-none resize-none text-inherit"
                      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitEdit() } if (e.key === 'Escape') onCancelEdit?.() }}
                    />
                    <div className="flex gap-2 mt-1 justify-end">
                      <button onClick={onCancelEdit} className="text-xs text-slate-300 px-2 py-1">Cancel</button>
                      <button onClick={submitEdit} className="text-xs text-[#53bdeb] px-2 py-1 font-medium">Save</button>
                    </div>
                  </div>
                ) : (
                  <>
                    {media}
                    {msg.text && <div className="whitespace-pre-wrap break-words">{msg.text}</div>}
                    <div className={`flex items-center gap-1 mt-0.5 ${isOut ? 'justify-end' : 'justify-end'}`}>
                      {msg.edited && <span className="text-[10px] opacity-60 italic">edited</span>}
                      <span className={`text-[10px] ${isOut ? 'text-white/70' : 'text-slate-400'}`}>
                        {fmtTime(msg.created_at)}
                      </span>
                      {showChecks && <Checks state={read ? 'read' : 'sent'} />}
                    </div>
                  </>
                )}
              </div>
            )}
            <ReactionRow reactions={msg.reactions} meId={meId} onReact={onReact} />
          </div>
        </div>
      </div>
      {lightbox && (
        <Lightbox src={lightbox} name={msg.file_name} onClose={() => setLightbox(null)} />
      )}
    </>
  )
}
