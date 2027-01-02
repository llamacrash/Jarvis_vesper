/**
 * Vesper FrontendToolSource & Gateway Bridge
 * Exposes Vesper Super Brain (multi-model routing, parallel Playwright Chrome/Edge
 * research, foreground Skydive preview -> background Live Mission Dock handoff)
 * directly as native Gateway frontend tools + local HTTP API routes.
 */

import express from 'express'
import { VesperSuperBrain, VesperBrowserAgent, ModelPool } from '../../../packages/vesper-engine/src/index.mjs'
import { ActionGuard } from '../safety/action-guard.mjs'
import { resolve } from 'node:path'

export function createVesperToolSource({
  env = process.env,
  parentPort = null,
  audit = null,
  logger = null,
  stateDirectory = process.cwd(),
  enabled = !['0', 'false', 'off', 'no'].includes(String(env.VESPER_ENGINE_ENABLED ?? '1').trim().toLowerCase()),
} = {}) {
  let brain = null
  let initialized = false

  function ensureBrain() {
    if (brain) return brain
    const modelPool = new ModelPool({ env, logger })
    void modelPool.verifyConfiguredModels()
    const browserAgent = new VesperBrowserAgent({
      headless: !['0', 'false'].includes(String(env.VESPER_BROWSER_HEADLESS ?? '1').trim().toLowerCase()),
      maxConcurrentTabs: Number(env.VESPER_BROWSER_MAX_TABS || 4),
      captureThumbnails: true,
      logger,
    })
    const actionGuard = new ActionGuard({ audit, logger })

    const onPreviewHandoff = parentPort
      ? async preview => {
          parentPort.postMessage({
            type: 'vesper-preview-handoff',
            preview,
          })
        }
      : null

    const onMissionUpdate = parentPort
      ? missions => {
          parentPort.postMessage({
            type: 'vesper-missions-update',
            missions,
          })
        }
      : null

    brain = new VesperSuperBrain({
      env,
      modelPool,
      browserAgent,
      actionGuard,
      onPreviewHandoff,
      onMissionUpdate,
      reportDir: resolve(stateDirectory, 'vesper-reports'),
      logger,
    })
    return brain
  }

  const toolCatalog = [
    {
      name: 'vesper_browser_research',
      definition: {
        type: 'function',
        function: {
          name: 'vesper_browser_research',
          description: '用 Vesper 极速并发浏览器自动查资料。会在前台先给出 Skydive 视觉预告，再并行打开多个标签页高速提取并汇总答案。适合用户要求“用浏览器查资料、搜最新信息、对比产品/技术并整理报告”。',
          parameters: {
            type: 'object',
            properties: {
              topic: { type: 'string', description: '用户想要查询的完整主题或问题' },
              queries: {
                type: 'array',
                items: { type: 'string' },
                description: '可选：拆解后的 1~3 个精准搜索关键词',
              },
              max_pages: {
                type: 'integer',
                description: '并行抓取网页数量（1~5，默认 4）',
              },
              open_in_browser: {
                type: 'boolean',
                description: '是否同时在用户可见浏览器窗口打开最相关页面',
              },
              save_report: {
                type: 'boolean',
                description: '是否同时将结构化调研报告保存为本地 Markdown 文件',
              },
            },
            required: ['topic'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'vesper_parallel_missions',
      definition: {
        type: 'function',
        function: {
          name: 'vesper_parallel_missions',
          description: '同时启动多个并行子 Agent 一起查不同主题的资料（真多线程并发），并在角落实时监控舱展示进度。',
          parameters: {
            type: 'object',
            properties: {
              topics: {
                type: 'array',
                items: { type: 'string' },
                description: '要并行调研的 2~4 个独立主题列表',
              },
              save_report: {
                type: 'boolean',
                description: '是否为每个主题保存 Markdown 报告',
              },
            },
            required: ['topics'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'vesper_mission_control',
      definition: {
        type: 'function',
        function: {
          name: 'vesper_mission_control',
          description: '查看、拉回前台打开、或立即停止 Vesper 后台正在运行的并发子 Agent 任务。',
          parameters: {
            type: 'object',
            properties: {
              action: {
                type: 'string',
                enum: ['list', 'foreground', 'cancel', 'cancel_all'],
                description: 'list 查看列表，foreground 在可见浏览器打开结果页，cancel 停止单个任务，cancel_all 全部急停',
              },
              mission_id: {
                type: 'string',
                description: '目标任务 ID（list / cancel_all 可省略）',
              },
            },
            required: ['action'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'vesper_memory_recall',
      definition: {
        type: 'function',
        function: {
          name: 'vesper_memory_recall',
          description: '读取 Vesper 统一记忆时间轴（最近打开的应用/网页、刚刚完成的浏览器调研结果与来源链接、当前活跃窗口、以及待用户确认的主动建议），或把最近的调研笔记保存到桌面。',
          parameters: {
            type: 'object',
            properties: {
              action: {
                type: 'string',
                enum: ['snapshot', 'save_latest_report'],
                description: 'snapshot 查看近期上下文与调研记忆，save_latest_report 将最近一次调研结论保存为桌面 Markdown 文档',
              },
            },
            required: ['action'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'vesper_os_task',
      definition: {
        type: 'function',
        function: {
          name: 'vesper_os_task',
          description: '直接通过 Windows 原生工具或安全 Python 脚本秒级完成本机任务：文件整理与批量重命名、查找文件、读写桌面文档/CSV/Excel/Markdown、查询内存与进程、读写剪贴板。凡是本机文件/系统/办公数据处理，优先用此工具代替视觉点鼠标。',
          parameters: {
            type: 'object',
            properties: {
              goal: { type: 'string', description: '用户想要完成的完整本机任务描述' },
              tool: {
                type: 'string',
                enum: ['auto', 'system_info', 'clipboard_read', 'clipboard_write', 'search_files', 'os_code'],
                description: 'auto 自动选择，或指定即时系统工具/代码执行',
              },
              query: { type: 'string', description: '可选：搜索文件关键词或剪贴板写入内容' },
            },
            required: ['goal'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'vesper_browser_interact',
      definition: {
        type: 'function',
        function: {
          name: 'vesper_browser_interact',
          description: '通过 Chrome CDP 无障碍元素树（ref 编号）精准操控真实已登录浏览器：总结当前正在看的网页、填写网页表单、点击按钮、站内筛选、提取表格数据。比截图点鼠标快 5~10 倍。',
          parameters: {
            type: 'object',
            properties: {
              goal: { type: 'string', description: '用户想在网页上完成的具体目标' },
              url: { type: 'string', description: '可选：先跳转到指定网页 URL；省略则直接操作当前活跃标签页' },
              max_steps: { type: 'integer', description: '最大交互步数（1~8，默认 6）' },
            },
            required: ['goal'],
            additionalProperties: false,
          },
        },
      },
    },
  ]

  return {
    get brain() { return ensureBrain() },
    describe() {
      return { key: 'vesper-superbrain', label: 'Vesper Super Brain & Parallel Browser' }
    },
    async initialize() {
      initialized = true
      return { ok: true, enabled }
    },
    tools() {
      return enabled ? toolCatalog : []
    },
    async execute(name, args = {}, context = {}) {
      const engine = ensureBrain()
      if (name === 'vesper_browser_research') {
        const result = await engine.runBrowserResearch({
          topic: args.topic,
          queries: args.queries,
          maxPages: Math.max(1, Math.min(5, Number(args.max_pages || 4))),
          showFrontendPreview: true,
          openTopInBrowser: args.open_in_browser === true,
          saveReport: args.save_report === true,
          signal: context.signal,
        })
        return {
          ok: true,
          missionId: result.missionId,
          summary: result.spokenSummary,
          topUrl: result.topUrl,
          reportPath: result.reportPath,
          sourceCount: result.sources.length,
          totalMs: result.totalMs,
          sources: result.sources,
        }
      }
      if (name === 'vesper_parallel_missions') {
        const topics = Array.isArray(args.topics) ? args.topics.filter(Boolean).slice(0, 4) : []
        if (!topics.length) return { ok: false, error: '请提供至少一个调研主题' }
        const settled = await engine.runParallelMissions(
          topics.map(topic => ({
            type: 'browser_research',
            topic,
            maxPages: 3,
            showFrontendPreview: true,
            saveReport: args.save_report === true,
          })),
        )
        return {
          ok: true,
          results: settled.map((item, idx) => (
            item.status === 'fulfilled'
              ? { topic: topics[idx], ok: true, summary: item.value.spokenSummary, totalMs: item.value.totalMs, topUrl: item.value.topUrl }
              : { topic: topics[idx], ok: false, error: item.reason?.message || '执行失败' }
          )),
        }
      }
      if (name === 'vesper_mission_control') {
        if (args.action === 'list') return { ok: true, missions: engine.listMissions() }
        if (args.action === 'cancel_all') return { ok: true, cancelled: engine.cancelAll() }
        if (args.action === 'cancel') return { ok: engine.cancelMission(args.mission_id), missionId: args.mission_id }
        if (args.action === 'foreground') return engine.bringMissionToFront(args.mission_id)
        return { ok: false, error: `未知操作：${args.action}` }
      }
      if (name === 'vesper_memory_recall') {
        if (args.action === 'snapshot') {
          return {
            ok: true,
            context: engine.contextMemory.formatContextBlock(),
            snapshot: engine.contextMemory.snapshot(),
          }
        }
        if (args.action === 'save_latest_report') {
          const latest = engine.contextMemory.latestResearch()
          if (!latest?.markdown) return { ok: false, error: '最近没有可保存的调研记录' }
          return engine.saveReportToDesktop({ topic: latest.topic, markdown: latest.markdown })
        }
        return { ok: false, error: `未知操作：${args.action}` }
      }
      if (name === 'vesper_os_task') {
        const requested = String(args.tool || 'auto')
        if (requested !== 'auto' && requested !== 'os_code') {
          return engine.runOsTool({
            tool: requested,
            args: { query: args.query, text: args.query },
          })
        }
        return engine.runOsCodingTask({ goal: args.goal, signal: context.signal })
      }
      if (name === 'vesper_browser_interact') {
        return engine.runBrowserInteract({
          goal: args.goal,
          url: args.url || null,
          maxSteps: Math.max(1, Math.min(8, Number(args.max_steps || 6))),
          signal: context.signal,
        })
      }
      throw new Error(`Unknown Vesper tool: ${name}`)
    },
    health() {
      return {
        ok: true,
        enabled,
        initialized,
        missions: brain ? brain.listMissions().length : 0,
      }
    },
    async close() {
      if (brain) await brain.close()
      brain = null
    },
  }
}

export function registerVesperHttpRoutes(app, vesperSource, logger = null) {
  if (!app || !vesperSource) return
  const jsonBody = express.json({ limit: '512kb' })
  app.get('/api/vesper/missions', (_req, res) => {
    res.json({ ok: true, missions: vesperSource.brain.listMissions() })
  })
  app.get('/api/vesper/context', (_req, res) => {
    res.json({
      ok: true,
      context: vesperSource.brain.contextMemory.formatContextBlock(),
      snapshot: vesperSource.brain.contextMemory.snapshot(),
    })
  })
  app.get('/api/vesper/companion', (_req, res) => {
    res.json({ ok: true, companion: vesperSource.brain.getCompanionStatus() })
  })
  app.post('/api/vesper/companion', jsonBody, async (req, res) => {
    try {
      const body = req.body || {}
      if (body.snoozeMinutes !== undefined) {
        const status = vesperSource.brain.snoozeCompanion(body.snoozeMinutes, body.reason || 'api_snooze')
        return res.json({ ok: true, companion: status })
      }
      if (
        typeof body.enabled === 'boolean'
        || body.cooldownSec !== undefined
        || typeof body.visualPeek === 'boolean'
        || body.dailyCap !== undefined
      ) {
        vesperSource.brain.updateCompanionConfig(body)
      }
      if (body.triggerPeek === true) {
        const tick = await vesperSource.brain.runCompanionTick({
          activeWindow: body.activeWindow || null,
          screenshotBase64: body.screenshotBase64 || null,
          manual: true,
        })
        return res.json({ ok: true, ...tick, companion: vesperSource.brain.getCompanionStatus() })
      }
      res.json({ ok: true, companion: vesperSource.brain.getCompanionStatus() })
    } catch (error) {
      logger?.warn('vesper.http_companion_failed', { error: error.message })
      res.status(500).json({ ok: false, error: error.message })
    }
  })
  app.post('/api/vesper/os-task', jsonBody, async (req, res) => {
    try {
      const { goal, tool, args } = req.body || {}
      if (tool && tool !== 'auto' && tool !== 'os_code') {
        const result = await vesperSource.brain.runOsTool({ tool, args: args || {} })
        return res.json(result)
      }
      if (!String(goal || '').trim()) return res.status(400).json({ ok: false, error: 'goal 不能为空' })
      const result = await vesperSource.brain.runOsCodingTask({ goal })
      res.json(result)
    } catch (error) {
      logger?.warn('vesper.http_os_task_failed', { error: error.message })
      res.status(500).json({ ok: false, error: error.message })
    }
  })
  app.post('/api/vesper/browser-interact', jsonBody, async (req, res) => {
    try {
      const { goal, url, maxSteps } = req.body || {}
      if (!String(goal || '').trim()) return res.status(400).json({ ok: false, error: 'goal 不能为空' })
      const result = await vesperSource.brain.runBrowserInteract({ goal, url: url || null, maxSteps: maxSteps || 6 })
      res.json(result)
    } catch (error) {
      logger?.warn('vesper.http_browser_interact_failed', { error: error.message })
      res.status(500).json({ ok: false, error: error.message })
    }
  })
  app.post('/api/vesper/missions/:id/cancel', jsonBody, (req, res) => {
    const ok = vesperSource.brain.cancelMission(req.params.id)
    res.json({ ok, id: req.params.id })
  })
  app.post('/api/vesper/missions/:id/foreground', jsonBody, (req, res) => {
    res.json(vesperSource.brain.bringMissionToFront(req.params.id))
  })
  app.post('/api/vesper/missions/cancel-all', jsonBody, (_req, res) => {
    res.json({ ok: true, cancelled: vesperSource.brain.cancelAll() })
  })
  app.post('/api/vesper/research', jsonBody, async (req, res) => {
    try {
      const { topic, queries, maxPages, openInBrowser, saveReport } = req.body || {}
      if (!String(topic || '').trim()) {
        return res.status(400).json({ ok: false, error: 'topic 不能为空' })
      }
      const result = await vesperSource.brain.runBrowserResearch({
        topic,
        queries,
        maxPages,
        openTopInBrowser: openInBrowser === true,
        saveReport: saveReport === true,
      })
      res.json({ ok: true, ...result })
    } catch (error) {
      logger?.warn('vesper.http_research_failed', { error: error.message })
      res.status(500).json({ ok: false, error: error.message })
    }
  })
}
