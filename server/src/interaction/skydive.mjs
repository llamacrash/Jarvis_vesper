import { silentAsr } from './silent-asr.mjs'
import { DesktopConversationStore, SkydiveAgent, createComputerModel } from '../../../packages/skydive/src/index.mjs'
import { computerModelConnection, configuredComputerModel, supportsSkydiveFrontend } from '../../../shared/computer-settings.mjs'
import { GatewayServerEvent as Event } from '../../../shared/protocol/realtime-events.mjs'
import { ActionGuard, isEmergencyStopCommand } from '../safety/action-guard.mjs'
import { desktopChannel } from './desktop-channel.mjs'
import { delegatedTool, skydiveCompletion, skydiveProfile, skydiveQuestion, skydiveUpdate } from './skydive-profile.mjs'

// Avoid starting capture for a standalone status question while idle.
function isProgressQuery(text) {
  const query = text.trim().toLowerCase().replace(/[，。！？?!,.'’\s]/gu, '')
    .replace(/^(?:请问|我想问一下)?(?:你)?(?:现在|目前)?(?:你)?/u, '')
    .replace(/[啊呀呢]$/u, '')
  return [
    /^进度(?:如何|怎么样了?|到哪了|到哪里了)?$/u,
    /^(?:做|弄|执行|处理|进行|操作)到(?:哪一步|哪里|哪|什么程度)了?$/u,
    /^(?:做|弄|执行|处理|操作)(?:完|好)了?(?:吗|没|没有)$/u,
    /^(?:完成|搞定|好)了?(?:吗|没|没有)$/u,
    /^还在(?:做|执行|处理|操作|跑)吗$/u,
    /^(?:做|弄|处理|执行|进行)得?怎么样了?$/u,
    /^(?:怎么样了|在做什么|在干什么|在干嘛|有进展吗|有进度吗|还要多久|什么进度|什么情况)$/u,
    /^(?:howisitgoing|anyupdates?|areyoudone|whatstheprogress|status|areyoustillworking)$/u,
  ].some(pattern => pattern.test(query))
}

const FAST_SITES = [
  [/哔哩哔哩|b\s*站|逼站|必站|避站|比站|bilibili/iu, 'B站', 'https://www.bilibili.com', q => `https://search.bilibili.com/all?keyword=${encodeURIComponent(q)}`],
  [/anthropic/iu, 'Anthropic', 'https://www.anthropic.com', q => `https://cn.bing.com/search?q=${encodeURIComponent('Anthropic ' + q)}&ensearch=0`],
  [/\bclaude\b/iu, 'Claude', 'https://claude.ai', q => `https://cn.bing.com/search?q=${encodeURIComponent('Claude ' + q)}&ensearch=0`],
  [/deepseek|深度求索/iu, 'DeepSeek', 'https://chat.deepseek.com', q => `https://cn.bing.com/search?q=${encodeURIComponent('DeepSeek ' + q)}&ensearch=0`],
  [/chatgpt|openai/iu, 'ChatGPT', 'https://chatgpt.com', q => `https://cn.bing.com/search?q=${encodeURIComponent('OpenAI ' + q)}&ensearch=0`],
  [/\bcursor\b/iu, 'Cursor', 'https://www.cursor.com', q => `https://cn.bing.com/search?q=${encodeURIComponent('Cursor ' + q)}&ensearch=0`],
  [/\bgemini\b/iu, 'Gemini', 'https://gemini.google.com', q => `https://cn.bing.com/search?q=${encodeURIComponent('Gemini ' + q)}&ensearch=0`],
  [/百度/iu, '百度', 'https://www.baidu.com', q => `https://www.baidu.com/s?wd=${encodeURIComponent(q)}`],
  [/必应|bing/iu, '必应', 'https://cn.bing.com', q => `https://cn.bing.com/search?q=${encodeURIComponent(q)}`],
  [/知乎/iu, '知乎', 'https://www.zhihu.com', q => `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(q)}`],
  [/github/iu, 'GitHub', 'https://github.com', q => `https://github.com/search?q=${encodeURIComponent(q)}`],
  [/淘宝/iu, '淘宝', 'https://www.taobao.com', q => `https://s.taobao.com/search?q=${encodeURIComponent(q)}`],
  [/京东/iu, '京东', 'https://www.jd.com', q => `https://search.jd.com/Search?keyword=${encodeURIComponent(q)}`],
  [/小红书/iu, '小红书', 'https://www.xiaohongshu.com', q => `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(q)}`],
  [/抖音/iu, '抖音', 'https://www.douyin.com', q => `https://www.douyin.com/search/${encodeURIComponent(q)}`],
  [/微博/iu, '微博', 'https://weibo.com', q => `https://s.weibo.com/weibo?q=${encodeURIComponent(q)}`],
  [/掘金/iu, '掘金', 'https://juejin.cn', q => `https://juejin.cn/search?query=${encodeURIComponent(q)}`],
  [/csdn/iu, 'CSDN', 'https://www.csdn.net', q => `https://so.csdn.net/so/search?q=${encodeURIComponent(q)}`],
  [/豆瓣/iu, '豆瓣', 'https://www.douban.com', q => `https://www.douban.com/search?q=${encodeURIComponent(q)}`],
]

const FAST_APPS = [
  [/谷歌浏览器|chrome/iu, 'Chrome', 'chrome'],
  [/edge浏览器|edge/iu, 'Edge', 'edge'],
  [/浏览器|browser/iu, '浏览器', 'chrome'],
  [/微信|wechat/iu, '微信', '微信'],
  [/\bqq\b/iu, 'QQ', 'qq'],
  [/记事本|notepad/iu, '记事本', 'notepad'],
  [/计算器|calc/iu, '计算器', 'calc'],
  [/资源管理器|文件管理器|我的电脑|explorer/iu, '文件资源管理器', 'explorer'],
  [/vs\s*code|vscode/iu, 'VS Code', 'vscode'],
  [/终端|命令行|powershell|terminal/iu, '终端', '终端'],
  [/系统设置|电脑设置|打开设置/iu, 'Windows 设置', '设置'],
  [/钉钉/iu, '钉钉', '钉钉'],
  [/飞书/iu, '飞书', '飞书'],
  [/wps/iu, 'WPS', 'wps'],
  [/\bword\b/iu, 'Word', 'word'],
  [/\bexcel\b/iu, 'Excel', 'excel'],
  [/\bppt\b|powerpoint/iu, 'PPT', 'ppt'],
  [/网易云/iu, '网易云音乐', '网易云音乐'],
  [/qq\s*音乐|qqmusic/iu, 'QQ音乐', 'QQ音乐'],
  [/画图|paint/iu, '画图', '画图'],
]

const COMPLAINT_OR_RHETORICAL = /(?:为什么|凭什么|干嘛|有病|神经病|谁让你|你是不是|怎么又|怎么会|不是.*吗|不要打开|别打开|别搜)/iu
const IN_APP_TARGET = /(?:qq\s*音乐|网易云|微信|wechat|\bqq\b|钉钉|飞书|wps|\bword\b|\bexcel\b|vs\s*code|vscode|记事本)/iu

function matchVesperFastPath(rawText) {
  const text = String(rawText || '').trim()
  if (!text || text.length > 160) return null

  // 0a. NEVER hijack rhetorical questions, complaints, or negative corrections into blind open_url/open_app!
  if (COMPLAINT_OR_RHETORICAL.test(text)) {
    return null
  }

  // 0b. If the user asks to operate INSIDE a desktop app (e.g., "在QQ音乐里搜索播放句号" / "打开QQ音乐播放歌曲"),
  // route to Skydive visual GUI Agent so it actually interacts inside that app instead of opening Bing!
  const hasSecondaryAction = /(?:搜索|搜一下|搜一搜|查询|查一下|输入|打字|点击|点一下|双击|播放|下载|发送|发给|发消息|写一段|写个|整理|删除|保存|登录|翻译|总结|对比|买|下单)/iu.test(text)
  if (IN_APP_TARGET.test(text) && hasSecondaryAction) {
    return null
  }

  // 0c. If the user explicitly refers to an on-screen input/control or UI location
  // ("搜索栏里输入XX" / "点一下搜索框" / "去系统托盘里打开QQ" / "打开已经登录好的账号"),
  // let Skydive GUI Agent operate visually on the current screen instead of blind open_app/open_url!
  if (/(?:系统托盘|托盘|任务栏|右下角|右上角|左下角|左上角|菜单栏|侧边栏|当前页面|页面里|窗口里|里面|已经登录|已登录)/iu.test(text)) {
    return null
  }
  if (/(?:搜索框|搜索栏|输入框|文本框|地址栏|聊天框|按钮|图标)/iu.test(text)
    && /(?:输入|打字|写|填|点击|点一下|双击|右键|聚焦)/iu.test(text)
    && !/^(?:打开|启动|进入|去)/iu.test(text)) {
    return null
  }

  // 1. Direct site or browser + search combo (e.g. "打开B站搜罗翔" / "打开浏览器搜索Cursor") -> <80ms direct to results!
  // Negative lookahead prevents "搜索栏"/"搜索框" from ever being parsed as keyword "栏"/"框".
  const searchAfterMatch = /(?:搜一下|搜一搜|搜索|查询|查一下|查一查|找一下|搜)(?!框|栏|页|结果|记录|历史|按钮|图标)(.+)/iu.exec(text)
  if (searchAfterMatch) {
    const query = searchAfterMatch[1]
      .replace(/[，,\s]*(?:不是|而不是|别搜|不要搜|不是要).+$/iu, '')
      .replace(/^[：:，,\s]+|[。！!？?.!\s]+$/gu, '')
      .trim()
    if (query.length >= 1) {
      for (const [pattern, label, _homeUrl, buildSearch] of FAST_SITES) {
        if (pattern.test(text) && typeof buildSearch === 'function') {
          return {
            kind: 'open_url',
            label: `${label}搜索「${query}」`,
            siteLabel: label,
            url: buildSearch(query),
          }
        }
      }
      // Generic "打开浏览器搜索 Cursor" / "用 Chrome 搜 XXX" / "帮我搜索 XXX" -> open real browser directly to Bing search!
      if (/(?:浏览器|chrome|edge|网页|网上|帮我)/iu.test(text)) {
        return {
          kind: 'open_url',
          label: `浏览器搜索「${query}」`,
          siteLabel: '浏览器',
          url: `https://cn.bing.com/search?q=${encodeURIComponent(query)}&ensearch=0`,
        }
      }
    }
  }

  // 2. Explicit multi-source web research / comparison / report intent ONLY.
  // Never hijack interactive browser/app search ("打开XX搜YY" / "在页面搜YY") into headless Bing research!
  const researchMatch = /(?:联网查|上网查|查资料|调研一下|调研|帮我对比|对比一下|汇总一下|查一下最新|搜一下最新)(.+)/iu.exec(text)
  if (researchMatch) {
    const topic = researchMatch[1].replace(/^[：:，,\s]+|[。！!？?\s]+$/gu, '').trim()
    if (topic.length >= 2) {
      return {
        kind: 'browser_research',
        topic,
        openTopInBrowser: /浏览器|网页|chrome|edge|打开/iu.test(text),
      }
    }
  }

  // 3. Direct URL or pure app/website launch.
  // CRITICAL: NEVER hijack compound multi-step instructions ("打开微信给张三发消息" / "打开记事本写...") into bare open_app!
  const urlMatch = /(https?:\/\/[^\s，。！？]+)/iu.exec(text)
  if (urlMatch && /打开|访问|跳转|进入|看/iu.test(text)) {
    return { kind: 'open_url', label: urlMatch[1], url: urlMatch[1] }
  }
  if (!hasSecondaryAction && /(?:打开|启动|进入|上一下|去|进|看下|看看)/iu.test(text) && text.length <= 42) {
    for (const [pattern, label, url] of FAST_SITES) {
      if (pattern.test(text)) return { kind: 'open_url', label, siteLabel: label, isHomepage: true, url }
    }
    for (const [pattern, label, app] of FAST_APPS) {
      if (pattern.test(text)) return { kind: 'open_app', label, app }
    }
  }
  return null
}

// The application owns configuration, the Electron IPC transport and the
// conversation store. No process-global mode or model lives in the Agent.
export function createSkydiveInteractionFactory({
  env = process.env,
  port,
  vesperBrain = null,
  enabled = env.VESPER_AUDIO_COMPUTER_USE === '1',
  createAsr = silentAsr,
  createModel = () => createComputerModel({
    ...computerModelConnection(env),
    fastModel: configuredComputerModel(env)?.trim() || undefined,
    slowModel: env.VESPER_AUDIO_COMPUTER_SLOW_MODEL?.trim() || undefined,
    slowBase: env.VESPER_AUDIO_COMPUTER_SLOW_BASE_URL?.trim() || undefined,
    slowKey: env.VESPER_AUDIO_COMPUTER_SLOW_API_KEY?.trim() || undefined,
  }),
} = {}) {
  if (!port) return null
  const conversations = new DesktopConversationStore({
    fastFrames: env.VESPER_AUDIO_COMPUTER_FAST_FRAMES,
    slowFrames: env.VESPER_AUDIO_COMPUTER_SLOW_FRAMES,
  })
  // Keep the most recent selection across transport reconnects. The desktop
  // sends a generation even when it was toggled while nobody was connected.
  let silent = false
  let generation
  let released = Promise.resolve()
  return function createInteraction({ clientType, provider, ...session }) {
    if (clientType !== 'desktop' || provider.key !== 'dashscope'
      || !supportsSkydiveFrontend(provider.key, provider.model?.())) return null

    const interaction = new SkydiveInteraction({
      ...session, conversations, createModel, vesperBrain,
      createAsr: options => createAsr({ provider, ...options }),
      createHost: active => desktopChannel(port, { released, active }),
      retire(agent, reason) {
        const closed = agent.close(reason).catch(() => session.logger.warn('computer_use.close_failed', {}))
        released = Promise.all([released, closed]).then(() => {})
      },
    })
    function onMessage({ data }) {
      if (data?.type !== 'computer-mode') return
      const changed = data.generation !== undefined && generation !== undefined && data.generation !== generation
      generation = data.generation ?? generation
      enabled = data.enabled === true
      const reason = data.reason === 'emergency_stop' ? 'emergency_stop' : 'mode_off'
      if (changed || !enabled) conversations.reset(reason, session.logger)
      silent = enabled && data.silent === true
      interaction.select(enabled, reason, changed, silent)
    }
    interaction.detach = () => port.off('message', onMessage)
    port.on('message', onMessage)
    interaction.select(enabled, 'connect', false, silent)
    port.postMessage({ type: 'computer-mode-query' })
    return interaction
  }
}

const withoutPunctuation = text => String(text || '').trim().replace(/[。！？，,.!?;；:：\s]+$/gu, '').toLowerCase()

function fastIntentKey(intent) {
  if (!intent) return ''
  return `${intent.kind}:${intent.url || intent.app || intent.topic || intent.tool || ''}`
}

// Select only user-facing facts. Never forward plans, actions, screenshots
// or raw failure messages from the host or model provider.
function userFacingUpdate({ phase, reason, summary, text }) {
    if (phase === 'failed') {
    let message = '电脑操作未能完成。'
    if (reason === 'input_permission_denied') message = '桌面应用缺少系统辅助功能权限，无法操作键盘和鼠标。'
    if (reason === 'sensitive_window_blocked') message = '当前处于受保护的隐私或支付窗口，Vesper 已暂停截屏与操作，请你亲自处理。'
    if (reason === 'uac_elevated_blocked') message = '当前窗口需要管理员权限，Vesper 无法直接操控，请你手动处理。'
    if (reason === 'user_takeover') message = '检测到你接管了鼠标，Vesper 已暂停操作。'
    if (reason === 'invalid_decision') message = '没能解析下一步桌面操作，执行已停止。'
    return { kind: 'failed', text: message }
  }
  const message = (phase === 'running' ? summary : text)?.trim()
  if (!message) return
  if (phase === 'running') return { kind: 'progress', text: message }
  if (phase === 'reported') return { kind: reason === 'completed' ? 'completed' : 'result', text: message }
  if (phase === 'paused') return { kind: reason === 'needs_input' ? 'needs_input' : 'blocked', text: message }
}

// Only a turn admitted by this interaction may submit or amend a task.
// Disabling, muting or changing the connection invalidates its late ASR events.
export class SkydiveInteraction {
  inputRoute = null
  get silent() { return this.inputRoute !== null }
  active = false
  silentToolName = delegatedTool.function.name
  lastUpdate = null
  lastSpoken = null
  companionTimer = null
  delegatedTurns = new Set()
  droppedChatTurn = null
  generation = 0
  constructor({ ownerId, sessionId, conversations, createModel, createHost, retire, logger,
    vesperBrain = null,
    createAsr, onInputReady, canSubmit, appendContext, modeChanged, requestSpeech, onError, onSettled }) {
    Object.assign(this, { ownerId, sessionId, conversations, createModel, createHost, retire, logger,
      vesperBrain,
      createAsr, onInputReady, canSubmit, appendContext, modeChanged, requestSpeech, onError, onSettled })
  }

  get running() { return this.agent?.running === true }
  profile(context) { return skydiveProfile(context) }

  select(enabled, reason, changed = false, silent = false) {
    const routeChanged = this.silent !== silent
    if (enabled === this.active && !changed && !routeChanged) return
    if (enabled !== this.active || changed) this.pause(reason)
    else this.resetSpeech()
    this.active = enabled
    this.inputRoute = silent ? { appendAudio: audio => this.#appendSilentAudio(audio) } : null
    if (this.active && !this.silent) this.#startCompanionLoop()
    else this.#stopCompanionLoop()
    if (reason !== 'connect') this.modeChanged({ routeChanged })
  }

  async #peekActiveWindow() {
    if (typeof this.createHost !== 'function') return null
    const host = this.createHost(() => this.active && !this.silent)
    try {
      const win = await host.call?.({ op: 'active_window' })
      if (!win || (!win.title && !win.processName)) return null
      return {
        title: String(win.title || ''),
        processName: String(win.processName || ''),
        isFullscreen: win.isFullscreen === true,
        isSensitive: win.isSensitive === true,
      }
    } catch {
      return null
    } finally {
      host?.close?.()
    }
  }

  async #peekDesktopFrame() {
    if (typeof this.createHost !== 'function') return null
    const host = this.createHost(() => this.active && !this.silent)
    try {
      return await host.call?.({ op: 'companion_peek' })
    } catch {
      return null
    } finally {
      host?.close?.()
    }
  }

  #startCompanionLoop() {
    this.#stopCompanionLoop()
    if (typeof this.vesperBrain?.runCompanionTick !== 'function') return
    const timer = setInterval(() => {
      if (!this.active || this.silent || this.running || !this.canSubmit(false)) return
      if (!this.vesperBrain?.getCompanionStatus?.()?.enabled) return
      void (async () => {
        const activeWindow = await this.#peekActiveWindow()
        const result = await this.vesperBrain.runCompanionTick({
          activeWindow,
          captureScreen: () => this.#peekDesktopFrame(),
        })
        if (!result?.spoken || !result.remark?.text) return
        if (!this.active || this.silent || this.running || !this.canSubmit(false)) return
        const remarkText = result.remark.text
        const current = () => !this.silent && this.active && !this.running && this.canSubmit(false)
        await this.requestSpeech(skydiveCompletion(remarkText), current).catch(() => {
          this.logger.warn('computer_use.companion_speech_failed', {})
        })
      })().catch(() => {})
    }, 6000)
    timer.unref?.()
    this.companionTimer = timer
  }

  #stopCompanionLoop() {
    if (this.companionTimer) {
      clearInterval(this.companionTimer)
      this.companionTimer = null
    }
  }

  resetSpeech() {
    clearTimeout(this.turn?.streamFastTimer)
    const previous = this.asr
    this.asr = null
    previous?.close()
    this.turn = null
    this.lastUpdate = null
  }

  #appendSilentAudio(audio) {
    if (!this.silent || !this.canSubmit(true)) return
    if (!this.asr) {
      const stream = this.createAsr({
        onReady: ({ model, provider, inputSampleRate }) => {
          if (stream !== this.asr) return
          this.logger.info('computer_use.silent_asr_ready', { model })
          this.onInputReady?.({ provider, inputSampleRate })
        },
        onError: error => { if (stream === this.asr) this.onError(error) },
        onText: (text, turnId) => {
          if (stream !== this.asr || !this.silent || !this.canSubmit(true) || !text?.trim()) return
          this.logger.info('computer_use.transcript', {
            turnId, source: 'silent_final', characters: text.length,
          })
          this.turn = { turnId, voice: true, stopped: true }
          this.dispatch(this.turn, text)
        },
      })
      this.asr = stream
    }
    this.asr.append(audio)
  }

  pause(reason) {
    // Releasing the conversational provider is intentional when ASR takes over.
    if (reason === 'provider_disconnected' && this.silent) return
    this.#stopCompanionLoop()
    this.resetSpeech()
    this.generation++
    const previous = this.agent
    this.agent = null
    if (previous) this.retire(previous, reason)
  }

  close(reason) {
    this.detach?.()
    this.active = false
    this.inputRoute = null
    this.pause(reason)
  }

  beginTurn(turnId, voice) {
    if (this.turn?.turnId === turnId) return
    this.turn = this.active && this.canSubmit(voice) ? { turnId, voice, content: '', updates: 0 } : null
  }

  onSpeechStarted({ turnId, knownTurn }) {
    // ASR can start before VAD. Preserve its text without reviving a discarded turn.
    if (this.silent) return
    if (!knownTurn) this.beginTurn(turnId, true)
    if (this.turn?.turnId === turnId) this.turn.vad = true
  }

  onSpeechStopped({ turnId, reason }) {
    const turn = this.turn
    if (!turn?.voice || turn.turnId !== turnId || turn.stopped) return
    turn.stopped = true
    const text = turn.final ?? turn.content
    const source = turn.final ? 'final' : text ? 'stream' : 'no_stream_text'
    this.logger.info('computer_use.transcript', {
      turnId, source, updates: turn.updates, characters: text.length, reason,
    })
    if (reason === 'turn_invalid') {
      this.turn = null
      return
    }
    if (text) this.dispatch(turn, text)
  }

  onInput({ type, turnId, role, content }, { source } = {}) {
    if (!this.active || !turnId) return
    if (type === Event.TURN_STARTED) {
      // A missing VAD event doesn't make a transcription a typed command.
      if (this.silent && source !== 'manual') return
      return this.beginTurn(turnId, source !== 'manual')
    }
    const turn = this.turn
    if (role !== 'user' || turn?.turnId !== turnId) return
    if (type === Event.TRANSCRIPT_DISCARD) {
      clearTimeout(turn.streamFastTimer)
      this.turn = null
    } else if (type === Event.TRANSCRIPT_DELTA && turn.voice && !turn.stopped) {
      turn.content = content
      turn.updates++
      if (this.agent?.running && isEmergencyStopCommand(content)) {
        turn.stopped = true
        this.logger.info('computer_use.voice_emergency_stop', { turnId, source: 'delta' })
        this.agent.cancel('voice_emergency_stop')
        this.publish({ phase: 'reported', reason: 'completed', text: '好的，已立即停止所有操作。', lastFastDecision: 'stop' })
      }
    } else if (type === Event.TRANSCRIPT_FINAL && content?.trim()) {
      // An early final does not validate a turn while VAD is still listening.
      if (turn.vad && !turn.stopped) {
        turn.final = content
        return
      }
      clearTimeout(turn.streamFastTimer)
      turn.streamFastTimer = null
      turn.final = content
      turn.stopped = true
      const duplicate = turn.sent && withoutPunctuation(turn.sent) === withoutPunctuation(content)
      this.logger.info('computer_use.transcript', {
        turnId, characters: content.length, source: duplicate ? 'duplicate' : turn.sent ? 'revision' : 'final',
      })
      if (!duplicate) this.dispatch(turn, content)
    }
  }

  /**
   * Called by RealtimeSessionRuntime whenever the voice frontend invokes the silent
   * `delegated` tool (meaning the voice frontend intentionally stayed silent and expects
   * Skydive to handle this turn). Guarantees ZERO silent black holes: if the semantic router
   * previously ignored this turn as "chat", rescue it immediately into Skydive!
   */
  onDelegatedTurn(turnId) {
    if (!turnId || !this.active) return
    this.delegatedTurns.add(turnId)
    if (this.delegatedTurns.size > 24) {
      const oldest = this.delegatedTurns.values().next().value
      if (oldest) this.delegatedTurns.delete(oldest)
    }
    const dropped = this.droppedChatTurn
    if (dropped && dropped.turnId === turnId && this.turn === dropped.turn) {
      this.droppedChatTurn = null
      dropped.turn.sent = dropped.text
      this.logger.info('computer_use.delegated_rescue', { turnId })
      this.#submitToSkydive(dropped.text, turnId)
    }
  }

  dispatch(turn, text) {
    if (!this.active || !this.canSubmit(turn.voice)) return
    const { turnId } = turn
    this.vesperBrain?.noteCompanionUserActivity?.()
    if (isEmergencyStopCommand(text)) {
      this.logger.info('computer_use.voice_emergency_stop', { turnId, source: 'dispatch' })
      this.vesperBrain?.cancelAll?.()
      if (this.agent?.running) {
        this.agent.cancel('voice_emergency_stop')
        this.publish({ phase: 'reported', reason: 'completed', text: '好的，已立即停止操作并交还控制权。', lastFastDecision: 'stop' })
      }
      return
    }

    // 0ms Companion Mode voice controls ("开启/关闭主动陪伴", "安静一会儿", "陪我看看屏幕")
    const companionCmd = this.vesperBrain?.matchCompanionVoiceControl?.(text)
    if (companionCmd) {
      turn.sent = text
      if (companionCmd.action === 'enable') {
        this.vesperBrain.updateCompanionConfig({ enabled: true })
        this.#startCompanionLoop()
        this.publish({ phase: 'reported', reason: 'completed', text: '好的，主动陪伴已开启，我会在旁边留意你的屏幕，隐私和全屏时会自动静音。', lastFastDecision: 'companion_control' })
        return
      }
      if (companionCmd.action === 'disable') {
        this.vesperBrain.updateCompanionConfig({ enabled: false })
        this.publish({ phase: 'reported', reason: 'completed', text: '好的，主动陪伴已关闭，你需要我时随时叫我就行。', lastFastDecision: 'companion_control' })
        return
      }
      if (companionCmd.action === 'snooze') {
        this.vesperBrain.snoozeCompanion(companionCmd.minutes || 30, 'voice_snooze')
        this.publish({ phase: 'reported', reason: 'completed', text: '明白，接下来半小时我保持安静不打扰你。', lastFastDecision: 'companion_control' })
        return
      }
      if (companionCmd.action === 'manual_peek') {
        const gen = this.generation
        void (async () => {
          const activeWindow = await this.#peekActiveWindow()
          const res = await this.vesperBrain.runCompanionTick({
            activeWindow,
            captureScreen: () => this.#peekDesktopFrame(),
            manual: true,
          })
          if (!this.active || this.generation !== gen) return
          const msg = res?.remark?.text || '我刚看了眼你当前画面，暂时没发现异常，想聊啥直接说就行。'
          this.publish({ phase: 'reported', reason: 'completed', text: msg, lastFastDecision: 'companion_peek' })
        })().catch(() => {})
        return
      }
    }
    if (!this.silent && isProgressQuery(text)) {
      this.logger.info('computer_use.progress_query', { turnId })
      return
    }
    const revision = Boolean(turn.sent)
    const delegatedByVoice = this.delegatedTurns.has(turnId)
    // CRITICAL: If a turn was still in 'routing' (partial stream text waiting on async routeIntent)
    // or previously ignored as chat, a TRANSCRIPT_FINAL revision MUST re-run the full routing
    // pipeline on the complete final text — NEVER fall through to a no-op `this.agent?.steer()`!
    const alreadyInSkydive = revision && turn.state === 'skydive'
    if (alreadyInSkydive) {
      turn.sent = text
      this.agent?.steer(text, { turnId })
      return
    }

    const pendingFollowUp = this.vesperBrain?.contextMemory?.resolveFollowUp?.(text)
    if (!delegatedByVoice && !pendingFollowUp && !this.agent?.running && this.vesperBrain?.isPureChat?.(text)) {
      this.droppedChatTurn = { turnId, text, turn }
      turn.state = null
      this.logger.info('computer_use.pure_chat_ignored', { turnId })
      return
    }
    const fastIntent = this.vesperBrain ? matchVesperFastPath(text) : null
    // Never fire a duplicate side-effectful fast-path (e.g. two open_url tabs) on ASR revision of the same turn!
    if (revision && turn.state === 'fast_path' && (turn.fastPathExecuted || (turn.fastPathKey && fastIntent && fastIntentKey(fastIntent) === turn.fastPathKey))) {
      this.logger.info('computer_use.fast_path_revision_kept', { turnId, kind: fastIntent?.kind || 'executed' })
      return
    }
    // Partial stream transcript (before TRANSCRIPT_FINAL): defer side-effectful fast-path launches
    // by 260ms so TRANSCRIPT_FINAL supersedes truncated ASR ("手机" -> "手机结构") cleanly without opening 2 tabs!
    const sideEffectCandidate = pendingFollowUp || fastIntent
    const isPartialStream = Boolean(turn.voice && !turn.final && !revision)
    if (this.vesperBrain && isPartialStream && sideEffectCandidate
      && ['open_url', 'open_app', 'browser_research', 'save_report'].includes(sideEffectCandidate.kind)) {
      clearTimeout(turn.streamFastTimer)
      const generation = this.generation
      turn.streamFastTimer = setTimeout(() => {
        turn.streamFastTimer = null
        if (!this.active || generation !== this.generation || this.turn !== turn || turn.final || turn.fastPathExecuted) return
        turn.final = text
        this.dispatch(turn, text)
      }, 260)
      turn.streamFastTimer.unref?.()
      return
    }
    this.droppedChatTurn = null
    turn.sent = text
    if (this.vesperBrain) {
      if (pendingFollowUp) {
        turn.state = 'fast_path'
        turn.fastPathExecuted = true
        turn.fastPathKey = fastIntentKey(pendingFollowUp)
        this.logger.info('computer_use.memory_followup', { turnId, kind: pendingFollowUp.kind })
        this.#runFastPath(pendingFollowUp, turnId)
        return
      }
      if (fastIntent) {
        turn.state = 'fast_path'
        turn.fastPathExecuted = true
        turn.fastPathKey = fastIntentKey(fastIntent)
        this.logger.info('computer_use.fast_path', { turnId, kind: fastIntent.kind })
        this.#runFastPath(fastIntent, turnId)
        return
      }
      if (typeof this.vesperBrain.routeIntent === 'function') {
        turn.state = 'routing'
        const generation = this.generation
        const stillValid = () => this.active && generation === this.generation && this.canSubmit(false) && this.turn === turn && turn.sent === text
        void this.vesperBrain.routeIntent(text, {
          activeWindow: this.vesperBrain.contextMemory?.latestWindow?.() || null,
        }).then(decision => {
          if (!stillValid()) return
          if (decision?.track === 'chat') {
            // If the voice frontend called `delegated` (stayed silent), NEVER drop into a silent black hole!
            if (this.delegatedTurns.has(turnId)) {
              this.logger.info('computer_use.delegated_overrides_chat', { turnId })
              turn.state = 'skydive'
              this.#submitToSkydive(text, turnId)
              return
            }
            turn.state = null
            this.droppedChatTurn = { turnId, text, turn }
            this.logger.info('computer_use.router_chat_ignored', { turnId })
            return
          }
          if (!decision || decision.track === 'gui_skydive') {
            turn.state = 'skydive'
            this.#submitToSkydive(text, turnId)
            return
          }
          if (decision.track === 'os_tool') {
            turn.state = 'fast_path'
            this.#runFastPath({ kind: 'os_tool', tool: decision.tool, args: decision.args || {} }, turnId)
            return
          }
          if (decision.track === 'os_code') {
            turn.state = 'fast_path'
            this.#runFastPath({ kind: 'os_code', goal: decision.goal || text }, turnId)
            return
          }
          if (decision.track === 'browser_research') {
            turn.state = 'fast_path'
            this.#runFastPath({
              kind: 'browser_research',
              topic: decision.topic || text,
              openTopInBrowser: decision.openTopInBrowser === true,
              saveReport: decision.saveReport === true,
            }, turnId)
            return
          }
          if (decision.track === 'browser_interact' && typeof this.vesperBrain.runBrowserInteract === 'function') {
            turn.state = 'fast_path'
            this.#runFastPath({ kind: 'browser_interact', goal: decision.goal || text, url: decision.url || null }, turnId)
            return
          }
          if (decision.track === 'open_app' && decision.app) {
            turn.state = 'fast_path'
            this.#runFastPath({ kind: 'open_app', app: decision.app, label: decision.app }, turnId)
            return
          }
          if (decision.track === 'open_url' && decision.url) {
            turn.state = 'fast_path'
            this.#runFastPath({ kind: 'open_url', url: decision.url, label: decision.label || decision.url }, turnId)
            return
          }
          turn.state = 'skydive'
          this.#submitToSkydive(text, turnId)
        }).catch(() => {
          if (stillValid()) {
            turn.state = 'skydive'
            this.#submitToSkydive(text, turnId)
          }
        })
        return
      }
    }
    if (revision) {
      // Corrections can change a running task, never restart a completed one.
      this.agent?.steer(text, { turnId })
      return
    }
    turn.state = 'skydive'
    this.#submitToSkydive(text, turnId)
  }

  #submitToSkydive(text, turnId) {
    try {
      if (!this.agent) {
        const generation = this.generation
        const active = () => this.active && generation === this.generation && this.canSubmit(false)
        const host = this.createHost(active)
        const guard = new ActionGuard({ logger: this.logger })
        this.agent = new SkydiveAgent({
          conversation: this.conversations.select(this.ownerId, this.sessionId, this.logger),
          infer: this.createModel(), isSilent: () => this.silent, host, logger: this.logger, active,
          reviewAfterMs: 3000,
          maxRepeatClicks: 2,
          guardAction: (action, ctx) => guard.check(action, ctx?.frame?.windowInfo || {}),
          publish: state => { if (active()) this.publish(state) },
          onError: error => { if (active()) this.onError(error) },
        })
      }
      // Sample current foreground window quietly (0-token Win32 call) to enrich timeline memory
      if (this.vesperBrain?.contextMemory) {
        const probeHost = this.createHost(() => this.active)
        void probeHost.call({ op: 'active_window' })
          .then(win => this.vesperBrain.contextMemory.recordWindow(win))
          .catch(() => {})
          .finally(() => probeHost.close?.())
      }
      let submittedText = text
      const memory = this.vesperBrain?.contextMemory
      if (memory?.needsContextPrefix?.(text)) {
        const ctxBlock = memory.formatContextBlock({ maxItems: 3 })
        if (ctxBlock) submittedText = `${text}\n\n[Vesper 近期上下文参考]\n${ctxBlock}`
      }
      const agent = this.agent
      const work = agent.submit(submittedText, { turnId })
      if (work) void work.then(() => { if (agent === this.agent) this.onSettled() })
    } catch (error) {
      this.logger.warn('computer_use.exit', { reason: 'initialization_error', round: 0, actionCount: 0 })
      this.publish({ phase: 'failed' })
      this.onError(error)
    }
  }

  #syncMemoryToVoice(text) {
    if (!text || this.silent) return
    void this.appendContext?.(skydiveUpdate('memory', text)).catch(() => {})
  }

  #runFastPath(intent, turnId) {
    const generation = this.generation
    const active = () => this.active && generation === this.generation && this.canSubmit(false)
    this.agent?.cancel('superseded_by_fast_path')

    if (intent.kind === 'decline_offer' || intent.kind === 'memory_recall') {
      this.publish({
        phase: 'reported',
        reason: 'completed',
        text: intent.reply || '好的。',
        lastFastDecision: intent.kind,
      })
      this.onSettled()
      return
    }

    if (intent.kind === 'open_path') {
      void this.vesperBrain.runOsTool({ tool: 'open_path', args: { path: intent.path } }).then(res => {
        if (!active()) return
        this.publish({
          phase: 'reported',
          reason: 'completed',
          text: res.spokenSummary || `已为你打开${intent.label || '文件'}。`,
          lastFastDecision: 'open_path',
        })
        this.onSettled()
      })
      return
    }

    if (intent.kind === 'os_tool') {
      const host = this.createHost(active)
      void this.vesperBrain.runOsTool({
        tool: intent.tool,
        args: intent.args || {},
        desktopHost: host,
      }).then(res => {
        if (!active()) return
        const spoken = res.proactiveHint ? `${res.spokenSummary} ${res.proactiveHint}` : res.spokenSummary
        this.#syncMemoryToVoice(res.spokenSummary)
        this.publish({
          phase: 'reported',
          reason: 'completed',
          text: spoken,
          lastFastDecision: 'os_tool',
        })
        this.onSettled()
      }).catch(error => {
        if (active()) {
          this.publish({
            phase: 'reported',
            reason: 'completed',
            text: `系统工具执行遇到问题：${error.message}`,
            lastFastDecision: 'os_tool',
          })
        }
      }).finally(() => host.close?.())
      return
    }

    if (intent.kind === 'os_code' || intent.kind === 'approve_action') {
      const host = this.createHost(active)
      void this.vesperBrain.runOsCodingTask({
        goal: intent.goal,
        preGenerated: intent.kind === 'approve_action' ? intent.plan : null,
        approvedSignature: intent.kind === 'approve_action' ? intent.approvalSignature : null,
      }).then(res => {
        if (!active()) return
        if (res.needsApproval) {
          void host.call({
            op: 'hud',
            hud: { mode: 'approval', title: '需要安全确认', detail: res.spokenSummary.slice(0, 80) },
          }).catch(() => {})
          setTimeout(() => void host.call({ op: 'hud', hud: { mode: 'idle' } }).catch(() => {}), 8000)
          this.publish({
            phase: 'paused',
            reason: 'needs_input',
            text: res.spokenSummary,
            lastFastDecision: 'os_code_approval',
          })
          return
        }
        const spoken = res.proactiveHint ? `${res.spokenSummary} ${res.proactiveHint}` : res.spokenSummary
        this.#syncMemoryToVoice(res.spokenSummary)
        this.publish({
          phase: 'reported',
          reason: 'completed',
          text: spoken,
          lastFastDecision: 'os_code',
        })
        this.onSettled()
      }).catch(error => {
        if (active()) {
          this.publish({
            phase: 'reported',
            reason: 'completed',
            text: `本机任务执行失败：${error.message}`,
            lastFastDecision: 'os_code',
          })
        }
      }).finally(() => host.close?.())
      return
    }

    if (intent.kind === 'browser_interact' && typeof this.vesperBrain.runBrowserInteract === 'function') {
      void this.vesperBrain.runBrowserInteract({
        goal: intent.goal,
        url: intent.url || null,
      }).then(res => {
        if (!active()) return
        const spoken = res.proactiveHint ? `${res.spokenSummary} ${res.proactiveHint}` : res.spokenSummary
        this.#syncMemoryToVoice(res.spokenSummary)
        this.publish({
          phase: 'reported',
          reason: 'completed',
          text: spoken,
          lastFastDecision: 'browser_interact',
        })
        this.onSettled()
      }).catch(error => {
        if (active()) {
          this.publish({
            phase: 'reported',
            reason: 'completed',
            text: `浏览器交互遇到问题：${error.message}`,
            lastFastDecision: 'browser_interact',
          })
        }
      })
      return
    }

    if (intent.kind === 'save_report') {
      void this.vesperBrain.saveReportToDesktop({
        topic: intent.topic,
        markdown: intent.markdown,
      }).then(res => {
        if (!active()) return
        const msg = res.ok
          ? `已把「${intent.label || intent.topic}」保存到桌面文档 ${res.filename}。`
          : `保存失败：${res.reason}`
        this.#syncMemoryToVoice(msg)
        this.publish({
          phase: 'reported',
          reason: 'completed',
          text: msg,
          lastFastDecision: 'save_report',
        })
        this.onSettled()
      }).catch(error => {
        if (active()) {
          this.publish({
            phase: 'reported',
            reason: 'completed',
            text: `保存文档遇到问题：${error.message}`,
            lastFastDecision: 'save_report',
          })
        }
      })
      return
    }

    if (intent.kind === 'open_and_save') {
      const host = this.createHost(active)
      void Promise.all([
        host.call({ op: 'open_url', url: intent.url }),
        this.vesperBrain.saveReportToDesktop({ topic: intent.topic, markdown: intent.markdown }),
      ]).then(([, saveRes]) => {
        if (!active()) return
        this.vesperBrain.contextMemory?.recordAction?.({
          kind: 'open_url',
          label: intent.title || intent.topic,
          url: intent.url,
        })
        const msg = saveRes?.ok
          ? `已为你打开原网页，并把整理好的笔记存到了桌面 ${saveRes.filename}。`
          : `已为你打开原网页。`
        this.#syncMemoryToVoice(msg)
        this.publish({
          phase: 'reported',
          reason: 'completed',
          text: msg,
          lastFastDecision: 'open_and_save',
        })
        this.onSettled()
      }).catch(error => {
        if (active()) {
          this.publish({
            phase: 'reported',
            reason: 'completed',
            text: `操作遇到问题：${error.message}`,
            lastFastDecision: 'open_and_save',
          })
        }
      }).finally(() => host.close?.())
      return
    }

    if (intent.kind === 'open_app' || intent.kind === 'open_url') {
      const host = this.createHost(active)
      const action = intent.kind === 'open_app'
        ? { op: 'open_app', app: intent.app, label: `正在打开${intent.label}` }
        : { op: 'open_url', url: intent.url, label: `正在打开${intent.label}` }
      void host.call(action).then(() => {
        if (!active()) return
        this.vesperBrain?.contextMemory?.recordAction?.({
          kind: intent.kind,
          label: intent.label,
          app: intent.app,
          url: intent.url,
          siteLabel: intent.siteLabel,
        })
        const followHint = intent.isHomepage && intent.siteLabel
          ? ` 需要直接搜点什么吗？`
          : ''
        const msg = `已为你打开${intent.label}。${followHint}`
        this.#syncMemoryToVoice(`已打开${intent.label}${intent.url ? ` (${intent.url})` : ''}`)
        this.publish({
          phase: 'reported',
          reason: 'completed',
          text: msg,
          lastFastDecision: intent.kind,
        })
        this.onSettled()
      }).catch(error => {
        this.logger.warn('computer_use.fast_path_failed', { turnId, kind: intent.kind, error: error.message })
        if (active()) {
          this.publish({
            phase: 'reported',
            reason: 'completed',
            text: `没能直接打开${intent.label}：${error.message}`,
            lastFastDecision: intent.kind,
          })
        }
      }).finally(() => host.close?.())
      return
    }
    if (intent.kind === 'browser_research') {
      void this.vesperBrain.runBrowserResearch({
        topic: intent.topic,
        maxPages: 3,
        fastVoiceMode: true,
        showFrontendPreview: true,
        openTopInBrowser: intent.openTopInBrowser === true,
        saveReport: intent.saveReport === true,
      }).then(result => {
        if (!active()) return
        const baseText = result.spokenSummary || `已为你查完「${intent.topic}」，并整理了 ${result.sources?.length || 0} 篇资料。`
        const spokenText = result.proactiveHint ? `${baseText} ${result.proactiveHint}` : baseText
        this.#syncMemoryToVoice(`调研「${intent.topic}」完成：${baseText}`)
        this.publish({
          phase: 'reported',
          reason: 'completed',
          text: spokenText,
          lastFastDecision: 'browser_research',
        })
        this.onSettled()
      }).catch(error => {
        this.logger.warn('computer_use.fast_research_failed', { turnId, error: error.message })
        if (active()) {
          this.publish({
            phase: 'reported',
            reason: 'completed',
            text: `浏览器检索遇到问题：${error.message}`,
            lastFastDecision: 'browser_research',
          })
        }
      })
    }
  }

  publish(state) {
    if (this.silent) return
    // A new run or correction may legitimately have the same summary.
    if (state.phase === 'observing' || state.phase === 'idle') this.lastUpdate = null
    const next = userFacingUpdate(state)
    if (!next || (this.lastUpdate?.kind === next.kind && this.lastUpdate.text === next.text)) return
    this.lastUpdate = next
    const turn = this.turn
    const sent = turn?.sent
    // A newer turn may still be speaking, waiting for ASR, or asking for progress.
    // Only a submitted instruction can own the completion of the running task.
    const completion = next.kind === 'completed' && (!turn || Boolean(sent))
      && state.lastFastDecision != null && state.lastFastDecision !== 'idle'
    if (!completion && next.kind !== 'needs_input') {
      void this.appendContext(skydiveUpdate(next.kind, next.text)).catch(() => {
        this.logger.warn('computer_use.context_failed', { kind: next.kind })
      })
      return
    }

    if (turn?.voice && !turn.stopped) return
    const now = Date.now()
    const normalizedSpoken = withoutPunctuation(next.text)
    const sameOrUntrackedTurn = !turn?.turnId || !this.lastSpoken?.turnId || this.lastSpoken.turnId === turn.turnId
    if (this.lastSpoken && sameOrUntrackedTurn
      && ((turn?.turnId && this.lastSpoken.turnId === turn.turnId && this.lastSpoken.kind === next.kind)
        || (this.lastSpoken.text === normalizedSpoken && now - this.lastSpoken.at < 4500))) {
      this.logger.info('computer_use.speech_deduped', { turnId: turn?.turnId, kind: next.kind })
      return
    }
    this.lastSpoken = { turnId: turn?.turnId || null, kind: next.kind, text: normalizedSpoken, at: now }
    const message = completion ? skydiveCompletion(next.text) : skydiveQuestion(next.text)
    const event = completion ? 'computer_use.completion' : 'computer_use.clarification'
    // Recheck queued speech even for a correction within the same ASR turn.
    const current = () => !this.silent && this.active && this.lastUpdate === next && this.turn === turn && this.canSubmit(false)
      && (!completion || turn?.sent === sent)
    void this.requestSpeech(message, current).then(result => {
      this.logger.info(event, {
        turnId: turn?.turnId, responseId: result?.responseId,
        completed: result?.completed === true, skipped: Boolean(result?.skipped || result?.blocked || result?.cancelled),
      })
    }).catch(() => this.logger.warn(event + '_failed', { turnId: turn?.turnId }))
  }
}
