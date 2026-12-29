import React, { useState, useEffect, useRef, useCallback } from 'react'
import { api, getUser, getToken, clearSession, connectWS, setSession, patchUser } from './api'
import AuthScreen from './components/AuthScreen'
import Sidebar from './components/Sidebar'
import ChatArea from './components/ChatArea'
import SettingsModal from './components/SettingsModal'
import GroupModal from './components/GroupModal'
import { msgPreview } from './components/ui'

const SOUND_KEY = 'webchat_sound'

function playBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.connect(g); g.connect(ctx.destination)
    o.type = 'sine'
    o.frequency.setValueAtTime(880, ctx.currentTime)
    o.frequency.setValueAtTime(660, ctx.currentTime + 0.08)
    g.gain.setValueAtTime(0.15, ctx.currentTime)
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25)
    o.start(); o.stop(ctx.currentTime + 0.25)
  } catch {}
}

function notify(title, body, convId) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return
  try {
    const n = new Notification(title, { body, icon: '/icon.svg', tag: convId })
    n.onclick = () => { window.focus(); n.close() }
  } catch {}
}

export default function App() {
  const [user, setUser] = useState(getUser())
  const [conversations, setConversations] = useState([])
  const [messages, setMessages] = useState({}) // convId -> [msg]
  const [typing, setTyping] = useState({})     // convId -> {userId: {name, voice, ts}}
  const [reads, setReads] = useState({})      // convId -> {userId: upTo}
  const [onlineIds, setOnlineIds] = useState(new Set())
  const [activeId, setActiveId] = useState(null)
  const [mobileChat, setMobileChat] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showGroup, setShowGroup] = useState(false)
  const [allUsers, setAllUsers] = useState([])
  const wsRef = useRef(null)
  const reconnectTimer = useRef(null)
  const pingTimer = useRef(null)
  const typingTimers = useRef({})
  const convsRef = useRef([])
  convsRef.current = conversations

  const activeConv = conversations.find(c => c.id === activeId) || null

  // ---------- data loading ----------
  const loadConversations = useCallback(async () => {
    try {
      const convs = await api('/api/conversations')
      setConversations(convs)
      setOnlineIds(prev => {
        const next = new Set(prev)
        convs.forEach(c => { if (c.peer_online) next.add(c.other?.id); else if (c.other?.id) next.delete(c.other?.id) })
        return next
      })
    } catch (e) {
      if (e.message === 'Unauthorized') setUser(null)
    }
  }, [])

  const loadMessages = useCallback(async (convId) => {
    try {
      const msgs = await api(`/api/conversations/${convId}/messages?limit=50`)
      setMessages(prev => ({ ...prev, [convId]: msgs }))
    } catch {}
  }, [])

  // ---------- websocket ----------
  const upsertMessage = useCallback((convId, msg) => {
    setMessages(prev => {
      const list = prev[convId] || []
      const idx = list.findIndex(m => m.id === msg.id)
      const next = idx >= 0 ? list.map(m => m.id === msg.id ? msg : m) : [...list, msg]
      return { ...prev, [convId]: next }
    })
  }, [])

  const removeMessage = useCallback((convId, msgId) => {
    setMessages(prev => ({
      ...prev,
      [convId]: (prev[convId] || []).filter(m => m.id !== msgId),
    }))
  }, [])

  const handleWsMessage = useCallback((data) => {
    switch (data.type) {
      case 'presence':
        setOnlineIds(new Set(data.online || []))
        break
      case 'message': {
        const { conv_id, message } = data
        upsertMessage(conv_id, message)
        const mine = message.sender_id === user?.id
        if (!mine) {
          // bump unread locally for speed, then refresh convs
          setConversations(prev => prev.map(c =>
            c.id === conv_id ? { ...c, unread: (c.unread || 0) + 1, last_message: message } : c
          ))
          if (document.hidden) {
            const conv = convsRef.current.find(c => c.id === conv_id)
            if (localStorage.getItem(SOUND_KEY) !== 'off') playBeep()
            notify(conv?.title || 'WebChat', msgPreview(message), conv_id)
          }
        } else {
          setConversations(prev => prev.map(c =>
            c.id === conv_id ? { ...c, last_message: message } : c
          ))
        }
        break
      }
      case 'msg_update':
        if (data.message) upsertMessage(data.conv_id, data.message)
        break
      case 'msg_deleted':
        if (data.for_everyone || data.for_user === user?.id) {
          removeMessage(data.conv_id, data.message_id)
        }
        break
      case 'read':
        setReads(prev => ({
          ...prev,
          [data.conv_id]: { ...(prev[data.conv_id] || {}), [data.user_id]: data.up_to },
        }))
        setConversations(prev => prev.map(c =>
          c.id === data.conv_id ? { ...c, peer_read_id: Math.max(c.peer_read_id || 0, data.up_to) } : c
        ))
        break
      case 'typing': {
        const uid = data.user_id
        if (uid === user?.id) break
        setTyping(prev => ({
          ...prev,
          [data.conv_id]: {
            ...(prev[data.conv_id] || {}),
            [uid]: { name: data.username, voice: !!data.voice, ts: Date.now() },
          },
        }))
        clearTimeout(typingTimers.current[`${data.conv_id}:${uid}`])
        typingTimers.current[`${data.conv_id}:${uid}`] = setTimeout(() => {
          setTyping(prev => {
            const convT = { ...(prev[data.conv_id] || {}) }
            delete convT[uid]
            return { ...prev, [data.conv_id]: convT }
          })
        }, 4000)
        break
      }
    }
  }, [upsertMessage, removeMessage, user?.id])

  const connect = useCallback(() => {
    if (!getToken()) return
    const ws = connectWS(handleWsMessage, () => {
      loadConversations()
      if (activeId) loadMessages(activeId)
    })
    wsRef.current = ws
    pingTimer.current = setInterval(() => {
      try { ws.send(JSON.stringify({ type: 'ping' })) } catch {}
    }, 25000)
    ws.onclose = () => {
      clearInterval(pingTimer.current)
      reconnectTimer.current = setTimeout(connect, 2000)
    }
  }, [handleWsMessage, loadConversations, loadMessages, activeId])

  useEffect(() => {
    if (!user) return
    connect()
    loadConversations()
    api('/api/users').then(setAllUsers).catch(() => {})
    if ('Notification' in window && Notification.permission === 'default') {
      // ask on first user gesture instead — handled in Sidebar click? request now is often blocked; do lazy
    }
    const onVis = () => { if (!document.hidden) loadConversations() }
    document.addEventListener('visibilitychange', onVis)
    const onAuthExpired = () => setUser(null)
    window.addEventListener('auth:expired', onAuthExpired)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('auth:expired', onAuthExpired)
      clearTimeout(reconnectTimer.current)
      clearInterval(pingTimer.current)
      wsRef.current?.close()
    }
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // title unread counter
  useEffect(() => {
    const total = conversations.reduce((s, c) => s + (c.unread || 0), 0)
    document.title = total > 0 ? `(${total > 99 ? '99+' : total}) WebChat` : 'WebChat'
  }, [conversations])

  // ---------- chat actions ----------
  const selectChat = (id) => {
    setActiveId(id)
    setMobileChat(true)
    if (!messages[id]) loadMessages(id)
    else loadMessages(id) // refresh anyway for missed msgs
  }

  const wsSend = (convId, fields) => {
    try { wsRef.current?.send(JSON.stringify({ type: 'send', conv_id: convId, ...fields })) } catch {}
  }

  const handleSendMessage = (convId, fields) => wsSend(convId, fields)

  const handleEdit = async (msg, text) => {
    try {
      const r = await api(`/api/messages/${msg.id}/edit`, { method: 'POST', body: { text } })
      if (r.message) upsertMessage(msg.conversation_id, r.message)
    } catch (e) { alert(e.message) }
  }

  const handleDelete = async (msg, scope) => {
    try {
      await api(`/api/messages/${msg.id}?scope=${scope}`, { method: 'DELETE' })
      if (scope === 'all') removeMessage(msg.conversation_id, msg.id)
      else removeMessage(msg.conversation_id, msg.id) // server echoes msg_deleted anyway
    } catch (e) { alert(e.message) }
  }

  const handleForward = async (msg, targetId) => {
    try {
      await api(`/api/messages/${msg.id}/forward`, { method: 'POST', body: { conv_id: targetId } })
    } catch (e) { alert(e.message) }
  }

  const handleReact = async (msg, emoji) => {
    try {
      const r = await api(`/api/messages/${msg.id}/react`, { method: 'POST', body: { emoji } })
      if (r.message) upsertMessage(msg.conversation_id, r.message)
    } catch (e) { alert(e.message) }
  }

  const handlePin = async (msg, pinned) => {
    try {
      const r = await api(`/api/messages/${msg.id}/pin`, { method: 'POST', body: { pinned } })
      if (r.message) upsertMessage(msg.conversation_id, r.message)
    } catch (e) { alert(e.message) }
  }

  const handleMarkRead = () => {
    if (!activeId || activeId.startsWith('saved:')) return
    try { wsRef.current?.send(JSON.stringify({ type: 'read', conv_id: activeId })) } catch {}
  }

  const handleTyping = (text) => {
    if (!activeId) return
    try { wsRef.current?.send(JSON.stringify({ type: 'typing', conv_id: activeId, voice: false })) } catch {}
  }

  const handleOpenUser = async (userId) => {
    try {
      const u = await api(`/api/users/${userId}`)
      // open DM with them
      const { id } = await api('/api/conversations/dm', { method: 'POST', body: { username: u.username } })
      selectChat(id)
    } catch (e) { alert(e.message) }
  }

  const handleSettingsSaved = (updated) => {
    patchUser(updated)
    setUser(prev => ({ ...(prev || {}), ...updated }))
    loadConversations()
  }

  const handleGroupCreated = (conv) => {
    setShowGroup(false)
    loadConversations().then(() => selectChat(conv.id))
  }

  const typingForActive = activeId ? Object.values(typing[activeId] || {}) : []

  if (!user) {
    return (
      <div className="h-full">
        <AuthScreen onAuth={(u) => { setUser(u); setSession(getToken(), u) }} />
      </div>
    )
  }

  const peerReadId = activeConv
    ? Math.max(activeConv.peer_read_id || 0, activeConv.other ? (reads[activeId]?.[activeConv.other.id] || 0) : 0)
    : 0

  return (
    <div className="h-full flex">
      {/* shared SVG defs for video shapes */}
      <svg width="0" height="0" className="absolute">
        <defs>
          <clipPath id="heart-clip" clipPathUnits="objectBoundingBox">
            <path d="M0.5,1 C0.1,0.8 0,0.45 0.18,0.22 C0.32,0.05 0.5,0.02 0.5,0.18 C0.5,0.02 0.68,0.05 0.82,0.22 C1,0.45 0.9,0.8 0.5,1 Z" />
          </clipPath>
        </defs>
      </svg>

      {/* sidebar — hidden on mobile when chat open */}
      <div className={`${mobileChat ? 'hidden sm:flex' : 'flex'} flex-1 sm:flex-none`}>
        <Sidebar
          conversations={conversations}
          activeId={activeId}
          onSelect={selectChat}
          me={user}
          onSettings={() => {
            if ('Notification' in window && Notification.permission === 'default') {
              Notification.requestPermission().catch(() => {})
            }
            setShowSettings(true)
          }}
          onNewGroup={() => {
            api('/api/users').then(setAllUsers).catch(() => {})
            setShowGroup(true)
          }}
          onSearchUser={(id) => { selectChat(id); loadConversations() }}
        />
      </div>

      {/* chat area */}
      {activeConv ? (
        <div className={`${mobileChat ? 'flex' : 'hidden sm:flex'} flex-1 min-w-0`}>
          <ChatArea
            conv={activeConv}
            me={user}
            messages={messages[activeId] || []}
            typingUsers={typingForActive}
            peerReadId={peerReadId}
            peerOnline={!!activeConv.peer_online || (activeConv.other && onlineIds.has(activeConv.other.id))}
            onBack={() => setMobileChat(false)}
            onSendMessage={(fields) => handleSendMessage(activeId, fields)}
            onEditMessage={handleEdit}
            onDeleteMessage={handleDelete}
            onForwardMessage={handleForward}
            onReactMessage={handleReact}
            onPinMessage={handlePin}
            onMarkRead={handleMarkRead}
            onTyping={handleTyping}
            onOpenUser={handleOpenUser}
          />
        </div>
      ) : (
        <div className="hidden sm:flex flex-1 items-center justify-center chat-bg">
          <div className="text-center text-slate-500">
            <svg viewBox="0 0 24 24" className="w-20 h-20 mx-auto mb-4 text-[#2b5278]" fill="currentColor">
              <path d="M12 2 L22 12 L12 22 L2 12 Z"/>
            </svg>
            <div className="text-lg font-medium text-slate-400">Select a chat to start messaging</div>
            <div className="text-sm mt-1">Your messages are stored in PostgreSQL and files on disk</div>
          </div>
        </div>
      )}

      {showSettings && (
        <SettingsModal
          user={user}
          onClose={() => setShowSettings(false)}
          onSaved={handleSettingsSaved}
        />
      )}
      {showGroup && (
        <GroupModal
          users={allUsers}
          onClose={() => setShowGroup(false)}
          onCreated={handleGroupCreated}
        />
      )}
    </div>
  )
}
