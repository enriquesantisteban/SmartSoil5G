'use client'

import { type FormEvent, useMemo, useState } from 'react'
import { Bot, CloudRain, Droplets, LoaderCircle, Send, Sprout, X } from 'lucide-react'
import type { HydroBallProbe } from '@/lib/smartsoil-data'

type Message = { role: 'user' | 'assistant'; content: string; provider?: 'openai' | 'gemini' | 'local' }
type ApiReply = { answer?: string; provider?: Message['provider']; context?: { parcel: string; period: string; soilSource: string; weatherSource: string }; error?: string }

const quickQuestions = [
  { label: '¿Debo regar hoy?', icon: Droplets },
  { label: '¿Qué lluvia se espera?', icon: CloudRain },
  { label: '¿Cómo evoluciona la humedad?', icon: Sprout },
]

export function AgronomicChat({ probe }: { probe: HydroBallProbe }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [conversations, setConversations] = useState<Record<string, Message[]>>({})
  const [contextLabel, setContextLabel] = useState('')
  const messages = conversations[probe.id] ?? []
  const parcelLabel = useMemo(() => `${probe.farm} · ${probe.plot} · ${probe.crop}`, [probe])

  async function sendMessage(text: string) {
    const content = text.trim()
    if (!content || busy) return
    const prior = conversations[probe.id] ?? []
    const userMessage: Message = { role: 'user', content }
    setConversations((current) => ({ ...current, [probe.id]: [...(current[probe.id] ?? []), userMessage] }))
    setDraft('')
    setBusy(true)
    try {
      const response = await fetch('/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ probeId: probe.id, message: content, history: prior.slice(-8).map(({ role, content: message }) => ({ role, content: message })) }),
      })
      const result = await response.json() as ApiReply
      if (!response.ok || !result.answer) throw new Error(result.error || 'No se pudo obtener una respuesta')
      setConversations((current) => ({ ...current, [probe.id]: [...(current[probe.id] ?? []), { role: 'assistant', content: result.answer!, provider: result.provider }] }))
      if (result.context) setContextLabel(`${result.context.period} · suelo: ${result.context.soilSource} · meteo: ${result.context.weatherSource}`)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error de conexión. Inténtalo de nuevo.'
      setConversations((current) => ({ ...current, [probe.id]: [...(current[probe.id] ?? []), { role: 'assistant', content: `${message}. Puedes volver a intentarlo; el asistente usa un motor local si el proveedor IA no está disponible.`, provider: 'local' }] }))
    } finally {
      setBusy(false)
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void sendMessage(draft)
  }

  return <>
    <button className="chat-launcher" onClick={() => setOpen(true)} aria-label="Abrir asistente agronómico"><Bot size={19}/><span>Asistente agronómico</span></button>
    {open && <section className="agronomic-chat" role="dialog" aria-modal="false" aria-label="Asistente agronómico">
      <header className="chat-header"><span className="chat-avatar"><Sprout size={18}/></span><div><strong>Asistente agronómico</strong><small>Contexto activo · {probe.plot}</small></div><button aria-label="Cerrar chat" onClick={() => setOpen(false)}><X size={17}/></button></header>
      <div className="chat-context"><strong>{parcelLabel}</strong><span>{contextLabel || 'Últimos 7 días · consultará lecturas y previsión actualizadas al responder'}</span></div>
      <div className="chat-messages" aria-live="polite">
        {!messages.length && <div className="chat-welcome"><span className="chat-bot-icon"><Bot size={18}/></span><strong>¿Qué necesitas saber de esta parcela?</strong><p>Responderé usando sus mediciones y la previsión meteorológica disponible.</p><div className="chat-suggestions">{quickQuestions.map(({ label, icon: Icon }) => <button key={label} onClick={() => void sendMessage(label)}><Icon size={13}/>{label}</button>)}</div></div>}
        {messages.map((message, index) => <article key={`${probe.id}-${index}`} className={`chat-message chat-${message.role}`}><span>{message.role === 'assistant' ? <Bot size={13}/> : 'Tú'}</span><p>{message.content}</p>{message.role === 'assistant' && message.provider && <small>{message.provider === 'local' ? 'Respuesta local' : 'Asistente IA'}</small>}</article>)}
        {busy && <div className="chat-thinking"><LoaderCircle size={15} className="chat-spinner"/>Consultando lecturas y meteorología…</div>}
      </div>
      <form className="chat-compose" onSubmit={onSubmit}><label className="sr-only" htmlFor="agronomic-question">Tu pregunta</label><textarea id="agronomic-question" value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendMessage(draft) } }} placeholder="Pregunta sobre riego, humedad, cultivo…" rows={2} maxLength={1200}/><button type="submit" disabled={busy || !draft.trim()} aria-label="Enviar pregunta"><Send size={16}/></button><small>La decisión final debe considerar la inspección de campo.</small></form>
    </section>}
  </>
}
