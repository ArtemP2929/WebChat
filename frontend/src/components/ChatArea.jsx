import React, { useState, useEffect, useRef, useMemo } from 'react'
import { api } from '../api'
import { Avatar, fmtDateLabel } from './ui'
import MessageBubble from './MessageBubble'
import Composer from './Composer'
import ContextMenu from './ContextMenu'
import RightPanel from './RightPanel'
import RecorderOverlay from './RecorderOverlay'
import Lightbox from './Lightbox'

const QUICK_REACTIONS = ['👍', '👎', '❤️', '🔥', '😂', '😮', '😢', '🙏']

export default function ChatArea({
  conv, me, messages, typingUsers, peerReadId, peerOnline,
  onBack, onSendMessage, onEditMessage, onDeleteMessage, onForwardMessage,
  onReactMessage, onPinMessage, onMarkRead, onOpenUser, onTyping,
}) {
  const [menu, setMenu] = useState(null) // {x,y,msg}
  const [panelOpen, setPanelOpen] = useState(false)
  const [recorder, setRecorder] = useState(null) // 'voice' | 'video'
  const [replyTo, setReplyTo] = useState(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQ, setSearchQ] = useState('')
  const [searchResults, setSearchResults] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const [editText, setEditText] = useState('')
  const [forwardMsg, setForwardMsg] = useState(null)
  const [forwardConvs, setForwardConvs] = useState([])
  const [lightbox, setLightbox] = useState(null)
  const listRef = useRef(null)
  const stickToBottom = useRef(true)

  const isGroup = conv.type === 'group'
  const isSaved = conv.type === 'saved'
  const isGeneral = conv.type === 'general'
  const peer = conv.type === 'dm' ? conv.other : null

  const title = conv.title || 'Chat'
  const statusText = isSaved ? 'Your personal cloud'
    : isGroup ? `${(conv.members || []).length} members`
    : isGeneral ? 'General chat'
    : typingUsers.length ? typingUsers.map(t => t.voice ? `${t.name} is recording…` : `${t.name} is typing…`).join(', ')
    : peerOnline ? 'online' : 'last seen recently'

  const avatarSrc = isSaved ? me.avatar_url : isGroup || isGeneral ? null : peer?.avatar_url
  const avatarName = isSaved ? (me.display_name || me.username) : title

  // scroll behavior
  useEffect(() => {
    if (stickToBottom.current && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [messages.length, typingUsers.length])

  const onScroll = () => {
    const el = listRef.current
    if (!el) return
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }

  // mark read when viewing
  useEffect(() => {
    onMarkRead?.()
  }, [conv.id, messages.length])

  // in-chat search
  useEffect(() => {
    if (!searchQ.trim()) { setSearchResults(null); return }
    const t = setTimeout(() => {
      api(`/api/conversations/${conv.id}/messages?q=${encodeURIComponent(searchQ)}&limit=30`)
        .then(setSearchResults).catch(() => setSearchResults([]))
    }, 350)
    return () => clearTimeout(t)
  }, [searchQ, conv.id])

  const displayed = searchResults || messages

  // group messages by date
  const rows = useMemo(() => {
    const out = []
    let lastDay = ''
    let lastSender = null
    displayed.forEach((m, i) => {
      const day = new Date(m.created_at * 1000).toDateString()
      if (day !== lastDay) {
        out.push({ type: 'date', label: fmtDateLabel(m.created_at), key: `d${m.id}` })
        lastDay = day
        lastSender = null
      }
      const showSender = isGroup && m.sender_id !== me.id && m.sender_id !== lastSender
      out.push({ type: 'msg', msg: m, showSender, key: m.id })
      lastSender = m.sender_id
    })
    return out
  }, [displayed, isGroup, me.id])

  const pinned = messages.filter(m => m.pinned)

  const openMenu = (x, y, msg) => setMenu({ x, y, msg })

  const menuItems = menu ? [
    { label: 'Reply', icon: '↩️', onClick: () => setReplyTo(menu.msg) },
    menu.msg.sender_id === me.id && (menu.msg.kind === 'text' || !menu.msg.kind) && !menu.msg.deleted && {
      label: 'Edit', icon: '✏️', onClick: () => { setEditingId(menu.msg.id); setEditText(menu.msg.text || '') }
    },
    menu.msg.text && { label: 'Copy Text', icon: '📋', onClick: () => navigator.clipboard.writeText(menu.msg.text).catch(() => {}) },
    { label: 'Forward', icon: '➦', onClick: () => openForward(menu.msg) },
    { divider: true },
    { label: menu.msg.pinned ? 'Unpin' : 'Pin', icon: '📌', onClick: () => onPinMessage?.(menu.msg, !menu.msg.pinned) },
    { divider: true },
    { label: 'Delete for me', icon: '🗑️', onClick: () => onDeleteMessage?.(menu.msg, 'me') },
    menu.msg.sender_id === me.id && { label: 'Delete for everyone', icon: '🗑️', danger: true, onClick: () => onDeleteMessage?.(menu.msg, 'all') },
  ] : []

  const openForward = async (msg) => {
    setForwardMsg(msg)
    try {
      const convs = await api('/api/conversations')
      setForwardConvs(convs.filter(c => c.id !== conv.id))
    } catch { setForwardConvs([]) }
  }

  const doForward = async (targetId) => {
    if (!forwardMsg) return
    await onForwardMessage?.(forwardMsg, targetId)
    setForwardMsg(null)
  }

  const sendRecorderResult = async (file, blobUrl, seconds, shape) => {
    setRecorder(null)
    const kind = recorder === 'video' ? 'video' : 'voice'
    const fd = new FormData()
    fd.append('file', file)
    fd.append('kind', kind)
    if (shape) fd.append('shape', shape)
    const { uploadFile } = await import('../api')
    try {
      const r = await uploadFile(`/api/upload?kind=${kind}`, fd)
      onSendMessage?.({ kind, media_url: r.url, file_name: file.name, file_size: file.size, shape: shape || undefined, reply_to: replyTo?.id })
      setReplyTo(null)
    } catch (e) { alert(e.message) }
  }

  return (
    <div className="flex-1 h-full flex min-w-0">
      <div className="flex-1 flex flex-col h-full min-w-0">
        {/* header */}
        <div className="flex items-center gap-2 px-3 sm:px-4 py-2.5 bg-[#17212b] border-b border-[#2b5278]/40 shrink-0">
          <button onClick={onBack} className="sm:hidden p-1.5 -ml-1 rounded-full text-slate-300 hover:bg-[#2b5278]/50">
            <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round"/></svg>
          </button>
          <button onClick={() => setPanelOpen(!panelOpen)} className="flex items-center gap-3 flex-1 min-w-0 text-left">
            <Avatar name={avatarName} src={avatarSrc} size="lg" />
            <div className="min-w-0">
              <div className="font-semibold text-[15px] truncate">{title}</div>
              <div className={`text-xs truncate ${typingUsers.length ? 'text-[#53bdeb]' : 'text-slate-400'}`}>
                {statusText}
              </div>
            </div>
          </button>
          <button onClick={() => setSearchOpen(!searchOpen)}
            className={`p-2 rounded-full transition ${searchOpen ? 'text-[#53bdeb]' : 'text-slate-400 hover:text-slate-200'}`} title="Search in chat">
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3" strokeLinecap="round"/></svg>
          </button>
          <button onClick={() => setPanelOpen(!panelOpen)}
            className={`p-2 rounded-full transition ${panelOpen ? 'text-[#53bdeb]' : 'text-slate-400 hover:text-slate-200'}`} title="Profile">
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
          </button>
        </div>

        {/* in-chat search bar */}
        {searchOpen && (
          <div className="flex items-center gap-2 px-4 py-2 bg-[#17212b] border-b border-[#2b5278]/40">
            <input autoFocus value={searchQ} onChange={e => setSearchQ(e.target.value)}
              placeholder="Search in this chat"
              className="flex-1 bg-[#0e1621] rounded-full px-4 py-1.5 text-sm outline-none border border-transparent focus:border-[#2b5278]" />
            <button onClick={() => { setSearchOpen(false); setSearchQ(''); setSearchResults(null) }}
              className="text-xs text-slate-400 hover:text-white">Close</button>
          </div>
        )}

        {/* pinned bar */}
        {pinned.length > 0 && !searchResults && (
          <button onClick={() => {
            const el = listRef.current
            const idx = rows.findIndex(r => r.type === 'msg' && r.msg.id === pinned[pinned.length - 1].id)
            if (el && idx >= 0) {
              const node = el.querySelector(`[data-msg="${pinned[pinned.length - 1].id}"]`)
              node?.scrollIntoView({ block: 'center', behavior: 'smooth' })
            }
          }}
            className="flex items-center gap-2 px-4 py-1.5 bg-[#17212b]/80 border-b border-[#2b5278]/30 text-left hover:bg-[#2b5278]/30 transition shrink-0">
            <span>📌</span>
            <span className="text-xs text-[#53bdeb] font-medium">{pinned.length} pinned</span>
            <span className="text-xs text-slate-400 truncate flex-1">
              {pinned[pinned.length - 1].text || (pinned[pinned.length - 1].kind === 'image' ? 'Photo' : pinned[pinned.length - 1].kind)}
            </span>
          </button>
        )}

        {/* messages */}
        <div ref={listRef} onScroll={onScroll} className="chat-bg flex-1 overflow-y-auto py-3">
          {rows.length === 0 && (
            <div className="h-full flex items-center justify-center text-slate-500 text-sm">
              {searchResults ? 'No messages found' : 'No messages yet — say hello!'}
            </div>
          )}
          {rows.map(r => r.type === 'date' ? (
            <div key={r.key} className="flex justify-center my-3">
              <span className="bg-[#17212b]/90 text-slate-300 text-xs px-3 py-1 rounded-full shadow">{r.label}</span>
            </div>
          ) : (
            <div key={r.key} data-msg={r.msg.id}>
              <MessageBubble
                msg={r.msg}
                isOut={r.msg.sender_id === me.id}
                isGroup={isGroup || isGeneral}
                showSender={r.showSender}
                meId={me.id}
                peerReadId={peerReadId}
                conv={conv}
                onContextMenu={openMenu}
                onReact={(emoji) => onReactMessage?.(r.msg, emoji)}
                onAvatarClick={(src, name) => setLightbox({ src, name })}
                onOpenUser={(m) => onOpenUser?.(m.sender_id)}
                isEditing={editingId === r.msg.id}
                editText={editText}
                setEditText={setEditText}
                onSaveEdit={(t) => { onEditMessage?.(r.msg, t); setEditingId(null) }}
                onCancelEdit={() => setEditingId(null)}
              />
            </div>
          ))}
        </div>

        <Composer
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
          onSendText={(t) => { onSendMessage?.({ kind: 'text', text: t, reply_to: replyTo?.id }); setReplyTo(null) }}
          onSendImage={async (file) => {
            const { uploadFile } = await import('../api')
            const fd = new FormData(); fd.append('file', file)
            const r = await uploadFile('/api/upload?kind=image', fd)
            onSendMessage?.({ kind: 'image', media_url: r.url, file_name: file.name, file_size: file.size, reply_to: replyTo?.id })
            setReplyTo(null)
          }}
          onSendFile={async (file) => {
            const { uploadFile } = await import('../api')
            const fd = new FormData()
            fd.append('file', file)
            const r = await uploadFile('/api/upload?kind=file', fd)
            onSendMessage?.({ kind: 'file', media_url: r.url, file_name: r.file_name || file.name, file_size: file.size, reply_to: replyTo?.id })
            setReplyTo(null)
          }}
          onSendSticker={(url) => onSendMessage?.({ kind: 'sticker', media_url: url, reply_to: replyTo?.id })}
          onRecord={setRecorder}
          onTyping={onTyping}
        />
      </div>

      {panelOpen && (
        <RightPanel
          conv={conv} user={me}
          onClose={() => setPanelOpen(false)}
          onAvatarClick={(src, name) => setLightbox({ src, name })}
          onOpenUser={(m) => onOpenUser?.(m.id)}
        />
      )}

      {menu && (
        <ContextMenu
          x={menu.x} y={menu.y} items={menuItems}
          reactions={QUICK_REACTIONS}
          onReact={(emoji) => onReactMessage?.(menu.msg, emoji)}
          onClose={() => setMenu(null)}
        />
      )}

      {recorder && (
        <RecorderOverlay kind={recorder} onSend={sendRecorderResult} onCancel={() => setRecorder(null)} />
      )}

      {forwardMsg && (
        <div className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4" onClick={() => setForwardMsg(null)}>
          <div className="bg-[#17212b] rounded-2xl w-full max-w-sm border border-[#2b5278]/50 p-4 msg-in" onClick={e => e.stopPropagation()}>
            <div className="font-semibold mb-3">Forward to…</div>
            <div className="max-h-72 overflow-y-auto space-y-1">
              {forwardConvs.map(c => (
                <button key={c.id} onClick={() => doForward(c.id)}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-[#2b5278]/50 text-left transition">
                  <Avatar name={c.title || 'Chat'} size="sm" />
                  <span className="text-sm truncate">{c.title || c.id}</span>
                </button>
              ))}
              {forwardConvs.length === 0 && <div className="text-sm text-slate-500 text-center py-4">No other chats</div>}
            </div>
          </div>
        </div>
      )}

      {lightbox && <Lightbox src={lightbox.src} name={lightbox.name} onClose={() => setLightbox(null)} />}
    </div>
  )
}
