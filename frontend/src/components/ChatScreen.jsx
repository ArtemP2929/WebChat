import React, { useEffect, useRef, useState } from 'react'
import { api, clearSession, uploadFile } from '../api.js'
import RecorderOverlay from './RecorderOverlay.jsx'
import ProfileModal from './ProfileModal.jsx'

const IMAGE_RE = /\.(png|jpe?g|webp|gif)$/i
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const FILE_EXTS = ['pdf','doc','docx','xls','xlsx','ppt','pptx','txt','md','csv','json','zip','rar','7z','mp3','wav','png','jpg','jpeg','webp','gif']
const FILE_ACCEPT = FILE_EXTS.map(e => '.' + e).join(',')
const MAX_FILE_BYTES = 25 * 1024 * 1024

const SHAPE_CLIPS = {
  circle: 'circle(50%)',
  square: 'inset(4% round 12px)',
  heart: 'url(#heart-clip)',
  triangle: 'polygon(50% 0%, 100% 100%, 0% 100%)',
}

function fmtTime(ts) {
  const d = new Date(ts * 1000)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  return sameDay
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

function fmtSize(bytes) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function fileIcon(name = '') {
  const ext = name.split('.').pop().toLowerCase()
  if (['pdf'].includes(ext)) return '📕'
  if (['doc','docx'].includes(ext)) return '📘'
  if (['xls','xlsx','csv'].includes(ext)) return '📗'
  if (['zip','rar','7z'].includes(ext)) return '🗜️'
  if (['png','jpg','jpeg','webp','gif'].includes(ext)) return '🖼️'
  if (['mp3','wav'].includes(ext)) return '🎵'
  return '📄'
}

function Avatar({ name, src, online, size = 'md', onClick, title }) {
  const initials = (name || '?').replace(/^@/, '').slice(0, 2).toUpperCase()
  const sz = size === 'xl' ? 'w-16 h-16 text-2xl' : size === 'lg' ? 'w-12 h-12 text-lg' : size === 'sm' ? 'w-8 h-8 text-xs' : 'w-10 h-10 text-sm'
  const inner = src ? (
    <img src={src} alt={name} className={`${sz} rounded-full object-cover`} />
  ) : (
    <div className={`${sz} rounded-full bg-[#2b5278] flex items-center justify-center font-semibold text-white`}>
      {initials}
    </div>
  )
  return (
    <div className="relative shrink-0">
      {onClick ? (
        <button onClick={onClick} title={title} className="rounded-full hover:opacity-80 transition">{inner}</button>
      ) : inner}
      {online && (
        <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-green-500 border-2 border-[#17212b]" />
      )}
    </div>
  )
}

// short notification beep via WebAudio (no asset needed)
let audioCtx = null
function beep() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)()
    const osc = audioCtx.createOscillator()
    const gain = audioCtx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(880, audioCtx.currentTime)
    gain.gain.setValueAtTime(0.12, audioCtx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.3)
    osc.connect(gain).connect(audioCtx.destination)
    osc.start()
    osc.stop(audioCtx.currentTime + 0.3)
  } catch {}
}

function notifyIncoming(convTitle, text, convId) {
  beep()
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(convTitle, { body: text || 'New message', icon: '/icon-192.png', tag: convId })
      n.onclick = () => {
        window.focus()
        window.dispatchEvent(new CustomEvent('messenger:open-conv', { detail: convId }))
      }
    } catch {}
  }
}

export default function ChatScreen({ user, ws, online, onLogout, onUserUpdate }) {
  const [conversations, setConversations] = useState([])
  const [activeId, setActiveId] = useState(null)
  const [messages, setMessages] = useState({}) // convId -> [msg]
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  const [searchResults, setSearchResults] = useState(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [stickerOpen, setStickerOpen] = useState(false)
  const [stickers, setStickers] = useState([])
  const [preview, setPreview] = useState(null) // {file, url}
  const [recorderKind, setRecorderKind] = useState(null) // 'voice' | 'video' | null
  const [profileUserId, setProfileUserId] = useState(null)
  const [uploading, setUploading] = useState(false)
  const bottomRef = useRef(null)
  const searchTimer = useRef(null)
  const imageInputRef = useRef(null)
  const fileInputRef = useRef(null)
  const unreadRef = useRef(0)
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const messagesRef = useRef(messages)
  messagesRef.current = messages

  // ---------- data loading ----------
  const refreshConversations = () =>
    api('/api/conversations').then(setConversations).catch(() => {})

  const loadHistory = (convId) =>
    api(`/api/conversations/${convId}/messages?limit=100`)
      .then((msgs) => {
        setMessages((m) => {
          const existing = m[convId] || []
          const seen = new Set(existing.map(x => x.id))
          const merged = [...existing]
          for (const msg of msgs) if (!seen.has(msg.id)) merged.push(msg)
          merged.sort((a, b) => a.id - b.id)
          return { ...m, [convId]: merged.slice(-300) }
        })
      })
      .catch(() => {})

  useEffect(() => {
    api('/api/stickers').then(setStickers).catch(() => setStickers([]))
    refreshConversations().then(() => {
      api('/api/conversations').then((list) => {
        if (list.length && !activeIdRef.current) setActiveId(list[0].id)
      })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!activeId) return
    loadHistory(activeId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [activeId, messages[activeId]?.length])

  // notification permission: request on first user gesture
  useEffect(() => {
    if (!('Notification' in window) || Notification.permission !== 'default') return
    const ask = () => Notification.requestPermission()
    document.addEventListener('click', ask, { once: true })
    return () => document.removeEventListener('click', ask)
  }, [])

  // reset title counter when the tab becomes visible
  useEffect(() => {
    const onVis = () => {
      if (!document.hidden) {
        unreadRef.current = 0
        document.title = 'WebChat'
      }
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  // open conversation requested by a notification click
  useEffect(() => {
    const onOpen = (e) => {
      setActiveId(e.detail)
      setSidebarOpen(false)
      refreshConversations()
    }
    window.addEventListener('messenger:open-conv', onOpen)
    return () => window.removeEventListener('messenger:open-conv', onOpen)
  }, [])

  // ---------- websocket ----------
  useEffect(() => {
    if (!ws) return

    const convTitleOf = (convId) => {
      const c = conversationsRef.current.find((x) => x.id === convId)
      return c ? (c.type === 'general' ? 'General chat' : `@${c.title}`) : 'WebChat'
    }

    const resync = () => {
      // reconnect resync: reload conversation list + open chat history
      refreshConversations()
      const cid = activeIdRef.current
      if (cid) loadHistory(cid)
    }

    const handler = (e) => {
      const data = JSON.parse(e.data)
      if (data.type !== 'message') return
      const msg = data.message
      const convId = data.conv_id
      const previewText = msg.kind === 'image' ? '📷 Photo'
        : msg.kind === 'sticker' ? 'Sticker'
        : msg.kind === 'voice' ? '🎤 Voice message'
        : msg.kind === 'video' ? '🎬 Video'
        : msg.kind === 'file' ? `📎 ${msg.file_name || 'File'}`
        : msg.text

      setMessages((m) => {
        const list = m[convId] || []
        if (list.some((x) => x.id === msg.id)) return m
        return { ...m, [convId]: [...list.slice(-199), msg] }
      })

      const isMine = msg.sender_id === user.id
      if (convId !== activeIdRef.current) refreshConversations()

      // notify + sound + title badge only while the tab is hidden
      if (!isMine && document.hidden) {
        unreadRef.current += 1
        document.title = `(${unreadRef.current}) WebChat`
        notifyIncoming(convTitleOf(convId), previewText, convId)
      }
    }

    const onOpen = () => resync()
    ws.addEventListener('message', handler)
    ws.addEventListener('open', onOpen)

    // application-level ping keeps the socket alive through proxies (Railway)
    const ping = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify({ type: 'ping' })) } catch {}
      }
    }, 25000)

    return () => {
      ws.removeEventListener('message', handler)
      ws.removeEventListener('open', onOpen)
      clearInterval(ping)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws, user.id])

  const conversationsRef = useRef(conversations)
  conversationsRef.current = conversations

  const activeConv = conversations.find((c) => c.id === activeId)
  const activeMessages = messages[activeId] || []

  // ---------- sending ----------
  const wsSend = (payload) => {
    if (activeId && ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ ...payload, conv_id: activeId }))
      return true
    }
    return false
  }

  const sendText = (e) => {
    e.preventDefault()
    const value = text.trim()
    if (!value) return
    if (wsSend({ type: 'send', text: value })) setText('')
  }

  const onPickImage = (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!IMAGE_RE.test(file.name) && !file.type.startsWith('image/')) {
      alert('Only PNG, JPG, WEBP or GIF images are allowed')
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      alert('Image is too large (max 5 MB)')
      return
    }
    if (preview) URL.revokeObjectURL(preview.url)
    setPreview({ file, url: URL.createObjectURL(file) })
  }

  const cancelPreview = () => {
    if (preview) URL.revokeObjectURL(preview.url)
    setPreview(null)
  }

  const sendImage = async () => {
    if (!preview) return
    setUploading(true)
    try {
      const { url } = await uploadFile('/api/upload?kind=image', preview.file)
      if (wsSend({ type: 'send', kind: 'image', media: url })) cancelPreview()
    } catch (err) {
      alert(err.message)
    } finally {
      setUploading(false)
    }
  }

  const sendSticker = (sticker) => {
    wsSend({ type: 'send', kind: 'sticker', media: sticker.url })
    setStickerOpen(false)
  }

  const sendRecorded = async (file, blobUrl, seconds, shape) => {
    const kind = recorderKind
    setRecorderKind(null)
    if (blobUrl) URL.revokeObjectURL(blobUrl)
    if (!kind) return
    setUploading(true)
    try {
      const { url } = await uploadFile(`/api/upload?kind=${kind}`, file)
      wsSend({ type: 'send', kind, media: url, shape: shape || undefined })
    } catch (err) {
      alert(err.message)
    } finally {
      setUploading(false)
    }
  }

  const onPickFiles = async (e) => {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    for (const f of files) {
      const ext = f.name.split('.').pop().toLowerCase()
      if (!FILE_EXTS.includes(ext)) { alert(`"${f.name}": file type not allowed`); continue }
      if (f.size > MAX_FILE_BYTES) { alert(`"${f.name}": too large (max 25 MB)`); continue }
      setUploading(true)
      try {
        const { url } = await uploadFile('/api/upload?kind=file', f)
        wsSend({ type: 'send', kind: 'file', media: url, file_name: f.name, file_size: f.size })
      } catch (err) {
        alert(`${f.name}: ${err.message}`)
      } finally {
        setUploading(false)
      }
    }
  }

  // ---------- user search / dm ----------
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
  const convAvatar = (c) => (c.type === 'dm' ? c.other?.avatar_url : null)
  const convOtherId = (c) => (c.type === 'dm' ? c.other?.id : null)

  const openProfile = (userId) => { if (userId) setProfileUserId(userId) }

  const sidebar = (
    <div className="w-full md:w-80 shrink-0 flex flex-col bg-[#17212b] border-r border-[#2b5278]/30 h-full">
      {/* header */}
      <div className="p-3 border-b border-[#2b5278]/30">
        <div className="flex items-center gap-3 mb-3">
          <Avatar name={user.username} src={user.avatar_url} size="lg" online
                  onClick={() => setProfileUserId(user.id)} title="My profile" />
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
                  <Avatar name={u.username} src={u.avatar_url} size="sm" online={online.has(u.id)} />
                  @{u.username}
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
            <span onClick={(e) => { if (c.type === 'dm') { e.stopPropagation(); openProfile(c.other?.id) } }}>
              <Avatar name={convTitle(c)} src={convAvatar(c)} online={convOnline(c)} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium text-slate-100 truncate">{convTitle(c)}</span>
                {c.last_message && (
                  <span className="text-[10px] text-slate-500 shrink-0">{fmtTime(c.last_message.created_at)}</span>
                )}
              </div>
              <div className="text-xs text-slate-400 truncate">
                {c.last_message
                  ? c.last_message.kind === 'image' ? '📷 Photo'
                    : c.last_message.kind === 'sticker' ? 'Sticker'
                    : c.last_message.kind === 'voice' ? '🎤 Voice message'
                    : c.last_message.kind === 'video' ? '🎬 Video'
                    : c.last_message.kind === 'file' ? `📎 ${c.last_message.file_name || 'File'}`
                    : c.last_message.text
                  : 'No messages yet'}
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

  const renderMedia = (m) => {
    switch (m.kind) {
      case 'image':
        return m.media_url ? (
          <a href={m.media_url} target="_blank" rel="noreferrer">
            <img src={m.media_url} alt="attachment" className="max-w-full max-h-80 rounded-lg mb-1" loading="lazy" />
          </a>
        ) : null
      case 'voice':
        return m.media_url ? (
          <div className="flex items-center gap-2 min-w-[200px]">
            <span className="text-[#53bdeb]">🎤</span>
            <audio src={m.media_url} controls preload="metadata" className="h-9 max-w-[220px]" />
          </div>
        ) : null
      case 'video': {
        const clip = SHAPE_CLIPS[m.shape] || SHAPE_CLIPS.circle
        return m.media_url ? (
          <div className="max-w-[240px]">
            <div className="rounded-xl overflow-hidden bg-black" style={{ clipPath: clip }}>
              <video src={m.media_url} controls playsInline preload="metadata" className="max-w-full max-h-72 w-full object-cover" />
            </div>
            <div className="text-[10px] text-slate-400 mt-1 capitalize">{m.shape || 'circle'}</div>
          </div>
        ) : null
      }
      case 'file': {
        const name = m.file_name || (m.media_url || '').split('/').pop() || 'file'
        const dl = `/api/download?u=${encodeURIComponent(m.media_url || '')}&token=${encodeURIComponent(localStorage.getItem('messenger_token') || '')}`
        return (
          <a href={dl} className="flex items-center gap-3 min-w-[220px] bg-[#0e1621]/60 rounded-xl p-3 hover:bg-[#0e1621] transition">
            <span className="text-2xl">{fileIcon(name)}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium truncate">{name}</span>
              <span className="block text-[11px] text-slate-400">{fmtSize(m.file_size)}</span>
            </span>
            <span className="text-[#53bdeb] text-xs font-medium">Download</span>
          </a>
        )
      }
      default:
        return null
    }
  }

  const renderMessage = (m) => {
    const mine = m.sender_id ? m.sender_id === user.id : m.sender === user.username
    if (m.kind === 'sticker') {
      return (
        <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
          <img src={m.media_url} alt="sticker" className="w-28 h-28 object-contain" />
        </div>
      )
    }
    return (
      <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'} gap-2`}>
        {!mine && activeConv?.type === 'general' && (
          <Avatar name={m.sender} src={m.sender_avatar} size="sm"
                  onClick={() => m.sender_id && openProfile(m.sender_id)} />
        )}
        <div
          className={`max-w-[75%] px-3 py-2 rounded-2xl text-sm whitespace-pre-wrap break-words ${
            m.kind === 'file' ? 'bg-transparent p-0' :
            mine ? 'bg-[#2b5278] text-white rounded-br-md' : 'bg-[#182533] text-slate-100 rounded-bl-md'
          }`}
        >
          {!mine && activeConv?.type === 'general' && (
            <div className="text-[11px] font-semibold text-[#53bdeb] mb-0.5">@{m.sender}</div>
          )}
          {renderMedia(m)}
          {m.text && <div>{m.text}</div>}
          {m.kind !== 'file' && (
            <div className={`text-[10px] mt-0.5 ${mine ? 'text-slate-300' : 'text-slate-500'} text-right`}>
              {fmtTime(m.created_at)}
            </div>
          )}
        </div>
      </div>
    )
  }

  const iconBtn = 'p-2 rounded-full text-slate-400 hover:text-white hover:bg-[#2b5278]/40 transition'

  return (
    <div className="h-full flex">
      {/* SVG defs for clip-path shapes (heart) — must exist for url(#heart-clip) */}
      <svg width="0" height="0" className="absolute">
        <defs>
          <clipPath id="heart-clip" clipPathUnits="objectBoundingBox">
            <path d="M0.5,1 C0.1,0.75 0,0.45 0.18,0.28 C0.34,0.14 0.55,0.18 0.5,0.4 C0.45,0.18 0.66,0.14 0.82,0.28 C1,0.45 0.9,0.75 0.5,1 Z" />
          </clipPath>
        </defs>
      </svg>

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
              {activeConv.type === 'dm' ? (
                <Avatar name={convTitle(activeConv)} src={convAvatar(activeConv)} online={convOnline(activeConv)}
                        onClick={() => openProfile(convOtherId(activeConv))} />
              ) : (
                <Avatar name={convTitle(activeConv)} />
              )}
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
              {activeMessages.map(renderMessage)}
              <div ref={bottomRef} />
            </div>

            {/* image preview bar */}
            {preview && (
              <div className="flex items-center gap-3 px-3 py-2 bg-[#17212b] border-t border-[#2b5278]/30">
                <img src={preview.url} alt="preview" className="w-14 h-14 object-cover rounded-lg" />
                <div className="flex-1 min-w-0 text-sm text-slate-300 truncate">{preview.file.name}</div>
                <button onClick={cancelPreview} className={iconBtn} title="Cancel">
                  <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
                  </svg>
                </button>
                <button
                  onClick={sendImage}
                  disabled={uploading}
                  className="px-3 py-1.5 rounded-lg bg-[#2b5278] hover:bg-[#3a6a94] disabled:opacity-50 text-white text-sm font-medium"
                >
                  {uploading ? '…' : 'Send'}
                </button>
              </div>
            )}

            {/* sticker panel */}
            {stickerOpen && (
              <div className="bg-[#17212b] border-t border-[#2b5278]/30 p-3">
                <div className="grid grid-cols-5 gap-2 max-h-40 overflow-y-auto">
                  {stickers.length === 0 && (
                    <div className="col-span-5 text-sm text-slate-500 py-3 text-center">
                      No stickers yet — add PNG/WEBP files to static/stickers/
                    </div>
                  )}
                  {stickers.map((s) => (
                    <button
                      key={s.name}
                      onClick={() => sendSticker(s)}
                      className="aspect-square rounded-lg hover:bg-[#2b5278]/40 flex items-center justify-center p-1 transition"
                    >
                      <img src={s.url} alt={s.name} className="max-w-full max-h-full object-contain" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={sendText} className="flex items-center gap-1 p-3 bg-[#17212b] border-t border-[#2b5278]/30">
              <input ref={imageInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={onPickImage} />
              <input ref={fileInputRef} type="file" accept={FILE_ACCEPT} multiple className="hidden" onChange={onPickFiles} />
              <button type="button" onClick={() => imageInputRef.current?.click()} title="Send image" className={iconBtn}>
                <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <circle cx="8.5" cy="10" r="1.5" />
                  <path d="M21 15l-5-5L5 20" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <button type="button" onClick={() => fileInputRef.current?.click()} title="Send file" className={iconBtn}>
                <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <button
                type="button"
                onClick={() => setStickerOpen((v) => !v)}
                title="Stickers"
                className={`p-2 rounded-full transition ${stickerOpen ? 'text-[#53bdeb] bg-[#2b5278]/40' : iconBtn}`}
              >
                <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M8.5 14.5s1.2 1.8 3.5 1.8 3.5-1.8 3.5-1.8M9 9.5h.01M15 9.5h.01" strokeLinecap="round" />
                </svg>
              </button>
              <button type="button" onClick={() => setRecorderKind('voice')} title="Voice message" className={iconBtn}>
                <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <rect x="9" y="3" width="6" height="11" rx="3" />
                  <path d="M5 11a7 7 0 0 0 14 0M12 18v3" strokeLinecap="round" />
                </svg>
              </button>
              <button type="button" onClick={() => setRecorderKind('video')} title="Video circle" className={iconBtn}>
                <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <rect x="2" y="6" width="13" height="12" rx="2" />
                  <path d="M15 10l7-4v12l-7-4" strokeLinejoin="round" />
                </svg>
              </button>
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Message…"
                className="flex-1 px-4 py-2.5 rounded-full bg-[#0e1621] border border-[#2b5278]/50 text-white placeholder-slate-500 focus:outline-none focus:border-[#53bdeb]"
              />
              <button
                type="submit"
                disabled={!text.trim() || uploading}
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

      {/* overlays */}
      {recorderKind && (
        <RecorderOverlay
          kind={recorderKind}
          onSend={sendRecorded}
          onCancel={() => setRecorderKind(null)}
        />
      )}
      {profileUserId && (
        <ProfileModal
          userId={profileUserId}
          me={user}
          online={online}
          onClose={() => setProfileUserId(null)}
          onUserUpdate={onUserUpdate}
        />
      )}
    </div>
  )
}
