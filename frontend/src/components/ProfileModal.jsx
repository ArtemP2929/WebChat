import React, { useEffect, useState } from 'react'
import { api, uploadFile } from '../api.js'
import Lightbox from './Lightbox.jsx'

function Avatar({ name, src, size = 'xl' }) {
  const sz = size === 'xl' ? 'w-24 h-24 text-4xl' : 'w-16 h-16 text-2xl'
  if (src) return <img src={src} alt={name} className={`${sz} rounded-full object-cover`} />
  return (
    <div className={`${sz} rounded-full bg-[#2b5278] flex items-center justify-center font-bold text-white`}>
      {(name || '?').replace(/^@/, '').slice(0, 2).toUpperCase()}
    </div>
  )
}

export default function ProfileModal({ userId, me, online, onClose, onUserUpdate, onAvatarClick }) {
  const [profile, setProfile] = useState(null)
  const [lightbox, setLightbox] = useState(false)
  const [busy, setBusy] = useState(false)
  const fileRef = React.useRef(null)

  useEffect(() => {
    if (userId === me.id) {
      setProfile(me)
    } else {
      api(`/api/users/${userId}`).then(setProfile).catch(() => setProfile({ id: userId, username: '?', avatar_url: null }))
    }
  }, [userId, me]) // eslint-disable-line react-hooks/exhaustive-deps

  const changeAvatar = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    try {
      const { user } = await uploadFile('/api/me/avatar', file)
      setProfile(user)
      onUserUpdate?.(user)
    } catch (err) {
      alert(err.message)
    } finally {
      setBusy(false)
    }
  }

  const p = profile || { username: '…', avatar_url: null }
  const isSelf = p.id === me.id || userId === me.id
  const isOnline = online.has(p.id)

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-[#17212b] rounded-2xl p-6 w-full max-w-xs text-center border border-[#2b5278]/50" onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose} className="absolute top-3 right-3 p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-white/10">
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
          </svg>
        </button>
        <button
          onClick={() => setLightbox(true)}
          className="mx-auto block rounded-full hover:opacity-90 transition relative"
          title="View full size"
        >
          <Avatar name={p.username} src={p.avatar_url} />
          {busy && <span className="absolute inset-0 rounded-full bg-black/50 flex items-center justify-center text-white text-sm">…</span>}
        </button>
        <div className="mt-3 font-semibold text-white text-lg">@{p.username}</div>
        <div className={`text-sm mt-1 ${isOnline ? 'text-green-400' : 'text-slate-500'}`}>
          {isOnline ? 'online' : 'offline'}
        </div>
        {isSelf && (
          <>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={changeAvatar} />
            <button
              onClick={() => fileRef.current?.click()}
              className="mt-4 w-full py-2 rounded-lg bg-[#2b5278] hover:bg-[#3a6a94] text-white text-sm font-medium"
            >
              Change avatar
            </button>
          </>
        )}
      </div>
      {lightbox && (
        <Lightbox src={p.avatar_url} name={p.username} onClose={() => setLightbox(false)} />
      )}
    </div>
  )
}
