/**
 * Vesper Super Brain Orchestrator (超级大脑并发编排器)
 *
 * Unifies:
 * 1. Multi-model pool (Aliyun Bailian ultra-cost-effective defaults + optional multi-vendor routing)
 * 2. Lane-isolated concurrent sub-agents:
 *    - Foreground Skydive HUD preview & desktop control (laneLimit: 1)
 *    - Parallel Playwright Browser Research Agents (laneLimit: 4)
 *    - Parallel Safe Workspace Report/File Agents (laneLimit: 3)
 * 3. "Frontend Skydive Preview -> Seamless Background Live Mission Dock" handoff flow
 * 4. Deterministic ActionGuard (L0-L3) + OperationAudit telemetry
 */

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { ModelPool } from './model-pool.mjs'
import { VesperBrowserAgent, openInVisibleBrowser } from './browser-agent.mjs'
import { VesperCdpBrowserAgent } from './cdp-browser-agent.mjs'
import { VesperCompanionEngine, captureWindowsScreenJpeg, matchCompanionVoiceControl } from './companion-engine.mjs'
import { VesperContextMemory } from './context-memory.mjs'
import { VesperOsCoder } from './os-coder.mjs'
import { VesperSemanticRouter, matchPureChat } from './semantic-router.mjs'
import { ActionGuard } from '../../../server/src/safety/action-guard.mjs'

export class VesperSuperBrain {
  constructor({
    env = process.env,
    modelPool = new ModelPool({ env }),
    browserAgent = new VesperBrowserAgent(),
    cdpBrowserAgent = null,
    actionGuard = new ActionGuard(),
    onPreviewHandoff = null,
    onMissionUpdate = null,
    reportDir = resolve(process.cwd(), 'vesper-reports'),
    desktopDir = null,
    contextMemory = null,
    companion = null,
    osCoder = null,
    semanticRouter = null,
    logger = null,
  } = {}) {
    this.modelPool = modelPool
    this.browserAgent = browserAgent
    this.actionGuard = actionGuard
    this.cdpBrowserAgent = cdpBrowserAgent || new VesperCdpBrowserAgent({
      cdpUrl: env?.VESPER_CHROME_CDP_URL || 'http://127.0.0.1:9222',
      profileDir: resolve(reportDir, '../vesper-chrome-profile'),
      headless: false,
      actionGuard: this.actionGuard,
      logger,
    })
    this.onPreviewHandoff = onPreviewHandoff
    this.onMissionUpdate = onMissionUpdate
    this.reportDir = reportDir
    this.desktopDir = desktopDir
    this.contextMemory = contextMemory || new VesperContextMemory({
      filePath: resolve(reportDir, '../vesper-context-memory.json'),
      persist: true,
    })
    this.osCoder = osCoder || new VesperOsCoder({
      modelPool: this.modelPool,
      actionGuard: this.actionGuard,
      desktopDir: this.desktopDir,
      logger,
    })
    this.semanticRouter = semanticRouter || new VesperSemanticRouter({
      modelPool: this.modelPool,
      logger,
    })
    this.companion = companion || new VesperCompanionEngine({
      env,
      modelPool: this.modelPool,
      contextMemory: this.contextMemory,
      captureScreen: captureWindowsScreenJpeg,
      logger,
    })
    this.logger = logger
    this.missions = new Map()
  }

  listMissions() {
    return [...this.missions.values()].map(m => ({
      id: m.id,
      type: m.type,
      title: m.title,
      status: m.status,
      progress: m.progress,
      step: m.step,
      startedAt: m.startedAt,
      elapsedMs: (m.finishedAt || Date.now()) - m.startedAt,
      previewImage: m.previewImage || null,
      topUrl: m.topUrl || null,
      subAgents: [...m.subAgents.values()],
      summary: m.summary || null,
      reportPath: m.reportPath || null,
      error: m.error || null,
    }))
  }

  #emitMission(mission) {
    this.onMissionUpdate?.(this.listMissions(), mission)
  }

  #createMission({ type, title, signal }) {
    const controller = new AbortController()
    if (signal) {
      signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true })
    }
    const mission = {
      id: `m_${randomUUID().slice(0, 8)}`,
      type,
      title,
      status: 'preview',
      progress: 5,
      step: '准备台前预告…',
      startedAt: Date.now(),
      finishedAt: null,
      previewImage: null,
      topUrl: null,
      subAgents: new Map(),
      summary: null,
      reportPath: null,
      error: null,
      controller,
    }
    this.missions.set(mission.id, mission)
    // Retain latest 16 missions for live dock & replay
    if (this.missions.size > 16) {
      const oldest = this.missions.keys().next().value
      if (oldest && this.missions.get(oldest)?.status !== 'running') this.missions.delete(oldest)
    }
    this.#emitMission(mission)
    return mission
  }

  cancelMission(missionId) {
    const mission = this.missions.get(missionId)
    if (!mission) return false
    mission.controller.abort(new Error('user_cancelled'))
    mission.status = 'cancelled'
    mission.step = '已停止'
    mission.finishedAt = Date.now()
    this.#emitMission(mission)
    return true
  }

  cancelAll() {
    let count = 0
    for (const mission of this.missions.values()) {
      if (['preview', 'running'].includes(mission.status)) {
        mission.controller.abort(new Error('emergency_stop'))
        mission.status = 'cancelled'
        mission.step = '已紧急停止'
        mission.finishedAt = Date.now()
        count += 1
      }
    }
    void this.browserAgent.abortAll()
    this.#emitMission(null)
    return count
  }

  bringMissionToFront(missionId) {
    const mission = this.missions.get(missionId)
    if (!mission?.topUrl) return { ok: false, reason: '该任务暂无可拉回前台的网页链接' }
    return { ok: true, ...openInVisibleBrowser(mission.topUrl) }
  }

  /**
   * Save a structured Markdown summary directly to the user's Desktop (or reportDir fallback),
   * guarded by ActionGuard L1 file_write checks and recorded into unified context memory.
   */
  async saveReportToDesktop({ topic = '调研笔记', markdown = '', filename = '' } = {}) {
    const content = String(markdown || '').trim()
    if (!content) {
      return { ok: false, reason: '暂无可保存的调研内容' }
    }
    const verdict = await this.actionGuard.check({ op: 'file_write', label: '保存调研笔记到桌面' }, {})
    if (!verdict.allowed) {
      return { ok: false, reason: verdict.reason || '保存文件被安全策略拦截' }
    }
    const defaultDesktop = resolve(homedir(), 'Desktop')
    const targetDir = this.desktopDir || (existsSync(defaultDesktop) ? defaultDesktop : this.reportDir)
    const safeSlug = String(filename || topic || 'research')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\s+/g, '_')
      .slice(0, 36) || 'research'
    const finalName = safeSlug.endsWith('.md') ? safeSlug : `Vesper_${safeSlug}.md`
    const filePath = resolve(targetDir, finalName)
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, content, 'utf8')
    this.contextMemory.recordAction({
      kind: 'save_report',
      label: finalName,
      path: filePath,
      summary: `已保存「${topic}」到桌面文档 ${finalName}`,
    })
    return { ok: true, filePath, filename: finalName }
  }

  /**
   * Decompose a user's research topic into 2-3 high-precision search queries
   * using the ultra-fast Bailian qwen-flash router (falls back cleanly without API key).
   */
  async planQueries(topic, signal, { fastVoiceMode = false } = {}) {
    const clean = String(topic || '').trim()
    // Fast voice mode skips the extra LLM query-planning round trip (~2s saved!) for concise topics.
    if (fastVoiceMode && clean.length <= 40) {
      return [clean]
    }
    if (!this.modelPool.isConfigured('router')) {
      return [clean]
    }
    try {
      const { json } = await this.modelPool.chatJson({
        role: 'router',
        signal,
        maxTokens: 220,
        timeoutMs: 8000,
        messages: [
          {
            role: 'system',
            content: '你是高速检索词拆解器。把用户要查的资料拆成 2~3 个互补且精准的中文或中英文搜索关键词，返回 JSON：{"queries":["词1","词2"]}。不要解释。',
          },
          { role: 'user', content: topic },
        ],
      })
      const queries = Array.isArray(json?.queries)
        ? json.queries.map(q => String(q || '').trim()).filter(Boolean).slice(0, 3)
        : []
      return queries.length ? queries : [topic]
    } catch {
      return [topic]
    }
  }

  /**
   * Synthesize multi-tab extracted pages into a crisp voice-friendly summary + detailed markdown report.
   */
  async synthesizeResearch(topic, researchData, signal, { fastVoiceMode = false } = {}) {
    const usable = (researchData.sources || []).filter(s => (s.text || s.snippet || '').trim())
    const fallbackBullets = (researchData.searchSnippets || []).slice(0, 5)
      .map((s, i) => `${i + 1}. **${s.title}**\n   - 摘要：${s.snippet || '暂无摘要'}\n   - 链接：${s.url}`)
      .join('\n')

    if (!this.modelPool.isConfigured('researcher') || !usable.length) {
      return {
        spokenSummary: usable.length
          ? `已为你并行抓取了 ${usable.length} 个相关网页，耗时 ${(researchData.totalMs / 1000).toFixed(1)} 秒，详细摘要已整理好。`
          : `已检索到 ${researchData.searchCount} 条线索，你可以点开实况监控舱直接在前台浏览器查看。`,
        markdown: `# Vesper 资料调研：${topic}\n\n> 检索耗时：${researchData.totalMs} ms · 并行抓取来源：${usable.length} 篇\n\n## 检索线索\n${fallbackBullets || '未获取到公开页面正文'}\n`,
      }
    }

    const digestInput = usable.slice(0, fastVoiceMode ? 3 : 4).map((s, i) => (
      `[来源${i + 1}] ${s.title}\nURL: ${s.url}\n正文摘录:\n${(s.text || s.snippet).slice(0, fastVoiceMode ? 900 : 1800)}`
    )).join('\n\n---\n\n')
    const recentContext = this.contextMemory.formatContextBlock({ maxItems: 3 })

    const { content } = await this.modelPool.chat({
      role: fastVoiceMode ? 'researcher' : 'planner',
      signal,
      maxTokens: fastVoiceMode ? 260 : 1200,
      timeoutMs: fastVoiceMode ? 9_000 : 20_000,
      messages: [
        {
          role: 'system',
          content: fastVoiceMode
            ? '你是 Vesper 语音播报总结专家。基于抓取的真实网页，直接用 2~3 句简明清晰的中文口语回答核心结论（不要读网址，不要废话，130 字以内）。如果与用户之前的上下文有关联，自然承接。'
            : '你是 Vesper 高速资料汇总专家。请基于多篇并行抓取的网页正文，输出：\n1) 第一段用 2~3 句极简口语总结核心结论（供语音直接朗读，不要读网址）；\n2) 空一行后输出结构化 Markdown 要点清单，并附上对应来源标题和链接。严禁编造未出现的事实。',
        },
        {
          role: 'user',
          content: `${recentContext ? `最近上下文：\n${recentContext}\n\n` : ''}调研主题：${topic}\n\n${digestInput}`,
        },
      ],
    })

    const parts = content.split(/\n\s*\n/)
    const spokenSummary = (parts[0] || content).replace(/[#*`]/g, '').trim().slice(0, 220)
    return {
      spokenSummary,
      markdown: `# Vesper 资料调研：${topic}\n\n> 总耗时：${researchData.totalMs} ms · 并行页面：${usable.length} 篇\n\n${content}\n`,
    }
  }

  /**
   * Core flagship capability requested by the user:
   * 1. Show Skydive-style frontend visual preview BEFORE going background
   * 2. Hand off to parallel Playwright Chrome/Edge tabs (3-5x faster than GUI clicking)
   * 3. Stream live per-tab steps & thumbnails to the Live Mission Dock
   * 4. Optionally save a structured Markdown report in parallel
   */
  async runBrowserResearch({
    topic,
    queries = null,
    maxPages = 4,
    fastVoiceMode = false,
    showFrontendPreview = true,
    openTopInBrowser = false,
    saveReport = false,
    signal,
  }) {
    const mission = this.#createMission({
      type: 'browser_research',
      title: `浏览器调研：${String(topic || '').slice(0, 28)}`,
      signal,
    })

    try {
      const plannedQueries = Array.isArray(queries) && queries.length
        ? queries
        : await this.planQueries(topic, mission.controller.signal, { fastVoiceMode })

      // Step 1: Quiet Skydive foreground handoff notice BEFORE background execution
      if (showFrontendPreview && typeof this.onPreviewHandoff === 'function') {
        mission.step = '即将转入后台并行检索…'
        this.#emitMission(mission)
        await this.onPreviewHandoff({
          missionId: mission.id,
          title: `后台并行检索：${String(topic || '').slice(0, 24)}`,
          detail: `${plannedQueries.length} 路检索 · 提取前 ${maxPages} 篇资料`,
          durationMs: fastVoiceMode ? 550 : 850,
        }).catch(() => {})
      }

      mission.status = 'running'
      mission.progress = 20
      mission.step = `已转入后台，${plannedQueries.length} 路浏览器并发检索中…`
      this.#emitMission(mission)

      // Step 2: Parallel multi-tab research
      const researchData = await this.browserAgent.parallelResearch({
        queries: plannedQueries,
        maxPages,
        openTopInVisibleBrowser: openTopInBrowser,
        signal: mission.controller.signal,
        onSubTaskUpdate: update => {
          mission.subAgents.set(update.subId, {
            id: update.subId,
            label: update.label,
            phase: update.phase,
            step: update.step,
            url: update.url || null,
            elapsedMs: update.elapsedMs || 0,
          })
          if (update.image) mission.previewImage = update.image
          if (update.url && !mission.topUrl) mission.topUrl = update.url
          const done = [...mission.subAgents.values()].filter(s => s.phase !== 'running').length
          const total = Math.max(mission.subAgents.size, plannedQueries.length + maxPages)
          mission.progress = Math.min(82, 20 + Math.round((done / total) * 62))
          mission.step = update.step || mission.step
          this.#emitMission(mission)
        },
      })

      mission.topUrl = researchData.sources?.[0]?.url || researchData.searchSnippets?.[0]?.url || mission.topUrl
      mission.progress = 88
      mission.step = '多路页面已提取完毕，正在高速汇总结论…'
      this.#emitMission(mission)

      // Step 3: Fast synthesis + optional Markdown report write in parallel
      const synthesis = await this.synthesizeResearch(topic, researchData, mission.controller.signal, { fastVoiceMode })

      if (saveReport) {
        const verdict = await this.actionGuard.check({ op: 'file_write', label: '保存调研报告' }, {})
        if (verdict.allowed) {
          const safeSlug = String(topic || 'research').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_').slice(0, 32)
          const reportPath = resolve(this.reportDir, `${Date.now()}_${safeSlug}.md`)
          await mkdir(dirname(reportPath), { recursive: true })
          await writeFile(reportPath, synthesis.markdown, 'utf8')
          mission.reportPath = reportPath
        }
      }

      mission.status = 'completed'
      mission.progress = 100
      mission.finishedAt = Date.now()
      mission.summary = synthesis.spokenSummary
      mission.step = `完成（${researchData.sources.length} 篇资料 · ${mission.finishedAt - mission.startedAt}ms）`
      this.#emitMission(mission)

      const sources = researchData.sources.map(s => ({ title: s.title, url: s.url, elapsedMs: s.elapsedMs }))
      let proactiveHint = ''
      if (mission.topUrl && !openTopInBrowser && !saveReport) {
        proactiveHint = '要不要我把第一篇原网页打开，或者存成桌面笔记？'
        this.contextMemory.setPendingOffer({
          kind: 'research_next_step',
          defaultAction: 'open_url',
          prompt: proactiveHint,
          payload: {
            topic,
            url: mission.topUrl,
            title: sources[0]?.title || topic,
            markdown: synthesis.markdown,
          },
        })
      } else if (!saveReport && synthesis.markdown) {
        proactiveHint = '需要把整理好的要点存成桌面文档吗？'
        this.contextMemory.setPendingOffer({
          kind: 'research_next_step',
          defaultAction: 'save_report',
          prompt: proactiveHint,
          payload: {
            topic,
            url: mission.topUrl,
            title: sources[0]?.title || topic,
            markdown: synthesis.markdown,
          },
        })
      }

      this.contextMemory.recordResearch({
        topic,
        spokenSummary: synthesis.spokenSummary,
        markdown: synthesis.markdown,
        topUrl: mission.topUrl,
        reportPath: mission.reportPath,
        sources,
      })

      return {
        missionId: mission.id,
        spokenSummary: synthesis.spokenSummary,
        proactiveHint,
        markdown: synthesis.markdown,
        reportPath: mission.reportPath,
        topUrl: mission.topUrl,
        sources,
        totalMs: mission.finishedAt - mission.startedAt,
      }
    } catch (error) {
      if (mission.controller.signal.aborted) {
        mission.status = 'cancelled'
        mission.step = '任务已取消'
      } else {
        mission.status = 'failed'
        mission.error = error.message
        mission.step = `执行失败：${error.message}`
      }
      mission.finishedAt = Date.now()
      this.#emitMission(mission)
      throw error
    }
  }

  /**
   * 150ms Semantic Master Router: picks optimal Vesper 2.0 execution track.
   */
  isPureChat(text) {
    return matchPureChat(text)
  }

  async routeIntent(text, { activeWindow = null, signal } = {}) {
    const contextText = this.contextMemory.formatContextBlock({ maxItems: 3 })
    return this.semanticRouter.route(text, { contextText, activeWindow, signal })
  }

  /**
   * Zero-LLM instant Windows OS tool execution (<50ms).
   */
  async runOsTool({ tool, args = {}, desktopHost = null } = {}) {
    const res = await this.osCoder.runInstantOsTool({ tool, args, desktopHost })
    this.contextMemory.recordAction({
      kind: `os_tool:${tool}`,
      label: args?.query || args?.path || tool,
      summary: res.spokenSummary,
    })
    if (res.ok && res.openablePath && res.proactiveHint) {
      this.contextMemory.setPendingOffer({
        kind: 'open_path',
        prompt: res.proactiveHint,
        payload: { path: res.openablePath, label: res.openablePath },
      })
    }
    return res
  }

  /**
   * Agent S3 Native Coding Engine: executes arbitrary local file/document/Office/system tasks
   * in 0.5~2s via sandboxed Python generated by qwen3-coder-flash + ActionGuard L0-L3.
   */
  async runOsCodingTask({
    goal,
    preGenerated = null,
    approvedSignature = null,
    signal,
  } = {}) {
    const mission = this.#createMission({
      type: 'os_code',
      title: `系统任务：${String(goal || '').slice(0, 26)}`,
      signal,
    })
    mission.status = 'running'
    mission.progress = 25
    mission.step = approvedSignature ? '已获确认，正在执行…' : '正在生成并校验本地执行脚本…'
    this.#emitMission(mission)

    try {
      const contextText = this.contextMemory.formatContextBlock({ maxItems: 3 })
      const res = await this.osCoder.runCodingTask({
        goal,
        contextText,
        preGenerated,
        approvedSignature,
        signal: mission.controller.signal,
      })

      if (res.needsApproval) {
        mission.status = 'paused'
        mission.progress = 50
        mission.step = '等待你的安全确认…'
        this.#emitMission(mission)
        this.contextMemory.setPendingOffer({
          kind: 'approve_action',
          approvalSignature: res.approvalSignature,
          prompt: res.spokenSummary,
          payload: { goal, plan: res.plan },
        })
        return { ...res, missionId: mission.id }
      }

      mission.status = res.ok ? 'completed' : 'failed'
      mission.progress = 100
      mission.finishedAt = Date.now()
      mission.summary = res.spokenSummary
      mission.step = res.ok
        ? `完成（${mission.finishedAt - mission.startedAt}ms）`
        : `未完成：${res.spokenSummary.slice(0, 40)}`
      this.#emitMission(mission)

      if (res.ok) {
        this.contextMemory.recordAction({
          kind: 'os_code',
          label: res.summary || goal.slice(0, 32),
          path: res.createdPath || undefined,
          summary: res.spokenSummary,
        })
        if (res.createdPath && res.proactiveHint) {
          this.contextMemory.setPendingOffer({
            kind: 'open_path',
            prompt: res.proactiveHint,
            payload: { path: res.createdPath, label: res.summary || res.createdPath },
          })
        }
      }
      return { ...res, missionId: mission.id }
    } catch (error) {
      mission.status = mission.controller.signal.aborted ? 'cancelled' : 'failed'
      mission.finishedAt = Date.now()
      mission.error = error.message
      mission.step = `执行失败：${error.message}`
      this.#emitMission(mission)
      throw error
    }
  }

  /**
   * Stage B: Real Chrome CDP & Accessibility-Ref Interactive Browser Task
   * Operates directly on the user's logged-in Chrome tab (via CDP) or dedicated persistent Chrome.
   */
  async runBrowserInteract({
    goal,
    url = null,
    maxSteps = 6,
    signal,
  } = {}) {
    const mission = this.#createMission({
      type: 'browser_interact',
      title: `网页交互：${String(goal || '').slice(0, 26)}`,
      signal,
    })
    mission.status = 'running'
    mission.progress = 15
    mission.step = '正在连接真实浏览器并读取无障碍元素树…'
    this.#emitMission(mission)

    try {
      const result = await this.cdpBrowserAgent.runInteractiveTask({
        goal,
        url,
        modelPool: this.modelPool,
        maxSteps,
        signal: mission.controller.signal,
        onStepUpdate: update => {
          if (update.image) mission.previewImage = update.image
          if (update.url) mission.topUrl = update.url
          mission.progress = Math.min(90, 15 + Math.round((update.step / maxSteps) * 75))
          mission.step = update.label || mission.step
          this.#emitMission(mission)
        },
      })

      mission.topUrl = result.url || mission.topUrl
      mission.status = result.ok ? 'completed' : (result.needsApproval ? 'paused' : 'failed')
      mission.progress = result.ok ? 100 : mission.progress
      mission.finishedAt = Date.now()
      mission.summary = result.spokenSummary
      mission.step = result.ok
        ? `完成（${result.steps || 1} 步 · ${mission.finishedAt - mission.startedAt}ms）`
        : result.spokenSummary.slice(0, 48)
      this.#emitMission(mission)

      if (result.ok) {
        this.contextMemory.recordResearch({
          topic: result.title || goal,
          spokenSummary: result.spokenSummary,
          markdown: result.markdown || '',
          topUrl: result.url || null,
          sources: result.url ? [{ title: result.title || result.url, url: result.url }] : [],
        })
        if (result.markdown && result.proactiveHint) {
          this.contextMemory.setPendingOffer({
            kind: 'research_next_step',
            defaultAction: 'save_report',
            prompt: result.proactiveHint,
            payload: {
              topic: result.title || goal,
              url: result.url,
              title: result.title || goal,
              markdown: result.markdown,
            },
          })
        }
      }
      return { ...result, missionId: mission.id }
    } catch (error) {
      mission.status = mission.controller.signal.aborted ? 'cancelled' : 'failed'
      mission.finishedAt = Date.now()
      mission.error = error.message
      mission.step = `执行失败：${error.message}`
      this.#emitMission(mission)
      throw error
    }
  }

  /**
   * Run multiple independent missions concurrently (True Multi-Agent Parallelism).
   */
  async runParallelMissions(jobs = []) {
    return Promise.allSettled(jobs.map(job => {
      if (job.type === 'browser_research') return this.runBrowserResearch(job)
      return Promise.reject(new Error(`Unsupported parallel mission type: ${job.type}`))
    }))
  }

  getCompanionStatus() {
    return this.companion.getStatus()
  }

  updateCompanionConfig(patch = {}) {
    return this.companion.updateConfig(patch)
  }

  snoozeCompanion(minutes = 30, reason = 'user_requested') {
    return this.companion.snooze(minutes, reason)
  }

  noteCompanionUserActivity() {
    this.companion.noteUserActivity()
  }

  matchCompanionVoiceControl(text) {
    return matchCompanionVoiceControl(text)
  }

  async runCompanionTick(options = {}) {
    return this.companion.evaluateTick(options)
  }

  async close() {
    this.cancelAll()
    await Promise.allSettled([
      this.browserAgent.close(),
      this.cdpBrowserAgent?.close?.(),
    ])
  }
}
