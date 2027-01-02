/**
 * Vesper 2.0 Local Offline Wake-Word Engine (Sherpa-ONNX KWS)
 * Zero-token, 100% local CPU detection for "Vesper" / "Hey Vesper" / "维斯珀".
 * Keeps microphones completely off the cloud until explicitly woken.
 */

import { createRequire } from 'node:module'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const require = createRequire(import.meta.url)

export const MODEL_DIR_NAME = 'sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20'
export const MODEL_FILES = Object.freeze({
  encoder: 'encoder-epoch-13-avg-2-chunk-8-left-64.int8.onnx',
  decoder: 'decoder-epoch-13-avg-2-chunk-8-left-64.onnx',
  joiner: 'joiner-epoch-13-avg-2-chunk-8-left-64.int8.onnx',
  tokens: 'tokens.txt',
  keywords: 'keywords.txt',
})

const VESPER_KEYWORDS = [
  'V EH1 S P ER0 @Vesper',
  'W EH1 S P ER0 @Vesper_CN',
  'HH EY1 V EH1 S P ER0 @Hey_Vesper',
  'HH EY1 W EH1 S P ER0 @Hey_Vesper_CN',
  'w éi s ī p ò @维斯珀',
  'w ēi s ī p ò @威斯珀',
  'w éi s ī b ō @维斯波',
]

function buildKeywordsText(tokensContent) {
  const tokenSet = new Set(
    String(tokensContent || '')
      .split(/\r?\n/)
      .map(line => line.trim().split(/\s+/)[0])
      .filter(Boolean),
  )
  const valid = VESPER_KEYWORDS.filter(line => {
    const tokens = line.split('@')[0].trim().split(/\s+/).filter(Boolean)
    return tokens.length > 0 && tokens.every(tok => tokenSet.has(tok))
  })
  return `${(valid.length ? valid : ['V EH1 S P ER0 @Vesper']).join('\n')}\n`
}

export function pcm16Base64ToFloat32(base64) {
  const bytes = Buffer.from(base64, 'base64')
  const count = Math.floor(bytes.length / 2)
  const out = new Float32Array(count)
  for (let i = 0; i < count; i += 1) {
    out[i] = bytes.readInt16LE(i * 2) / 32768
  }
  return out
}

export class LocalWakeWordEngine {
  constructor({ modelRoot, onDetected = () => {}, onError = () => {} } = {}) {
    this.modelRoot = modelRoot
    this.onDetected = onDetected
    this.onError = onError
    this.enabled = false
    this.ready = false
    this.spotter = null
    this.stream = null
    this.cooldownUntil = 0
  }

  modelDirectory() {
    return resolve(this.modelRoot, MODEL_DIR_NAME)
  }

  isModelAvailable() {
    const dir = this.modelDirectory()
    return ['encoder', 'decoder', 'joiner', 'tokens'].every(k => existsSync(resolve(dir, MODEL_FILES[k])))
  }

  init() {
    if (this.ready) return true
    if (!this.isModelAvailable()) return false
    try {
      const dir = this.modelDirectory()
      const tokensContent = readFileSync(resolve(dir, MODEL_FILES.tokens), 'utf8')
      const keywordsText = buildKeywordsText(tokensContent)
      try {
        writeFileSync(resolve(dir, MODEL_FILES.keywords), keywordsText, 'utf8')
      } catch {}
      const { createKws } = require('sherpa-onnx')
      this.spotter = createKws({
        featConfig: { samplingRate: 16000, featureDim: 80 },
        modelConfig: {
          transducer: {
            encoder: resolve(dir, MODEL_FILES.encoder),
            decoder: resolve(dir, MODEL_FILES.decoder),
            joiner: resolve(dir, MODEL_FILES.joiner),
          },
          tokens: resolve(dir, MODEL_FILES.tokens),
          numThreads: 1,
          provider: 'cpu',
          debug: 0,
          modelingUnit: 'cjkchar',
        },
        maxActivePaths: 4,
        numTrailingBlanks: 1,
        keywordsScore: 2.2,
        keywordsThreshold: 0.08,
        keywords: '',
        keywordsBuf: keywordsText,
        keywordsBufSize: Buffer.byteLength(keywordsText),
      })
      this.stream = this.spotter.createStream()
      this.ready = true
      return true
    } catch (error) {
      this.onError(error)
      return false
    }
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled)
    if (this.enabled && !this.ready) this.init()
    if (!this.enabled) this.reset()
  }

  acceptPcm16Base64(base64, sampleRate = 16000) {
    if (!this.enabled || !this.ready || !this.spotter || !this.stream) return false
    if (Date.now() < this.cooldownUntil) return false
    const samples = pcm16Base64ToFloat32(base64)
    if (!samples.length) return false
    this.stream.acceptWaveform(sampleRate, samples)
    while (this.spotter.isReady(this.stream)) {
      this.spotter.decode(this.stream)
    }
    const result = this.spotter.getResult(this.stream)
    if (!result?.keyword) return false
    this.spotter.reset(this.stream)
    this.cooldownUntil = Date.now() + 1800
    this.onDetected(result.keyword)
    return true
  }

  reset() {
    if (this.spotter && this.stream) {
      try { this.spotter.reset(this.stream) } catch {}
    }
  }
}
