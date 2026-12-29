import React, { useRef, useState, useEffect } from 'react'
import EmojiStickerPanel from './EmojiStickerPanel'

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif']
const FILE_EXT = ['pdf','doc','docx','xls','xlsx','csv','txt','zip','rar','7z','mp3','wav','odt','ppt','pptx']
const MAX_IMG = 5 * 1024 * 1024
const MAX_FILE = 25 * 1024 * 1024

export default function Composer({ replyTo, onCancelReply, onSendText, onSendImage, onSendFile, onSendSticker, onRecord, onTyping }) {
  const [text, setText] = useState('')
  const [attachOpen, setAttachOpen] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [preview, setPreview] = useState(null) // {file, url}
  const imgRef = useRef(null)
  const fileRef = useRef(null)
  const taRef = useRef(null)
  const typingRef = useRef(0)

  useEffect(() => { taRef.current?.focus() }, [replyTo])

  const send = () => {
    const t = text.trim()
    if (!t) return
    onSendText(t)
    setText('')
    if (taRef.current) taRef.current.style.height = 'auto'
  }

  const onKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() }
  }

  const pickImage = (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    const ext = f.name.split('.').pop().toLowerCase()
    if (!IMAGE_EXT.includes(ext)) { alert('Only PNG, JPG, WEBP, GIF'); return }
    if (f.size > MAX_IMG) { alert('Image must be under 5 MB'); return }
    setPreview({ file: f, url: URL.createObjectURL(f) })
  }

  const pickFile = (e) => {
    const files = [...(e.target.files || [])]
    e.target.value = ''
    for (const f of files) {
      const ext = f.name.split('.').pop().toLowerCase()
      if (!FILE_EXT.includes(ext)) { alert(`File type .${ext} is not allowed`); continue }
      if (f.size > MAX_FILE) { alert(`${f.name} exceeds 25 MB`); continue }
      onSendFile(f)
    }
  }

  const sendPreview = async () => {
    if (!preview) return
    await onSendImage(preview.file)
    URL.revokeObjectURL(preview.url)
    setPreview(null)
  }

  return (
    <div className="relative px-3 sm:px-4 py-2.5 bg-[#17212b] border-t border-[#2b5278]/40">
      {panelOpen && (
        <EmojiStickerPanel
          onEmoji={(e) => { setText(t => t + e); setPanelOpen(false); taRef.current?.focus() }}
          onSticker={(url) => { onSendSticker?.(url); setPanelOpen(false) }}
          onClose={() => setPanelOpen(false)}
        />
      )}

      {replyTo && (
        <div className="flex items-center gap-2 mb-2 px-3 py-2 rounded-xl bg-[#0e1621] border-l-4 border-[#53bdeb]">
          <div className="flex-1 min-w-0">
            <div className="text-xs font-medium text-[#53bdeb]">
              {replyTo.sender_display || replyTo.sender_username || 'You'}
            </div>
            <div className="text-xs text-slate-400 truncate">
              {replyTo.kind === 'image' ? '📷 Photo' : replyTo.kind === 'voice' ? '🎤 Voice' :
               replyTo.kind === 'video' ? '🎬 Video' : replyTo.kind === 'file' ? `📎 ${replyTo.file_name || 'File'}` :
               replyTo.kind === 'sticker' ? 'Sticker' : (replyTo.text || '')}
            </div>
          </div>
          <button onClick={onCancelReply} className="p-1 text-slate-400 hover:text-white">
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" strokeLinecap="round"/></svg>
          </button>
        </div>
      )}

      {preview && (
        <div className="flex items-center gap-3 mb-2 px-3 py-2 rounded-xl bg-[#0e1621]">
          <img src={preview.url} alt="preview" className="w-14 h-14 rounded-lg object-cover" />
          <div className="flex-1 text-sm text-slate-300 truncate">{preview.file.name}</div>
          <button onClick={sendPreview} className="px-4 py-1.5 rounded-lg bg-[#53bdeb] text-[#0e1621] text-sm font-semibold">Send</button>
          <button onClick={() => { URL.revokeObjectURL(preview.url); setPreview(null) }}
            className="p-1.5 text-slate-400 hover:text-white">
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" strokeLinecap="round"/></svg>
          </button>
        </div>
      )}

      <div className="flex items-end gap-1.5">
        <div className="relative">
          <button onClick={() => { setAttachOpen(!attachOpen); setPanelOpen(false) }}
            className={`p-2.5 rounded-full transition ${attachOpen ? 'text-[#53bdeb]' : 'text-slate-400 hover:text-slate-200'}`}
            title="Attach">
            <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M21.4 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.2-9.19a4 4 0 0 1 5.65 5.66l-9.2 9.19a2 2 0 0 1-2.82-2.83l8.49-8.48" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>
          {attachOpen && (
            <div className="absolute bottom-full left-0 mb-2 w-52 bg-[#17212b] border border-[#2b5278]/60 rounded-2xl shadow-2xl py-1.5 msg-in z-30">
              {[
                { label: 'Photo or Video', icon: '🖼️', fn: () => imgRef.current?.click() },
                { label: 'Video message', icon: '🎥', fn: () => onRecord?.('video') },
                { label: 'Voice message', icon: '🎤', fn: () => onRecord?.('voice') },
                { label: 'File', icon: '📎', fn: () => fileRef.current?.click() },
              ].map(it => (
                <button key={it.label} onClick={() => { setAttachOpen(false); it.fn() }}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-slate-200 hover:bg-[#2b5278]/50 text-left transition">
                  <span>{it.icon}</span>{it.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <button onClick={() => { setPanelOpen(!panelOpen); setAttachOpen(false) }}
          className={`p-2.5 rounded-full transition ${panelOpen ? 'text-[#53bdeb]' : 'text-slate-400 hover:text-slate-200'}`}
          title="Emoji & Stickers">
          <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="12" cy="12" r="9" />
            <path d="M8.5 14s1.5 2 3.5 2 3.5-2 3.5-2M9 9.5h.01M15 9.5h.01" strokeLinecap="round"/>
          </svg>
        </button>

        <textarea
          ref={taRef}
          value={text}
          onChange={e => {
            setText(e.target.value)
            const now = Date.now()
            if (now - typingRef.current > 2500) { typingRef.current = now; onTyping?.() }
            const el = e.target
            el.style.height = 'auto'
            el.style.height = Math.min(el.scrollHeight, 140) + 'px'
          }}
          onKeyDown={onKey}
          placeholder="Message"
          rows={1}
          className="flex-1 bg-[#0e1621] rounded-2xl px-4 py-2.5 text-sm outline-none resize-none max-h-[140px] placeholder:text-slate-500 border border-transparent focus:border-[#2b5278]"
        />

        {text.trim() ? (
          <button onClick={send}
            className="p-2.5 rounded-full bg-[#53bdeb] hover:bg-[#6ec3f7] text-[#0e1621] transition shrink-0"
            title="Send">
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor"><path d="M3.4 20.4l17.5-7.5c.8-.35.8-1.55 0-1.9L3.4 3.6c-.66-.29-1.39.2-1.39.91L2 9.1c0 .5.37.93.87.99L17 12 2.87 13.9c-.5.07-.87.5-.87 1l.01 4.6c0 .71.73 1.2 1.39.91z"/></svg>
          </button>
        ) : (
          <button onClick={() => onRecord?.('voice')}
            className="p-2.5 rounded-full text-slate-400 hover:text-slate-200 transition shrink-0"
            title="Record voice">
            <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor"><path d="M12 15a4 4 0 0 0 4-4V6a4 4 0 1 0-8 0v5a4 4 0 0 0 4 4zm6-4a6 6 0 0 1-12 0H4a8 8 0 0 0 7 7.94V22h2v-3.06A8 8 0 0 0 20 11h-2z"/></svg>
          </button>
        )}
      </div>

      <input ref={imgRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={pickImage} />
      <input ref={fileRef} type="file" multiple className="hidden" onChange={pickFile} />
    </div>
  )
}
