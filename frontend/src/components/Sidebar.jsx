import React, { useState, useEffect, useRef } from 'react'
import { api } from '../api'
import { Avatar, fmtTime, msgPreview } from './ui'

function ChatItem({ conv, active, unreadTotal, onClick, meId }) {
  const isDm = conv.type === 'dm'
  const isSaved = conv.type === 'saved'
  const isGroup = conv.type === 'group'
  const name = conv.title || 'Chat'
  const peer = isDm ? conv.other : null
  const avatarSrc = isSaved ? null : isGroup ? null : peer?.avatar_url
  const avatarName = isSaved ? 'Saved Messages' : name
  const last = conv.last_message
  const lastIsMine = last && last.sender_id === meId
  const preview = last ? (lastIsMine ? `You: ${msgPreview(last)}` : msgPreview(last)) : ''
  const time = last ? fmtTime(last.created_at) : ''
  const pinned = conv.pinned

  return (
    <button onClick={onClick}
      className={`w-full flex items-center gap-3 px-3 py-2.5 text-left transition ${
        active ? 'bg-[#2b5278]/60' : 'hover:bg-[#2b5278]/30'
      }`}>
      <Avatar name={avatarName} src={avatarSrc} size="lg"
        online={isDm ? conv.peer_online : undefined}
        statusDot={isSaved ? true : undefined} />
      <div className="flex-1 min-w-0">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-medium text-[15px] truncate">{name}</span>
          <span className={`text-[11px] shrink-0 ${unreadTotal > 0 ? 'text-[#7ec8ff]' : 'text-slate-500'}`}>
            {time}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 mt-0.5">
          <span className="text-[13px] text-slate-400 truncate flex items-center gap-1 min-w-0">
            {isGroup && last && !lastIsMine && (
              <span className="text-[#53bdeb] shrink-0">{last.sender_display || last.sender_username}: </span>
            )}
            {preview}
          </span>
          <span className="flex items-center gap-1.5 shrink-0">
            {lastIsMine && last && conv.peer_read_id >= last.id && (
              <svg viewBox="0 0 18 11" className="w-4 h-3 text-[#7ec8ff]" fill="currentColor">
                <path d="M1 6.5l3.5 3.5L13 2l2 2-9.5 9.5L1 9.5zM6 11.5l1.5 1.5L16 4l2 2-7.5 7.5-1.5-1.5L11 7 9 5z" opacity="0.9" transform="scale(0.85)"/>
              </svg>
            )}
            {unreadTotal > 0 && (
              <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#4fae4e] text-[#0e1621] text-[11px] font-bold flex items-center justify-center">
                {unreadTotal > 99 ? '99+' : unreadTotal}
              </span>
            )}
          </span>
        </div>
      </div>
    </button>
  )
}

export default function Sidebar({
  conversations, activeId, onSelect, me, onSettings, onNewGroup, onSearchUser,
  menuOpen, onCloseMenu,
}) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState([])
  const [allUsers, setAllUsers] = useState([])
  const debounce = useRef(null)

  useEffect(() => {
    api('/api/users').then(setAllUsers).catch(() => {})
  }, [])

  useEffect(() => {
    clearTimeout(debounce.current)
    if (!q.trim()) { setResults([]); return }
    debounce.current = setTimeout(() => {
      api(`/api/users/search?q=${encodeURIComponent(q.trim())}`)
        .then(rs => setResults(rs.filter(r => !r.is_self)))
        .catch(() => setResults([]))
    }, 300)
    return () => clearTimeout(debounce.current)
  }, [q])

  const filtered = conversations.filter(c =>
    c.type !== 'saved' &&
    (!q.trim() || (c.title || '').toLowerCase().includes(q.trim().toLowerCase()))
  )

  const openDm = async (username) => {
    try {
      const { id } = await api('/api/conversations/dm', { method: 'POST', body: { username } })
      onSearchUser?.(id)
      setQ('')
      setResults([])
    } catch (e) { alert(e.message) }
  }

  return (
    <div className="w-full sm:w-[340px] sm:min-w-[300px] h-full bg-[#17212b] flex flex-col border-r border-[#2b5278]/40 relative">
      {/* header */}
      <div className="flex items-center gap-1 px-3 pt-3 pb-2">
        <button onClick={onSettings}
          className="p-2 rounded-full text-slate-300 hover:bg-[#2b5278]/50 transition"
          title="Menu">
          <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none"/></svg>
        </button>
        <div className="flex-1 relative">
          <svg viewBox="0 0 24 24" className="w-4.5 h-4.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3" strokeLinecap="round"/>
          </svg>
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Search"
            className="w-full bg-[#0e1621] rounded-full pl-10 pr-4 py-2 text-sm outline-none placeholder:text-slate-500 border border-transparent focus:border-[#2b5278]"
          />
        </div>
      </div>

      {/* search results */}
      {q.trim() && (
        <div className="flex-1 overflow-y-auto">
          {results.length > 0 && (
            <>
              <div className="px-4 pt-2 pb-1 text-xs text-slate-500 uppercase tracking-wide">Users</div>
              {results.map(u => (
                <button key={u.id} onClick={() => openDm(u.username)}
                  className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-[#2b5278]/40 text-left transition">
                  <Avatar name={u.display_name || u.username} src={u.avatar_url} size="lg" />
                  <div className="min-w-0">
                    <div className="text-[15px] font-medium truncate">{u.display_name || u.username}</div>
                    <div className="text-[13px] text-slate-400 truncate">@{u.username}</div>
                  </div>
                </button>
              ))}
            </>
          )}
          <div className="px-4 pt-2 pb-1 text-xs text-slate-500 uppercase tracking-wide">Chats</div>
          {filtered.map(c => (
            <ChatItem key={c.id} conv={c} active={c.id === activeId} meId={me?.id}
              unreadTotal={c.unread || 0} onClick={() => onSelect(c.id)} />
          ))}
          {filtered.length === 0 && results.length === 0 && (
            <div className="text-center text-slate-500 text-sm py-8">No results for "{q}"</div>
          )}
        </div>
      )}

      {!q.trim() && (
        <>
          {/* quick actions */}
          <div className="px-2 pb-1 space-y-0.5">
            <button onClick={() => onSelect('saved:' + me?.id)}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left transition ${activeId === 'saved:' + me?.id ? 'bg-[#2b5278]/60' : 'hover:bg-[#2b5278]/30'}`}>
              <div className="w-12 h-12 rounded-full bg-gradient-to-br from-[#4fae4e] to-[#3a8a3e] flex items-center justify-center text-white">
                <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"/></svg>
              </div>
              <div>
                <div className="font-medium text-[15px]">Saved Messages</div>
                <div className="text-xs text-slate-500">Your personal cloud</div>
              </div>
            </button>
            <button onClick={onNewGroup}
              className="w-full flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-[#2b5278]/30 text-left transition">
              <div className="w-12 h-12 rounded-full bg-[#2b5278] flex items-center justify-center text-[#53bdeb]">
                <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 5v14M5 12h14" strokeLinecap="round"/></svg>
              </div>
              <div className="font-medium text-[15px]">New Group</div>
            </button>
          </div>

          <div className="px-4 pt-2 pb-1 text-xs text-slate-500 uppercase tracking-wide">Chats</div>
          <div className="flex-1 overflow-y-auto pb-2">
            {filtered.map(c => (
              <ChatItem key={c.id} conv={c} active={c.id === activeId} meId={me?.id}
                unreadTotal={c.unread || 0} onClick={() => onSelect(c.id)} />
            ))}
            {filtered.length === 0 && (
              <div className="text-center text-slate-500 text-sm py-8">
                No chats yet — search for a user above
              </div>
            )}
          </div>
        </>
      )}

      {/* own profile footer */}
      <button onClick={onSettings}
        className="flex items-center gap-3 px-3 py-3 border-t border-[#2b5278]/40 hover:bg-[#2b5278]/30 transition text-left">
        <Avatar name={me?.display_name || me?.username} src={me?.avatar_url} size="lg" />
        <div className="flex-1 min-w-0">
          <div className="font-medium text-[15px] truncate">{me?.display_name || me?.username}</div>
          <div className="text-xs text-slate-500">{me?.bio || `@${me?.username}`}</div>
        </div>
        <svg viewBox="0 0 24 24" className="w-5 h-5 text-slate-500" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6" strokeLinecap="round"/>
        </svg>
      </button>
    </div>
  )
}
