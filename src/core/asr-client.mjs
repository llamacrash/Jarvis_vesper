/**
 * Vesper 2.0 Pure Streaming ASR Client (DashScope qwen3-asr-flash-realtime)
 * ONLY transcribes spoken audio into clean Chinese/English text.
 * NEVER speaks back, NEVER hallucinates fake task completions, and ONLY opens
 * while Siri-gated listening is active (zero background room noise burn!).
 */

import WebSocket from 'ws'

export class PureAsrClient {
  constructor({
    url,
    apiKey,
    model = 'qwen3-asr-flash-realtime',
    language = 'zh',
    onReady = () => {},
    onSpeechStart = () => {},
    onSpeechStop = () => {},
    onPartial = () => {},
    onFinal = () => {},
    onError = () => {},
    onClose = () => {},
  } = {}) {
    this.url = String(url || '').replace(/\/+$/, '')
    this.apiKey = String(apiKey || '').trim()
    this.model = String(model || 'qwen3-asr-flash-realtime').trim()
    this.language = language
    this.onReady = onReady
    this.onSpeechStart = onSpeechStart
    this.onSpeechStop = onSpeechStop
    this.onPartial = onPartial
    this.onFinal = onFinal
    this.onError = onError
    this.onClose = onClose
    this.ws = null
    this.ready = false
    this.closed = false
    this.pendingAudio = []
    this.lastPartial = ''
    this.connectPromise = null
  }

  get active() {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN && !this.closed)
  }

  connect() {
    if (this.ready && this.active) return Promise.resolve()
    if (this.connectPromise) return this.connectPromise
    if (!this.url || !this.apiKey) {
      return Promise.reject(new Error('ASR 服务地址或 API Key 未配置'))
    }
    this.closed = false
    this.connectPromise = new Promise((resolve, reject) => {
      const endpoint = new URL(this.url)
      endpoint.searchParams.set('model', this.model)
      const ws = new WebSocket(endpoint.toString(), {
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'OpenAI-Beta': 'realtime=v1',
        },
      })
      this.ws = ws
      let settled = false
      const timeout = setTimeout(() => {
        if (settled) return
        settled = true
        ws.terminate()
        reject(new Error('连接语音识别服务超时'))
      }, 8000)

      ws.on('open', () => {
        ws.send(JSON.stringify({
          type: 'session.update',
          session: {
            modalities: ['text'],
            input_audio_format: 'pcm',
            sample_rate: 16000,
            input_audio_transcription: { language: this.language },
            turn_detection: {
              type: 'server_vad',
              threshold: 0.45,
              silence_duration_ms: 520,
            },
          },
        }))
      })

      ws.on('message', raw => {
        let ev
        try { ev = JSON.parse(raw.toString()) } catch { return }
        if (ev.type === 'session.updated') {
          if (!settled) {
            settled = true
            clearTimeout(timeout)
            this.ready = true
            for (const chunk of this.pendingAudio) this.#sendAudio(chunk)
            this.pendingAudio = []
            this.onReady()
            resolve()
          }
          return
        }
        if (ev.type === 'input_audio_buffer.speech_started') {
          this.lastPartial = ''
          this.onSpeechStart()
          return
        }
        if (ev.type === 'input_audio_buffer.speech_stopped') {
          this.onSpeechStop()
          return
        }
        if (
          ev.type === 'conversation.item.input_audio_transcription.text'
          || ev.type === 'conversation.item.input_audio_transcription.delta'
        ) {
          const text = String(
            ev.stash !== undefined
              ? `${ev.text || ''}${ev.stash || ''}`
              : (ev.text || ev.delta || ''),
          ).trim()
          if (text) {
            this.lastPartial = text
            this.onPartial(text)
          }
          return
        }
        if (ev.type === 'conversation.item.input_audio_transcription.completed') {
          const transcript = String(ev.transcript || this.lastPartial || '').trim()
          this.lastPartial = ''
          if (transcript) this.onFinal(transcript)
          return
        }
        if (ev.type === 'error' || (!ev.type && (ev.code || ev.message))) {
          const message = ev.error?.message || ev.message || ev.code || '语音识别错误'
          if (!settled) {
            settled = true
            clearTimeout(timeout)
            reject(new Error(message))
          } else {
            this.onError(new Error(message))
          }
        }
      })

      ws.on('error', err => {
        if (!settled) {
          settled = true
          clearTimeout(timeout)
          reject(err)
        } else {
          this.onError(err)
        }
      })

      ws.on('close', () => {
        clearTimeout(timeout)
        const wasCurrent = this.ws === ws
        if (wasCurrent) {
          this.ws = null
          this.ready = false
          this.connectPromise = null
          this.pendingAudio = []
          this.onClose()
        }
      })
    }).finally(() => {
      if (!this.ready) this.connectPromise = null
    })
    return this.connectPromise
  }

  #sendAudio(base64Pcm16) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({
        type: 'input_audio_buffer.append',
        audio: base64Pcm16,
      }))
    }
  }

  appendAudio(base64Pcm16) {
    if (this.closed || !base64Pcm16) return
    if (this.ready && this.active) {
      this.#sendAudio(base64Pcm16)
      return
    }
    this.pendingAudio.push(base64Pcm16)
    if (this.pendingAudio.length > 40) this.pendingAudio.shift()
    if (!this.connectPromise) {
      void this.connect().catch(err => this.onError(err))
    }
  }

  close() {
    this.closed = true
    this.ready = false
    this.pendingAudio = []
    this.connectPromise = null
    if (this.ws) {
      try { this.ws.close() } catch {}
      this.ws = null
    }
  }
}
