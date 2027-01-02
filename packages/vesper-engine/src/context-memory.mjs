/**
 * Vesper Unified Context Memory & Activity Timeline (Screenpipe + Mem0 inspired)
 *
 * Bridges the gap between:
 * - Realtime Voice Frontend
 * - Fast-path App / URL / Browser actions
 * - Parallel Browser Research Sub-Agents
 * - Skydive Visual Desktop Control
 * - Proactive Co-Pilot follow-up offers
 *
 * Zero-token local storage with strict privacy filtering (sensitive/payment windows are never recorded).
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const MAX_ACTIONS = 24
const MAX_RESEARCH = 8
const MAX_WINDOWS = 16
const DEFAULT_OFFER_TTL_MS = 120_000
const RESEARCH_FOLLOWUP_WINDOW_MS = 15 * 60_000

const CHINESE_ORDINAL = new Map([
  ['一', 1], ['1', 1], ['头', 1], ['首', 1],
  ['二', 2], ['两', 2], ['2', 2],
  ['三', 3], ['3', 3],
  ['四', 4], ['4', 4],
  ['五', 5], ['5', 5],
])

const SITE_SEARCH_BUILDERS = new Map([
  ['B站', q => `https://search.bilibili.com/all?keyword=${encodeURIComponent(q)}`],
  ['百度', q => `https://www.baidu.com/s?wd=${encodeURIComponent(q)}`],
  ['必应', q => `https://cn.bing.com/search?q=${encodeURIComponent(q)}`],
  ['知乎', q => `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(q)}`],
  ['GitHub', q => `https://github.com/search?q=${encodeURIComponent(q)}`],
  ['淘宝', q => `https://s.taobao.com/search?q=${encodeURIComponent(q)}`],
  ['京东', q => `https://search.jd.com/Search?keyword=${encodeURIComponent(q)}`],
  ['小红书', q => `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(q)}`],
  ['抖音', q => `https://www.douyin.com/search/${encodeURIComponent(q)}`],
  ['微博', q => `https://s.weibo.com/weibo?q=${encodeURIComponent(q)}`],
  ['掘金', q => `https://juejin.cn/search?query=${encodeURIComponent(q)}`],
  ['CSDN', q => `https://so.csdn.net/so/search?q=${encodeURIComponent(q)}`],
  ['豆瓣', q => `https://www.douban.com/search?q=${encodeURIComponent(q)}`],
])

function cleanText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim()
}

function stripPunct(text) {
  return cleanText(text).replace(/^[，。！？、,.!?\s]+|[，。！？、,.!?\s]+$/gu, '')
}

export class VesperContextMemory {
  constructor({
    filePath = null,
    persist = Boolean(filePath),
    now = () => Date.now(),
  } = {}) {
    this.filePath = filePath ? resolve(filePath) : null
    this.persist = Boolean(persist && this.filePath)
    this.now = now
    this.actions = []
    this.research = []
    this.windows = []
    this.pendingOffer = null
    if (this.persist) this.#load()
  }

  #load() {
    try {
      const raw = readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed.actions)) this.actions = parsed.actions.slice(-MAX_ACTIONS)
      if (Array.isArray(parsed.research)) this.research = parsed.research.slice(-MAX_RESEARCH)
      if (Array.isArray(parsed.windows)) this.windows = parsed.windows.slice(-MAX_WINDOWS)
    } catch {
      // Fresh state or unreadable file — start clean without throwing
    }
  }

  #save() {
    if (!this.persist || !this.filePath) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      writeFileSync(this.filePath, JSON.stringify({
        updatedAt: this.now(),
        actions: this.actions.slice(-MAX_ACTIONS),
        research: this.research.slice(-MAX_RESEARCH).map(item => ({
          ...item,
          markdown: String(item.markdown || '').slice(0, 12_000),
        })),
        windows: this.windows.slice(-MAX_WINDOWS),
      }, null, 2), 'utf8')
    } catch {
      // Persistence is best-effort and must never break voice turns
    }
  }

  recordAction(entry = {}) {
    const item = {
      at: this.now(),
      kind: cleanText(entry.kind || 'action'),
      label: cleanText(entry.label || ''),
      ...(entry.app ? { app: cleanText(entry.app) } : {}),
      ...(entry.url ? { url: String(entry.url).trim() } : {}),
      ...(entry.path ? { path: String(entry.path).trim() } : {}),
      ...(entry.siteLabel ? { siteLabel: cleanText(entry.siteLabel) } : {}),
      ...(entry.summary ? { summary: cleanText(entry.summary).slice(0, 260) } : {}),
    }
    this.actions.push(item)
    if (this.actions.length > MAX_ACTIONS) this.actions.splice(0, this.actions.length - MAX_ACTIONS)
    this.#save()
    return item
  }

  recordResearch(result = {}) {
    const sources = Array.isArray(result.sources)
      ? result.sources.slice(0, 6).map(s => ({
          title: cleanText(s.title || s.url || '网页'),
          url: String(s.url || '').trim(),
        })).filter(s => s.url)
      : []
    const item = {
      at: this.now(),
      topic: cleanText(result.topic || ''),
      spokenSummary: cleanText(result.spokenSummary || ''),
      markdown: String(result.markdown || ''),
      topUrl: String(result.topUrl || sources[0]?.url || '').trim() || null,
      reportPath: result.reportPath || null,
      sources,
    }
    this.research.push(item)
    if (this.research.length > MAX_RESEARCH) this.research.splice(0, this.research.length - MAX_RESEARCH)
    this.recordAction({
      kind: 'browser_research',
      label: item.topic,
      url: item.topUrl || undefined,
      summary: item.spokenSummary,
    })
    return item
  }

  recordWindow(winInfo) {
    if (!winInfo || winInfo.isSensitive) return null
    const title = cleanText(winInfo.title || '')
    const processName = cleanText(winInfo.processName || '')
    if (!title && !processName) return null
    const current = this.now()
    const prev = this.windows.at(-1)
    if (prev && prev.title === title && prev.processName === processName && current - prev.at < 15_000) {
      return prev
    }
    const entry = { at: current, processName, title }
    this.windows.push(entry)
    if (this.windows.length > MAX_WINDOWS) this.windows.splice(0, this.windows.length - MAX_WINDOWS)
    this.#save()
    return entry
  }

  setPendingOffer(offer, ttlMs = DEFAULT_OFFER_TTL_MS) {
    if (!offer || !offer.kind) {
      this.pendingOffer = null
      return null
    }
    const now = this.now()
    this.pendingOffer = {
      at: now,
      expiresAt: now + Math.max(10_000, Number(ttlMs) || DEFAULT_OFFER_TTL_MS),
      ...offer,
    }
    return this.pendingOffer
  }

  peekPendingOffer() {
    if (!this.pendingOffer) return null
    if (this.now() > this.pendingOffer.expiresAt) {
      this.pendingOffer = null
      return null
    }
    return this.pendingOffer
  }

  consumePendingOffer() {
    const offer = this.peekPendingOffer()
    this.pendingOffer = null
    return offer
  }

  clearPendingOffer() {
    this.pendingOffer = null
  }

  latestResearch(maxAgeMs = RESEARCH_FOLLOWUP_WINDOW_MS) {
    const last = this.research.at(-1)
    if (!last) return null
    if (Number.isFinite(maxAgeMs) && this.now() - last.at > maxAgeMs) return null
    return last
  }

  latestAction() {
    return this.actions.at(-1) || null
  }

  latestWindow() {
    return this.windows.at(-1) || null
  }

  /**
   * Resolve contextual follow-ups, proactive offer confirmations, and memory recall
   * deterministically in <1ms before falling through to generic routing or pixel clicking.
   */
  resolveFollowUp(rawText) {
    const text = stripPunct(rawText)
    if (!text || text.length > 140) return null

    const offer = this.peekPendingOffer()

    // 1. Decline active proactive offer or pending L2 approval gracefully
    if (offer && /^(?:不用了?|不需要|算了|先不用|不要了?|没事了?|不了|取消|取消执行|不确认|别执行|no\s*thanks?|nope|skip|cancel)$/iu.test(text)) {
      const wasApproval = offer.kind === 'approve_action'
      this.clearPendingOffer()
      return { kind: 'decline_offer', reply: wasApproval ? '好的，已取消该高风险操作。' : '好的，需要时随时叫我。' }
    }

    // 2a. Confirm pending L2 ActionGuard approval
    if (offer && offer.kind === 'approve_action') {
      if (/^(?:确认|确认执行|同意|批准|好|好的|可以|行|执行|执行吧|继续|yes|ok|confirm|approve)$/iu.test(text)) {
        const consumed = this.consumePendingOffer()
        return {
          kind: 'approve_action',
          approvalSignature: consumed.approvalSignature,
          goal: consumed.payload?.goal || '',
          plan: consumed.payload?.plan || null,
        }
      }
    }

    // 2b. Accept open_path offer (e.g. after creating a Desktop report/Excel or finding a file)
    if (offer && offer.kind === 'open_path') {
      if (/^(?:好|好的|可以|行|要|打开|打开吧|看看|帮我打开|帮我打开吧|yes|ok|open)$/iu.test(text)) {
        const consumed = this.consumePendingOffer()
        if (consumed.payload?.path) {
          return { kind: 'open_path', path: consumed.payload.path, label: consumed.payload.label || '文件' }
        }
      }
    }

    // 2c. Accept active research proactive offer
    if (offer && offer.kind === 'research_next_step') {
      const wantsBoth = /(?:都|两个都要|打开.*存|存.*打开)/iu.test(text)
      const wantsSave = /(?:存|保存|写入|导出|文档|桌面|markdown|报告)/iu.test(text)
      const wantsOpen = /(?:打开|看看|进网页|原网页|前台|浏览器看)/iu.test(text)
      const shortAffirm = /^(?:好|好的|好呀|好啊|可以|行|行啊|嗯|嗯嗯|要|要的|需要|麻烦了?|帮我弄吧|就这么办|搞吧|来吧|yes|ok|sure)$/iu.test(text)

      if (shortAffirm || wantsBoth || wantsSave || wantsOpen) {
        const consumed = this.consumePendingOffer()
        const payload = consumed.payload || {}
        if (wantsBoth && payload.url && payload.markdown) {
          return {
            kind: 'open_and_save',
            topic: payload.topic,
            url: payload.url,
            title: payload.title || payload.topic,
            markdown: payload.markdown,
          }
        }
        if ((wantsSave || (!wantsOpen && consumed.defaultAction === 'save_report')) && payload.markdown) {
          return {
            kind: 'save_report',
            topic: payload.topic,
            markdown: payload.markdown,
            label: payload.topic || '调研笔记',
          }
        }
        if ((wantsOpen || consumed.defaultAction === 'open_url') && payload.url) {
          return {
            kind: 'open_url',
            url: payload.url,
            label: payload.title || payload.topic || '相关网页',
          }
        }
      }
    }

    // 2b. Site-specific search follow-up right after opening a site homepage (e.g. just opened B站 -> "搜一下罗翔")
    const lastAction = this.latestAction()
    if (lastAction && lastAction.siteLabel && this.now() - lastAction.at < 90_000
      && !/(?:为什么|凭什么|干嘛|有病|不是.*吗|不要|别打开|播放|qq音乐|网易云|微信|里面)/iu.test(text)) {
      const buildSearch = SITE_SEARCH_BUILDERS.get(lastAction.siteLabel)
      const siteFollow = /^(?:帮我)?(?:在里面|在这里|直接)?(?:搜一下|搜一搜|搜索|查一下|找一下|搜)(?!框|栏|页|结果)(.+)/iu.exec(text)
      if (buildSearch && siteFollow) {
        const q = stripPunct(siteFollow[1].replace(/[，,\s]*(?:不是|而不是|别搜|不要搜|不是要).+$/iu, ''))
        if (q.length >= 1 && !/百度|必应|知乎|github|b站|哔哩哔哩|小红书|抖音|淘宝|京东/iu.test(text)) {
          this.clearPendingOffer()
          return {
            kind: 'open_url',
            label: `${lastAction.siteLabel}搜索「${q}」`,
            url: buildSearch(q),
            siteLabel: lastAction.siteLabel,
          }
        }
      }
    }

    // 3. Explicit reference to recent research source links ("打开刚才第一个网页" / "打开第2个链接")
    const recentResearch = this.latestResearch()
    if (recentResearch) {
      const openLinkMatch = /(?:打开|看看|进|访问)(?:刚才|刚刚|上面|前面)?(?:查的|搜的|找的)?(?:第([一二三四五1-5])(?:个|篇|条)|(?:那个|那篇|最相关(?:的)?))?(?:网页|链接|页面|网站|文章|资料|来源)/iu.exec(text)
      if (openLinkMatch && (openLinkMatch[1] || /刚才|刚刚|上面|前面|那个|那篇|最相关/iu.test(text))) {
        const idx = openLinkMatch[1] ? (CHINESE_ORDINAL.get(openLinkMatch[1]) || 1) : 1
        const chosen = recentResearch.sources[idx - 1] || recentResearch.sources[0]
        const url = chosen?.url || recentResearch.topUrl
        if (url) {
          this.clearPendingOffer()
          return {
            kind: 'open_url',
            url,
            label: chosen?.title || recentResearch.topic || '相关网页',
          }
        }
      }

      // 4. Explicit save of recent research ("把刚才的对比存到桌面" / "保存刚才的结果")
      if (/(?:保存|存到|存成|存一下|写入|导出)/iu.test(text)
        && /(?:刚才|刚刚|上面|这份|那份|结果|总结|对比|报告|资料|桌面|文档|文件|笔记)/iu.test(text)
        && recentResearch.markdown) {
        this.clearPendingOffer()
        return {
          kind: 'save_report',
          topic: recentResearch.topic,
          markdown: recentResearch.markdown,
          label: recentResearch.topic || '调研笔记',
        }
      }

      // 5. Contextual follow-up research anchored to the previous topic ("继续查一下它的价格" / "再对比一下性能")
      const deeperMatch = /^(?:继续|接着|再)(?:查一下|查一查|搜一下|搜一搜|搜索|查|搜|看看|对比一下|对比|了解下?)(.+)/iu.exec(text)
      if (deeperMatch) {
        const extra = stripPunct(deeperMatch[1])
        if (extra.length >= 2) {
          this.clearPendingOffer()
          const enriched = extra.includes(recentResearch.topic)
            ? extra
            : `${recentResearch.topic} ${extra}`
          return {
            kind: 'browser_research',
            topic: enriched,
            openTopInBrowser: /浏览器|网页|打开/iu.test(text),
          }
        }
      }
    }

    // 6. Direct memory / activity timeline recall ("刚才我在看什么" / "我刚才查了什么")
    if (/(?:刚才|刚刚|前面)(?:我)?(?:查了|搜了|打开了|干了|看了)什么/iu.test(text)) {
      const lines = []
      if (recentResearch) lines.push(`刚才查了「${recentResearch.topic}」`)
      if (lastAction && lastAction.kind !== 'browser_research' && lastAction.label) {
        lines.push(`最近打开过${lastAction.label}`)
      }
      const win = this.latestWindow()
      if (win?.title) lines.push(`当前窗口是「${win.title.slice(0, 36)}」`)
      return {
        kind: 'memory_recall',
        reply: lines.length ? `${lines.join('，')}。` : '刚才还没有记录到具体的桌面操作或资料检索。',
      }
    }

    return null
  }

  needsContextPrefix(rawText) {
    const text = cleanText(rawText)
    if (!text) return false
    return /(?:刚才|刚刚|上面|前面|那个|这个|这里|当前页面|当前窗口|继续|接着|它|他们|这份|那份)/iu.test(text)
  }

  formatContextBlock({ maxItems = 4 } = {}) {
    const lines = []
    const win = this.latestWindow()
    if (win) {
      lines.push(`当前前台窗口: ${win.processName || '应用'} - ${win.title || '无标题'}`)
    }
    const recentResearch = this.latestResearch()
    if (recentResearch) {
      const topTitles = recentResearch.sources.slice(0, 2).map((s, i) => `${i + 1}.${s.title}`).join('；')
      lines.push(`最近调研: 「${recentResearch.topic}」— ${recentResearch.spokenSummary.slice(0, 90)}${topTitles ? `（来源：${topTitles}）` : ''}`)
    }
    const recentActions = this.actions.slice(-maxItems)
    if (recentActions.length) {
      const summary = recentActions.map(a => `${a.kind}:${a.label}`).join(' -> ')
      lines.push(`最近操作: ${summary}`)
    }
    const offer = this.peekPendingOffer()
    if (offer?.prompt) {
      lines.push(`待用户确认的建议: ${offer.prompt}`)
    }
    return lines.join('\n')
  }

  snapshot() {
    return {
      latestWindow: this.latestWindow(),
      latestResearch: this.latestResearch() ? {
        topic: this.latestResearch().topic,
        spokenSummary: this.latestResearch().spokenSummary,
        topUrl: this.latestResearch().topUrl,
        sourceCount: this.latestResearch().sources.length,
        at: this.latestResearch().at,
      } : null,
      recentActions: this.actions.slice(-6),
      pendingOffer: this.peekPendingOffer() ? {
        kind: this.peekPendingOffer().kind,
        prompt: this.peekPendingOffer().prompt,
        defaultAction: this.peekPendingOffer().defaultAction,
      } : null,
    }
  }
}
