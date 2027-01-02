/**
 * Vesper Multi-Model Router (超级大脑多模型池)
 * Defaults to Aliyun Bailian (DashScope) highest cost-performance lineup using
 * a single DASHSCOPE_API_KEY, while allowing independent per-role overrides
 * for Volcengine/Doubao, DeepSeek, Claude, Gemini, or OpenAI.
 */

export const BAILIAN_COMPAT_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'

export const DEFAULT_VESPER_MODELS = Object.freeze({
  // Full-duplex realtime voice frontend (high-accuracy CN/EN ASR + smart_turn_v2)
  voice: 'qwen-audio-3.1-realtime-plus',
  // Sub-second intent router & parallel browser query decomposition (154ms measured)
  router: 'qwen-flash',
  // Multi-agent orchestrator, intent anticipation & deeper synthesis planner
  planner: 'qwen4-35b-a3b',
  // Native coding & Windows OS automation script generator (Agent S3 track)
  coder: 'qwen3-coder-flash',
  // Parallel webpage extraction & summarization (ultra cheap & fast)
  researcher: 'qwen-flash',
  // Skydive fast desktop controller (459 tokens/frame, exact pixels, native batch typing!)
  visionFast: 'deepseek-v4.1-flash-1214',
  // Skydive slow verifier (fast verification without 5s stalls)
  visionSlow: 'qwen3.5-flash',
})

function envValue(env, ...keys) {
  for (const key of keys) {
    const val = String(env?.[key] || '').trim()
    if (val) return val
  }
  return ''
}

export function resolveModelPoolConfig(env = process.env) {
  const defaultBase = envValue(
    env,
    'VESPER_DEFAULT_BASE_URL',
    'DASHSCOPE_BASE_URL',
    'VESPER_AUDIO_MEMORY_BASE_URL',
    'VESPER_AUDIO_COMPUTER_BASE_URL',
  ) || BAILIAN_COMPAT_BASE_URL
  const defaultKey = envValue(env, 'VESPER_DEFAULT_API_KEY', 'DASHSCOPE_API_KEY', 'VESPER_AUDIO_REALTIME_API_KEY')
  const ultraLowCost = ['1', 'true', 'yes', 'on'].includes(String(env?.VESPER_ULTRA_LOW_COST || '').trim().toLowerCase())

  const roleConfig = (role, modelEnvKeys, baseEnvKeys, keyEnvKeys, fallbackModel) => ({
    role,
    model: envValue(env, ...modelEnvKeys) || fallbackModel,
    modelEnvKey: modelEnvKeys[0],
    baseUrl: (envValue(env, ...baseEnvKeys) || defaultBase).replace(/\/+$/, ''),
    apiKey: envValue(env, ...keyEnvKeys) || defaultKey,
  })

  return {
    router: roleConfig(
      'router',
      ['VESPER_ROUTER_MODEL'],
      ['VESPER_ROUTER_BASE_URL'],
      ['VESPER_ROUTER_API_KEY'],
      DEFAULT_VESPER_MODELS.router,
    ),
    planner: roleConfig(
      'planner',
      ['VESPER_PLANNER_MODEL'],
      ['VESPER_PLANNER_BASE_URL'],
      ['VESPER_PLANNER_API_KEY'],
      ultraLowCost ? DEFAULT_VESPER_MODELS.router : DEFAULT_VESPER_MODELS.planner,
    ),
    coder: roleConfig(
      'coder',
      ['VESPER_CODER_MODEL'],
      ['VESPER_CODER_BASE_URL'],
      ['VESPER_CODER_API_KEY'],
      ultraLowCost ? DEFAULT_VESPER_MODELS.router : DEFAULT_VESPER_MODELS.coder,
    ),
    researcher: roleConfig(
      'researcher',
      ['VESPER_RESEARCHER_MODEL'],
      ['VESPER_RESEARCHER_BASE_URL'],
      ['VESPER_RESEARCHER_API_KEY'],
      DEFAULT_VESPER_MODELS.researcher,
    ),
    visionFast: roleConfig(
      'visionFast',
      ['VESPER_AUDIO_COMPUTER_MODEL', 'VESPER_VISION_FAST_MODEL'],
      ['VESPER_AUDIO_COMPUTER_BASE_URL', 'VESPER_VISION_FAST_BASE_URL'],
      ['VESPER_AUDIO_COMPUTER_API_KEY', 'VESPER_VISION_FAST_API_KEY'],
      DEFAULT_VESPER_MODELS.visionFast,
    ),
    visionSlow: roleConfig(
      'visionSlow',
      ['VESPER_AUDIO_COMPUTER_SLOW_MODEL', 'VESPER_VISION_SLOW_MODEL'],
      ['VESPER_AUDIO_COMPUTER_SLOW_BASE_URL', 'VESPER_AUDIO_COMPUTER_BASE_URL', 'VESPER_VISION_SLOW_BASE_URL'],
      ['VESPER_AUDIO_COMPUTER_SLOW_API_KEY', 'VESPER_AUDIO_COMPUTER_API_KEY', 'VESPER_VISION_SLOW_API_KEY'],
      ultraLowCost ? DEFAULT_VESPER_MODELS.visionFast : DEFAULT_VESPER_MODELS.visionSlow,
    ),
  }
}

export class ModelPool {
  constructor({ env = process.env, fetchImpl = fetch, logger = null } = {}) {
    this.config = resolveModelPoolConfig(env)
    this.fetchImpl = fetchImpl
    this.logger = logger
    this.stats = { calls: 0, promptTokens: 0, completionTokens: 0, totalMs: 0 }
  }

  roleInfo(role = 'router') {
    return this.config[role] || this.config.router
  }

  isConfigured(role = 'router') {
    const cfg = this.roleInfo(role)
    return Boolean(cfg?.apiKey && cfg?.baseUrl && cfg?.model)
  }

  /**
   * One-shot catalog check: GET /models per unique baseUrl+apiKey, warn for each
   * configured model missing from the endpoint. Network failures are swallowed
   * (offline start stays usable) and the result is cached per pool instance.
   */
  async verifyConfiguredModels() {
    this.modelCheck ??= this.runModelCheck()
    return this.modelCheck
  }

  async runModelCheck() {
    const catalogs = new Map()
    const catalogKey = cfg => `${cfg.baseUrl}|${cfg.apiKey}`
    for (const cfg of Object.values(this.config)) {
      if (cfg.apiKey && cfg.baseUrl && !catalogs.has(catalogKey(cfg))) {
        catalogs.set(catalogKey(cfg), this.fetchAvailableModels(cfg.baseUrl, cfg.apiKey))
      }
    }
    const missing = []
    let checked = false
    for (const cfg of Object.values(this.config)) {
      if (!cfg.apiKey || !cfg.baseUrl) continue
      let available = null
      try {
        available = await catalogs.get(catalogKey(cfg))
      } catch {
        available = null
      }
      if (!available) continue
      checked = true
      if (!available.has(cfg.model)) {
        missing.push({ role: cfg.role, model: cfg.model, envVar: cfg.modelEnvKey })
      }
    }
    for (const { role, model, envVar } of missing) {
      this.logger?.warn('vesper.model_unavailable', { role, model, envVar })
    }
    return { checked, missing }
  }

  async fetchAvailableModels(baseUrl, apiKey) {
    const response = await this.fetchImpl(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(6000),
    })
    if (!response.ok) throw new Error(`ModelPool catalog HTTP ${response.status}`)
    const data = await response.json()
    return new Set(
      (Array.isArray(data?.data) ? data.data : [])
        .map(item => String(item?.id || ''))
        .filter(Boolean),
    )
  }

  async chat({
    role = 'router',
    messages,
    temperature = 0.1,
    maxTokens = 1024,
    jsonMode = false,
    enableThinking = false,
    timeoutMs = 25_000,
    signal,
  }) {
    const cfg = this.roleInfo(role)
    if (!cfg?.apiKey || !cfg?.baseUrl) {
      throw new Error(`ModelPool role "${role}" 缺少 API Key 或服务地址（请配置 DASHSCOPE_API_KEY）。`)
    }
    const url = `${cfg.baseUrl}/chat/completions`
    const payload = {
      model: cfg.model,
      messages,
      temperature,
      max_tokens: maxTokens,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      ...(/(?:dashscope|maas)\.aliyuncs\.com/i.test(cfg.baseUrl) ? { enable_thinking: enableThinking } : {}),
    }
    const started = performance.now()
    const combinedSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs)

    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: combinedSignal,
    })

    const elapsedMs = Math.round(performance.now() - started)
    if (!response.ok) {
      const bodyText = await response.text().catch(() => '')
      throw new Error(`ModelPool(${role}/${cfg.model}) HTTP ${response.status}: ${bodyText.slice(0, 200)}`)
    }
    const data = await response.json()
    const content = String(data?.choices?.[0]?.message?.content || '').trim()
    const usage = data?.usage || {}
    this.stats.calls += 1
    this.stats.promptTokens += Number(usage.prompt_tokens || 0)
    this.stats.completionTokens += Number(usage.completion_tokens || 0)
    this.stats.totalMs += elapsedMs
    this.logger?.info('vesper.model_call', {
      role,
      model: cfg.model,
      elapsedMs,
      promptTokens: usage.prompt_tokens,
      completionTokens: usage.completion_tokens,
    })
    return { content, model: cfg.model, elapsedMs, usage }
  }

  async chatJson(options) {
    const res = await this.chat({ ...options, jsonMode: true })
    const withoutThink = res.content.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '')
    const cleaned = withoutThink.replace(/^```(?:json)?\s*|\s*```$/gi, '').trim()
    try {
      return { ...res, json: JSON.parse(cleaned) }
    } catch {
      const match = cleaned.match(/\{[\s\S]*\}|\[[\s\S]*\]/)
      if (match) return { ...res, json: JSON.parse(match[0]) }
      throw new Error(`ModelPool(${options.role}) 返回内容不是有效 JSON`)
    }
  }
}
