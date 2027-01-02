import test from 'node:test'
import assert from 'node:assert/strict'
import {
  VesperCompanionEngine,
  isPrivateOrBusyWindow,
  matchCompanionVoiceControl,
  VesperSuperBrain,
} from '../src/index.mjs'

test('Phase 2A Privacy & Focus Shield blocks sensitive, meeting, chat, and fullscreen windows at 0 tokens', () => {
  assert.equal(isPrivateOrBusyWindow({ title: '支付宝 - 收银台', processName: 'chrome' }).blocked, true)
  assert.equal(isPrivateOrBusyWindow({ title: '1Password Vault', processName: '1password' }).blocked, true)
  assert.equal(isPrivateOrBusyWindow({ title: '腾讯会议', processName: 'wemeetapp' }).blocked, true)
  assert.equal(isPrivateOrBusyWindow({ title: '微信', processName: 'WeChat' }).blocked, true)
  assert.equal(isPrivateOrBusyWindow({ title: 'B站视频', processName: 'chrome', isFullscreen: true }).blocked, true)
  assert.equal(isPrivateOrBusyWindow({ title: 'Vesper 设置', processName: 'electron' }).blocked, true)

  assert.equal(isPrivateOrBusyWindow({ title: '数据结构与算法 - 哔哩哔哩', processName: 'chrome', isFullscreen: false }).blocked, false)
  assert.equal(isPrivateOrBusyWindow({ title: 'main.js - TypeError报错 - Visual Studio Code', processName: 'Code', isFullscreen: false }).blocked, false)
})

test('Phase 2A Zero-Token Scene Detector + Anti-Nag Cooldown + Companion Brain end-to-end', async () => {
  let clock = 1_700_000_000_000
  let llmCalls = 0
  const fakeModelPool = {
    isConfigured: role => role === 'router',
    async chatJson() {
      llmCalls += 1
      return {
        model: 'qwen-flash',
        elapsedMs: 180,
        json: {
          speak: true,
          tone: 'helpful',
          text: '哎，这个报错看着像类型不匹配，要我帮你一起看一眼吗？',
        },
      }
    },
  }

  const winError = {
    title: 'app.ts - TypeError: Cannot read properties - Visual Studio Code',
    processName: 'Code',
    isFullscreen: false,
  }
  const engine = new VesperCompanionEngine({
    env: { VESPER_COMPANION_ENABLED: '1', VESPER_COMPANION_COOLDOWN_SEC: '120', VESPER_COMPANION_DWELL_MS: '15000' },
    modelPool: fakeModelPool,
    probeWindow: async () => winError,
    now: () => clock,
  })

  // Tick 1: t=0 -> dwell=0ms (<15s) -> 0 LLM tokens!
  const r1 = await engine.evaluateTick()
  assert.equal(r1.spoken, false)
  assert.equal(r1.reason, 'no_meaningful_scene')
  assert.equal(llmCalls, 0)

  // Tick 2: t=+20s -> dwell=20s (>=15s) on error_stuck -> invokes Companion Brain once!
  clock += 20_000
  const r2 = await engine.evaluateTick()
  assert.equal(r2.spoken, true)
  assert.equal(r2.remark.type, 'error_stuck')
  assert.match(r2.remark.text, /报错/)
  assert.equal(llmCalls, 1)

  // Tick 3: t=+30s -> blocked by global 120s cooldown -> 0 LLM tokens!
  clock += 30_000
  const r3 = await engine.evaluateTick()
  assert.equal(r3.spoken, false)
  assert.equal(r3.reason, 'global_cooldown')
  assert.equal(llmCalls, 1)

  // Tick 4: t=+130s (past global cooldown, still same window within 15 min) -> same_scene_dedup -> 0 LLM tokens!
  clock += 130_000
  const r4 = await engine.evaluateTick()
  assert.equal(r4.spoken, false)
  assert.equal(r4.reason, 'same_scene_dedup')
  assert.equal(llmCalls, 1)

  // Snooze test: snooze 30 min blocks even new study scene
  engine.snooze(30, 'voice_snooze')
  const r5 = await engine.evaluateTick({
    activeWindow: { title: '数据结构红黑树教程 - 哔哩哔哩', processName: 'chrome', isFullscreen: false },
  })
  assert.equal(r5.spoken, false)
  assert.equal(r5.reason, 'snoozed')
  assert.equal(llmCalls, 1)

  // Manual peek bypasses snooze & dwell
  const r6 = await engine.evaluateTick({
    activeWindow: { title: '数据结构红黑树教程 - 哔哩哔哩', processName: 'chrome', isFullscreen: false },
    manual: true,
  })
  assert.equal(r6.spoken, true)
  assert.equal(r6.remark.type, 'manual_peek')
  assert.equal(llmCalls, 2)
})

test('Phase 2A filters out robotic boilerplate remarks and supports 0ms voice controls', async () => {
  assert.deepEqual(matchCompanionVoiceControl('开启主动陪伴'), { action: 'enable' })
  assert.deepEqual(matchCompanionVoiceControl('关闭主动陪伴'), { action: 'disable' })
  assert.deepEqual(matchCompanionVoiceControl('安静一会儿'), { action: 'snooze', minutes: 30 })
  assert.deepEqual(matchCompanionVoiceControl('陪我看看屏幕'), { action: 'manual_peek' })
  assert.equal(matchCompanionVoiceControl('打开B站搜索数据结构'), null)

  const engine = new VesperCompanionEngine({
    modelPool: {
      isConfigured: () => true,
      async chatJson() {
        return { model: 'qwen-flash', elapsedMs: 120, json: { speak: true, text: '检测到您正在打开网页，请问还有什么可以帮您？' } }
      },
    },
  })
  const res = await engine.evaluateTick({
    activeWindow: { title: 'GitHub - Jarvis_vesper', processName: 'chrome', isFullscreen: false },
    manual: true,
  })
  assert.equal(res.spoken, false)
  assert.equal(res.reason, 'model_chose_silence')

  const brain = new VesperSuperBrain({ env: { VESPER_COMPANION_ENABLED: '1' } })
  assert.equal(brain.getCompanionStatus().enabled, true)
  brain.updateCompanionConfig({ enabled: false, cooldownSec: 60 })
  assert.equal(brain.getCompanionStatus().enabled, false)
  assert.equal(brain.getCompanionStatus().cooldownSec, 60)
  await brain.close()
})
