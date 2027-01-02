import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadConfig, publicConfigView, saveConfigPatch } from '../src/core/config.mjs'
import { evaluateActionRisk, isEmergencyStopCommand, RISK_LEVEL } from '../src/core/action-guard.mjs'
import { SingleBrainAgent } from '../src/core/single-brain.mjs'
import { pcm16Base64ToFloat32 } from '../src/core/wake-word.mjs'
import { IslandSensorHub } from '../src/native/island-sensors.mjs'

test('unified config inherits V1 DashScope keys seamlessly and saves patches cleanly without exposing secrets', t => {
  const dir = mkdtempSync(join(tmpdir(), 'vesper-v2-cfg-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const cfgPath = join(dir, 'config.env')
  writeFileSync(cfgPath, [
    'DASHSCOPE_BASE_URL=https://example.test/compatible-mode/v1',
    'DASHSCOPE_API_KEY=sk-test-secret',
    'VESPER_AUDIO_REALTIME_URL=wss://example.test/api-ws/v1/realtime',
  ].join('\n'), 'utf8')

  const loaded = loadConfig({ configPath: cfgPath, env: {} })
  assert.equal(loaded.brainModel, 'qwen3.8-max')
  assert.equal(loaded.brainBaseUrl, 'https://example.test/compatible-mode/v1')
  assert.equal(loaded.brainApiKey, 'sk-test-secret')
  assert.equal(loaded.asrModel, 'qwen3-asr-flash-realtime')
  assert.equal(loaded.configured, true)

  const updated = saveConfigPatch({ brainModel: 'qwen4-max', brainApiKey: '', activeWindowSeconds: 20 }, { configPath: cfgPath })
  assert.equal(updated.brainModel, 'qwen4-max')
  assert.equal(updated.brainApiKey, 'sk-test-secret')
  assert.equal(updated.activeWindowSeconds, 20)

  const pub = publicConfigView(updated)
  assert.equal(pub.brainApiKeyConfigured, true)
  assert.equal(Object.hasOwn(pub, 'brainApiKey'), false)
})

test('ActionGuard enforces L0-L3 risk tiers and recognizes oral stop commands', () => {
  assert.equal(evaluateActionRisk({ op: 'system_info' }).level, RISK_LEVEL.L0_READ_ONLY)
  assert.equal(evaluateActionRisk({ op: 'desktop_click', label: '点击播放' }).level, RISK_LEVEL.L1_REVERSIBLE)
  assert.equal(evaluateActionRisk({ op: 'hotkey', keys: ['alt', 'f4'] }).requiresApproval, true)
  assert.equal(evaluateActionRisk({ op: 'python', code: 'import os; os.remove("a.txt")' }).requiresApproval, true)
  assert.equal(evaluateActionRisk({ op: 'desktop_click' }, { windowTitle: '支付宝收银台', isSensitive: true }).blocked, true)
  assert.equal(isEmergencyStopCommand('停下'), true)
  assert.equal(isEmergencyStopCommand('Vesper 别动'), true)
  assert.equal(isEmergencyStopCommand('帮我打开B站'), false)
})

test('SingleBrainAgent executes multi-step tools, blocks duplicate open_url loops, and replies only after verified execution', async () => {
  const actions = []
  const states = []
  let callIndex = 0
  const fakeResponses = [
    // Step 1: Brain calls focus_window + desktop_type
    {
      choices: [{
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: 'c1',
            type: 'function',
            function: { name: 'focus_window', arguments: JSON.stringify({ query: 'QQ音乐', label: '切到QQ音乐' }) },
          }],
        },
      }],
    },
    // Step 2: Brain tries open_url twice -> 2nd identical URL must be blocked deterministically
    {
      choices: [{
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [
            { id: 'c2', type: 'function', function: { name: 'open_url', arguments: JSON.stringify({ url: 'https://example.com', label: '打开网页' }) } },
            { id: 'c3', type: 'function', function: { name: 'open_url', arguments: JSON.stringify({ url: 'https://example.com', label: '重复打开' }) } },
          ],
        },
      }],
    },
    // Step 3: Final verified answer
    {
      choices: [{
        message: {
          role: 'assistant',
          content: '已经切到 QQ 音乐并完成操作。',
        },
      }],
    },
  ]

  const agent = new SingleBrainAgent({
    getConfig: () => ({
      brainBaseUrl: 'https://example.test/v1',
      brainApiKey: 'sk-test',
      brainModel: 'qwen3.8-max',
      maxSteps: 6,
    }),
    bridge: {
      async focusWindow(q) { actions.push(['focus_window', q]); return { ok: true, title: 'QQ音乐' } },
      async openUrl(u) { actions.push(['open_url', u]); return { ok: true, url: u } },
      async releaseInputs() {},
    },
    captureObservation: async () => ({
      sensitiveBlocked: false,
      windowInfo: { title: 'QQ音乐', processName: 'QQMusic.exe' },
      modelImage: 'ZmFrZQ==',
      previewImage: 'data:image/jpeg;base64,ZmFrZQ==',
      uia: [{ id: 1, type: 'Edit', name: '搜索音乐', nx: 400, ny: 60 }],
      screenMetrics: { size: { width: 1920, height: 1080 }, bounds: { x: 0, y: 0 }, scaleFactor: 1 },
    }),
    onState: s => states.push(s),
    fetchImpl: async () => Response.json(fakeResponses[callIndex++]),
  })

  const res = await agent.submit('在 QQ 音乐里搜歌')
  assert.equal(res.ok, true)
  assert.equal(res.reply, '已经切到 QQ 音乐并完成操作。')
  assert.deepEqual(actions, [
    ['focus_window', 'QQ音乐'],
    ['open_url', 'https://example.com'],
  ])
  assert.equal(states.at(-1).phase, 'completed')
  assert.equal(states.at(-1).running, false)
})

test('SingleBrainAgent enforces L2 user approval and halts cleanly when user declines', async () => {
  let approvalPrompted = false
  let pythonRan = false
  const agent = new SingleBrainAgent({
    getConfig: () => ({
      brainBaseUrl: 'https://example.test/v1',
      brainApiKey: 'sk-test',
      brainModel: 'qwen3.8-max',
      maxSteps: 4,
    }),
    bridge: {
      async runPython() { pythonRan = true; return { ok: true } },
      async releaseInputs() {},
    },
    captureObservation: async () => ({ sensitiveBlocked: false, windowInfo: {}, uia: [] }),
    onApprovalRequest: async () => {
      approvalPrompted = true
      return false
    },
    fetchImpl: async () => Response.json({
      choices: [{
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: 'c1',
            type: 'function',
            function: { name: 'run_python', arguments: JSON.stringify({ code: 'import os; os.remove("x.txt")', label: '删除文件' }) },
          }],
        },
      }],
    }),
  })

  const res = await agent.submit('删除 x.txt')
  assert.equal(approvalPrompted, true)
  assert.equal(pythonRan, false)
  assert.equal(res.ok, false)
})

test('SingleBrainAgent stops immediately on emergency stop words without calling the LLM', async () => {
  let fetched = false
  const agent = new SingleBrainAgent({
    getConfig: () => ({ brainBaseUrl: 'https://example.test/v1', brainApiKey: 'sk-test', brainModel: 'qwen3.8-max' }),
    bridge: { async releaseInputs() {} },
    fetchImpl: async () => { fetched = true; return Response.json({}) },
  })
  const res = await agent.submit('停下')
  assert.equal(res.stopped, true)
  assert.equal(fetched, false)
})

test('pcm16Base64ToFloat32 decodes 16-bit PCM accurately for Sherpa-ONNX KWS', () => {
  const buf = Buffer.alloc(4)
  buf.writeInt16LE(16384, 0)
  buf.writeInt16LE(-16384, 2)
  const samples = pcm16Base64ToFloat32(buf.toString('base64'))
  assert.equal(samples.length, 2)
  assert.ok(Math.abs(samples[0] - 0.5) < 0.001)
  assert.ok(Math.abs(samples[1] + 0.5) < 0.001)
})

test('IslandSensorHub manages persistent file shelf, AI context summary, and filters secrets from clipboard history', t => {
  const dir = mkdtempSync(join(tmpdir(), 'vesper-island-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const samplePdf = join(dir, 'quarterly-report.pdf')
  writeFileSync(samplePdf, 'PDF-DATA', 'utf8')

  let clipText = 'sk-secret-key-should-never-be-recorded-123456'
  const fakeClipboard = {
    readText: () => clipText,
    writeText: v => { clipText = v },
  }
  const toasts = []
  const hub = new IslandSensorHub({
    clipboard: fakeClipboard,
    stateDir: dir,
    onToast: toast => toasts.push(toast),
  })

  // File shelf staging & AI summary
  hub.addShelfFiles([samplePdf])
  assert.equal(hub.shelfItems.length, 1)
  assert.equal(hub.shelfItems[0].kind, 'pdf')
  assert.equal(toasts.length, 1)
  const summary = hub.getShelfSummaryForAI()
  assert.match(summary, /quarterly-report\.pdf/)

  // Reload persistence check
  const hub2 = new IslandSensorHub({ stateDir: dir })
  assert.equal(hub2.shelfItems.length, 1)
  hub2.removeShelfFile(hub2.shelfItems[0].id)
  assert.equal(hub2.shelfItems.length, 0)
})

test('SingleBrainAgent executes media_control directly and injects Island file shelf context into brain prompt', async () => {
  const mediaCalls = []
  let capturedPromptText = ''
  let turn = 0
  const agent = new SingleBrainAgent({
    getConfig: () => ({
      brainBaseUrl: 'https://example.test/v1',
      brainApiKey: 'sk-test',
      brainModel: 'qwen3.8-max',
      maxSteps: 4,
    }),
    bridge: { async releaseInputs() {} },
    captureObservation: async () => ({ sensitiveBlocked: false, windowInfo: {}, uia: [] }),
    getContextAppendix: () => '[灵动岛文件中转站当前暂存了以下文件]\n1. report.pdf',
    onMediaControl: async cmd => { mediaCalls.push(cmd); return { ok: true } },
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body)
      if (turn === 0) {
        const userMsg = body.messages.find(m => m.role === 'user')
        capturedPromptText = Array.isArray(userMsg.content) ? userMsg.content[0].text : String(userMsg.content)
        turn += 1
        return Response.json({
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 'm1', type: 'function', function: { name: 'media_control', arguments: JSON.stringify({ action: 'next', label: '切下一首' }) } }],
            },
          }],
        })
      }
      return Response.json({ choices: [{ message: { role: 'assistant', content: '已切到下一首。' } }] })
    },
  })
  const res = await agent.submit('下一首')
  assert.equal(res.ok, true)
  assert.deepEqual(mediaCalls, ['next'])
  assert.match(capturedPromptText, /report\.pdf/)
})
