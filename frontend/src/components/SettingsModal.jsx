import React, { useState } from 'react'
import { api, uploadFile, patchUser } from '../api'
import { Avatar, fmtSize } from './ui'

const EMOJI_AVATARS = ['🦊','🐺','🐯','🦁','🐻','🐼','🐨','🐸','🐵','🦄','🐙','🦖','👑','🚀','🔥','⭐']

export default function SettingsModal({ user, onClose, onSaved }) {
  const [displayName, setDisplayName] = useState(user.display_name || '')
  const [username, setUsername] = useState(user.username || '')
  const [bio, setBio] = useState(user.bio || '')
  const [avatar, setAvatar] = useState(user.avatar_url)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const save = async () => {
    setBusy(true); setMsg('')
    try {
      const updated = await api('/api/me', {
        method: 'PATCH',
        body: { display_name: displayName, username, bio },
      })
      patchUser({
        display_name: updated.display_name,
        username: updated.username,
        bio: updated.bio,
        avatar_url: updated.avatar_url || avatar,
      })
      onSaved(updated)
    } catch (e) {
      setMsg(e.message)
    }
    setBusy(false)
  }

  const pickAvatar = async (e) => {
    const f = e.target.files?.[0]
    if (!f) return
    try {
      const r = await uploadFile('/api/me/avatar', f)
      const url = r.user?.avatar_url || r.avatar_url
      setAvatar(url)
      patchUser({ avatar_url: url })
      onSaved({ avatar_url: url })
    } catch (err) { setMsg(err.message) }
  }

  const removeAvatar = async () => {
    try {
      const r = await api('/api/me/avatar', { method: 'DELETE' })
      setAvatar(null)
      patchUser({ avatar_url: null })
      onSaved({ avatar_url: null })
    } catch (e) { setMsg(e.message) }
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-[#17212b] rounded-2xl w-full max-w-md border border-[#2b5278]/50 p-6 msg-in" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-semibold">Edit Profile</h2>
          <button onClick={onClose} className="p-1.5 rounded-full hover:bg-[#2b5278]/50 text-slate-400">
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" strokeLinecap="round"/></svg>
          </button>
        </div>

        <div className="flex items-center gap-4 mb-5">
          <Avatar name={displayName || username} src={avatar} size="xl" />
          <div className="flex flex-col gap-2">
            <label className="cursor-pointer px-3 py-1.5 rounded-lg bg-[#2b5278] hover:bg-[#3a6a94] text-sm text-center transition">
              Upload photo
              <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={pickAvatar} />
            </label>
            {avatar && (
              <button onClick={removeAvatar} className="text-xs text-red-400 hover:text-red-300">Remove photo</button>
            )}
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <label className="text-xs text-slate-400">Name</label>
            <input value={displayName} onChange={e => setDisplayName(e.target.value)} maxLength={64}
              className="mt-1 w-full bg-[#0e1621] border border-[#2b5278]/60 rounded-xl px-4 py-2.5 text-sm outline-none focus:border-[#53bdeb]" />
          </div>
          <div>
            <label className="text-xs text-slate-400">Username</label>
            <input value={username} onChange={e => setUsername(e.target.value.replace(/^@/, '').toLowerCase())} maxLength={32}
              className="mt-1 w-full bg-[#0e1621] border border-[#2b5278]/60 rounded-xl px-4 py-2.5 text-sm outline-none focus:border-[#53bdeb]" />
          </div>
          <div>
            <label className="text-xs text-slate-400">Bio</label>
            <textarea value={bio} onChange={e => setBio(e.target.value)} maxLength={255} rows={2}
              className="mt-1 w-full bg-[#0e1621] border border-[#2b5278]/60 rounded-xl px-4 py-2.5 text-sm outline-none focus:border-[#53bdeb] resize-none" />
          </div>
        </div>

        {msg && <div className="text-red-400 text-sm mt-3">{msg}</div>}
        <button onClick={save} disabled={busy}
          className="w-full mt-5 py-2.5 rounded-xl bg-[#2b5278] hover:bg-[#3a6a94] disabled:opacity-50 text-white font-medium transition">
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  )
}
