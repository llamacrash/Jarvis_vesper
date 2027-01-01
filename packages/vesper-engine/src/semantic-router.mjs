/**
 * Vesper 150ms Semantic Master Router (四轨语义总控大脑)
 *
 * Replaces rigid hardcoded regex matching with a sub-second structured intent
 * classifier powered by qwen-flash (~154ms), dynamically routing every user
 * utterance to the optimal Vesper 2.0 execution track:
 *   - Track 0: open_app / open_url (instant native launch)
 *   - Track 1: os_tool / os_code (Agent S3 Native Coding + Windows OS primitives)
 *   - Track 2: browser_research / browser_interact (Parallel Playwright / Real Chrome CDP)
 *   - Track 3: gui_skydive (UIA-augmented visual desktop agent)
 */

const VALID_TRACKS = new Set([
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

/**
 * Deterministic 0ms pre-router for unambiguous instant OS queries (no LLM latency needed).
 */
export function matchInstantOsTool(rawText) {
  const text = String(rawText || '').trim()
  if (!text || text.length > 90) return null

  if (/(?:内存|cpu|系统资源|卡不卡|电脑状态|什么程序最占内存|占内存)/iu.test(text)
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

/**
 * Heuristic check for obviously visual/in-app GUI directives that should go straight to Skydive
 * without spending an extra 150ms router call.
 */
export function isDirectVisualDirective(rawText) {
  const text = String(rawText || '').trim()
  if (!text || text.length > 60) return false
  return /^(?:点一下|点击|双击|右键|往下滑|往上滑|向下滚|向上滚|滚动|输入|打字|按回车|按下|框出|标出|圈出|指给我看|屏幕上的?|这里|那里)/iu.test(text)
}

export class VesperSemanticRouter {
  constructor({ modelPool, logger = null } = {}) {
    this.modelPool = modelPool
    this.logger = logger
  }

  /**
   * Classify user request into the optimal execution track in ~150-300ms using qwen-flash.
   * Returns null if routing cannot decide or should fall through directly to Skydive visual GUI.
   */
  async route(rawText, { contextText = '', activeWindow = null, signal } = {}) {
    const text = String(rawText || '').trim()
    if (!text) return null

    // 0ms deterministic instant OS tools
    const instant = matchInstantOsTool(text)
    if (instant) return { ...instant, source: 'instant' }

    // Direct visual click/scroll/annotate directives skip router straight to Skydive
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
              '1. "os_tool"：本地即时系统工具，tool 限于 ["system_info","clipboard_read","clipboard_write","list_windows","focus_window","volume_control","search_files"]，附 args。',
              '2. "os_code"：用 Python 脚本 1 秒搞定的本地任务：整理/分类/批量重命名文件、读写/统计/转换桌面或本地文档(TXT/CSV/Excel/Markdown/Word/PDF/JSON)、处理剪贴板内容存表格、压缩解压、查看/统计磁盘或进程。附 goal（清晰任务描述）。',
              '3. "browser_research"：需要联网搜索多篇网页并汇总回答的问题（查新闻、查技术对比、查价格、调研资料）。附 topic、openTopInBrowser(布尔)、saveReport(布尔)。',
              '4. "browser_interact"：需要操作/读取用户当前正在看的真实网页或已登录网页（例如“总结当前这个网页”“帮我在这个页面点登录/填表/提取表格/翻页”）。附 goal、url(可选)。',
              '5. "open_app"：打开本地软件（附 app 名称）。',
              '6. "open_url"：直接打开某个网站或站内搜索链接（附 url 与 label）。',
              '7. "gui_skydive"：必须在屏幕上视觉看图并点击/操作某个桌面软件界面、或者框选标注屏幕、或者看当前屏幕回答视觉问题。',
              '决策原则：凡是能用 os_tool 或 os_code 完成的本地文件/数据/办公/系统任务，一律不要选 gui_skydive！凡是查互联网公开资料，一律选 browser_research！',
              '只输出合法 JSON 对象，例如：{"track":"os_code","goal":"把桌面上所有PDF文件移动到桌面的PDF合集文件夹"}',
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
      if (track === 'os_tool' && !VALID_OS_TOOLS.has(String(json?.tool || ''))) {
        return { track: 'os_code', goal: text, source: 'router_coerce', elapsedMs }
      }
      this.logger?.info('vesper.semantic_route', { track, elapsedMs })
      return { ...json, track, source: 'llm_router', elapsedMs }
    } catch (error) {
      this.logger?.warn('vesper.semantic_route_failed', { error: error.message })
      return { track: 'gui_skydive', source: 'router_error_fallback' }
    }
  }
}
