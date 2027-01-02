/**
 * Vesper Island — Live Weather + Umbrella Alert & Sticky Memo Engine
 * Weather logic adapted from:
 * - MoFeng2223/BrimDeck (WeatherSources.OpenMeteo.cs + WeatherSummary.cs, Apache-2.0)
 * - Rover1218/PixelPerch (src/widgets/weather.rs, MIT)
 *
 * Uses zero-key China-friendly IP city auto-detection + Open-Meteo geocoding & forecast,
 * computes proactive rain/umbrella & cooling tips, and manages persistent pinned memos &
 * time reminders that can be edited in the Island OR created by voice via Vesper AI!
 */

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export function describeWmoCode(code) {
  const c = Number(code)
  if (c === 0) return { kind: 'clear', label: '晴', wet: false }
  if (c === 1) return { kind: 'clear', label: '晴间多云', wet: false }
  if (c === 2) return { kind: 'partly', label: '多云', wet: false }
  if (c === 3) return { kind: 'cloudy', label: '阴', wet: false }
  if (c === 45 || c === 48) return { kind: 'fog', label: '雾', wet: false }
  if (c >= 51 && c <= 57) return { kind: 'rain', label: '毛毛雨', wet: true }
  if (c === 61 || c === 63 || c === 66) return { kind: 'rain', label: '小中雨', wet: true }
  if (c === 65 || c === 67) return { kind: 'rain', label: '大雨', wet: true }
  if (c >= 80 && c <= 82) return { kind: 'rain', label: '阵雨', wet: true }
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { kind: 'snow', label: '降雪', wet: true }
  if (c >= 95 && c <= 99) return { kind: 'storm', label: '雷阵雨', wet: true }
  return { kind: 'cloudy', label: '多云', wet: false }
}

function periodZh(hour) {
  if (hour < 6) return '凌晨'
  if (hour < 9) return '早晨'
  if (hour < 12) return '上午'
  if (hour < 14) return '中午'
  if (hour < 17) return '下午'
  if (hour < 20) return '傍晚'
  return '夜间'
}

export function buildWeatherCareTip(current, hourly, daily) {
  const nowInfo = describeWmoCode(current?.weather_code)
  if (nowInfo.wet) {
    return {
      urgent: true,
      kind: nowInfo.kind,
      shortTip: `${nowInfo.label} · 出门带伞`,
      detail: `当前正在${nowInfo.label}，出门请一定记得带伞。`,
    }
  }

  // Scan next 14 hours for rain/snow or >= 55% rain probability
  const times = hourly?.time || []
  const codes = hourly?.weather_code || []
  const probs = hourly?.precipitation_probability || []
  const temps = hourly?.temperature_2m || []
  const nowMs = Date.now()
  let wetSoon = null
  let minNightTemp = Infinity

  for (let i = 0; i < times.length; i += 1) {
    const tMs = Date.parse(times[i])
    if (!Number.isFinite(tMs) || tMs < nowMs - 1800_000 || tMs > nowMs + 16 * 3600_000) continue
    const d = new Date(tMs)
    const hr = d.getHours()
    const info = describeWmoCode(codes[i])
    const prob = Number(probs[i]) || 0
    if (!wetSoon && (info.wet || prob >= 55)) {
      wetSoon = { hour: hr, label: info.wet ? info.label : '降雨', prob, isTomorrow: d.getDate() !== new Date(nowMs).getDate() }
    }
    if (hr >= 20 || hr <= 6) {
      const temp = Number(temps[i])
      if (Number.isFinite(temp)) minNightTemp = Math.min(minNightTemp, temp)
    }
  }

  if (wetSoon) {
    const when = `${wetSoon.isTomorrow ? '明天' : ''}${periodZh(wetSoon.hour)}`
    return {
      urgent: true,
      kind: 'rain',
      shortTip: `${when}有雨 · 记得带伞`,
      detail: `预计${when}（${String(wetSoon.hour).padStart(2, '0')}:00 前后）${wetSoon.label}概率 ${wetSoon.prob || 70}%，出门别忘带伞。`,
    }
  }

  const nowTemp = Math.round(Number(current?.temperature_2m) || 0)
  const high = Math.round(Number(daily?.temperature_2m_max?.[0]) || nowTemp)
  const low = Math.round(Number(daily?.temperature_2m_min?.[0]) || nowTemp)
  if (Number.isFinite(minNightTemp) && nowTemp - minNightTemp >= 7) {
    return {
      urgent: false,
      kind: nowInfo.kind,
      shortTip: `${nowInfo.label} ${nowTemp}°C · 夜间降温`,
      detail: `今日 ${low}° ~ ${high}°，夜间将降至 ${Math.round(minNightTemp)}°，晚归注意添衣。`,
    }
  }

  return {
    urgent: false,
    kind: nowInfo.kind,
    shortTip: `${nowInfo.label} ${nowTemp}°C`,
    detail: `今日 ${nowInfo.label}，${low}° ~ ${high}°，体感 ${Math.round(Number(current?.apparent_temperature) || nowTemp)}°，16 小时内无明显降水。`,
  }
}

export class WeatherAndMemoService {
  constructor({ stateDir = null, getCity = () => '', onChange = () => {}, onReminderDue = () => {}, fetchImpl = fetch } = {}) {
    this.stateDir = stateDir
    this.getCity = getCity
    this.onChange = onChange
    this.onReminderDue = onReminderDue
    this.fetchImpl = fetchImpl
    this.memoPath = stateDir ? resolve(stateDir, 'memos.json') : null

    this.weather = null
    this.memos = this.#loadMemos()
    this.weatherTimer = null
    this.reminderTimer = null
    this.stopped = false
  }

  start() {
    this.stopped = false
    void this.refreshWeather()
    this.weatherTimer = setInterval(() => void this.refreshWeather(), 25 * 60_000)
    this.weatherTimer.unref?.()
    this.reminderTimer = setInterval(() => this.#checkDueReminders(), 20_000)
    this.reminderTimer.unref?.()
  }

  stop() {
    this.stopped = true
    clearInterval(this.weatherTimer)
    clearInterval(this.reminderTimer)
    this.weatherTimer = null
    this.reminderTimer = null
  }

  snapshot() {
    return {
      weather: this.weather,
      memos: this.memos,
    }
  }

  // --- Weather Fetch (China IP auto-detect + Open-Meteo geocoding & forecast) ---
  async refreshWeather(forceCity = '') {
    if (this.stopped) return this.weather
    try {
      let cityName = String(forceCity || this.getCity() || '').trim()
      if (!cityName) {
        cityName = await this.#detectCityName()
      }
      if (!cityName) cityName = '北京'
      const cleanCity = cityName.replace(/[省市区县]$/, '').trim() || cityName
      const geo = await this.#geocode(cleanCity)
      if (!geo) return this.weather

      const url = `https://api.open-meteo.com/v1/forecast?latitude=${geo.lat.toFixed(4)}&longitude=${geo.lon.toFixed(4)}&timezone=auto&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day&hourly=temperature_2m,precipitation_probability,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=2`
      const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(7000) })
      if (!res.ok) return this.weather
      const data = await res.json()
      if (!data?.current) return this.weather

      const nowInfo = describeWmoCode(data.current.weather_code)
      const tip = buildWeatherCareTip(data.current, data.hourly, data.daily)
      this.weather = {
        city: geo.name || cleanCity,
        tempC: Math.round(Number(data.current.temperature_2m) || 0),
        feelsC: Math.round(Number(data.current.apparent_temperature) || 0),
        humidity: Math.round(Number(data.current.relative_humidity_2m) || 0),
        highC: Math.round(Number(data.daily?.temperature_2m_max?.[0]) || 0),
        lowC: Math.round(Number(data.daily?.temperature_2m_min?.[0]) || 0),
        rainProbMax: Math.round(Number(data.daily?.precipitation_probability_max?.[0]) || 0),
        kind: nowInfo.kind,
        condition: nowInfo.label,
        isDay: data.current.is_day !== 0,
        urgent: tip.urgent,
        shortTip: tip.shortTip,
        detail: tip.detail,
        updatedAt: Date.now(),
      }
      this.onChange(this.snapshot())
      return this.weather
    } catch {
      return this.weather
    }
  }

  async #detectCityName() {
    try {
      const res = await this.fetchImpl('https://whois.pconline.com.cn/ipJson.jsp?json=true', { signal: AbortSignal.timeout(4500) })
      if (!res.ok) return ''
      const raw = new TextDecoder('gbk').decode(await res.arrayBuffer()).trim()
      const parsed = JSON.parse(raw)
      return String(parsed?.city || parsed?.pro || '').trim()
    } catch {
      return ''
    }
  }

  async #geocode(city) {
    try {
      const res = await this.fetchImpl(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=zh`, { signal: AbortSignal.timeout(5000) })
      if (!res.ok) return null
      const json = await res.json()
      const hit = json?.results?.[0]
      if (!hit || !Number.isFinite(hit.latitude)) return null
      return { name: hit.name || city, lat: hit.latitude, lon: hit.longitude }
    } catch {
      return null
    }
  }

  // --- Persistent Sticky Memos & Timed Reminders ---
  #loadMemos() {
    try {
      if (this.memoPath && existsSync(this.memoPath)) {
        const parsed = JSON.parse(readFileSync(this.memoPath, 'utf8'))
        if (Array.isArray(parsed)) return parsed.slice(0, 30)
      }
    } catch {}
    return []
  }

  #saveMemos() {
    if (!this.memoPath) return
    try {
      mkdirSync(this.stateDir, { recursive: true })
      writeFileSync(this.memoPath, JSON.stringify(this.memos), 'utf8')
    } catch {}
  }

  addMemo({ text = '', remindAt = '', pinned = true } = {}) {
    const clean = String(text || '').trim().slice(0, 120)
    if (!clean) return null
    const timeMatch = /^([01]?\d|2[0-3])[:：]([0-5]\d)$/.exec(String(remindAt || '').trim())
    const normalizedTime = timeMatch ? `${String(timeMatch[1]).padStart(2, '0')}:${timeMatch[2]}` : ''
    if (pinned) {
      for (const m of this.memos) m.pinned = false
    }
    const item = {
      id: randomUUID(),
      text: clean,
      remindAt: normalizedTime,
      pinned: Boolean(pinned),
      done: false,
      firedDate: '',
      createdAt: Date.now(),
    }
    this.memos.unshift(item)
    if (this.memos.length > 24) this.memos.length = 24
    this.#saveMemos()
    this.onChange(this.snapshot())
    return item
  }

  toggleMemoDone(id) {
    const m = this.memos.find(x => x.id === id)
    if (!m) return null
    m.done = !m.done
    if (m.done) m.pinned = false
    this.#saveMemos()
    this.onChange(this.snapshot())
    return m
  }

  pinMemo(id) {
    const target = this.memos.find(x => x.id === id)
    if (!target) return null
    const nextPin = !target.pinned
    for (const m of this.memos) m.pinned = false
    target.pinned = nextPin
    if (nextPin) target.done = false
    this.#saveMemos()
    this.onChange(this.snapshot())
    return target
  }

  removeMemo(id) {
    const before = this.memos.length
    this.memos = this.memos.filter(x => x.id !== id)
    if (this.memos.length !== before) {
      this.#saveMemos()
      this.onChange(this.snapshot())
    }
  }

  #checkDueReminders() {
    if (this.stopped) return
    const now = new Date()
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    const today = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`
    let dirty = false
    for (const m of this.memos) {
      if (!m.done && m.remindAt === hhmm && m.firedDate !== today) {
        m.firedDate = today
        m.pinned = true
        dirty = true
        this.onReminderDue(m)
      }
    }
    if (dirty) {
      this.#saveMemos()
      this.onChange(this.snapshot())
    }
  }
}
