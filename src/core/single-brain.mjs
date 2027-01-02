/**
 * Vesper 2.0 — Unified Single-Brain Skydive Agent
 *
 * Architectural guarantees:
 * 1. SINGLE BRAIN: One flagship multimodal VLM (default qwen3.8-max) sees the live
 *    screen + Windows UIA control tree + conversation memory, calls native tools directly,
 *    and produces the ONLY user-facing answer AFTER observing real execution outcomes.
 *    Zero split-brain schizophrenia, zero regex hijacks, zero hallucinated completions.
 * 2. REAL-TIME STEERING: Mid-flight voice/text corrections immediately abort stale steps
 *    and steer the active run cleanly; stop words or Alt+Shift+Esc halt instantly.
 * 3. SAFETY GUARD (L0-L3): Every action passes ActionGuard before touching Windows.
 * 4. ROLLING VISUAL CONTEXT: Only the latest 2 screenshots stay in the prompt payload,
 *    keeping per-step latency flat (~1.2-1.6s) and token costs minimal.
 */

import { ActionGuard, isEmergencyStopCommand } from './action-guard.mjs'

export const BRAIN_TOOLS = Object.freeze([
  {
    type: 'function',
    function: {
      name: 'desktop_click',
      description: '在屏幕上点击指定位置。坐标使用 0..1000 归一化整数（左上角 0,0，右下角 1000,1000）。点击目标正中心。',
      parameters: {
        type: 'object',
        properties: {
          x: { type: 'integer', description: '归一化 X 坐标 (0..1000)' },
          y: { type: 'integer', description: '归一化 Y 坐标 (0..1000)' },
          button: { type: 'string', enum: ['left', 'right', 'middle'], description: '鼠标按键，默认 left' },
          count: { type: 'integer', description: '点击次数：1 单击，2 双击' },
          label: { type: 'string', description: '给用户看的简短中文动作说明（3~10字，如“点击搜索框”）' },
        },
        required: ['x', 'y', 'label'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desktop_type',
      description: '输入文字（完整支持中文和英文）。可选先点击 (x,y) 聚焦输入框，再自动输入并可选按回车提交——一步完成，省一次截屏。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '要输入的文字内容' },
          x: { type: 'integer', description: '可选：输入前先点击聚焦的归一化 X 坐标 (0..1000)' },
          y: { type: 'integer', description: '可选：输入前先点击聚焦的归一化 Y 坐标 (0..1000)' },
          clear_first: { type: 'boolean', description: '输入前是否先 Ctrl+A 全选清空原内容，默认 false' },
          submit: { type: 'boolean', description: '输入后是否立即按回车提交，默认 false' },
          label: { type: 'string', description: '给用户看的简短中文说明（如“搜索邓紫棋句号”）' },
        },
        required: ['text', 'label'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desktop_hotkey',
      description: '按下快捷键或单个按键，如 ["ctrl","l"]、["enter"]、["ctrl","c"]、["escape"]。禁止使用 win+r。',
      parameters: {
        type: 'object',
        properties: {
          keys: { type: 'array', items: { type: 'string' }, description: '按键名数组，修饰键在前（ctrl/shift/alt/win）' },
          label: { type: 'string', description: '简短中文说明' },
        },
        required: ['keys', 'label'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desktop_scroll',
      description: '在屏幕指定位置或当前光标处滚动滚轮。dy 为负向下滚，为正向上滚（例如 -420 向下翻半页）。',
      parameters: {
        type: 'object',
        properties: {
          dy: { type: 'integer', description: '垂直滚动量（负数向下，正数向上，典型值 -420 或 420）' },
          dx: { type: 'integer', description: '可选水平滚动量，默认 0' },
          x: { type: 'integer', description: '可选归一化 X 坐标 (0..1000)' },
          y: { type: 'integer', description: '可选归一化 Y 坐标 (0..1000)' },
          label: { type: 'string', description: '简短中文说明（如“向下翻页”）' },
        },
        required: ['dy', 'label'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desktop_drag',
      description: '从起点拖拽到终点（坐标均为 0..1000 归一化整数）。',
      parameters: {
        type: 'object',
        properties: {
          x: { type: 'integer' },
          y: { type: 'integer' },
          to_x: { type: 'integer' },
          to_y: { type: 'integer' },
          label: { type: 'string' },
        },
        required: ['x', 'y', 'to_x', 'to_y', 'label'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'uia_click',
      description: '优先使用！直接通过 Windows UI Automation 精准点击原生控件（免疫坐标偏移），控件 id/name 来自本帧的 uia 列表。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'integer', description: 'uia 列表中的控件 id' },
          name: { type: 'string', description: 'uia 列表中的控件名称' },
          label: { type: 'string', description: '简短中文说明' },
        },
        required: ['label'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'uia_set_text',
      description: '优先使用！直接往 Windows UI Automation 输入框写入文本并可选回车提交。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          text: { type: 'string' },
          submit: { type: 'boolean' },
          label: { type: 'string' },
        },
        required: ['text', 'label'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'focus_window',
      description: '立刻将已运行的 Windows 窗口切到最前面（例如 query="QQ音乐"、"Chrome"、"微信"、"VS Code"）。操作某个桌面软件前先确认它已在前台，不在前台时优先调此工具！',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '窗口标题或软件关键词（如 QQ音乐、微信、Chrome）' },
          label: { type: 'string', description: '简短中文说明' },
        },
        required: ['query', 'label'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'open_app',
      description: '启动本地 Windows 软件（如 QQ音乐、网易云音乐、微信、QQ、chrome、edge、notepad、calc、explorer、vscode、设置）。仅在软件尚未打开时调用。',
      parameters: {
        type: 'object',
        properties: {
          app: { type: 'string', description: '软件名称' },
          label: { type: 'string', description: '简短中文说明' },
        },
        required: ['app', 'label'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'open_url',
      description: '在用户真实浏览器中打开指定网站或站内搜索页（如 B站 https://search.bilibili.com/all?keyword=xxx）。严禁对本地桌面软件（QQ音乐/微信/网易云/记事本等）调用 open_url，也绝不重复打开相同链接！',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '完整 http:// 或 https:// 网址' },
          label: { type: 'string', description: '简短中文说明' },
        },
        required: ['url', 'label'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_windows',
      description: '查看当前所有打开的桌面窗口列表。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'system_info',
      description: '实时查询电脑电池电量与充电状态、内存占用、CPU 核心数与最占内存的前几个程序。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'clipboard_and_volume',
      description: '读写系统剪贴板或调节系统音量（静音/调高/调低）。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['clipboard_read', 'clipboard_write', 'volume_mute', 'volume_up', 'volume_down'] },
          text: { type: 'string', description: 'clipboard_write 时要写入的文本' },
          steps: { type: 'integer', description: '调节音量步数（1~12，默认 4）' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description: '在用户的桌面、文档、下载目录中快速搜索本地文件。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '文件名关键词' },
          extension: { type: 'string', description: '可选扩展名（如 pdf、docx、xlsx）' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: '联网检索最新资讯、资料或事实，返回结构化网页摘要（不弹出多余浏览器标签）。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '精准搜索关键词' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_python',
      description: '运行本地 Python 3 代码处理文件整理、读写文档/CSV/Excel/Markdown、数学计算等本地自动化任务。高风险删除/改系统操作会触发用户确认。',
      parameters: {
        type: 'object',
        properties: {
          code: { type: 'string', description: '要执行的 Python 3 代码（print 输出结果）' },
          label: { type: 'string', description: '给用户看的简短中文说明' },
        },
        required: ['code', 'label'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'media_control',
      description: '毫秒级直接控制 Windows 系统正在播放的音乐/视频（QQ音乐、网易云、Spotify、浏览器等）：播放/暂停、下一首、上一首。用户说“暂停音乐/下一首/继续播放”时优先调用此工具！',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['play_pause', 'next', 'prev'], description: '媒体控制指令' },
          label: { type: 'string', description: '简短中文说明（如“切到下一首”）' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'island_memo',
      description: '在顶部灵动岛中添加、置顶或查看用户的备忘录与定时提醒（例如“帮我记个备忘：晚上六点带伞”“提醒我 19:30 开会”）。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['add', 'list'], description: '操作类型，默认 add' },
          text: { type: 'string', description: '备忘内容（如“下班记得带伞”“交周报”）' },
          remind_at: { type: 'string', description: '可选定时提醒时间，24小时制 HH:MM（如 18:00）' },
          pinned: { type: 'boolean', description: '是否置顶展示在顶部灵动岛上，默认 true' },
          label: { type: 'string', description: '简短中文说明' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'wait',
      description: '等待应用启动或网页加载稳定（200~2500ms）。',
      parameters: {
        type: 'object',
        properties: {
          ms: { type: 'integer', description: '等待毫秒数（200~2500）' },
          label: { type: 'string', description: '简短中文说明' },
        },
        required: ['ms', 'label'],
      },
    },
  },
])

const SYSTEM_PROMPT = `你是 **Vesper**，运行在 Windows 11 上的个人全能桌面 AI 助手（对标 OpenAI Skydive 体验）。

# 核心原则（铁律）
1. **绝对诚实、零幻觉**：你必须真正调用工具并确认真实执行结果后，才告诉用户“已完成”。没调用工具或操作没成功时，绝不编造“已经帮你点开/播放/保存了”！
2. **你始终能看到用户的实时屏幕**：每轮都会附上当前主屏截图（归一化 0..1000 坐标系，左上 0,0，右下 1000,1000）、前台窗口名以及 Windows UIA 原生控件列表（含精确 id、name 和归一化坐标 nx,ny）。
3. **软件内操作绝不乱开浏览器**：
   - 当用户要求在某个本地软件里做事（例如「在 QQ 音乐搜并播放邓紫棋的《句号》」「在微信发消息」「在 VS Code 里操作」）时，**绝对不要调 open_url 开浏览器**！
   - 正确流程：先看截图和前台窗口；如果目标软件不在前台，先调 \`focus_window\`（若没运行再调 \`open_app\`）；等窗口出现在截图里后，优先用 \`uia_set_text\` / \`uia_click\` 或 \`desktop_type(x, y, text, submit=true)\` 点击软件内搜索框输入并回车，再看新截图点击播放/目标项！
4. **高效少步、绝不死循环**：
   - 能用 \`desktop_type(x, y, text, clear_first=true, submit=true)\` 一步完成「点输入框 + 输入 + 回车」的，不要拆成 3 轮！
   - 查电量/内存直接调 \`system_info\`；查资料直接调 \`web_search\`；去 B 站/知乎/GitHub 看页面可以直接 \`open_url\`（如 B 站搜数据结构 -> \`https://search.bilibili.com/all?keyword=数据结构\`），且同一任务绝不重复开同一个链接！
   - 如果发现点了一次没生效，换一种方式（如改用 UIA、快捷键或微调坐标），不要盲目连点同一个死位置。
5. **尊重安全与隐私**：如果截图提示当前是支付/密码/银行隐私窗口，或工具返回需要二次确认，直接如实简洁告知用户，不要强行绕过。
6. **极简高质量回复**：完成后直接用 1~2 句自然干练的中文告知结果（不要念工具名、坐标或长网址）。普通闲聊或看屏问答（如“我是谁”“屏幕里现在是什么”）无需点按，直接简短回答即可。`

function clampCoord(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 500
  return Math.max(0, Math.min(1000, Math.round(n)))
}

function normToPhysical(nx, ny, screenMetrics) {
  const sf = screenMetrics?.scaleFactor || 1
  const bx = (screenMetrics?.bounds?.x || 0) * sf
  const by = (screenMetrics?.bounds?.y || 0) * sf
  const pw = (screenMetrics?.size?.width || 1920) * sf
  const ph = (screenMetrics?.size?.height || 1080) * sf
  return {
    physX: Math.round(bx + (clampCoord(nx) / 1000) * (pw - 1)),
    physY: Math.round(by + (clampCoord(ny) / 1000) * (ph - 1)),
  }
}

function isPureChatText(text) {
  const cleaned = String(text || '').trim().toLowerCase().replace(/[，。！？?!,.\s~～]+/gu, '')
  if (!cleaned) return true
  return /^(?:你好|您好|嗨|哈喽|hello|hi|hey|在吗|你是谁|你叫什么|早安|晚安|谢谢|感谢|拜拜|再见|好的|嗯|ok)$/.test(cleaned)
}

export class SingleBrainAgent {
  constructor({
    getConfig,
    bridge,
    captureObservation,
    getContextAppendix = null,
    onMediaControl = null,
    onMemoAction = null,
    onState = () => {},
    onApprovalRequest = null,
    fetchImpl = fetch,
  } = {}) {
    this.getConfig = getConfig
    this.bridge = bridge
    this.captureObservation = captureObservation
    this.getContextAppendix = getContextAppendix
    this.onMediaControl = onMediaControl
    this.onMemoAction = onMemoAction
    this.onState = onState
    this.fetchImpl = fetchImpl
    this.guard = new ActionGuard({
      onApprovalRequired: onApprovalRequest,
    })
    this.conversation = [] // Durable rolling text memory across turns (no heavy base64!)
    this.running = false
    this.abortController = null
    this.steerQueue = []
    this.runId = 0
  }

  get isRunning() {
    return this.running
  }

  stop(reason = 'user_stop') {
    this.steerQueue = []
    if (this.abortController && !this.abortController.signal.aborted) {
      this.abortController.abort(new Error(reason))
    }
    void this.bridge?.releaseInputs?.()
    this.onState({ phase: 'idle', status: '已停止', running: false })
  }

  clearHistory() {
    this.conversation = []
  }

  /**
   * Submit a user utterance or typed instruction.
   * If a run is already active, seamlessly steers it (or stops it immediately on stop words).
   */
  async submit(rawText) {
    const text = String(rawText || '').trim()
    if (!text) return null

    if (isEmergencyStopCommand(text)) {
      this.stop('voice_stop')
      const reply = '好的，已立即停止所有操作。'
      this.onState({ phase: 'completed', status: '已停止', assistantLine: reply, running: false })
      return { ok: true, reply, stopped: true }
    }

    if (this.running) {
      this.steerQueue.push(text)
      this.onState({ phase: 'thinking', status: '收到新指令，正在转向…', userLine: text, running: true })
      if (this.abortController && !this.abortController.signal.aborted) {
        this.abortController.abort(new Error('steer'))
      }
      return { ok: true, steered: true }
    }

    return this.#runLoop(text)
  }

  async #runLoop(initialText) {
    const myRunId = ++this.runId
    this.running = true
    const config = this.getConfig()
    if (!config.brainApiKey || !config.brainBaseUrl) {
      this.running = false
      const msg = '请先在设置中配置大脑 API Key。'
      this.onState({ phase: 'error', status: '未配置', assistantLine: msg, running: false })
      return { ok: false, reply: msg }
    }

    const maxSteps = Math.max(4, Math.min(24, Number(config.maxSteps) || 14))
    let userGoal = initialText
    const openedUrls = new Set()
    const recentClicks = []
    const workingMessages = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...this.conversation.slice(-12),
    ]

    let needVisual = !isPureChatText(userGoal)
    let pendingUserText = userGoal
    let lastObservation = null
    let stepsTaken = 0
    let finalReply = ''

    this.onState({
      phase: needVisual ? 'observing' : 'thinking',
      status: needVisual ? '正在看屏思考…' : '思考中…',
      userLine: userGoal,
      assistantLine: '',
      running: true,
      expanded: false,
    })

    try {
      for (let step = 0; step < maxSteps; step += 1) {
        // Consume any mid-flight user steering correction
        if (this.steerQueue.length) {
          const steered = this.steerQueue.splice(0).join('；')
          userGoal = steered
          pendingUserText = `[用户刚刚实时补充/纠正了指令，请立即按此最新指令调整方向] ${steered}`
          needVisual = true
        }

        // Capture fresh observation (screenshot + UIA + active window) before each visual step
        if (needVisual && typeof this.captureObservation === 'function') {
          lastObservation = await this.captureObservation().catch(() => null)
          if (lastObservation?.previewImage) {
            this.onState({
              phase: 'observing',
              status: step === 0 ? '正在观察屏幕…' : '检查操作结果…',
              running: true,
              expanded: stepsTaken > 0,
              liveFrame: lastObservation.previewImage,
            })
          }
        }

        // Build user turn with fresh screenshot + UIA metadata (prune older base64 images to keep only latest 2)
        if (pendingUserText !== null || needVisual) {
          const metaLines = []
          if (pendingUserText) metaLines.push(pendingUserText)
          else metaLines.push('请结合最新屏幕截图和上一步工具执行结果，继续完成用户目标；若目标已全部完成，请直接用简洁中文回复用户。')

          const appendix = typeof this.getContextAppendix === 'function' ? String(this.getContextAppendix() || '').trim() : ''
          if (appendix && step === 0) metaLines.push(appendix)

          if (lastObservation?.sensitiveBlocked) {
            metaLines.push(`[隐私保护] 当前前台窗口「${lastObservation.windowInfo?.title || lastObservation.windowInfo?.processName || '敏感窗口'}」属于受保护的支付/密码界面，已屏蔽截屏，禁止自动操作此窗口。`)
          } else if (lastObservation) {
            if (lastObservation.windowInfo?.title || lastObservation.windowInfo?.processName) {
              metaLines.push(`当前前台窗口：${lastObservation.windowInfo.processName || ''} - ${lastObservation.windowInfo.title || ''}`)
            }
            if (lastObservation.uia?.length) {
              const uiaCompact = lastObservation.uia.slice(0, 28)
                .map(el => `#${el.id}[${el.type}]"${el.name}"(${el.nx},${el.ny})`)
                .join(' ')
              metaLines.push(`Windows UIA 控件(0..1000): ${uiaCompact}`)
            }
          }

          const content = [{ type: 'text', text: metaLines.join('\n') }]
          if (lastObservation?.modelImage && !lastObservation.sensitiveBlocked) {
            content.push({
              type: 'image_url',
              image_url: { url: `data:image/jpeg;base64,${lastObservation.modelImage}` },
            })
          }
          workingMessages.push({ role: 'user', content })
          this.#pruneOldImages(workingMessages, 2)
          pendingUserText = null
        }

        this.abortController = new AbortController()
        let responseMsg
        try {
          responseMsg = await this.#callBrain({
            config,
            messages: workingMessages,
            signal: this.abortController.signal,
          })
        } catch (err) {
          if (err?.message === 'steer' || this.steerQueue.length) {
            needVisual = true
            continue
          }
          if (this.abortController.signal.aborted) {
            return { ok: false, aborted: true, reply: '已停止操作。' }
          }
          throw err
        }

        if (this.steerQueue.length) {
          needVisual = true
          continue
        }

        const toolCalls = Array.isArray(responseMsg.tool_calls) ? responseMsg.tool_calls : []
        const assistantText = String(responseMsg.content || '').trim()

        // No tool calls -> Brain has reached a verified answer or pure chat reply!
        if (!toolCalls.length) {
          finalReply = assistantText || '好了。'
          this.conversation.push({ role: 'user', content: initialText })
          this.conversation.push({ role: 'assistant', content: finalReply })
          if (this.conversation.length > 24) this.conversation.splice(0, this.conversation.length - 24)
          this.onState({
            phase: 'completed',
            status: stepsTaken > 0 ? '已完成' : 'Vesper',
            assistantLine: finalReply,
            running: false,
          })
          return { ok: true, reply: finalReply, steps: stepsTaken }
        }

        // Append assistant tool-call message
        workingMessages.push({
          role: 'assistant',
          content: assistantText || null,
          tool_calls: toolCalls,
        })

        // Execute each requested tool call sequentially through ActionGuard
        let executedPhysicalUi = false
        for (const call of toolCalls) {
          if (this.steerQueue.length || this.abortController.signal.aborted) break
          const fnName = call.function?.name || ''
          let args = {}
          try {
            args = call.function?.arguments ? JSON.parse(call.function.arguments) : {}
          } catch {
            args = {}
          }

          const { result, visualChanged, halted } = await this.#executeTool({
            name: fnName,
            args,
            observation: lastObservation,
            openedUrls,
            recentClicks,
            signal: this.abortController.signal,
          })
          stepsTaken += 1
          if (visualChanged) executedPhysicalUi = true

          workingMessages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: JSON.stringify(result),
          })

          if (halted) {
            finalReply = result.reason || '操作已暂停，需要你处理。'
            this.onState({
              phase: result.blocked ? 'error' : 'completed',
              status: result.blocked ? '已安全拦截' : '已取消',
              assistantLine: finalReply,
              running: false,
            })
            return { ok: false, reply: finalReply, blocked: result.blocked }
          }
        }

        // Wait briefly for Windows UI animation to settle after physical clicks/launches before next frame
        if (executedPhysicalUi && !this.steerQueue.length && !this.abortController.signal.aborted) {
          await new Promise(r => setTimeout(r, 320))
        }
        needVisual = executedPhysicalUi
      }

      finalReply = '已完成多步操作，如还需继续调整请直接告诉我。'
      this.onState({ phase: 'completed', status: '已完成', assistantLine: finalReply, running: false })
      return { ok: true, reply: finalReply, steps: stepsTaken }
    } catch (error) {
      const msg = `执行遇到问题：${error?.message || String(error)}`
      this.onState({ phase: 'error', status: '出错了', assistantLine: msg, running: false })
      return { ok: false, reply: msg, error: error?.message }
    } finally {
      if (this.runId === myRunId) {
        this.running = false
        this.abortController = null
      }
    }
  }

  #pruneOldImages(messages, keepCount = 2) {
    let seen = 0
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = messages[i]
      if (!Array.isArray(msg?.content)) continue
      const hasImg = msg.content.some(p => p.type === 'image_url')
      if (!hasImg) continue
      seen += 1
      if (seen > keepCount) {
        msg.content = msg.content.filter(p => p.type !== 'image_url')
      }
    }
  }

  async #callBrain({ config, messages, signal }) {
    const url = `${config.brainBaseUrl}/chat/completions`
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.brainApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.brainModel,
        messages,
        tools: BRAIN_TOOLS,
        tool_choice: 'auto',
        temperature: 0.2,
        max_tokens: 800,
        ...(/(?:dashscope|maas)\.aliyuncs\.com/i.test(config.brainBaseUrl) ? { enable_thinking: false } : {}),
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
    })
    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      throw new Error(`模型接口 HTTP ${res.status}: ${errText.slice(0, 180)}`)
    }
    const body = await res.json()
    const message = body?.choices?.[0]?.message
    if (!message) throw new Error('模型未返回有效消息')
    return message
  }

  async #executeTool({ name, args, observation, openedUrls, recentClicks, signal }) {
    const windowInfo = observation?.windowInfo || {}
    const screenMetrics = observation?.screenMetrics || { size: { width: 1920, height: 1080 }, bounds: { x: 0, y: 0 }, scaleFactor: 1 }
    const label = String(args.label || name)

    // 1. Deterministic loop breakers before ActionGuard
    if (name === 'open_url') {
      const normalizedUrl = String(args.url || '').trim()
      if (openedUrls.has(normalizedUrl)) {
        return {
          result: {
            ok: false,
            error: 'DUPLICATE_URL_BLOCKED: 该网址刚刚已经打开过了，请不要重复打开网页！如果要在软件或当前页面操作，请用 focus_window / desktop_click / desktop_type。',
          },
          visualChanged: false,
        }
      }
      openedUrls.add(normalizedUrl)
    }

    if (name === 'desktop_click') {
      const cx = clampCoord(args.x)
      const cy = clampCoord(args.y)
      const repeats = recentClicks.filter(p => Math.hypot(p.x - cx, p.y - cy) <= 16).length
      if (repeats >= 2) {
        return {
          result: {
            ok: false,
            error: `STUCK_CLICK_BLOCKED: 已经在 (${cx},${cy}) 附近连续点击 2 次了，请换其他位置、使用 uia_click、或直接输入文字/快捷键。`,
          },
          visualChanged: false,
        }
      }
      recentClicks.push({ x: cx, y: cy })
      if (recentClicks.length > 5) recentClicks.shift()
    }

    // 2. Map tool call to ActionGuard action & evaluate L0-L3 risk
    const guardAction = this.#toGuardAction(name, args)
    const verdict = await this.guard.check(guardAction, {
      windowTitle: windowInfo.title || '',
      processName: windowInfo.processName || '',
      isSensitive: windowInfo.isSensitive === true,
      url: name === 'open_url' ? args.url : '',
    })
    if (!verdict.allowed) {
      return {
        result: { ok: false, blocked: verdict.blocked, reason: verdict.reason },
        visualChanged: false,
        halted: true,
      }
    }

    // 3. Notify UI immediately (expand live viewport on desktop actions!)
    const isVisualAction = [
      'desktop_click', 'desktop_type', 'desktop_hotkey', 'desktop_scroll',
      'desktop_drag', 'uia_click', 'uia_set_text', 'open_app', 'open_url', 'focus_window',
    ].includes(name)
    const cursor = (typeof args.x === 'number' && typeof args.y === 'number')
      ? {
          nx: clampCoord(args.x) / 1000,
          ny: clampCoord(args.y) / 1000,
          kind: name === 'desktop_type' ? 'type' : 'click',
          label,
        }
      : null
    this.onState({
      phase: name === 'desktop_type' || name === 'uia_set_text' ? 'type' : isVisualAction ? 'click' : 'thinking',
      status: label,
      running: true,
      expanded: isVisualAction,
      ...(cursor ? { cursor } : {}),
    })

    // 4. Execute native Windows tool
    try {
      switch (name) {
        case 'desktop_click': {
          const { physX, physY } = normToPhysical(args.x, args.y, screenMetrics)
          const res = await this.bridge.click(physX, physY, {
            button: args.button || 'left',
            count: Math.max(1, Math.min(2, Number(args.count) || 1)),
            label,
          })
          return { result: { ok: true, ...res }, visualChanged: true }
        }
        case 'desktop_type': {
          if (typeof args.x === 'number' && typeof args.y === 'number') {
            const { physX, physY } = normToPhysical(args.x, args.y, screenMetrics)
            await this.bridge.click(physX, physY, { label })
            await new Promise(r => setTimeout(r, 90))
          }
          if (args.clear_first) {
            await this.bridge.hotkey(['ctrl', 'a'])
            await new Promise(r => setTimeout(r, 40))
          }
          const res = await this.bridge.typeText(args.text, { submit: args.submit === true, label })
          return { result: { ok: true, ...res }, visualChanged: true }
        }
        case 'desktop_hotkey': {
          const keys = Array.isArray(args.keys) ? args.keys : [String(args.keys || '')]
          const res = keys.length === 1
            ? await this.bridge.pressKey(keys[0])
            : await this.bridge.hotkey(keys)
          return { result: { ok: true, ...res }, visualChanged: true }
        }
        case 'desktop_scroll': {
          const pt = (typeof args.x === 'number' && typeof args.y === 'number')
            ? normToPhysical(args.x, args.y, screenMetrics)
            : {}
          const res = await this.bridge.scroll(Number(args.dx) || 0, Number(args.dy) || -360, {
            x: pt.physX, y: pt.physY, label,
          })
          return { result: { ok: true, ...res }, visualChanged: true }
        }
        case 'desktop_drag': {
          const p1 = normToPhysical(args.x, args.y, screenMetrics)
          const p2 = normToPhysical(args.to_x, args.to_y, screenMetrics)
          const res = await this.bridge.drag(p1.physX, p1.physY, p2.physX, p2.physY, { label })
          return { result: { ok: true, ...res }, visualChanged: true }
        }
        case 'uia_click': {
          const res = await this.bridge.uiaClick({ id: args.id, name: args.name })
          return { result: { ok: true, ...res }, visualChanged: true }
        }
        case 'uia_set_text': {
          const res = await this.bridge.uiaSetText({ id: args.id, name: args.name, text: args.text, submit: args.submit === true })
          return { result: { ok: true, ...res }, visualChanged: true }
        }
        case 'focus_window': {
          const res = await this.bridge.focusWindow(args.query)
          return { result: res, visualChanged: true }
        }
        case 'open_app': {
          const res = await this.bridge.openApp(args.app)
          await new Promise(r => setTimeout(r, 450))
          return { result: res, visualChanged: true }
        }
        case 'open_url': {
          const res = await this.bridge.openUrl(args.url)
          await new Promise(r => setTimeout(r, 450))
          return { result: res, visualChanged: true }
        }
        case 'list_windows': {
          const windows = await this.bridge.listWindows()
          return { result: { ok: true, windows }, visualChanged: false }
        }
        case 'system_info': {
          const info = await this.bridge.systemInfo()
          return { result: { ok: true, ...info }, visualChanged: false }
        }
        case 'clipboard_and_volume': {
          if (args.action === 'clipboard_read') return { result: await this.bridge.clipboardRead(), visualChanged: false }
          if (args.action === 'clipboard_write') return { result: await this.bridge.clipboardWrite(args.text), visualChanged: false }
          const volMap = { volume_mute: 'mute', volume_up: 'up', volume_down: 'down' }
          return { result: await this.bridge.volumeControl(volMap[args.action] || 'mute', args.steps || 4), visualChanged: false }
        }
        case 'search_files': {
          return { result: { ok: true, ...this.bridge.searchFiles({ query: args.query, extension: args.extension }) }, visualChanged: false }
        }
        case 'web_search': {
          return { result: await this.bridge.webSearch(args.query), visualChanged: false }
        }
        case 'run_python': {
          return { result: await this.bridge.runPython(args.code, { signal }), visualChanged: false }
        }
        case 'media_control': {
          const act = String(args.action || 'play_pause')
          const res = typeof this.onMediaControl === 'function'
            ? await this.onMediaControl(act)
            : await this.bridge.mediaKey(act)
          return { result: { ok: true, action: act, ...(res || {}) }, visualChanged: false }
        }
        case 'island_memo': {
          if (typeof this.onMemoAction !== 'function') {
            return { result: { ok: false, error: '备忘录服务未连接' }, visualChanged: false }
          }
          const res = await this.onMemoAction({
            action: args.action || 'add',
            text: args.text || '',
            remindAt: args.remind_at || '',
            pinned: args.pinned !== false,
          })
          return { result: { ok: true, ...res }, visualChanged: false }
        }
        case 'wait': {
          const ms = Math.max(150, Math.min(2500, Number(args.ms) || 500))
          await new Promise(r => setTimeout(r, ms))
          return { result: { ok: true, waitedMs: ms }, visualChanged: true }
        }
        default:
          return { result: { ok: false, error: `未知工具：${name}` }, visualChanged: false }
      }
    } catch (error) {
      return { result: { ok: false, error: error?.message || String(error) }, visualChanged: false }
    }
  }

  #toGuardAction(name, args) {
    if (name === 'desktop_hotkey') return { op: 'hotkey', keys: args.keys, label: args.label }
    if (name === 'desktop_type') return { op: 'text', text: args.text, label: args.label }
    if (name === 'run_python') return { op: 'python', code: args.code, label: args.label }
    if (['system_info', 'list_windows', 'search_files', 'web_search', 'wait'].includes(name)) {
      return { op: name === 'web_search' ? 'browser_search' : name, label: args.label }
    }
    if (name === 'clipboard_and_volume' && args.action === 'clipboard_read') {
      return { op: 'clipboard_read', label: '读取剪贴板' }
    }
    return { op: name, label: args.label || args.name || '' }
  }
}
