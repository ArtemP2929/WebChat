import React, { useEffect, useMemo, useRef, useState } from 'react'
import { api, clearSession } from '../api.js'

function fmtTime(ts) {
  const d = new Date(ts * 1000)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  return sameDay
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

function Avatar({ name, online, size = 'md' }) {
  const initials = (name || '?').slice(0, 2).toUpperCase()
  const sz = size === 'lg' ? 'w-12 h-12 text-lg' : 'w-10 h-10 text-sm'
  return (
    <div className="relative shrink-0">
      <div className={`${sz} rounded-full bg-[#2b5278] flex items-center justify-center font-semibold text-white`}>
        {initials}
      </div>
      {online && (
        <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-green-500 border-2 border-[#17212b]" />
      )}
    </div>
  )
}

export default function ChatScreen({ user, ws, online, onLogout }) {
  const [conversations, setConversations] = useState([])
  const [activeId, setActiveId] = useState(null)
  const [messages, setMessages] = useState({}) // convId -> [msg]
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  const [searchResults, setSearchResults] = useState(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const bottomRef = useRef(null)
  const searchTimer = useRef(null)

  // load conversation list
  const refreshConversations = () =>
    api('/api/conversations').then(setConversations).catch(() => {})

  useEffect(() => {
    refreshConversations().then(() => {
      // open most recent conversation by default
      api('/api/conversations').then((list) => {
        if (list.length && !activeId) setActiveId(list[0].id)
      })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // load history when active conversation changes
  useEffect(() => {
    if (!activeId) return
    api(`/api/conversations/${activeId}/messages?limit=100`)
      .then((msgs) => setMessages((m) => ({ ...m, [activeId]: msgs })))
      .catch(() => {})
  }, [activeId])

  // auto-scroll on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [activeId, messages[activeId]?.length])

  // live messages over websocket
  useEffect(() => {
    if (!ws) return
    const handler = (e) => {
      const data = JSON.parse(e.data)
      if (data.type === 'message') {
        setMessages((m) => {
          const list = m[data.conv_id] || []
          if (list.some((x) => x.id === data.message.id)) return m
          return { ...m, [data.conv_id]: [...list.slice(-199), data.message] }
        })
        if (data.conv_id !== activeId) refreshConversations()
      }
    }
    ws.addEventListener('message', handler)
    return () => ws.removeEventListener('message', handler)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws, activeId])

  const activeConv = conversations.find((c) => c.id === activeId)
  const activeMessages = messages[activeId] || []

  const send = (e) => {
    e.preventDefault()
    const value = text.trim()
    if (!value || !activeId || !ws || ws.readyState !== WebSocket.OPEN) return
    ws.send(JSON.stringify({ type: 'send', conv_id: activeId, text: value }))
    setText('')
  }

  const onSearchChange = (e) => {
    const q = e.target.value
    setSearch(q)
    clearTimeout(searchTimer.current)
    if (!q.trim()) { setSearchResults(null); return }
    searchTimer.current = setTimeout(() => {
      api(`/api/users/search?q=${encodeURIComponent(q.trim())}`)
        .then(setSearchResults)
        .catch(() => setSearchResults([]))
    }, 250)
  }

  const openDM = async (username) => {
    const { id } = await api('/api/conversations/dm', { method: 'POST', body: { username } })
    setSearch('')
    setSearchResults(null)
    await refreshConversations()
    setActiveId(id)
    setSidebarOpen(false)
  }

  const convTitle = (c) => (c.type === 'general' ? 'General chat' : `@${c.title}`)
  const convOnline = (c) => c.type === 'dm' && c.other && online.has(c.other.id)

  const sidebar = (
    <div className={`w-full md:w-80 shrink-0 flex flex-col bg-[#17212b] border-r border-[#2b5278]/30 ${sidebarOpen ? 'flex' : 'hidden md:flex'}`}>
      {/* header */}
      <div className="p-3 border-b border-[#2b5278]/30">
        <div className="flex items-center gap-3 mb-3">
          <Avatar name={user.username} size="lg" online />
          <div className="min-w-0">
            <div className="font-semibold text-white truncate">{user.username}</div>
            <div className="text-xs text-green-400">online</div>
          </div>
          <button
            onClick={onLogout}
            title="Log out"
            className="ml-auto p-2 rounded-lg text-slate-400 hover:text-white hover:bg-[#2b5278]/40 transition"
          >
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
        {/* user search */}
        <div className="relative">
          <input
            value={search}
            onChange={onSearchChange}
            placeholder="Find user by login…"
            className="w-full px-3 py-2 rounded-lg bg-[#0e1621] border border-[#2b5278]/50 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#53bdeb]"
          />
          {searchResults && (
            <div className="absolute z-20 left-0 right-0 mt-1 bg-[#0e1621] border border-[#2b5278]/50 rounded-lg shadow-xl overflow-hidden">
              {searchResults.length === 0 && (
                <div className="px-3 py-2 text-sm text-slate-500">No users found</div>
              )}
              {searchResults.map((u) => (
                <button
                  key={u.id}
                  onClick={() => openDM(u.username)}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-200 hover:bg-[#2b5278]/40 text-left"
                >
                  <span className="w-7 h-7 rounded-full bg-[#2b5278] flex items-center justify-center text-xs font-semibold">
                    {u.username.slice(0, 2).toUpperCase()}
                  </span>
                  @{u.username}
                  {online.has(u.id) && <span className="ml-auto w-2 h-2 rounded-full bg-green-500" />}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* conversation list */}
      <div className="flex-1 overflow-y-auto">
        {conversations.map((c) => (
          <button
            key={c.id}
            onClick={() => { setActiveId(c.id); setSidebarOpen(false) }}
            className={`w-full flex items-center gap-3 px-3 py-3 text-left transition border-l-2 ${
              c.id === activeId
                ? 'bg-[#2b5278]/30 border-[#53bdeb]'
                : 'border-transparent hover:bg-[#2b5278]/15'
            }`}
          >
            <Avatar name={convTitle(c)} online={convOnline(c)} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium text-slate-100 truncate">{convTitle(c)}</span>
                {c.last_message && (
                  <span className="text-[10px] text-slate-500 shrink-0">{fmtTime(c.last_message.created_at)}</span>
                )}
              </div>
              <div className="text-xs text-slate-400 truncate">
                {c.last_message ? c.last_message.text : 'No messages yet'}
              </div>
            </div>
            {convOnline(c) && <span className="w-2 h-2 rounded-full bg-green-500 shrink-0" />}
          </button>
        ))}
        {conversations.length === 0 && (
          <div className="p-4 text-sm text-slate-500">No conversations</div>
        )}
      </div>
    </div>
  )

  return (
    <div className="h-full flex">
      {/* mobile back button overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/50 z-10 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}
      <div className={`fixed inset-y-0 left-0 z-20 md:static md:z-auto ${sidebarOpen ? 'flex' : 'hidden md:flex'}`}>
        {sidebar}
      </div>

      {/* chat pane */}
      <div className="flex-1 flex flex-col min-w-0 bg-[#0e1621]">
        {!activeConv ? (
          <div className="flex-1 flex items-center justify-center text-slate-500">
            Select a conversation
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3 px-4 py-3 bg-[#17212b] border-b border-[#2b5278]/30">
              <button
                onClick={() => setSidebarOpen(true)}
                className="md:hidden p-1.5 rounded-lg text-slate-300 hover:bg-[#2b5278]/40"
              >
                <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" />
                </svg>
              </button>
              <Avatar name={convTitle(activeConv)} online={convOnline(activeConv)} />
              <div>
                <div className="font-semibold text-white">{convTitle(activeConv)}</div>
                <div className="text-xs text-slate-400">
                  {activeConv.type === 'general'
                    ? 'Everyone is here'
                    : convOnline(activeConv) ? 'online' : 'offline'}
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-2">
              {activeMessages.length === 0 && (
                <div className="h-full flex items-center justify-center text-slate-500 text-sm">
                  No messages yet — say hi!
                </div>
              )}
              {activeMessages.map((m) => {
                const mine = m.sender_id ? m.sender_id === user.id : m.sender === user.username
                return (
                  <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[75%] px-3 py-2 rounded-2xl text-sm whitespace-pre-wrap break-words ${
                        mine
                          ? 'bg-[#2b5278] text-white rounded-br-md'
                          : 'bg-[#182533] text-slate-100 rounded-bl-md'
                      }`}
                    >
                      {!mine && activeConv.type === 'general' && (
                        <div className="text-[11px] font-semibold text-[#53bdeb] mb-0.5">@{m.sender}</div>
                      )}
                      <div>{m.text}</div>
                      <div className={`text-[10px] mt-0.5 ${mine ? 'text-slate-300' : 'text-slate-500'} text-right`}>
                        {fmtTime(m.created_at)}
                      </div>
                    </div>
                  </div>
                )
              })}
              <div ref={bottomRef} />
            </div>

            <form onSubmit={send} className="flex items-center gap-2 p-3 bg-[#17212b] border-t border-[#2b5278]/30">
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Message…"
                className="flex-1 px-4 py-2.5 rounded-full bg-[#0e1621] border border-[#2b5278]/50 text-white placeholder-slate-500 focus:outline-none focus:border-[#53bdeb]"
              />
              <button
                type="submit"
                disabled={!text.trim()}
                className="p-2.5 rounded-full bg-[#2b5278] hover:bg-[#3a6a94] disabled:opacity-40 text-white transition"
              >
                <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor">
                  <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />
                </svg>
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  )
}
