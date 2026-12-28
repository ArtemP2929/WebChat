import React, { useState } from 'react'
import { api, setSession } from '../api.js'

export default function AuthScreen({ onAuth }) {
  const [mode, setMode] = useState('login') // login | register
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const data = await api(`/api/${mode}`, { method: 'POST', body: { username: username.trim(), password } })
      setSession(data.token, data.user)
      onAuth(data.user)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-full flex items-center justify-center p-4 bg-gradient-to-br from-[#0e1621] via-[#17212b] to-[#0e1621]">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-[#2b5278] mb-4">
            <svg viewBox="0 0 24 24" className="w-9 h-9 text-white" fill="currentColor">
              <path d="M12 2 L22 12 L12 22 L2 12 Z" />
            </svg>
          </div>
          <h1 className="text-2xl font-bold text-white">Messenger</h1>
          <p className="text-slate-400 text-sm mt-1">Real-time chat for live conversations</p>
        </div>

        <div className="bg-[#17212b] rounded-2xl shadow-xl p-6 border border-[#2b5278]/40">
          <div className="flex rounded-lg bg-[#0e1621] p-1 mb-5">
            {['login', 'register'].map((m) => (
              <button
                key={m}
                onClick={() => { setMode(m); setError('') }}
                className={`flex-1 py-1.5 text-sm font-medium rounded-md transition ${
                  mode === m ? 'bg-[#2b5278] text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {m === 'login' ? 'Sign in' : 'Sign up'}
              </button>
            ))}
          </div>

          <form onSubmit={submit} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Username</label>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
                minLength={3}
                maxLength={20}
                placeholder="3-20 chars, letters/digits/_"
                className="w-full px-3 py-2.5 rounded-lg bg-[#0e1621] border border-[#2b5278]/50 text-white placeholder-slate-500 focus:outline-none focus:border-[#53bdeb]"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required
                minLength={4}
                placeholder="At least 4 characters"
                className="w-full px-3 py-2.5 rounded-lg bg-[#0e1621] border border-[#2b5278]/50 text-white placeholder-slate-500 focus:outline-none focus:border-[#53bdeb]"
              />
            </div>
            {error && <p className="text-sm text-red-400">{error}</p>}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-lg bg-[#2b5278] hover:bg-[#3a6a94] disabled:opacity-50 text-white font-medium transition"
            >
              {loading ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
