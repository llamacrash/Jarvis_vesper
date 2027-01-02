/**
 * Vesper 2.0 Unified Configuration Store
 * Single source of truth: ~/.config/vesper/config.env
 * Automatically inherits compatible V1 keys (DASHSCOPE_API_KEY / VESPER_AUDIO_REALTIME_URL)
 * so existing users upgrade seamlessly with zero manual re-entry.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { parseEnv } from 'node:util'

export const RECOMMENDED_MODELS = Object.freeze([
  { id: 'qwen3.8-max', label: 'Qwen 3.8 Max（推荐旗舰单脑 · 精准稳）' },
  { id: 'qwen3.8-flash', label: 'Qwen 3.8 Flash（极速轻量 · 高性价比）' },
  { id: 'qwen4-max', label: 'Qwen 4 Max（最强推理视觉）' },
  { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro（深度复杂规划）' },
  { id: 'deepseek-v4.1-flash-1214', label: 'DeepSeek V4.1 Flash（超低延迟）' },
  { id: 'qwen3-vl-plus', label: 'Qwen3-VL-Plus（经典视觉操控）' },
])

export function defaultConfigPath(env = process.env) {
  if (env.VESPER_CONFIG_PATH) return resolve(env.VESPER_CONFIG_PATH)
  const dir = env.VESPER_CONFIG_DIR || resolve(homedir(), '.config', 'vesper')
  return resolve(dir, 'config.env')
}

export function defaultStateDir(env = process.env) {
  const dir = env.VESPER_CONFIG_DIR || resolve(homedir(), '.config', 'vesper')
  return resolve(dir, 'v2-state')
}

function parseBool(value, fallback = true) {
  if (value === undefined || value === null || value === '') return fallback
  const text = String(value).trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(text)) return true
  if (['0', 'false', 'no', 'off'].includes(text)) return false
  return fallback
}

function clampInt(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}

export function loadConfig({ configPath = defaultConfigPath(), env = process.env } = {}) {
  let fileValues = {}
  try {
    if (existsSync(configPath)) {
      fileValues = parseEnv(readFileSync(configPath, 'utf8'))
    }
  } catch {
    fileValues = {}
  }

  const pick = (...keys) => {
    for (const key of keys) {
      const val = fileValues[key] ?? env[key]
      if (val !== undefined && String(val).trim() !== '') return String(val).trim()
    }
    return ''
  }

  const brainBaseUrl = pick(
    'VESPER_BRAIN_BASE_URL',
    'DASHSCOPE_BASE_URL',
    'VESPER_AUDIO_COMPUTER_BASE_URL',
  ) || 'https://dashscope.aliyuncs.com/compatible-mode/v1'

  const brainApiKey = pick(
    'VESPER_BRAIN_API_KEY',
    'DASHSCOPE_API_KEY',
    'VESPER_AUDIO_COMPUTER_API_KEY',
    'VESPER_AUDIO_REALTIME_API_KEY',
  )

  const brainModel = pick('VESPER_BRAIN_MODEL') || 'qwen3.8-max'

  const asrUrl = pick(
    'VESPER_ASR_URL',
    'VESPER_AUDIO_REALTIME_URL',
  ) || 'wss://dashscope.aliyuncs.com/api-ws/v1/realtime'

  const asrApiKey = pick(
    'VESPER_ASR_API_KEY',
    'VESPER_AUDIO_REALTIME_API_KEY',
    'DASHSCOPE_API_KEY',
    'VESPER_BRAIN_API_KEY',
  )

  const asrModel = pick('VESPER_ASR_MODEL') || 'qwen3-asr-flash-realtime'

  return {
    configPath,
    brainBaseUrl: brainBaseUrl.replace(/\/+$/, ''),
    brainApiKey,
    brainModel,
    asrUrl: asrUrl.replace(/\/+$/, ''),
    asrApiKey,
    asrModel,
    wakeWord: pick('VESPER_WAKE_WORD') || 'Vesper',
    wakeWordEnabled: parseBool(fileValues.VESPER_WAKE_WORD_ENABLED ?? env.VESPER_WAKE_WORD_ENABLED, true),
    wakeShortcut: pick('VESPER_WAKE_SHORTCUT') || 'Alt+Space',
    stopShortcut: pick('VESPER_STOP_SHORTCUT') || 'Alt+Shift+Escape',
    activeWindowSeconds: clampInt(fileValues.VESPER_ACTIVE_WINDOW_SECONDS ?? env.VESPER_ACTIVE_WINDOW_SECONDS, 5, 60, 15),
    maxSteps: clampInt(fileValues.VESPER_MAX_STEPS ?? env.VESPER_MAX_STEPS, 4, 24, 14),
    islandDock: pick('VESPER_ISLAND_DOCK') === 'bottom' ? 'bottom' : 'top',
    autoHideFullscreen: parseBool(fileValues.VESPER_AUTO_HIDE_FULLSCREEN ?? env.VESPER_AUTO_HIDE_FULLSCREEN, true),
    weatherCity: pick('VESPER_WEATHER_CITY'),
    configured: Boolean(brainApiKey),
  }
}

export function saveConfigPatch(patch = {}, { configPath = defaultConfigPath() } = {}) {
  const keyMap = {
    brainBaseUrl: 'VESPER_BRAIN_BASE_URL',
    brainApiKey: 'VESPER_BRAIN_API_KEY',
    brainModel: 'VESPER_BRAIN_MODEL',
    asrUrl: 'VESPER_ASR_URL',
    asrApiKey: 'VESPER_ASR_API_KEY',
    asrModel: 'VESPER_ASR_MODEL',
    wakeWord: 'VESPER_WAKE_WORD',
    wakeWordEnabled: 'VESPER_WAKE_WORD_ENABLED',
    wakeShortcut: 'VESPER_WAKE_SHORTCUT',
    stopShortcut: 'VESPER_STOP_SHORTCUT',
    activeWindowSeconds: 'VESPER_ACTIVE_WINDOW_SECONDS',
    maxSteps: 'VESPER_MAX_STEPS',
    islandDock: 'VESPER_ISLAND_DOCK',
    autoHideFullscreen: 'VESPER_AUTO_HIDE_FULLSCREEN',
    weatherCity: 'VESPER_WEATHER_CITY',
  }

  mkdirSync(dirname(configPath), { recursive: true })
  const raw = existsSync(configPath) ? readFileSync(configPath, 'utf8') : ''
  const updates = new Map()
  for (const [field, envKey] of Object.entries(keyMap)) {
    if (patch[field] === undefined) continue
    const val = typeof patch[field] === 'boolean'
      ? (patch[field] ? 'true' : 'false')
      : String(patch[field]).replace(/[\r\n]+/g, ' ').trim()
    // Allow omitting API key on save to preserve existing stored key
    if ((field === 'brainApiKey' || field === 'asrApiKey') && !val) continue
    updates.set(envKey, val)
  }

  const seen = new Set()
  const lines = raw.split(/\r?\n/).map(line => {
    const match = /^([A-Z][A-Z0-9_]*)\s*=/.exec(line)
    if (!match) return line
    const key = match[1]
    if (!updates.has(key)) return line
    seen.add(key)
    return `${key}=${updates.get(key)}`
  })
  for (const [key, val] of updates) {
    if (!seen.has(key)) lines.push(`${key}=${val}`)
  }

  const output = `${lines.join('\n').replace(/\n+$/, '')}\n`
  writeFileSync(configPath, output, 'utf8')
  return loadConfig({ configPath })
}

export function publicConfigView(config) {
  return {
    brainBaseUrl: config.brainBaseUrl,
    brainApiKeyConfigured: Boolean(config.brainApiKey),
    brainModel: config.brainModel,
    asrUrl: config.asrUrl,
    asrApiKeyConfigured: Boolean(config.asrApiKey),
    asrModel: config.asrModel,
    wakeWord: config.wakeWord,
    wakeWordEnabled: config.wakeWordEnabled,
    wakeShortcut: config.wakeShortcut,
    stopShortcut: config.stopShortcut,
    activeWindowSeconds: config.activeWindowSeconds,
    maxSteps: config.maxSteps,
    islandDock: config.islandDock,
    autoHideFullscreen: config.autoHideFullscreen,
    weatherCity: config.weatherCity,
    configured: config.configured,
    recommendedModels: RECOMMENDED_MODELS,
  }
}
