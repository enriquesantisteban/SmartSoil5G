'use client'

import { type FormEvent, type ReactNode, useMemo, useState } from 'react'
import { Activity, Bot, CloudRain, Droplets, LoaderCircle, Send, Sprout, Thermometer, Trash2, Waves, X } from 'lucide-react'
import type { HydroBallProbe } from '@/lib/smartsoil-data'
import { joinLabelParts, probeCropLabel } from '@/lib/display-labels'

type ChartSeries = { name: string; points: Array<{ label: string; value: number }> }
type ChatChart = { title: string; unit: string; series: ChartSeries[] }
type Message = { role: 'user' | 'assistant'; content: string; provider?: 'gemini' | 'smartsoil' | 'error'; chart?: ChatChart }
type ApiReply = {
  answer?: string
  provider?: 'gemini' | 'smartsoil'
  chart?: ChatChart
  context?: { period: string; soilSource: string; weatherSource: string }
  error?: string
}

const quickQuestions = [
  { label: '¿Debo regar hoy?', icon: Droplets },
  { label: '¿Qué lluvia se espera?', icon: CloudRain },
  { label: '¿Cómo evoluciona la humedad?', icon: Sprout },
  { label: '¿Cómo está la tensión hídrica?', icon: Activity },
  { label: 'Compara la conductividad aparente y del poro', icon: Waves },
  { label: '¿Qué temperatura tiene el suelo?', icon: Thermometer },
]

function inlineMarkdown(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).filter(Boolean).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>
    if (part.startsWith('*') && part.endsWith('*')) return <em key={index}>{part.slice(1, -1)}</em>
    return part
  })
}

function tableCells(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim())
}

function renderMarkdown(content: string): ReactNode[] {
  const lines = content.split(/\r?\n/)
  const blocks: ReactNode[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index].trim()
    if (!line) {
      index += 1
      continue
    }

    if (line.includes('|') && index + 1 < lines.length && /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(lines[index + 1].trim())) {
      const headers = tableCells(line)
      const rows: string[][] = []
      index += 2
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
        rows.push(tableCells(lines[index]))
        index += 1
      }
      blocks.push(<div className="chat-table-wrap" key={`table-${index}`}><table className="chat-table">
        <thead><tr>{headers.map((cell, cellIndex) => <th key={cellIndex}>{inlineMarkdown(cell)}</th>)}</tr></thead>
        <tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{headers.map((_, cellIndex) => <td key={cellIndex}>{inlineMarkdown(row[cellIndex] ?? '')}</td>)}</tr>)}</tbody>
      </table></div>)
      continue
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line)
    if (heading) {
      blocks.push(<strong className="chat-markdown-heading" key={`heading-${index}`}>{inlineMarkdown(heading[2])}</strong>)
      index += 1
      continue
    }

    if (/^\s*[-*]\s+/.test(lines[index])) {
      const items: string[] = []
      while (index < lines.length && /^\s*[-*]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*[-*]\s+/, '').trim())
        index += 1
      }
      blocks.push(<ul key={`list-${index}`}>{items.map((item, itemIndex) => <li key={itemIndex}>{inlineMarkdown(item)}</li>)}</ul>)
      continue
    }

    if (/^\s*\d+[.)]\s+/.test(lines[index])) {
      const items: string[] = []
      while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*\d+[.)]\s+/, '').trim())
        index += 1
      }
      blocks.push(<ol key={`ordered-${index}`}>{items.map((item, itemIndex) => <li key={itemIndex}>{inlineMarkdown(item)}</li>)}</ol>)
      continue
    }

    const paragraph: string[] = []
    while (index < lines.length && lines[index].trim() && !/^(#{1,3})\s+/.test(lines[index].trim()) && !/^\s*[-*]\s+/.test(lines[index]) && !/^\s*\d+[.)]\s+/.test(lines[index])) {
      paragraph.push(lines[index].trim())
      index += 1
    }
    blocks.push(<p key={`paragraph-${index}`}>{inlineMarkdown(paragraph.join(' '))}</p>)
  }

  return blocks
}

function httpErrorMessage(status: number): string {
  if (status === 400) return 'La solicitud del chat no tiene un formato válido. Revisa la pregunta e inténtalo de nuevo.'
  if (status === 401 || status === 403) return 'Gemini rechazó la autenticación. Revisa la configuración del servidor.'
  if (status === 404) return 'El modelo Gemini configurado no está disponible en el nivel gratuito.'
  if (status === 429) return 'Se alcanzó la cuota gratuita de Gemini. Espera un poco antes de volver a intentarlo.'
  if (status === 503 || status === 504) return 'El asistente no está disponible temporalmente. Inténtalo más tarde.'
  return 'No se pudo completar la consulta. Inténtalo de nuevo.'
}

function ChatMiniChart({ chart }: { chart: ChatChart }) {
  const populated = chart.series.filter((series) => series.points.length > 0)
  const values = populated.flatMap((series) => series.points.map((point) => point.value))
  if (!values.length) return null
  const min = Math.min(...values)
  const max = Math.max(...values)
  const spread = max - min || Math.max(Math.abs(max) * 0.1, 1)
  const padding = spread * 0.12
  const lower = min - padding
  const upper = max + padding
  const colors = ['#76b77d', '#d2a15d', '#7398c6', '#c97d65']
  const chartWidth = 320
  const chartHeight = 108

  return <figure className="chat-chart">
    <figcaption>{chart.title}</figcaption>
    <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} role="img" aria-label={`${chart.title}, gráfico de valores reales`}>
      <line x1="20" x2="312" y1="86" y2="86" className="chat-chart-axis"/>
      {populated.map((series, seriesIndex) => {
        const points = series.points.map((point, pointIndex) => {
          const x = series.points.length === 1 ? chartWidth / 2 : 20 + pointIndex * (292 / (series.points.length - 1))
          const y = 78 - ((point.value - lower) / (upper - lower)) * 64
          return { ...point, x, y }
        })
        return <g key={series.name}>
          <polyline points={points.map((point) => `${point.x},${point.y}`).join(' ')} className="chat-chart-line" style={{ stroke: colors[seriesIndex % colors.length] }}/>
          {points.map((point, pointIndex) => <circle key={`${point.label}-${pointIndex}`} cx={point.x} cy={point.y} r="2.5" style={{ fill: colors[seriesIndex % colors.length] }}><title>{`${point.label}: ${point.value} ${chart.unit}`}</title></circle>)}
        </g>
      })}
      <text x="20" y="103" className="chat-chart-label">{populated[0].points[0]?.label}</text>
      <text x="312" y="103" textAnchor="end" className="chat-chart-label">{populated[0].points.at(-1)?.label}</text>
    </svg>
    <div className="chat-chart-legend">{populated.map((series, index) => <span key={series.name}><i style={{ background: colors[index % colors.length] }}/>{series.name}</span>)}</div>
  </figure>
}

export function AgronomicChat({ probe }: { probe: HydroBallProbe }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [conversations, setConversations] = useState<Record<string, Message[]>>({})
  const [contextLabel, setContextLabel] = useState('')
  const messages = conversations[probe.id] ?? []
  const parcelLabel = useMemo(() => joinLabelParts([probe.farm, probe.plot, probeCropLabel(probe) !== probe.plot ? probeCropLabel(probe) : '']), [probe])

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
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ probeId: probe.id, message: content, history: prior.slice(-6).map(({ role, content: message }) => ({ role, content: message })) }),
      })
      let result: ApiReply | null = null
      try {
        result = await response.json() as ApiReply
      } catch {
        result = null
      }
      if (!response.ok || !result || typeof result.answer !== 'string') {
        throw new Error(result?.error || httpErrorMessage(response.status))
      }
      const answer = result.answer
      const chart = result.chart
      const provider = result.provider ?? 'gemini'
      setConversations((current) => ({ ...current, [probe.id]: [...(current[probe.id] ?? []), { role: 'assistant', content: answer, provider, chart }] }))
      if (result.context) setContextLabel(`${result.context.period} · suelo: ${result.context.soilSource} · meteo: ${result.context.weatherSource}`)
    } catch (error) {
      const message = error instanceof Error && error.name === 'TypeError'
        ? 'No se pudo conectar con el asistente. Comprueba la conexión e inténtalo de nuevo.'
        : error instanceof Error ? error.message : 'Error de conexión. Inténtalo de nuevo.'
      setConversations((current) => ({ ...current, [probe.id]: [...(current[probe.id] ?? []), { role: 'assistant', content: message, provider: 'error' }] }))
    } finally {
      setBusy(false)
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void sendMessage(draft)
  }

  function clearConversation() {
    setConversations((current) => ({ ...current, [probe.id]: [] }))
    setContextLabel('')
  }

  return <>
    {!open && <button className="chat-launcher" onClick={() => setOpen(true)} aria-label="Abrir asistente agronómico" title="Asistente agronómico"><Bot size={22}/><span>Asistente agronómico</span></button>}
    {open && <section className="agronomic-chat" role="dialog" aria-modal="false" aria-label="Asistente agronómico">
      <header className="chat-header"><span className="chat-avatar"><Sprout size={18}/></span><div><strong>Asistente agronómico</strong><small>Contexto activo · {probe.plot}</small></div><button aria-label="Limpiar conversación" title="Limpiar conversación" disabled={busy || !messages.length} onClick={clearConversation}><Trash2 size={15}/></button><button aria-label="Cerrar chat" onClick={() => setOpen(false)}><X size={17}/></button></header>
      <div className="chat-context"><strong>{parcelLabel}</strong><span>{contextLabel || 'Consultará lecturas agregadas y previsión actualizada al responder'}</span></div>
      <div className="chat-messages" aria-live="polite">
        {!messages.length && <div className="chat-welcome"><span className="chat-bot-icon"><Bot size={18}/></span><strong>¿Qué necesitas saber de esta parcela?</strong><p>El asistente analizará mediciones reales, comparativas y previsiones. No se envían identificadores ni coordenadas a Gemini.</p><div className="chat-suggestions">{quickQuestions.map(({ label, icon: Icon }) => <button key={label} onClick={() => void sendMessage(label)}><Icon size={13}/>{label}</button>)}</div></div>}
        {messages.map((message, index) => <article key={`${probe.id}-${index}`} className={`chat-message chat-${message.role}${message.provider === 'error' ? ' chat-error' : ''}`}><span>{message.role === 'assistant' ? <Bot size={13}/> : 'Tú'}</span><div className="chat-markdown">{renderMarkdown(message.content)}</div>{message.chart && <ChatMiniChart chart={message.chart}/ >}{message.role === 'assistant' && message.provider && <small>{message.provider === 'error' ? 'Limitación del servicio' : message.provider === 'smartsoil' ? 'Análisis SmartSoil · riego' : 'Gemini · datos agregados'}</small>}</article>)}
        {busy && <div className="chat-thinking"><LoaderCircle size={15} className="chat-spinner"/>Analizando lecturas y previsión…</div>}
      </div>
      <form className="chat-compose" onSubmit={onSubmit}><label className="sr-only" htmlFor="agronomic-question">Tu pregunta</label><textarea id="agronomic-question" value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendMessage(draft) } }} placeholder="Pregunta sobre riego, humedad, cultivo…" rows={2} maxLength={1200}/><button type="submit" disabled={busy || !draft.trim()} aria-label="Enviar pregunta"><Send size={16}/></button><small>La decisión final debe considerar la inspección de campo.</small></form>
    </section>}
  </>
}
