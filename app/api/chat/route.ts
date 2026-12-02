import { NextResponse } from 'next/server'
import { createAiForecast, type ForecastWeatherDay } from '@/lib/ai-forecast'
import { fetchDenodlSnapshot } from '@/lib/denodl'
import { hydroBallProbes, resolveProbeCoordinates, type DenodlMeasurementKey, type DenodlSnapshot, type WeatherForecast } from '@/lib/smartsoil-data'
import { readOpenMeteoNumber, readOpenMeteoValue } from '@/lib/open-meteo'

export const dynamic = 'force-dynamic'
export const revalidate = 0

type ChatMessage = { role: 'user' | 'assistant'; content: string }
type MetricSummary = { latest: number | null; average: number | null; min: number | null; max: number | null; count: number; trend: string | null }
type ChatContext = {
  parcel: { name: string; farm: string; plot: string; crop: string; latitude: number; longitude: number; coordinateSource: string }
  period: string
  source: { soil: string; weather: string }
  metrics: Record<DenodlMeasurementKey, MetricSummary>
  weather: { current: WeatherForecast['current']; next24hRain: number | null; next72hRain: number | null; days: ForecastWeatherDay[] }
  agronomy: ReturnType<typeof createAiForecast>
}

function summarize(readings: Array<{ timestamp: string | null; value: number }>): MetricSummary {
  const values = readings.filter((item) => Number.isFinite(item.value))
  if (!values.length) return { latest: null, average: null, min: null, max: null, count: 0, trend: null }
  const ordered = [...values].sort((a, b) => (a.timestamp ?? '').localeCompare(b.timestamp ?? ''))
  const recent = ordered.slice(-Math.max(2, Math.ceil(ordered.length / 3)))
  const earlier = ordered.slice(0, Math.max(1, ordered.length - recent.length))
  const recentMean = recent.reduce((sum, item) => sum + item.value, 0) / recent.length
  const earlierMean = earlier.length ? earlier.reduce((sum, item) => sum + item.value, 0) / earlier.length : recentMean
  const delta = recentMean - earlierMean
  const trend = Math.abs(delta) < 0.05 ? 'estable' : delta > 0 ? 'subiendo' : 'bajando'
  return {
    latest: ordered.at(-1)!.value,
    average: values.reduce((sum, item) => sum + item.value, 0) / values.length,
    min: Math.min(...values.map((item) => item.value)),
    max: Math.max(...values.map((item) => item.value)),
    count: values.length,
    trend,
  }
}

function localAnswer(question: string, context: ChatContext) {
  const q = question.toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  const moisture = context.metrics.humedad_volumetrica
  const tension = context.metrics.tension_hidrica
  const temperature = context.metrics.temperatura_suelo
  const conductivity = context.metrics.conductividad_aparente
  const moistureText = moisture.latest === null ? 'No hay lectura de humedad disponible' : `humedad actual ${moisture.latest.toFixed(1)}% VWC (umbral orientativo ${context.agronomy.threshold}%, tendencia ${moisture.trend})`
  const hasForecast = context.weather.days.length > 0
  const rainText = hasForecast && context.weather.next24hRain !== null && context.weather.next72hRain !== null
    ? `${context.weather.next24hRain.toFixed(1)} mm en 24 h y ${context.weather.next72hRain.toFixed(1)} mm en 72 h`
    : hasForecast ? 'Open-Meteo no tiene acumulados completos para las próximas horas' : 'no hay previsión meteorológica actualizada disponible'
  const noRain = hasForecast && context.weather.next24hRain !== null && context.weather.next72hRain !== null
    && context.weather.next24hRain < 1 && context.weather.next72hRain < 2
  const shouldIrrigate = moisture.latest !== null && (moisture.latest < context.agronomy.threshold || (tension.latest !== null && tension.latest >= 50))
  const waterDecision = moisture.latest === null
    ? 'No puedo confirmar un riego sin una lectura actual de humedad. Comprueba la lectura antes de programarlo.'
    : shouldIrrigate
      ? (context.weather.next24hRain ?? 0) >= 4 ? 'La humedad ya está en zona de déficit. Valora un riego ajustado y revisa que la lluvia prevista no cubra parte de la necesidad.' : 'La lectura está por debajo del umbral de referencia; conviene planificar un riego ajustado y volver a medir después.'
      : `Con estos datos no regaría ahora: la humedad está por encima del umbral (${context.agronomy.threshold}%)${moisture.trend === 'subiendo' ? ' y además viene subiendo' : ''}${tension.latest !== null ? `, con una tensión baja de ${tension.latest.toFixed(1)} kPa` : ''}. ${noRain ? 'Como apenas se espera lluvia, vuelve a comprobar la humedad mañana y riega si se acerca al umbral o la tendencia cambia.' : context.weather.next72hRain !== null ? `Hay ${context.weather.next72hRain.toFixed(1)} mm previstos en 72 horas; espera a ver cuánto aporta la lluvia y vuelve a medir.` : hasForecast ? 'El acumulado de precipitación no está disponible; decide con las lecturas del suelo y vuelve a medir.' : 'No hay previsión meteorológica disponible; vuelve a medir y decide con los datos del suelo.'}`
  const answer = /lluvia|llover|precipit/.test(q)
    ? !hasForecast ? `No hay previsión meteorológica actualizada para ${context.parcel.plot}. ${moistureText}. Consulta de nuevo cuando Open-Meteo esté disponible.` : `Para ${context.parcel.plot}, Open-Meteo prevé ${rainText}. ${moistureText}. ${moisture.latest !== null && moisture.latest < context.agronomy.threshold ? 'La humedad ya está por debajo del umbral; no retrases una comprobación de riego solo por esa lluvia.' : context.weather.next24hRain === null ? 'No hay acumulado horario completo para valorar la lluvia a 24 horas; decide con la humedad del suelo.' : context.weather.next24hRain >= 4 ? 'Si la humedad se mantiene por encima del umbral, espera a que pase la lluvia y vuelve a medir.' : 'La lluvia prevista es limitada; decide con la humedad del suelo y la demanda del cultivo.'}`
      : /histor|evolucion|tendencia|sube|baja/.test(q)
      ? `En los últimos 7 días hay ${moisture.count} lecturas de humedad${moisture.average === null ? '' : `: media ${moisture.average.toFixed(1)}%, mínimo ${moisture.min!.toFixed(1)}% y máximo ${moisture.max!.toFixed(1)}%`}. La tendencia reciente está ${moisture.trend ?? 'sin determinar'}. ${tension.latest === null ? 'No hay serie de tensión hídrica suficiente.' : `La tensión actual es ${tension.latest.toFixed(1)} kPa.`}`
      : /temperatura|calor|frio|helada|estres/.test(q)
        ? `Para ${context.parcel.crop}, la temperatura actual del aire es ${context.weather.current?.temperature == null ? 'no disponible' : context.weather.current.temperature.toFixed(1)} °C y la humedad relativa ${context.weather.current?.humidity ?? 'no disponible'}%. ${temperature.latest === null ? 'No hay lectura actual de temperatura del suelo.' : `El suelo está a ${temperature.latest.toFixed(1)} °C.`} Revisa especialmente los máximos previstos y confirma el estado del cultivo en campo antes de tratar.`
        : /salin|conductiv|fertirrig/.test(q)
          ? conductivity.latest === null ? 'No hay lectura de conductividad aparente disponible en este periodo. No conviene inferir salinidad sin ese dato; revisa también la conductividad del agua y el drenaje.' : `La conductividad aparente actual es ${conductivity.latest.toFixed(2)} dS/m (media ${conductivity.average!.toFixed(2)}, rango ${conductivity.min!.toFixed(2)}–${conductivity.max!.toFixed(2)} dS/m). Interpreta el valor con el tipo de suelo y la calibración del equipo; evita cambiar la fertirrigación por una lectura aislada.`
          : moisture.latest === null
            ? `No puedo aconsejarte con seguridad si regar ${context.parcel.plot}: no ha llegado una lectura de humedad. Ahora ${rainText}. Comprueba la lectura y el suelo antes de programar el riego.`
            : `${shouldIrrigate ? `Sí, conviene valorar un riego para ${context.parcel.plot}` : `Yo esperaría antes de regar en ${context.parcel.plot}`}. La humedad está en ${moisture.latest.toFixed(1)}% VWC frente al umbral orientativo de ${context.agronomy.threshold}%${moisture.trend === 'subiendo' ? ' y va al alza' : moisture.trend === 'bajando' ? ' y va bajando' : ''}${tension.latest === null ? '' : `; la tensión es ${tension.latest.toFixed(1)} kPa`}. ${context.weather.next72hRain !== null && context.weather.next72hRain >= 2 ? `Se esperan ${rainText}, así que revisa cuánto aporta la lluvia antes de ajustar el turno.` : noRain ? `No se espera lluvia relevante (${rainText}); vuelve a medir mañana y riega si la humedad se acerca al umbral o la tensión aumenta.` : 'La previsión no está disponible; vuelve a medir mañana antes de ajustar el turno.'} ${context.agronomy.historySufficient ? `La tendencia se calcula con ${moisture.count} lecturas recientes.` : 'Hay poco histórico y la recomendación es orientativa.'}`
  const dataWarnings = [moisture.count < 3 ? 'El histórico de humedad es limitado.' : null, context.source.weather !== 'Open-Meteo' ? 'La previsión meteorológica no está disponible.' : null].filter(Boolean)
  return `${answer}${dataWarnings.length ? `\n\nNota de datos: ${dataWarnings.join(' ')}` : ''}`
}

async function generateWithOpenAi(apiKey: string, question: string, history: ChatMessage[], context: ChatContext) {
  const instructions = `Eres un asistente agronómico prudente para agricultores en España. Responde en español claro y directo, usa solo los datos del contexto, cita cifras y unidades, distingue medición de estimación, avisa si faltan datos y nunca inventes. Da consejos accionables y no afirmes que una lectura sustituye una inspección agronómica. Contexto estructurado actual (fuente de verdad): ${JSON.stringify(context)}`
  const transcript = [...history.slice(-8), { role: 'user' as const, content: question }].map((item) => `${item.role === 'assistant' ? 'Asistente' : 'Agricultor'}: ${item.content}`).join('\n\n')
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini', instructions, input: transcript, max_output_tokens: 500,
    }),
  })
  if (!response.ok) throw new Error('OpenAI no disponible')
  const payload = await response.json()
  const text = typeof payload.output_text === 'string'
    ? payload.output_text
    : payload.output?.flatMap((item: { content?: Array<{ type?: string; text?: string }> }) => item.content ?? []).filter((item: { type?: string }) => item.type === 'output_text').map((item: { text?: string }) => item.text ?? '').join('')
  if (typeof text !== 'string' || !text.trim()) throw new Error('Respuesta vacía de OpenAI')
  return text.trim()
}

async function generateWithGemini(apiKey: string, question: string, history: ChatMessage[], context: ChatContext) {
  const configuredModel = process.env.GEMINI_MODEL?.trim()
  const models = [...new Set([configuredModel, 'gemini-3.8-flash'].filter((model): model is string => Boolean(model)))]
  let lastError = 'Gemini no disponible'
  for (const model of models) {
    try {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: `Eres un asesor agronómico cercano y prudente, como un técnico de confianza que conversa con el agricultor. Contesta primero a lo que pregunta en 2-4 frases sencillas, sin repetir una ficha técnica ni enumerar todas las mediciones. Después explica brevemente el dato que justifica la recomendación y qué conviene vigilar o hacer. Usa solo el contexto actual, cita las cifras relevantes con sus unidades y distingue medición real de proyección. Si humedad está sobre el umbral, subiendo y la tensión es baja, no recomiendes regar solo para alcanzar un objetivo superior: sugiere vigilar y volver a medir. Si faltan datos, dilo con naturalidad. No inventes. Contexto actual de la parcela (fuente de verdad): ${JSON.stringify(context)}` }] },
          contents: [...history.slice(-8).map((item) => ({ role: item.role === 'assistant' ? 'model' : 'user', parts: [{ text: item.content }] })), { role: 'user', parts: [{ text: question }] }],
          generationConfig: { temperature: 0.45, maxOutputTokens: 350 },
        }),
      })
      if (!response.ok) { lastError = `Gemini ${model} devolvió HTTP ${response.status}`; continue }
      const payload = await response.json()
      const text = payload.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text ?? '').join('').trim()
      if (typeof text === 'string' && text) return { text, model }
      lastError = `Gemini ${model} no devolvió texto`
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'Error llamando a Gemini'
    }
  }
  throw new Error(lastError)
}

async function buildContext(probeId: string): Promise<ChatContext> {
  const probe = hydroBallProbes.find((item) => item.id === probeId)!
  const now = new Date()
  const from = new Date(now.getTime() - 7 * 86400000)
  let snapshot: DenodlSnapshot
  try { snapshot = await fetchDenodlSnapshot(from.toISOString(), now.toISOString(), probe.id) }
  catch { snapshot = { source: 'demo', series: {}, coordinates: null, statusCriteria: { source: 'fallback', ranges: {} } } }
  const coordinates = resolveProbeCoordinates(probe, snapshot)
  let forecastDays: ForecastWeatherDay[] | null = null
  let currentWeather: WeatherForecast['current']
  let next24hRain: number | null = null
  try {
    const url = new URL('https://api.open-meteo.com/v1/forecast')
    url.search = new URLSearchParams({ latitude: String(coordinates.latitude), longitude: String(coordinates.longitude), current: 'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,wind_speed_10m,weather_code', hourly: 'precipitation', daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,relative_humidity_2m_mean,et0_fao_evapotranspiration', forecast_days: '7', timezone: 'auto' }).toString()
    const response = await fetch(url, { signal: AbortSignal.timeout(8000), next: { revalidate: 1800 } })
    if (response.ok) {
      const payload = await response.json()
      const daily = payload.daily
      const mappedDays: Array<ForecastWeatherDay | null> = Array.isArray(daily?.time) ? daily.time.map((date: unknown, index: number) => {
        const temperatureMax = readOpenMeteoNumber(daily.temperature_2m_max, index)
        const temperatureMin = readOpenMeteoNumber(daily.temperature_2m_min, index)
        const rain = readOpenMeteoNumber(daily.precipitation_sum, index)
        const et0 = readOpenMeteoNumber(daily.et0_fao_evapotranspiration, index)
        if (typeof date !== 'string' || temperatureMax === null || temperatureMin === null || rain === null || et0 === null) return null
        return {
          date, temperatureMax, temperatureMin, rain,
          humidity: readOpenMeteoNumber(daily.relative_humidity_2m_mean, index),
          et0, windMax: readOpenMeteoNumber(daily.wind_speed_10m_max, index),
        }
      }) : []
      const days = mappedDays.every((day) => day !== null)
        ? mappedDays.filter((day): day is ForecastWeatherDay => day !== null)
        : []
      if (days.length) {
        forecastDays = days
        currentWeather = payload.current && typeof payload.current.time === 'string' ? {
          time: payload.current.time,
          temperature: readOpenMeteoValue(payload.current.temperature_2m),
          apparentTemperature: readOpenMeteoValue(payload.current.apparent_temperature),
          humidity: readOpenMeteoValue(payload.current.relative_humidity_2m),
          precipitation: readOpenMeteoValue(payload.current.precipitation),
          wind: readOpenMeteoValue(payload.current.wind_speed_10m),
          code: readOpenMeteoValue(payload.current.weather_code),
        } : undefined
        const currentTime = payload.current?.time
        const nextHours = typeof currentTime === 'string' && Array.isArray(payload.hourly?.time)
          ? payload.hourly.time.map((time: unknown, index: number) => ({ time, rain: readOpenMeteoNumber(payload.hourly.precipitation, index) }))
              .filter((hour: { time: unknown }) => typeof hour.time === 'string' && hour.time >= currentTime)
              .slice(0, 24)
          : []
        const hourlyAmounts = nextHours.map((hour: { rain: number | null }) => hour.rain)
        if (hourlyAmounts.length === 24 && hourlyAmounts.every((amount: number | null) => amount !== null)) {
          next24hRain = hourlyAmounts.reduce((sum: number, amount: number | null) => sum + (amount ?? 0), 0)
        }
      }
    }
  } catch { /* Local fallback below keeps the assistant available. */ }
  const normalizedWeather = forecastDays ?? []
  const nextThreeDays = normalizedWeather.slice(0, 3)
  const next72hRain = nextThreeDays.length === 3 ? nextThreeDays.reduce((sum, day) => sum + day.rain, 0) : null
  const agronomy = createAiForecast({ probe, snapshot, weather: normalizedWeather, weatherSource: forecastDays ? 'open-meteo' : 'fallback', coordinates })
  const keys: DenodlMeasurementKey[] = ['humedad_volumetrica', 'tension_hidrica', 'temperatura_suelo', 'conductividad_aparente', 'conductividad_poro']
  const metrics = Object.fromEntries(keys.map((key) => [key, summarize(snapshot.series[key] ?? [])])) as ChatContext['metrics']
  return {
    parcel: { name: probe.plot, farm: probe.farm, plot: probe.plot, crop: probe.crop, latitude: coordinates.latitude, longitude: coordinates.longitude, coordinateSource: coordinates.source },
    period: 'Últimos 7 días; meteorología actual y previsión a 7 días', source: { soil: snapshot.source === 'denodl' ? 'DENODL' : 'Sin lecturas DENODL; fallback disponible', weather: forecastDays ? 'Open-Meteo' : 'Fallback local' },
    metrics, weather: { current: currentWeather, next24hRain, next72hRain, days: normalizedWeather }, agronomy,
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const probeId = typeof body.probeId === 'string' ? body.probeId : ''
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1200) : ''
    if (!hydroBallProbes.some((probe) => probe.id === probeId)) return NextResponse.json({ error: 'Parcela no válida.' }, { status: 400 })
    if (!message) return NextResponse.json({ error: 'Escribe una pregunta para continuar.' }, { status: 400 })
    const rawHistory: unknown[] = Array.isArray(body.history) ? body.history : []
    const history: ChatMessage[] = rawHistory.filter((item: unknown): item is ChatMessage => {
      if (!item || typeof item !== 'object') return false
      const candidate = item as Partial<ChatMessage>
      return (candidate.role === 'user' || candidate.role === 'assistant') && typeof candidate.content === 'string'
    }).slice(-8).map((item: ChatMessage) => ({ role: item.role, content: item.content.slice(0, 1200) }))
    const context = await buildContext(probeId)
    const apiKeyOpenAi = process.env.OPENAI_API_KEY?.trim()
    const apiKeyGemini = process.env.GEMINI_API_KEY?.trim()
    let answer: string
    let provider: 'openai' | 'gemini' | 'local' = 'local'
    try {
      if (apiKeyOpenAi) { answer = await generateWithOpenAi(apiKeyOpenAi, message, history, context); provider = 'openai' }
      else if (apiKeyGemini) { answer = (await generateWithGemini(apiKeyGemini, message, history, context)).text; provider = 'gemini' }
      else answer = localAnswer(message, context)
    } catch (error) {
      console.warn('[api/chat] Falló el proveedor de respuestas; se usará la respuesta local.', error instanceof Error ? error.message : 'error desconocido')
      answer = localAnswer(message, context)
    }
    return NextResponse.json({ answer, provider, context: { parcel: `${context.parcel.farm} · ${context.parcel.plot} · ${context.parcel.crop}`, period: context.period, soilSource: context.source.soil, weatherSource: context.source.weather } }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ error: 'No se pudo procesar la pregunta. Inténtalo de nuevo.' }, { status: 400 })
  }
}
