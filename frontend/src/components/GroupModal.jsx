import React, { useState } from 'react'
import { api } from '../api'
import { Avatar } from './ui'

export default function GroupModal({ users, onClose, onCreated }) {
  const [name, setName] = useState('')
  const [selected, setSelected] = useState(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const toggle = (id) => {
    setSelected(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  const create = async () => {
    if (!name.trim() || selected.size === 0) { setError('Enter a group name and pick at least one member'); return }
    setBusy(true)
    try {
      const conv = await api('/api/conversations/group', {
        method: 'POST',
        body: { title: name.trim(), member_ids: [...selected] },
      })
      onCreated(conv)
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-[#17212b] rounded-2xl w-full max-w-md border border-[#2b5278]/50 p-5 msg-in" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">New Group</h2>
          <button onClick={onClose} className="p-1.5 rounded-full hover:bg-[#2b5278]/50 text-slate-400">
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" strokeLinecap="round"/></svg>
          </button>
        </div>
        <input
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="Group name"
          className="w-full bg-[#0e1621] border border-[#2b5278]/60 rounded-xl px-4 py-2.5 text-sm outline-none focus:border-[#53bdeb] mb-3"
          autoFocus
        />
        <div className="text-xs text-slate-400 mb-2">Select members ({selected.size})</div>
        <div className="max-h-56 overflow-y-auto -mx-1 px-1 space-y-1">
          {users.filter(u => !u.is_self).map(u => (
            <button key={u.id} onClick={() => toggle(u.id)}
              className={`w-full flex items-center gap-3 px-2 py-2 rounded-xl transition text-left ${
                selected.has(u.id) ? 'bg-[#2b5278]/50' : 'hover:bg-[#2b5278]/30'
              }`}>
              <div className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition ${
                selected.has(u.id) ? 'bg-[#53bdeb] border-[#53bdeb]' : 'border-[#2b5278]'
              }`}>
                {selected.has(u.id) && (
                  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-[#0e1621]" fill="none" stroke="currentColor" strokeWidth="3"><path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round"/></svg>
                )}
              </div>
              <Avatar name={u.username} src={u.avatar_url} size="sm" />
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">{u.display_name || u.username}</div>
                <div className="text-xs text-slate-500 truncate">@{u.username}</div>
              </div>
            </button>
          ))}
          {users.filter(u => !u.is_self).length === 0 && (
            <div className="text-sm text-slate-500 text-center py-4">No other users yet</div>
          )}
        </div>
        {error && <div className="text-red-400 text-sm mt-3">{error}</div>}
        <button onClick={create} disabled={busy}
          className="w-full mt-4 py-2.5 rounded-xl bg-[#2b5278] hover:bg-[#3a6a94] disabled:opacity-50 text-white font-medium transition">
          {busy ? 'Creating…' : 'Create Group'}
        </button>
      </div>
    </div>
  )
}
