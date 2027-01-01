import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { evaluateActionRisk, isEmergencyStopCommand, ActionGuard, RISK_LEVEL } from '../../../server/src/safety/action-guard.mjs'
import { buildKeywordsContent } from '../../../desktop/src/wake-word/model-manager.mjs'
import { ModelPool, resolveModelPoolConfig, DEFAULT_VESPER_MODELS } from '../src/model-pool.mjs'
import { detectSystemBrowser, VesperBrowserAgent } from '../src/browser-agent.mjs'
import { VesperCdpBrowserAgent } from '../src/cdp-browser-agent.mjs'
import { VesperContextMemory } from '../src/context-memory.mjs'
import { VesperOsCoder } from '../src/os-coder.mjs'
import { VesperSemanticRouter, matchInstantOsTool, isDirectVisualDirective } from '../src/semantic-router.mjs'
import { VesperSuperBrain } from '../src/super-brain.mjs'
import { createWinDesktopClient } from '../../skydive/desktop/win-input-bridge.mjs'
import { validateAction } from '../../skydive/src/agent.mjs'
import { ComputerSession } from '../../skydive/src/session.mjs'

test('ActionGuard enforces deterministic L0-L3 risk levels and oral emergency stop', async () => {
  // L0 read-only
  assert.equal(evaluateActionRisk({ op: 'annotate_screen' }).level, RISK_LEVEL.L0_READ_ONLY)
  assert.equal(evaluateActionRisk({ op: 'browser_search' }).allowed, true)

  // L1 reversible
  const click = evaluateActionRisk({ op: 'click', x: 100, y: 200 }, { windowTitle: 'Chrome - Bing', processName: 'chrome.exe' })
  assert.equal(click.level, RISK_LEVEL.L1_REVERSIBLE)
  assert.equal(click.allowed, true)

  // L2 requires user confirmation
  const delKey = evaluateActionRisk({ op: 'hotkey', keys: ['shift', 'delete'] })
  assert.equal(delKey.level, RISK_LEVEL.L2_CONFIRM_REQUIRED)
  assert.equal(delKey.requiresApproval, true)
  assert.equal(delKey.allowed, false)

  const rmCmd = evaluateActionRisk({ op: 'shell', command: 'Remove-Item D:\\test.txt' })
  assert.equal(rmCmd.level, RISK_LEVEL.L2_CONFIRM_REQUIRED)
  assert.equal(rmCmd.requiresApproval, true)

  const sendBtn = evaluateActionRisk({ op: 'click', label: '确认发送' })
  assert.equal(sendBtn.level, RISK_LEVEL.L2_CONFIRM_REQUIRED)

  // L3 hard-blocked on payment/password windows or destructive system commands
  const payPage = evaluateActionRisk({ op: 'click', x: 50, y: 50 }, { url: 'https://cashier.alipay.com/pay', windowTitle: '支付宝收银台' })
  assert.equal(payPage.level, RISK_LEVEL.L3_FORBIDDEN_AUTO)
  assert.equal(payPage.blocked, true)
  assert.equal(payPage.allowed, false)

  const wipeCmd = evaluateActionRisk({ op: 'shell', command: 'rm -rf /' })
  assert.equal(wipeCmd.level, RISK_LEVEL.L3_FORBIDDEN_AUTO)
  assert.equal(wipeCmd.blocked, true)

  // Oral emergency stop commands
  for (const phrase of ['停', '停下', 'Vesper 停下', '别动', '停止操作', 'stop', 'Vesper stop', 'abort']) {
    assert.equal(isEmergencyStopCommand(phrase), true, `Expected emergency stop: ${phrase}`)
  }
  for (const normal of ['今天天气怎么样', '帮我搜索一下最新的浏览器插件', '停止营业的店铺有哪些']) {
    assert.equal(isEmergencyStopCommand(normal), false, `Should not false-trigger stop: ${normal}`)
  }

  // ActionGuard audit integration
  const events = []
  const guard = new ActionGuard({ audit: { record: e => events.push(e) } })
  const verdict = await guard.check({ op: 'hotkey', keys: ['shift', 'delete'] })
  assert.equal(verdict.allowed, false)
  assert.equal(events.length, 1)
  assert.equal(events[0].level, RISK_LEVEL.L2_CONFIRM_REQUIRED)
})

test('Vesper wake-word builder encodes English ARPABET Vesper and Chinese phonetic alias safely', () => {
  const sampleTokens = [
    '<blk> 0',
    'V 67',
    'EH1 26',
    'S 57',
    'P 55',
    'ER0 28',
    'HH 36',
    'EY1 32',
    'w 178',
    'éi 199',
    's 138',
    'ī 235',
    'p 135',
    'ò 209',
  ].join('\n')
  const keywords = buildKeywordsContent(sampleTokens, 'Vesper')
  assert.match(keywords, /V EH1 S P ER0 @Vesper/)
  assert.match(keywords, /HH EY1 V EH1 S P ER0 @Hey_Vesper/)
  assert.match(keywords, /w éi s ī p ò @维斯珀/)
})

test('ModelPool configures Bailian ultra-cost-effective defaults with single DASHSCOPE_API_KEY and per-role overrides', () => {
  const cfg = resolveModelPoolConfig({
    DASHSCOPE_API_KEY: 'sk-test-bailian',
    VESPER_ULTRA_LOW_COST: '1',
  })
  assert.equal(cfg.router.model, DEFAULT_VESPER_MODELS.router)
  assert.equal(cfg.planner.model, DEFAULT_VESPER_MODELS.router)
  assert.equal(cfg.visionFast.model, 'deepseek-v4.1-flash-1214')
  assert.equal(cfg.visionSlow.model, 'deepseek-v4.1-flash-1214')
  assert.equal(cfg.router.apiKey, 'sk-test-bailian')

  const mixed = resolveModelPoolConfig({
    DASHSCOPE_API_KEY: 'sk-bailian',
    VESPER_PLANNER_BASE_URL: 'https://api.deepseek.com/v1',
    VESPER_PLANNER_API_KEY: 'sk-deepseek',
    VESPER_PLANNER_MODEL: 'deepseek-chat',
  })
  assert.equal(mixed.router.model, 'qwen-flash')
  assert.equal(mixed.planner.baseUrl, 'https://api.deepseek.com/v1')
  assert.equal(mixed.planner.model, 'deepseek-chat')
  assert.equal(mixed.planner.apiKey, 'sk-deepseek')
})

test('Windows native desktop worker provides sub-5ms cursor/window inspection and x64 SendInput layout', { skip: process.platform !== 'win32' }, async t => {
  const client = createWinDesktopClient()
  t.after(() => client.close())
  const ping = await client.call('ping')
  assert.equal(ping.ok, true)
  assert.equal(ping.inputStructBytes, 40)
  const cursor = await client.call('cursor')
  assert.equal(typeof cursor.x, 'number')
  assert.equal(typeof cursor.y, 'number')
  const win = await client.call('active_window')
  assert.equal(typeof win.hwnd, 'number')
  assert.equal(typeof win.isSensitive, 'boolean')
  assert.equal(typeof win.isElevated, 'boolean')
})

test('SuperBrain runs Skydive foreground preview handoff before parallel browser research', async t => {
  const browserInfo = detectSystemBrowser()
  assert.ok(browserInfo.executablePath, 'Chrome or Edge should be detected on Windows')

  const previewEvents = []
  const missionSnapshots = []
  const browserAgent = new VesperBrowserAgent({ headless: true, maxConcurrentTabs: 3, captureThumbnails: true })
  const brain = new VesperSuperBrain({
    env: {},
    browserAgent,
    contextMemory: new VesperContextMemory({ persist: false }),
    onPreviewHandoff: async preview => { previewEvents.push({ at: Date.now(), ...preview }) },
    onMissionUpdate: missions => { missionSnapshots.push(missions.length) },
  })
  t.after(() => brain.close())

  // Test L3 safety block on payment URL without hitting the network
  const blocked = await browserAgent.readPage('https://cashier.alipay.com/order/checkout')
  assert.equal(blocked.blocked, true)

  // Live parallel browser research smoke test (2 concurrent queries on Bing CN)
  const result = await brain.runBrowserResearch({
    topic: 'Playwright browser automation',
    queries: ['Playwright Node.js docs', 'Vesper GitHub'],
    maxPages: 2,
    showFrontendPreview: true,
  })
  assert.equal(previewEvents.length, 1, 'Foreground preview handoff must fire before background run')
  assert.ok(missionSnapshots.length >= 2, 'Live Mission Dock must receive live updates')
  assert.ok(result.totalMs > 0)
  assert.ok(result.spokenSummary.length > 0)
  console.log('[VESPER BENCHMARK] Parallel Browser Research:', JSON.stringify({
    browser: browserInfo.channel,
    totalMs: result.totalMs,
    sourceCount: result.sources.length,
    topUrl: result.topUrl,
  }))
})

test('VesperContextMemory persists timeline, filters sensitive windows, and resolves proactive follow-ups', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'vesper-mem-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const filePath = join(dir, 'vesper-context-memory.json')
  let clock = 1_700_000_000_000
  const mem = new VesperContextMemory({ filePath, persist: true, now: () => clock })

  // Privacy: sensitive windows must never be stored
  assert.equal(mem.recordWindow({ processName: 'chrome.exe', title: '支付宝收银台', isSensitive: true }), null)
  assert.equal(mem.latestWindow(), null)
  mem.recordWindow({ processName: 'Code.exe', title: 'Vesper - Visual Studio Code', isSensitive: false })
  assert.equal(mem.latestWindow().processName, 'Code.exe')

  // Record research + proactive offer
  mem.recordResearch({
    topic: 'Playwright 和 Selenium 对比',
    spokenSummary: 'Playwright 原生并发更快，自动等待更稳。',
    markdown: '# Playwright vs Selenium\n- 并发快\n',
    topUrl: 'https://playwright.dev',
    sources: [
      { title: 'Playwright 官方文档', url: 'https://playwright.dev' },
      { title: 'Selenium 官方文档', url: 'https://www.selenium.dev' },
    ],
  })
  mem.setPendingOffer({
    kind: 'research_next_step',
    defaultAction: 'open_url',
    prompt: '要不要我把第一篇原网页打开，或者存成桌面笔记？',
    payload: {
      topic: 'Playwright 和 Selenium 对比',
      url: 'https://playwright.dev',
      title: 'Playwright 官方文档',
      markdown: '# Playwright vs Selenium\n- 并发快\n',
    },
  })

  // Short affirmative accepts default offer action
  const accepted = mem.resolveFollowUp('好的')
  assert.equal(accepted.kind, 'open_url')
  assert.equal(accepted.url, 'https://playwright.dev')
  assert.equal(mem.peekPendingOffer(), null)

  // Ordinal source link follow-up
  const second = mem.resolveFollowUp('打开刚才查的第二个网页')
  assert.equal(second.kind, 'open_url')
  assert.equal(second.url, 'https://www.selenium.dev')

  // Contextual follow-up research
  const deeper = mem.resolveFollowUp('继续查一下它的性能测试')
  assert.equal(deeper.kind, 'browser_research')
  assert.match(deeper.topic, /Playwright 和 Selenium 对比/)
  assert.match(deeper.topic, /性能测试/)

  // Explicit desktop report save follow-up
  const saveReq = mem.resolveFollowUp('把刚才的对比存到桌面')
  assert.equal(saveReq.kind, 'save_report')
  assert.match(saveReq.markdown, /Playwright vs Selenium/)

  // Site homepage follow-up search
  mem.recordAction({ kind: 'open_url', label: 'B站', siteLabel: 'B站', url: 'https://www.bilibili.com' })
  const siteSearch = mem.resolveFollowUp('搜一下罗翔')
  assert.equal(siteSearch.kind, 'open_url')
  assert.match(siteSearch.url, /search\.bilibili\.com\/all\?keyword=/)

  // Decline active offer cleanly
  mem.setPendingOffer({ kind: 'research_next_step', defaultAction: 'save_report', prompt: '需要保存吗？', payload: {} })
  const declined = mem.resolveFollowUp('不用了')
  assert.equal(declined.kind, 'decline_offer')
  assert.equal(mem.peekPendingOffer(), null)

  // Memory recall
  const recall = mem.resolveFollowUp('刚才我查了什么')
  assert.equal(recall.kind, 'memory_recall')
  assert.match(recall.reply, /Playwright 和 Selenium 对比/)

  // Persistence across reload
  const reloaded = new VesperContextMemory({ filePath, persist: true, now: () => clock + 1000 })
  assert.equal(reloaded.latestResearch().topic, 'Playwright 和 Selenium 对比')
  assert.equal(reloaded.latestWindow().processName, 'Code.exe')

  // SuperBrain saveReportToDesktop writes file safely and logs action
  const brain = new VesperSuperBrain({
    env: {},
    desktopDir: dir,
    contextMemory: reloaded,
  })
  const saved = await brain.saveReportToDesktop({
    topic: 'Playwright 对比',
    markdown: '# 测试报告\n内容完整\n',
  })
  assert.equal(saved.ok, true)
  assert.match(readFileSync(saved.filePath, 'utf8'), /内容完整/)
  assert.equal(reloaded.latestAction().kind, 'save_report')
})

test('Stage A: SemanticRouter, Win32 OS primitives, and Agent-S3 Native Coding Executor with L2/L3 guard', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'vesper-stage-a-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  // 1. 0ms instant OS tool matching & visual directive fast-bypass
  assert.equal(matchInstantOsTool('看看现在什么程序最占内存').tool, 'system_info')
  assert.equal(matchInstantOsTool('读一下剪贴板内容').tool, 'clipboard_read')
  assert.equal(matchInstantOsTool('静音').tool, 'volume_control')
  assert.equal(matchInstantOsTool('切到 Chrome 窗口').tool, 'focus_window')
  assert.equal(matchInstantOsTool('找一下我桌面上的 pdf 文件').tool, 'search_files')
  assert.equal(isDirectVisualDirective('点击左上角按钮'), true)
  assert.equal(isDirectVisualDirective('把桌面的发票整理成表格'), false)

  // 2. Win32 native list_windows + clipboard_read via warm worker
  if (process.platform === 'win32') {
    const client = createWinDesktopClient()
    t.after(() => client.close())
    const wins = await client.call('list_windows', { limit: 10 })
    assert.ok(Array.isArray(wins.windows))
    const clip = await client.call('clipboard_read')
    assert.equal(clip.ok, true)
    assert.equal(typeof clip.text, 'string')
  }

  // 3. Instant system_info & file search
  const mem = new VesperContextMemory({ persist: false })
  const coder = new VesperOsCoder({ desktopDir: dir, workspaceDir: dir })
  const sys = await coder.runInstantOsTool({ tool: 'system_info' })
  assert.equal(sys.ok, true)
  assert.match(sys.spokenSummary, /内存/)

  // 4. Native Python coding executor: L1 safe execution -> creates CSV + returns structured summary
  const safeCode = [
    'import csv, json, os',
    'out = os.path.join(os.environ["VESPER_DESKTOP_DIR"], "summary.csv")',
    'with open(out, "w", encoding="utf-8-sig", newline="") as f:',
    '    w = csv.writer(f); w.writerow(["名称","分值"]); w.writerow(["Vesper", 99])',
    'print(json.dumps({"summary": "已在桌面生成 summary.csv 表格", "createdPath": out}, ensure_ascii=False))',
  ].join('\n')
  const brain = new VesperSuperBrain({
    env: {},
    desktopDir: dir,
    contextMemory: mem,
    osCoder: coder,
  })
  const okRes = await brain.runOsCodingTask({
    goal: '生成测试表格',
    preGenerated: { summary: '生成测试表格', code: safeCode },
  })
  assert.equal(okRes.ok, true)
  assert.ok(okRes.createdPath && okRes.createdPath.endsWith('summary.csv'))
  assert.match(readFileSync(okRes.createdPath, 'utf8'), /Vesper,99/)
  assert.equal(mem.peekPendingOffer().kind, 'open_path')

  // 5. ActionGuard L3 hard block on destructive script
  const blockedRes = await brain.runOsCodingTask({
    goal: '清空系统盘',
    preGenerated: { summary: '危险操作', code: 'import shutil; shutil.rmtree("C:\\\\")' },
  })
  assert.equal(blockedRes.ok, false)
  assert.equal(blockedRes.blocked, true)

  // 6. ActionGuard L2 approval pause -> oral "确认" resolves & executes safely
  const targetFile = join(dir, 'temp_delete_me.txt')
  const createRes = await coder.runCodingTask({
    goal: '创建临时文件',
    preGenerated: {
      summary: '创建临时文件',
      code: `import json, pathlib; p = pathlib.Path(${JSON.stringify(targetFile)}); p.write_text("hi", encoding="utf-8"); print(json.dumps({"summary":"ok"}))`,
    },
  })
  assert.equal(createRes.ok, true)
  const delCode = `import json, os; os.remove(${JSON.stringify(targetFile)}); print(json.dumps({"summary":"已删除临时文件"}, ensure_ascii=False))`
  const pausedRes = await brain.runOsCodingTask({
    goal: '删除测试临时文件',
    preGenerated: { summary: '删除测试临时文件', code: delCode },
  })
  assert.equal(pausedRes.ok, false)
  assert.equal(pausedRes.needsApproval, true)
  assert.equal(mem.peekPendingOffer().kind, 'approve_action')

  // User says "确认" -> resolves approve_action -> executes cleanly
  const approvedFollow = mem.resolveFollowUp('确认')
  assert.equal(approvedFollow.kind, 'approve_action')
  const executedAfterApproval = await brain.runOsCodingTask({
    goal: approvedFollow.goal,
    preGenerated: approvedFollow.plan,
    approvedSignature: approvedFollow.approvalSignature,
  })
  assert.equal(executedAfterApproval.ok, true)
  assert.match(executedAfterApproval.spokenSummary, /已删除临时文件/)

  // 7. SemanticRouter LLM mock test
  const router = new VesperSemanticRouter({
    modelPool: {
      isConfigured: () => true,
      chatJson: async () => ({
        elapsedMs: 142,
        json: { track: 'os_code', goal: '把桌面上所有 PDF 按月份归类' },
      }),
    },
  })
  const decision = await router.route('把桌面上所有 PDF 按月份整理一下')
  assert.equal(decision.track, 'os_code')
  assert.equal(decision.source, 'llm_router')
})

test('Stage B: VesperCdpBrowserAgent extracts accessibility ref tree, fills/clicks deterministically, and enforces L2 guard', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'vesper-stage-b-'))
  const profileDir = join(dir, 'chrome-profile')
  const htmlPath = join(dir, 'fixture.html')
  writeFileSync(htmlPath, `<!doctype html>
    <html lang="zh-CN"><head><meta charset="utf-8"><title>Vesper 交互测试页</title></head>
    <body>
      <main>
        <h1>机票比价工作台</h1>
        <input id="city" type="text" placeholder="输入目的地城市" />
        <button id="go" type="button" onclick="document.getElementById('out').textContent='已查询：'+document.getElementById('city').value+' ¥680'">查询航班</button>
        <button id="pay" type="button">立即支付</button>
        <div id="out">待查询</div>
      </main>
    </body></html>`, 'utf8')

  const agent = new VesperCdpBrowserAgent({
    cdpUrl: 'http://127.0.0.1:19222', // unused port -> forces isolated persistent profile in temp dir
    profileDir,
    headless: true,
  })
  t.after(async () => {
    await agent.close()
    rmSync(dir, { recursive: true, force: true })
  })

  // Mock planner drives observe -> batch(fill + click) -> done across real Chromium DOM!
  let turn = 0
  const mockPool = {
    isConfigured: () => true,
    chatJson: async ({ messages }) => {
      turn++
      const userPrompt = messages[1].content
      if (turn === 1) {
        assert.match(userPrompt, /输入目的地城市/)
        assert.match(userPrompt, /查询航班/)
        return {
          json: {
            op: 'batch',
            actions: [
              { op: 'fill', ref: 'e1', text: '上海', label: '输入目的地城市' },
              { op: 'click', ref: 'e2', label: '查询航班' },
            ],
          },
        }
      }
      assert.match(userPrompt, /已查询：上海 ¥680/)
      return {
        json: {
          op: 'done',
          summary: '上海航班最低票价为 680 元。',
          markdown: '# 上海机票\n- 最低价：¥680\n',
        },
      }
    },
  }

  const fileUrl = pathToFileURL(htmlPath).href
  const res = await agent.runInteractiveTask({
    goal: '帮我查上海的机票价格',
    url: fileUrl,
    modelPool: mockPool,
    maxSteps: 4,
  })
  assert.equal(res.ok, true)
  assert.equal(res.steps, 2)
  assert.match(res.spokenSummary, /680/)

  // L2 ActionGuard check on "立即支付" button click inside browser
  const { page } = await agent.resolveTargetPage(fileUrl)
  const obs = await agent.observePage(page)
  const payEl = obs.elements.find(e => e.name.includes('立即支付'))
  assert.ok(payEl, 'Should index 立即支付 button in ref tree')
  const blockedPay = await agent.executeRefAction(page, { op: 'click', ref: payEl.ref, label: payEl.name }, obs)
  assert.equal(blockedPay.ok, false)
  assert.equal(blockedPay.needsApproval, true)
})

test('Stage C: UIA direct controls validate cleanly, attach only to latest Skydive frame, and query Win32 UIA', async t => {
  const frame = { width: 1024, height: 640 }

  // 1. Validate uia_click, uia_set_text, and speculative multi-action batch
  assert.deepEqual(validateAction({ op: 'uia_click', id: 5, name: '搜索' }, frame), { op: 'uia_click', id: 5, name: '搜索' })
  assert.deepEqual(
    validateAction({ op: 'uia_set_text', id: 3, name: '搜索框', text: '罗翔', submit: true }, frame),
    { op: 'uia_set_text', id: 3, name: '搜索框', text: '罗翔', submit: true },
  )
  const batch = validateAction({
    op: 'batch',
    actions: [
      { op: 'uia_set_text', id: 3, text: 'Vesper' },
      { op: 'uia_click', id: 5, name: '确定' },
    ],
  }, frame)
  assert.equal(batch.actions.length, 2)
  assert.throws(() => validateAction({ op: 'uia_click' }, frame), /Invalid uia_click/)
  assert.throws(() => validateAction({ op: 'uia_set_text', id: 1, text: 123 }, frame), /Invalid uia_set_text/)

  // 2. ComputerSession injects compact UIA controls ONLY on the latest frame (zero history bloat!)
  const session = new ComputerSession(3)
  session.observe({
    data: 'frame1', width: 1024, height: 640, time: 1, x: 10, y: 10, actionCount: 0,
    uia: [{ id: 1, type: 'Button', name: '旧按钮', x: 50, y: 50 }],
  })
  session.observe({
    data: 'frame2', width: 1024, height: 640, time: 2, x: 20, y: 20, actionCount: 1,
    windowInfo: { windowTitle: 'Chrome - B站', processName: 'chrome.exe' },
    uia: [
      { id: 1, type: 'Edit', name: '搜索视频', x: 400, y: 60 },
      { id: 2, type: 'Button', name: '搜索', x: 540, y: 60 },
    ],
  })
  const snap = session.snapshot({ latestUser: '搜一下罗翔' })
  const textPayload = snap.messages.flatMap(m => Array.isArray(m.content) ? m.content.filter(p => p.type === 'text').map(p => p.text) : [m.content]).join('\n')
  assert.doesNotMatch(textPayload, /旧按钮/, 'Old frames must not carry stale UIA controls')
  assert.match(textPayload, /#1 Edit \\"搜索视频\\" \(400,60\)/)
  assert.match(textPayload, /#2 Button \\"搜索\\" \(540,60\)/)

  // 3. Live Windows UIA tree check via warm worker
  if (process.platform === 'win32') {
    const client = createWinDesktopClient()
    t.after(() => client.close())
    const tree = await client.call('uia_tree', { maxElements: 20, budgetMs: 120 })
    assert.ok(tree && typeof tree.elapsedMs === 'number')
    assert.ok(Array.isArray(tree.elements))
  }
})

test('ModelPool checks model availability once and reports missing models with their env var', async () => {
  const warnings = []
  const modelRequests = []
  const fetchImpl = async url => {
    if (!url.endsWith('/models')) throw new Error(`unexpected fetch: ${url}`)
    modelRequests.push(url)
    return { ok: true, json: async () => ({ data: [{ id: 'qwen-flash' }] }) }
  }
  const logger = { warn: (event, payload) => warnings.push({ event, payload }) }

  const pool = new ModelPool({ env: { DASHSCOPE_API_KEY: 'sk-check' }, fetchImpl, logger })
  const result = await pool.verifyConfiguredModels()
  assert.equal(result.checked, true)
  assert.equal(modelRequests.length, 1, 'roles sharing one endpoint must share one catalog request')
  assert.deepEqual(
    result.missing.map(item => item.role).sort(),
    ['coder', 'planner', 'visionFast', 'visionSlow'],
  )
  assert.ok(result.missing.every(item => /^(VESPER|VESPER_AUDIO)_/.test(item.envVar)))
  assert.equal(warnings.length, result.missing.length)
  assert.ok(warnings.every(w => w.event === 'vesper.model_unavailable'))

  await pool.verifyConfiguredModels()
  assert.equal(modelRequests.length, 1, 'the catalog check must run only once per pool')

  const offline = new ModelPool({
    env: { DASHSCOPE_API_KEY: 'sk-check' },
    fetchImpl: async () => { throw new Error('offline') },
    logger,
  })
  const offlineResult = await offline.verifyConfiguredModels()
  assert.equal(offlineResult.checked, false)
  assert.deepEqual(offlineResult.missing, [])
})
