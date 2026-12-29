import React from 'react'

export function Avatar({ name, src, size = 'md', online, onClick, title, statusDot }) {
  const initials = (name || '?').replace(/^@/, '').slice(0, 2).toUpperCase()
  const sz = size === 'xl' ? 'w-24 h-24 text-4xl' : size === 'lg' ? 'w-14 h-14 text-xl' : size === 'sm' ? 'w-9 h-9 text-xs' : 'w-12 h-12 text-base'
  const dot = size === 'sm' ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'
  const inner = src ? (
    <img src={src} alt={name} className={`${sz} rounded-full object-cover shrink-0`} />
  ) : (
    <div className={`${sz} rounded-full bg-gradient-to-br from-[#2b5278] to-[#3a6a94] flex items-center justify-center font-semibold text-white shrink-0`}>
      {initials}
    </div>
  )
  return (
    <div className="relative shrink-0">
      {onClick ? (
        <button onClick={onClick} title={title} className="rounded-full hover:opacity-85 transition block">{inner}</button>
      ) : inner}
      {(online || statusDot) && (
        <span className={`absolute bottom-0 right-0 ${dot} rounded-full bg-[#4fae4e] border-2 border-[#17212b]`} />
      )}
    </div>
  )
}

export function Checks({ state }) {
  // state: 'sent' | 'read' | null
  if (!state) return null
  if (state === 'sent') {
    return (
      <svg viewBox="0 0 16 11" className="w-4 h-3 inline-block ml-1 text-slate-400" fill="currentColor">
        <path d="M11.07.65a1 1 0 0 1 1.41 0l1.41 1.42a1 1 0 0 1 0 1.41L9.1 8.77a1 1 0 0 1-1.42 0L4.1 5.2a1 1 0 0 1 1.42-1.41l2.83 2.82L11.07.65zM4.6 6.9l-1.4 1.4a1 1 0 0 0 0 1.42l5.66 5.65a1 1 0 0 0 1.41 0l8.48-8.48a1 1 0 0 0 0-1.41l-1.41-1.42a1 1 0 0 0-1.42 0L9.9 11.3 6 7.4a1 1 0 0 0-1.4-.5z" opacity="0.9" transform="scale(0.9)"/>
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 18 11" className="w-4 h-3 inline-block ml-0.5 text-[#7ec8ff]" fill="currentColor">
      <path d="M11.07.65a1 1 0 0 1 1.41 0l1.41 1.42a1 1 0 0 1 0 1.41L9.1 8.77a1 1 0 0 1-1.42 0L4.1 5.2a1 1 0 0 1 1.42-1.41l2.83 2.82L11.07.65zM4.6 6.9l-1.4 1.4a1 1 0 0 0 0 1.42l5.66 5.65a1 1 0 0 0 1.41 0l8.48-8.48a1 1 0 0 0 0-1.41l-1.41-1.42a1 1 0 0 0-1.42 0L9.9 11.3 6 7.4a1 1 0 0 0-1.4-.5z" opacity="0.95" transform="scale(0.9)"/>
      <path d="M2.2 5.2l-1.4 1.4a1 1 0 0 0 0 1.42l5.66 5.65a1 1 0 0 0 1.41 0l2.12-2.12-1.41-1.42-2.83 2.83L3.6 6.62a1 1 0 0 0-1.4-.42z" transform="scale(0.9) translate(4,0)"/>
    </svg>
  )
}

export function fmtTime(ts) {
  const d = new Date(ts * 1000)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  return sameDay
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

export function fmtDateLabel(ts) {
  const d = new Date(ts * 1000)
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const diff = Math.round((today - day) / 86400000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return d.toLocaleDateString([], { day: 'numeric', month: 'long', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined })
}

export function fmtSize(bytes) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function fileIcon(name = '') {
  const ext = name.split('.').pop().toLowerCase()
  if (ext === 'pdf') return '📕'
  if (['doc', 'docx'].includes(ext)) return '📘'
  if (['xls', 'xlsx', 'csv'].includes(ext)) return '📗'
  if (['zip', 'rar', '7z'].includes(ext)) return '🗜️'
  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return '🖼️'
  if (['mp3', 'wav'].includes(ext)) return '🎵'
  return '📄'
}

export function msgPreview(m) {
  if (!m) return ''
  switch (m.kind) {
    case 'image': return '📷 Photo'
    case 'sticker': return 'Sticker'
    case 'voice': return '🎤 Voice message'
    case 'video': return '🎬 Video'
    case 'file': return `📎 ${m.file_name || 'File'}`
    default: return m.text || ''
  }
}

export function senderLabel(m) {
  return m.sender_display || m.sender_username || '?'
}
