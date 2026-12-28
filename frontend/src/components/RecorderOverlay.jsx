import React, { useEffect, useRef, useState } from 'react'

const SHAPES = [
  { id: 'circle', label: 'Circle', clip: 'circle(50%)' },
  { id: 'square', label: 'Square', clip: 'inset(4% round 12px)' },
  { id: 'heart', label: 'Heart', clip: 'url(#heart-clip)' },
  { id: 'triangle', label: 'Triangle', clip: 'polygon(50% 0%, 100% 100%, 0% 100%)' },
]

function pickMime(candidates) {
  if (typeof MediaRecorder === 'undefined') return null
  for (const m of candidates) {
    try { if (MediaRecorder.isTypeSupported(m)) return m } catch {}
  }
  return ''
}

function extForMime(mime) {
  if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')) return 'mp4'
  if (mime.includes('ogg')) return 'ogg'
  return 'webm'
}

function fmt(sec) {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export default function RecorderOverlay({ kind, onSend, onCancel }) {
  const [phase, setPhase] = useState('recording') // recording | preview
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState('')
  const [blob, setBlob] = useState(null)
  const [blobUrl, setBlobUrl] = useState(null)
  const [mime, setMime] = useState('')
  const [shape, setShape] = useState('circle')
  const recorderRef = useRef(null)
  const chunksRef = useRef([])
  const streamRef = useRef(null)
  const timerRef = useRef(null)

  const isVideo = kind === 'video'

  useEffect(() => {
    let cancelled = false
    const constraints = isVideo ? { video: { facingMode: 'user' }, audio: true } : { audio: true }
    const mimeCandidates = isVideo
      ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
      : ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/aac']

    ;(async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints)
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return }
        streamRef.current = stream
        const mt = pickMime(mimeCandidates)
        if (mt === null) throw new Error('MediaRecorder is not supported in this browser')
        setMime(mt)
        const rec = new MediaRecorder(stream, mt ? { mimeType: mt } : undefined)
        recorderRef.current = rec
        chunksRef.current = []
        rec.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data) }
        rec.onstop = () => {
          const type = rec.mimeType || mt || (isVideo ? 'video/webm' : 'audio/webm')
          const b = new Blob(chunksRef.current, { type })
          setBlob(b)
          setBlobUrl(URL.createObjectURL(b))
          setPhase('preview')
          stream.getTracks().forEach(t => t.stop())
        }
        rec.start(250)
        timerRef.current = setInterval(() => setSeconds(s => s + 1), 1000)
      } catch (e) {
        setError(e.name === 'NotAllowedError' ? 'Camera/microphone access denied' : `Cannot start recording: ${e.message}`)
      }
    })()

    return () => {
      cancelled = true
      clearInterval(timerRef.current)
      try { recorderRef.current?.state !== 'inactive' && recorderRef.current?.stop() } catch {}
      streamRef.current?.getTracks().forEach(t => t.stop())
      if (blobUrl) URL.revokeObjectURL(blobUrl)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const stopAndPreview = () => {
    clearInterval(timerRef.current)
    try { recorderRef.current?.stop() } catch {}
  }

  const confirm = () => {
    if (!blob) return
    const ext = extForMime(blob.type || mime)
    const filename = `${kind}_${Date.now()}.${ext}`
    const file = new File([blob], filename, { type: blob.type || mime })
    onSend(file, blobUrl, seconds, isVideo ? shape : null)
  }

  const liveShape = SHAPES.find(s => s.id === shape)

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="bg-[#17212b] rounded-2xl p-5 w-full max-w-md border border-[#2b5278]/50">
        {error ? (
          <div className="text-red-400 text-sm py-6 text-center">{error}</div>
        ) : phase === 'recording' ? (
          <>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2 text-red-400 font-medium">
                <span className="w-3 h-3 rounded-full bg-red-500 animate-pulse" />
                Recording {fmt(seconds)}
              </div>
              <div className="text-xs text-slate-400">{isVideo ? 'Video circle' : 'Voice message'}</div>
            </div>
            {isVideo && (
              <div className="aspect-square max-h-72 mx-auto mb-3 rounded-xl overflow-hidden bg-black flex items-center justify-center">
                <video ref={(v) => { if (v && streamRef.current) v.srcObject = streamRef.current }}
                       autoPlay playsInline muted className="max-w-full max-h-full object-cover"
                       style={{ clipPath: liveShape.clip }} />
              </div>
            )}
            {!isVideo && (
              <div className="aspect-square max-h-72 mx-auto mb-3 rounded-xl bg-[#0e1621] flex items-center justify-center">
                <svg viewBox="0 0 24 24" className="w-16 h-16 text-[#53bdeb] animate-pulse" fill="currentColor">
                  <path d="M12 15a4 4 0 0 0 4-4V6a4 4 0 1 0-8 0v5a4 4 0 0 0 4 4zm6-4a6 6 0 0 1-12 0H4a8 8 0 0 0 7 7.94V22h2v-3.06A8 8 0 0 0 20 11h-2z" />
                </svg>
              </div>
            )}
            <div className="flex gap-2">
              <button onClick={onCancel} className="flex-1 py-2.5 rounded-lg bg-[#0e1621] text-slate-300 hover:bg-[#2b5278]/40">
                Cancel
              </button>
              <button onClick={stopAndPreview} className="flex-1 py-2.5 rounded-lg bg-[#2b5278] hover:bg-[#3a6a94] text-white font-medium">
                Stop
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="text-sm font-medium text-white mb-3">Preview · {fmt(seconds)}</div>
            {isVideo ? (
              <>
                <div className="aspect-square max-h-72 mx-auto mb-3 rounded-xl overflow-hidden bg-black flex items-center justify-center">
                  <video src={blobUrl} controls playsInline className="max-w-full max-h-full object-cover"
                         style={{ clipPath: liveShape.clip }} />
                </div>
                <div className="flex justify-center gap-2 mb-4">
                  {SHAPES.map((s) => (
                    <button key={s.id} onClick={() => setShape(s.id)}
                            className={`px-3 py-1.5 rounded-full text-xs font-medium transition ${
                              shape === s.id ? 'bg-[#53bdeb] text-[#0e1621]' : 'bg-[#0e1621] text-slate-300 hover:bg-[#2b5278]/40'
                            }`}>
                      {s.label}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div className="mb-4 rounded-xl bg-[#0e1621] p-3">
                <audio src={blobUrl} controls className="w-full" />
              </div>
            )}
            <div className="flex gap-2">
              <button onClick={onCancel} className="flex-1 py-2.5 rounded-lg bg-[#0e1621] text-slate-300 hover:bg-[#2b5278]/40">
                Discard
              </button>
              <button onClick={confirm} className="flex-1 py-2.5 rounded-lg bg-[#2b5278] hover:bg-[#3a6a94] text-white font-medium">
                Send
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
