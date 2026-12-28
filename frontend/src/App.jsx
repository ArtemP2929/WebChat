import React, { useCallback, useEffect, useRef, useState } from 'react'
import AuthScreen from './components/AuthScreen.jsx'
import ChatScreen from './components/ChatScreen.jsx'
import { api, clearSession, connectWS, getToken, getUser } from './api.js'

export default function App() {
  const [user, setUser] = useState(getUser())
  const [ws, setWs] = useState(null)
  const [online, setOnline] = useState(new Set())
  const wsRef = useRef(null)
  const retryRef = useRef(null)

  const logout = useCallback(() => {
    clearSession()
    wsRef.current?.close()
    setWs(null)
    setUser(null)
  }, [])

  useEffect(() => {
    const onExpired = () => logout()
    window.addEventListener('auth:expired', onExpired)
    return () => window.removeEventListener('auth:expired', onExpired)
  }, [logout])

  // open websocket when authenticated
  useEffect(() => {
    if (!user || !getToken()) return
    let closed = false
    let attempt = 0

    const connect = () => {
      if (closed) return
      const socket = connectWS(
        (data) => {
          if (data.type === 'presence') setOnline(new Set(data.online))
        },
        () => { attempt = 0 }
      )
      wsRef.current = socket
      setWs(socket)
      socket.onclose = () => {
        if (closed) return
        attempt += 1
        retryRef.current = setTimeout(connect, Math.min(1000 * attempt, 8000))
      }
    }
    connect()

    return () => {
      closed = true
      clearTimeout(retryRef.current)
      wsRef.current?.close()
      wsRef.current = null
      setWs(null)
    }
  }, [user])

  // validate stored token on load
  useEffect(() => {
    if (!user || !getToken()) return
    api('/api/me')
      .then(setUser)
      .catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!user) return <AuthScreen onAuth={setUser} />
  return <ChatScreen user={user} ws={ws} online={online} onLogout={logout} onUserUpdate={setUser} />
}
