import React, { useState, useEffect } from 'react'
import { api } from '../api'
import { Avatar, fmtSize } from './ui'

const TABS = [
  { id: 'photo', label: 'Photos' },
  { id: 'video', label: 'Videos' },
  { id: 'file', label: 'Files' },
  { id: 'voice', label: 'Voice' },
]

export default function RightPanel({ conv, user, onClose, onAvatarClick, onOpenUser }) {
  const [tab, setTab] = useState('photo')
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)

  const isGroup = conv.type === 'group'
  const isSaved = conv.type === 'saved'
  const peer = conv.type === 'dm' ? conv.other : null
  const title = conv.title || 'Chat'
  const subtitle = isSaved ? 'Your personal cloud' :
    isGroup ? `${(conv.members || []).length} members` :
    (peer?.bio || '')

  useEffect(() => {
    setLoading(true)
    api(`/api/conversations/${conv.id}/media?kind=${tab}`)
      .then(d => setItems(d.items || []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false))
  }, [conv.id, tab])

  const avatarSrc = isSaved ? user.avatar_url : isGroup ? null : peer?.avatar_url
  const avatarName = isSaved ? user.display_name || user.username : title

  return (
    <div className="w-[340px] shrink-0 h-full bg-[#17212b] border-l border-[#2b5278]/40 flex flex-col">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-[#2b5278]/40">
        <button onClick={onClose} className="p-1.5 rounded-full hover:bg-[#2b5278]/50 text-slate-400">
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round"/></svg>
        </button>
        <span className="font-medium text-sm">Profile</span>
      </div>

      <div className="flex flex-col items-center py-6 px-4 border-b border-[#2b5278]/40">
        <Avatar name={avatarName} src={avatarSrc} size="xl" onClick={() => avatarSrc && onAvatarClick(avatarSrc, avatarName)} />
        <div className="mt-3 text-lg font-semibold text-center">{title}</div>
        {!isGroup && !isSaved && peer && (
          <div className="text-sm text-[#53bdeb]">@{peer.username}</div>
        )}
        {isGroup && (
          <div className="text-sm text-slate-400">{(conv.members || []).length} members</div>
        )}
        {subtitle && <div className="text-sm text-slate-400 text-center mt-1">{subtitle}</div>}
        {isSaved && <div className="text-sm text-slate-500 text-center mt-1">Forward messages here to keep them</div>}

        {isGroup && (
          <div className="w-full mt-4 space-y-1">
            {(conv.members || []).map(m => (
              <button key={m.id} onClick={() => m.id !== user.id && onOpenUser?.(m)}
                className="w-full flex items-center gap-3 px-2 py-1.5 rounded-xl hover:bg-[#2b5278]/40 transition text-left">
                <Avatar name={m.display_name || m.username} src={m.avatar_url} size="sm" />
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">{m.display_name || m.username}{m.id === user.id ? ' (you)' : ''}</div>
                  <div className="text-xs text-slate-500 truncate">@{m.username}</div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex border-b border-[#2b5278]/40">
        {TABS.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={`flex-1 py-2.5 text-xs font-medium transition ${
              tab === t.id ? 'text-[#53bdeb] border-b-2 border-[#53bdeb]' : 'text-slate-400 hover:text-slate-200'
            }`}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {loading ? (
          <div className="text-center text-slate-500 text-sm py-8">Loading…</div>
        ) : items.length === 0 ? (
          <div className="text-center text-slate-500 text-sm py-8">No {TABS.find(t => t.id === tab)?.label.toLowerCase()} yet</div>
        ) : tab === 'photo' || tab === 'video' ? (
          <div className="grid grid-cols-3 gap-1">
            {items.map(m => (
              <button key={m.id} onClick={() => m.media_url && onAvatarClick(m.media_url, m.file_name || 'media')}
                className="aspect-square rounded-lg overflow-hidden bg-[#0e1621]">
                {m.kind === 'video' ? (
                  <video src={m.media_url} className="w-full h-full object-cover" muted />
                ) : (
                  <img src={m.media_url} alt="" className="w-full h-full object-cover" loading="lazy" />
                )}
              </button>
            ))}
          </div>
        ) : (
          <div className="space-y-1">
            {items.map(m => (
              <a key={m.id} href={`/api/download?u=${encodeURIComponent(m.media_url)}&token=${encodeURIComponent(localStorage.getItem('webchat_token') || '')}`}
                className="flex items-center gap-3 px-2 py-2 rounded-xl hover:bg-[#2b5278]/40 transition">
                <span className="text-xl">{tab === 'voice' ? '🎤' : '📎'}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm truncate">{m.file_name || (tab === 'voice' ? 'Voice message' : 'File')}</div>
                  <div className="text-xs text-slate-500">{fmtSize(m.file_size)}</div>
                </div>
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
