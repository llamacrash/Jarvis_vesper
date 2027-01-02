/**
 * Vesper 150ms Semantic Master Router (四轨语义总控大脑 + 纯闲聊零误触发守卫)
 *
 * Dynamically routes every user utterance to the optimal Vesper execution track:
 *   - Track C: chat (pure conversation / identity / general Q&A -> voice frontend ONLY, 0 desktop trigger!)
 *   - Track 0: open_app / open_url (instant native launch in user's real browser/apps)
 *   - Track 1: os_tool / os_code (Agent S3 Native Coding + Windows OS primitives)
 *   - Track 2: browser_research / browser_interact (Parallel Playwright / Real Chrome CDP)
 *   - Track 3: gui_skydive (UIA-augmented visual desktop agent with [0,1000] grounding)
 */

const VALID_TRACKS = new Set([
  'chat',
  'os_tool',
  'os_code',
  'browser_research',
  'browser_interact',
  'open_app',
  'open_url',
  'gui_skydive',
])

const VALID_OS_TOOLS = new Set([
  'system_info',
  'clipboard_read',
  'clipboard_write',
  'list_windows',
  'focus_window',
  'volume_control',
  'search_files',
])

const ACTION_OR_SCREEN_HINT = /(?:打开|启动|关闭|切到|切换|点击|点一下|双击|右键|滚动|滑动|输入|打字|搜索|搜一下|查一下|调研|屏幕|画面|当前页面|这个页面|这个窗口|框出|标出|圈出|截图|浏览器|网页|桌面|文件|文件夹|表格|文档|pdf|excel|word|ppt|剪贴板|音量|静音|内存|cpu|电量|电池|多少电|微信|b站|哔哩哔哩|百度|知乎|github|vscode|qq音乐|网易云|代码|脚本|运行|执行|报错|错误|帮我看|看看我|看看这|保存|删除|重命名|整理|播放)/iu

/**
 * Deterministic 0ms guard for pure conversation / greetings / identity Q&A.
 * Prevents background desktop/browser engines from firing on casual speech (eliminates black box popups & double speech).
 */
export function matchPureChat(rawText) {
  const text = String(rawText || '').trim()
  if (!text) return true
  if (ACTION_OR_SCREEN_HINT.test(text)) return false
  const compact = text.toLowerCase().replace(/[，。！？?!,.'’\s~～]+/gu, '')
  if (!compact) return true
  return [
    /^(?:你好|您好|嗨|哈喽|hello|hi|hey|早安|早上好|中午好|下午好|晚上好|晚安|在吗|在不在|vesper|维斯珀)+[呀啊呢哦嘛啦]*$/u,
    /^(?:请问)?(?:你|您)(?:是谁|叫什么|叫什么名字|是什么|是干嘛的|能干嘛|能做什么|会做什么|来自哪里|是谁做的)[呀啊呢哦嘛啦]*$/u,
    /^(?:whoareyou|whatsyourname|whatareyou|introduceyourself)$/u,
    /^(?:谢谢|感谢|多谢|辛苦了|好的谢谢|没啥|没事|算了|退出|不用了|先这样|没事了|哈哈+|呵呵+|嗯+|哦+|ok|okay|thanks|thankyou)[呀啊呢哦嘛啦吧]*$/u,
  ].some(re => re.test(compact))
}

/**
 * Deterministic 0ms check for visual screen-reading questions & direct GUI actions
 * that MUST go straight to Skydive so the model actually sees the user's screen.
 */
export function isDirectVisualDirective(rawText) {
  const text = String(rawText || '').trim()
  if (!text || text.length > 90) return false
  if (/^(?:点一下|点击|双击|右键|往下滑|往上滑|向下滚|向上滚|滚动|输入|打字|按回车|按下|框出|标出|圈出|指给我看|屏幕上的?|这里|那里)/iu.test(text)) {
    return true
  }
  if (/(?:搜索框|搜索栏|输入框|文本框|地址栏|聊天框)(?:里|中)?(?:输入|打字|写|填|点)/iu.test(text)) {
    return true
  }
  if (/(?:看看我(?:的)?屏幕|我屏幕上|屏幕(?:上|里)(?:现在|目前)?(?:是|有|开着)什么|帮我看一下(?:屏幕|当前|这个页面|这段报错|这个错)|看看(?:当前|这个)(?:屏幕|页面|窗口|界面)|你能看到我(?:的)?屏幕吗|看得到我(?:的)?屏幕吗)/iu.test(text)) {
    return true
  }
  return false
}

/**
 * Deterministic 0ms pre-router for unambiguous instant OS queries (no LLM latency needed).
 */
export function matchInstantOsTool(rawText) {
  const text = String(rawText || '').trim()
  if (!text || text.length > 90) return null

  if (/(?:电量|电池|还有多少电|剩多少电|电还剩多少|内存|cpu|系统资源|卡不卡|电脑状态|什么程序最占内存|占内存)/iu.test(text)
    && !/(?:查一下|搜一下|百度|网页|买|推荐)/iu.test(text)) {
    return { track: 'os_tool', tool: 'system_info', args: {} }
  }
  if (/(?:读一下|看看|查看|念一下)?剪贴板(?:里有什么|的内容|是什么)?/iu.test(text)
    && !/(?:整理|保存|写入|表格|翻译|总结)/iu.test(text)) {
    return { track: 'os_tool', tool: 'clipboard_read', args: {} }
  }
  if (/(?:静音|取消静音|关掉声音|声音关了)/iu.test(text) && text.length <= 20) {
    return { track: 'os_tool', tool: 'volume_control', args: { action: 'mute' } }
  }
  if (/(?:音量|声音)(?:调大|大一点|高一点|加一点|放大)/iu.test(text) && text.length <= 24) {
    return { track: 'os_tool', tool: 'volume_control', args: { action: 'up', steps: 5 } }
  }
  if (/(?:音量|声音)(?:调小|小一点|低一点|减一点|放轻)/iu.test(text) && text.length <= 24) {
    return { track: 'os_tool', tool: 'volume_control', args: { action: 'down', steps: 5 } }
  }
  if (/(?:现在|当前)?打开了哪些窗口|有哪些窗口|窗口列表/iu.test(text)) {
    return { track: 'os_tool', tool: 'list_windows', args: {} }
  }
  const switchWin = /^(?:帮我)?(?:切回|切换到|切到|把)(.+?)(?:窗口|放前面|切出来)$/iu.exec(text)
  if (switchWin && switchWin[1].trim().length >= 1) {
    return { track: 'os_tool', tool: 'focus_window', args: { query: switchWin[1].trim() } }
  }
  const findFile = /(?:找一下|搜一下|查找|找)(?:我)?(?:电脑|桌面|本地|下载|文档)(?:里|上|中)?(?:的|关于)?(.+?)(?:文件|文档|资料)?$/iu.exec(text)
  if (findFile && /(?:文件|pdf|docx|xlsx|csv|txt|md|ppt|图片|视频)/iu.test(text)
    && !/(?:整理|归类|移动|重命名|删除|生成|写|保存|转换|统计|最大)/iu.test(text)) {
    const rawQ = findFile[1].replace(/(?:所有的?|全部|最近|那个|文件|文档)/gu, '').trim()
    const extMatch = /\b(pdf|docx?|xlsx?|csv|txt|md|pptx?|png|jpg|mp4|zip)\b/i.exec(text)
    return {
      track: 'os_tool',
      tool: 'search_files',
      args: {
        query: extMatch && rawQ.toLowerCase() === extMatch[1].toLowerCase() ? '' : rawQ,
        extension: extMatch ? extMatch[1].toLowerCase() : '',
      },
    }
  }
  return null
}

export class VesperSemanticRouter {
  constructor({ modelPool, logger = null } = {}) {
    this.modelPool = modelPool
    this.logger = logger
  }

  /**
   * Classify user request into the optimal execution track in ~150-300ms using qwen-flash.
   * Pure chat returns { track: 'chat' } so desktop automation never misfires.
   */
  async route(rawText, { contextText = '', activeWindow = null, signal } = {}) {
    const text = String(rawText || '').trim()
    if (!text) return { track: 'chat', source: 'empty' }

    // 0ms pure conversation guard -> keep desktop 100% quiet
    if (matchPureChat(text)) {
      return { track: 'chat', source: 'instant_chat' }
    }

    // 0ms deterministic instant OS tools
    const instant = matchInstantOsTool(text)
    if (instant) return { ...instant, source: 'instant' }

    // Direct visual click/scroll/annotate/screen-reading directives go straight to Skydive
    if (isDirectVisualDirective(text)) {
      return { track: 'gui_skydive', source: 'direct_visual' }
    }

    if (!this.modelPool?.isConfigured?.('router')) {
      return { track: 'gui_skydive', source: 'unconfigured_fallback' }
    }

    const winLine = activeWindow?.title
      ? `当前前台窗口：${activeWindow.processName || ''} - ${activeWindow.title}`
      : ''

    try {
      const { json, elapsedMs } = await this.modelPool.chatJson({
        role: 'router',
        signal,
        maxTokens: 200,
        timeoutMs: 3800,
        messages: [
          {
            role: 'system',
            content: [
              '你是 Vesper 桌面助手的极速意图路由器，必须在 1 轮内将用户指令精准路由到最佳执行轨道，严格输出 JSON：',
              '可选 track：',
              '0. "chat"：纯闲聊、打招呼、问你是谁、情感交流、常识问答（不需要看屏幕，也不需要操作电脑或联网搜索）。',
              '1. "os_tool"：本地即时系统工具，tool 限于 ["system_info","clipboard_read","clipboard_write","list_windows","focus_window","volume_control","search_files"]，附 args。',
              '2. "os_code"：用 Python 脚本 1 秒搞定的本地任务：整理/分类/批量重命名文件、读写/统计/转换桌面或本地文档(TXT/CSV/Excel/Markdown/Word/PDF/JSON)、处理剪贴板内容存表格、压缩解压、查看/统计磁盘或进程。附 goal（清晰任务描述）。',
              '3. "browser_research"：用户明确要求联网调研多篇资料、做对比总结、查最新新闻或写调研报告时才选！附 topic、openTopInBrowser(布尔)、saveReport(布尔)。',
              '4. "browser_interact"：需要操作/读取用户当前正在看的已登录网页表单或提取结构化页面数据时选。附 goal、url(可选)。',
              '5. "open_app"：单纯打开本地软件（附 app 名称）。',
              '6. "open_url"：打开特定网站或直接去某指定站内搜索（例如去 B 站搜数据结构 -> https://search.bilibili.com/all?keyword=数据结构，附 url 与 label）。',
              '7. "gui_skydive"：需要在屏幕上真正看图并点击/打字/操作桌面软件或当前已打开的浏览器界面、框选标注屏幕、或看当前屏幕内容回答用户视觉问题。',
              '核心决策铁律：',
              '- 纯聊天/问身份/常识问题，才选 "chat"！若用户是在追问操作结果、催促或确认上一步（如“页面怎么没跳转”“不然呢”“我不是说了吗”“怎么没动”“继续”），绝对不能选 chat，必须选 "gui_skydive"！',
              '- 用户说“打开浏览器搜索XX / 打开某网站 / 在当前页面搜索 / 点某个按钮 / 看看我屏幕上是什么”，绝对不要选 browser_research，优先选 gui_skydive 或精准站内 open_url！',
              '- 若用户要求在桌面客户端软件（如 QQ音乐、网易云音乐、微信、QQ、WPS、VS Code）里面搜索、播放歌曲或操作界面，绝对不要选 open_url，必须选 "gui_skydive"！',
              '- 选 os_tool 时，focus_window 必须提供非空 args.query，clipboard_write 必须提供非空 args.text；若用户只说“退出/算了”绝不要选 focus_window！',
              '- 凡是本地文件整理/表格处理，优先选 os_code；凡是系统窗口/音量/剪贴板/内存查询，优先选 os_tool。',
              '只输出合法 JSON 对象，例如：{"track":"chat"} 或 {"track":"gui_skydive"}',
            ].join('\n'),
          },
          {
            role: 'user',
            content: `${winLine ? `${winLine}\n` : ''}${contextText ? `最近上下文：\n${contextText}\n` : ''}用户指令：${text}`,
          },
        ],
      })

      const track = String(json?.track || '').trim()
      if (!VALID_TRACKS.has(track)) return { track: 'gui_skydive', source: 'invalid_track_fallback' }
      if (track === 'os_tool') {
        const toolName = String(json?.tool || '')
        if (!VALID_OS_TOOLS.has(toolName)) {
          return { track: 'os_code', goal: text, source: 'router_coerce', elapsedMs }
        }
        if (toolName === 'focus_window' && !String(json?.args?.query || '').trim()) {
          return { track: 'gui_skydive', source: 'missing_focus_query_fallback', elapsedMs }
        }
        if (toolName === 'clipboard_write' && !String(json?.args?.text || '').trim()) {
          return { track: 'gui_skydive', source: 'missing_clipboard_text_fallback', elapsedMs }
        }
      }
      this.logger?.info('vesper.semantic_route', { track, elapsedMs })
      return { ...json, track, source: 'llm_router', elapsedMs }
    } catch (error) {
      this.logger?.warn('vesper.semantic_route_failed', { error: error.message })
      return { track: 'gui_skydive', source: 'router_error_fallback' }
    }
  }
}
