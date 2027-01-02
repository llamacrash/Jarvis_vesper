import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { config } from '../src/core/config.mjs'
import { createSkydiveInteractionFactory } from '../src/interaction/skydive.mjs'
import { skydiveProfile } from '../src/interaction/skydive-profile.mjs'

const audio = { key: 'dashscope', model: () => 'qwen-audio-3.1-realtime-plus' }

test('Skydive loads one fixed policy plus persona and runtime without desktop state', () => {
  const file = new URL('../../config/frontend-agent/SKYDIVE_PROMPT.md', import.meta.url)
  const policy = readFileSync(file, 'utf8').trim()
  const { instructions } = skydiveProfile({ assistantProfile: '简短回答' })
  assert.ok(instructions.startsWith(policy + '\n\n# Assistant Profile'))
  assert.match(instructions, /简短回答/)
  assert.match(instructions, /<runtime_context>/)
  assert.match(instructions, /computer_update/)
  assert.doesNotMatch(instructions, /computer_state|"phase":/)
})

test('Skydive supports a standalone override and falls back only to the packaged Skydive policy', t => {
  const root = mkdtempSync(join(tmpdir(), 'vesper-skydive-prompt-'))
  const previous = { root: config.root, frontendPromptDir: config.frontendPromptDir }
  t.after(() => {
    Object.assign(config, previous)
    rmSync(root, { recursive: true, force: true })
  })
  const packaged = join(root, 'config/frontend-agent')
  const custom = join(root, 'custom')
  mkdirSync(packaged, { recursive: true })
  mkdirSync(custom)
  config.root = root
  config.frontendPromptDir = custom
  const profile = () => skydiveProfile({ assistantProfile: 'persona' }).instructions
  writeFileSync(join(packaged, 'SKYDIVE_PROMPT.md'), 'Packaged Skydive')
  writeFileSync(join(custom, 'PROMPT.md'), '# Role\nOrdinary Realtime')
  assert.match(profile(), /^Packaged Skydive\n\n# Assistant Profile/)
  rmSync(join(custom, 'PROMPT.md'))
  const override = join(custom, 'SKYDIVE_PROMPT.md')
  writeFileSync(override, '  Custom Skydive  ')
  assert.match(profile(), /^Custom Skydive\n\n# Assistant Profile/)
  writeFileSync(override, '  ')
  assert.throws(profile, /SKYDIVE_PROMPT\.md must not be empty/)
})

test('only desktop Vesper Audio Realtime connections attach to the desktop port', () => {
  const port = new EventEmitter()
  const create = createSkydiveInteractionFactory({ port, enabled: true, env: {} })
  for (const [key, model] of [
    ['dashscope', 'qwen3-omni-flash-realtime'],
    ['dashscope', 'qwen-omni-3.8-realtime'],
    ['dashscope-live', 'qwen-audio-3.1-live'],
    ['openai', 'gpt-live-1'],
  ]) {
    assert.equal(create({ clientType: 'desktop', provider: { key, model: () => model } }), null)
  }
  assert.equal(create({ clientType: 'web', provider: audio }), null)
  assert.equal(port.listenerCount('message'), 0)
})

function setup(t, { infer, beforeReply, env } = {}) {
  const port = new EventEmitter()
  const actions = []
  const errors = []
  const updates = []
  const speech = []
  port.postMessage = message => {
    if (message.type !== 'pixel-request') return
    const { op } = message.action
    actions.push(op)
    const value = op === 'frame' ? { data: 'image', width: 80, height: 80, time: Date.now() } : undefined
    void Promise.resolve(beforeReply?.(op)).then(() => {
      port.emit('message', { data: { ...message, type: 'pixel-reply', value } })
    })
  }
  const create = createSkydiveInteractionFactory({
    port, enabled: true, env: env ?? {},
    createModel: env ? undefined : () => infer ?? (async ({ periodic }) => ({ op: periodic ? 'progress' : 'idle' })),
  })
  const settled = Promise.withResolvers()
  const connect = () => create({
    clientType: 'desktop', provider: audio, ownerId: 'desktop', sessionId: 'one',
    logger: { info() {}, warn() {} }, canSubmit: () => true, modeChanged() {},
    async appendContext(text) { updates.push(text) },
    async requestSpeech(message, current) { speech.push({ ...message, current }) },
    onError: error => errors.push(error), onSettled: settled.resolve,
  })
  t.after(async () => {
    await tick()
    assert.deepEqual(errors, [])
    assert.equal(port.listenerCount('message'), 0)
  })
  return { connect, actions, updates, speech, settled: settled.promise }
}

test('progress is deduplicated within one run and raw errors stay private', t => {
  const { connect, updates } = setup(t)
  const interaction = connect()
  try {
    const progress = { phase: 'running', summary: '已打开文件夹', task: 'private task', plan: 'private plan' }
    interaction.publish({ phase: 'running', summary: '  ' })
    interaction.publish(progress)
    interaction.publish({ phase: 'checking' })
    interaction.publish({ phase: 'running', lastAction: 'click', step: 2 })
    interaction.publish({ ...progress, summary: ' 已打开文件夹 ' })
    assert.equal(updates.length, 1)
    interaction.publish({ phase: 'observing' })
    interaction.publish(progress)
    interaction.publish({ phase: 'failed', reason: 'inference_error', text: 'private error' })
    assert.deepEqual(updates, [
      '<computer_update>{"kind":"progress","text":"已打开文件夹"}</computer_update>',
      '<computer_update>{"kind":"progress","text":"已打开文件夹"}</computer_update>',
      '<computer_update>{"kind":"failed","text":"电脑操作未能完成。"}</computer_update>',
    ])
  } finally {
    interaction.close('disconnect')
  }
})

for (const [name, settings, fast, slow] of [
  ['default vision model', {}, 'deepseek-v4.1-flash-1214', 'deepseek-v4.1-flash-1214'],
  ['shared vision model', { VESPER_AUDIO_COMPUTER_MODEL: 'vision' }, 'vision', 'vision'],
  ['review override', { VESPER_AUDIO_COMPUTER_MODEL: 'vision', VESPER_AUDIO_COMPUTER_SLOW_MODEL: 'review' }, 'vision', 'review'],
  ['legacy action model', { VESPER_AUDIO_COMPUTER_FAST_MODEL: 'legacy' }, 'legacy', 'legacy'],
  ['new key takes precedence', { VESPER_AUDIO_COMPUTER_MODEL: 'vision', VESPER_AUDIO_COMPUTER_FAST_MODEL: 'legacy' }, 'vision', 'vision'],
]) {
  test('Skydive inference / ' + name, { timeout: 2000 }, async t => {
    const requests = []
    t.mock.method(globalThis, 'fetch', async (_, { body }) => {
      const { model, enable_thinking: thinking } = JSON.parse(body)
      requests.push({ model, thinking })
      const content = JSON.stringify({ op: thinking ? 'progress' : 'idle' })
      return Response.json({ choices: [{ message: { content } }] })
    })
    const { connect, settled } = setup(t, {
      env: { DASHSCOPE_BASE_URL: 'https://example.test/v1', DASHSCOPE_API_KEY: 'test', ...settings },
    })
    const interaction = connect()
    try {
      const turnId = 'first'
      interaction.onInput({ type: 'turn.started', turnId }, { source: 'manual' })
      interaction.onInput({ type: 'transcript.final', role: 'user', content: 'open', turnId })
      await settled
      assert.deepEqual(requests.filter(r => r.thinking === false).map(r => r.model), [fast])
      assert.deepEqual(requests.filter(r => r.thinking === true).map(r => r.model), [slow])
    } finally {
      interaction.close('disconnect')
    }
  })
}

for (const action of ['mute', 'reconnect']) {
  test('wait for desktop stop acknowledgement before restarting after ' + action, { timeout: 2000 }, async t => {
    const stop = Promise.withResolvers()
    const release = Promise.withResolvers()
    const { connect, actions, settled } = setup(t, {
      beforeReply(op) {
        if (op === 'stop') {
          stop.resolve()
          return release.promise
        }
      },
    })
    let interaction = connect()
    function submit(turnId) {
      interaction.onInput({ type: 'turn.started', turnId }, { source: 'manual' })
      interaction.onInput({ type: 'transcript.final', role: 'user', content: 'open', turnId })
    }
    try {
      submit('first')
      await stop.promise
      if (action === 'mute') interaction.pause('mic_muted')
      else {
        interaction.close('disconnect')
        interaction = connect()
      }
      submit('second')
      await tick()
      assert.deepEqual(actions, ['start', 'frame', 'stop'])
      release.resolve()
      await settled
      assert.deepEqual(actions, ['start', 'frame', 'stop', 'start', 'frame', 'stop'])
    } finally {
      release.resolve()
      interaction.close('disconnect')
    }
  })
}

test('an invalid voice turn cannot steer an in-flight task, even with a late final', { timeout: 2000 }, async t => {
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const inputs = []
  const { connect, settled } = setup(t, {
    async infer({ role, history, signal }) {
      if (role === 'slow') return { op: 'progress' }
      inputs.push(history.at(-1).user)
      started.resolve(signal)
      await release.promise
      return { op: 'idle' }
    },
  })
  const interaction = connect()
  const transcript = (turnId, type, content) => interaction.onInput({ type, turnId, role: 'user', content })
  try {
    interaction.onSpeechStarted({ turnId: 'valid' })
    transcript('valid', 'transcript.delta', 'open')
    transcript('valid', 'transcript.final', 'open Edge')
    interaction.onSpeechStopped({ turnId: 'valid' })
    const signal = await started.promise
    interaction.onSpeechStarted({ turnId: 'noise' })
    transcript('noise', 'transcript.delta', 'quit')
    interaction.onSpeechStopped({ turnId: 'noise', reason: 'turn_invalid' })
    transcript('noise', 'transcript.final', 'quit Edge')
    assert.equal(signal.aborted, false)
    release.resolve()
    await settled
    assert.deepEqual(inputs, ['open Edge'])
  } finally {
    release.resolve()
    interaction.close('disconnect')
  }
})

test('a corrected final steers the in-flight run, a duplicate or old final cannot restart it', { timeout: 2000 }, async t => {
  const first = Promise.withResolvers()
  const inputs = []
  const { connect, actions, updates, speech, settled } = setup(t, {
    async infer({ role, periodic, history, signal }) {
      if (periodic) return { op: 'progress' }
      if (role === 'slow') return { op: 'report', outcome: 'completed', text: 'Done' }
      inputs.push(history.at(-1).user)
      if (inputs.length === 1) {
        first.resolve(signal)
        return new Promise(() => {})
      }
      return { op: 'check' }
    },
  })
  const interaction = connect()
  const turnId = 'voice'
  const final = content => interaction.onInput({ type: 'transcript.final', role: 'user', content, turnId })
  try {
    interaction.onSpeechStarted({ turnId })
    interaction.onInput({ type: 'transcript.delta', role: 'user', content: 'open', turnId })
    interaction.onSpeechStopped({ turnId })
    const signal = await first.promise
    final('open Edge')
    assert.equal(signal.aborted, true)
    await settled
    assert.deepEqual(updates, [])
    assert.deepEqual(speech.map(s => s.text), ['<computer_update>{"kind":"completed","text":"Done"}</computer_update>'])
    final('open Edge.')
    assert.equal(speech[0].current(), true)
    final('open another app')
    assert.equal(speech[0].current(), false)
    await tick()
    assert.deepEqual(inputs, ['open', 'open Edge'])
    // Initial frame, corrected instruction, asynchronous review refresh and explicit check.
    assert.deepEqual(actions, ['start', 'frame', 'frame', 'frame', 'frame', 'stop'])
    assert.equal(speech.length, 1)
  } finally {
    interaction.close('disconnect')
  }
})

for (const fast of ['idle', 'pending']) {
  test('a corrected transcript keeps completion silent when the latest fast decision is ' + fast, { timeout: 2000 }, async t => {
    const reviewing = Promise.withResolvers()
    const completed = { op: 'report', outcome: 'completed', text: 'Done' }
    const { connect, speech, updates, settled } = setup(t, {
      async infer({ role, periodic, revision }) {
        if (!revision) {
          if (periodic) return { op: 'progress' }
          if (role === 'fast') return { op: 'check' }
          reviewing.resolve()
          return new Promise(() => {})
        }
        if (role === 'fast') return fast === 'idle' ? { op: 'idle' } : new Promise(() => {})
        if (periodic && fast === 'idle') return { op: 'progress' }
        return completed
      },
    })
    const interaction = connect()
    const turnId = 'voice'
    try {
      interaction.onSpeechStarted({ turnId })
      interaction.onInput({ type: 'transcript.delta', role: 'user', content: '看看', turnId })
      interaction.onSpeechStopped({ turnId })
      await reviewing.promise
      interaction.onInput({ type: 'transcript.final', role: 'user', content: '看到了', turnId })
      await settled
      assert.deepEqual(speech, [])
      assert.deepEqual(updates, ['<computer_update>{"kind":"completed","text":"Done"}</computer_update>'])
    } finally {
      interaction.close('disconnect')
    }
  })
}

test('input permission failure crosses the desktop bridge once without replay or leaking host details', { timeout: 2000 }, async t => {
  const port = new EventEmitter()
  const ops = [], logs = [], errors = [], updates = []
  port.postMessage = message => {
    if (message.type !== 'pixel-request') return
    const { op } = message.action
    ops.push(op)
    const reply = op === 'hotkey'
      ? { error: 'private host details', errorCode: 'input_permission_denied' }
      : { value: { width: 100, height: 100, data: 'fake' } }
    queueMicrotask(() => port.emit('message', { data: { ...message, type: 'pixel-reply', ...reply } }))
  }
  const settled = Promise.withResolvers()
  const create = createSkydiveInteractionFactory({
    port, enabled: true, env: {},
    createModel: () => async ({ periodic }) => periodic
      ? { op: 'progress' } : { op: 'hotkey', keys: ['cmd', 'space'] },
  })
  const interaction = create({
    clientType: 'desktop', provider: audio, ownerId: 'desktop', sessionId: 's',
    logger: { info: (event, fields) => logs.push({ event, ...fields }), warn() {} },
    canSubmit: () => true, modeChanged() {}, async appendContext(text) { updates.push(text) },
    onError: error => errors.push(error), onSettled: settled.resolve,
  })
  t.after(() => interaction.close('disconnect'))
  const turnId = 'voice'
  interaction.onSpeechStarted({ turnId })
  interaction.onInput({ type: 'transcript.final', role: 'user', content: 'open', turnId })
  interaction.onSpeechStopped({ turnId })
  await settled.promise
  assert.deepEqual(ops, ['start', 'frame', 'hotkey', 'stop'])
  assert.equal(errors.length, 1)
  assert.equal(errors[0].code, 'input_permission_denied')
  assert.equal(logs.find(l => l.event === 'computer_use.action').errorCode, 'input_permission_denied')
  assert.equal(logs.find(l => l.event === 'computer_use.exit').reason, 'input_permission_denied')
  assert.equal(updates.length, 1)
  assert.match(updates[0], /辅助功能/)
  assert.doesNotMatch(JSON.stringify([logs, updates]), /private host details/)
})

test('browser search combo opens real search URL instead of bare open_app and survives final punctuation revision', { timeout: 2000 }, async t => {
  const port = new EventEmitter()
  const executed = []
  const speech = []
  const settled = Promise.withResolvers()
  port.postMessage = message => {
    if (message.type !== 'pixel-request') return
    executed.push(message.action)
    queueMicrotask(() => port.emit('message', { data: { ...message, type: 'pixel-reply', value: { ok: true } } }))
  }
  const create = createSkydiveInteractionFactory({
    port, enabled: true, env: {},
    vesperBrain: {
      isPureChat: () => false,
      contextMemory: { recordAction() {}, resolveFollowUp: () => null },
    },
    createModel: () => async () => ({ op: 'done', text: 'fallback' }),
  })
  const interaction = create({
    clientType: 'desktop', provider: audio, ownerId: 'desktop', sessionId: 's',
    logger: { info() {}, warn() {} },
    canSubmit: () => true, modeChanged() {}, async appendContext() {},
    async requestSpeech(text, current) { speech.push({ text, valid: current() }); return { completed: true } },
    onError() {}, onSettled: settled.resolve,
  })
  t.after(() => interaction.close('disconnect'))
  const turnId = 'turn-search-cursor'
  interaction.onSpeechStarted({ turnId })
  interaction.onInput({ type: 'transcript.delta', role: 'user', content: '帮我打开浏览器搜索Cursor', turnId })
  interaction.onSpeechStopped({ turnId })
  interaction.onInput({ type: 'transcript.final', role: 'user', content: '帮我打开浏览器搜索Cursor。', turnId })
  await settled.promise
  assert.equal(executed.length, 1)
  assert.equal(executed[0].op, 'open_url')
  assert.match(executed[0].url, /bing\.com\/search\?q=Cursor/i)
  assert.equal(speech.length, 1)
  assert.equal(speech[0].valid, true)
})

test('delegated voice turn rescues a router chat drop so no silent black hole occurs', { timeout: 2000 }, async t => {
  const port = new EventEmitter()
  const speech = []
  const settled = Promise.withResolvers()
  port.postMessage = message => {
    if (message.type !== 'pixel-request') return
    const reply = message.action.op === 'frame'
      ? { value: { width: 100, height: 100, data: 'fake' } }
      : { value: { ok: true } }
    queueMicrotask(() => port.emit('message', { data: { ...message, type: 'pixel-reply', ...reply } }))
  }
  const create = createSkydiveInteractionFactory({
    port, enabled: true, env: {},
    vesperBrain: {
      isPureChat: () => false,
      contextMemory: { recordAction() {}, resolveFollowUp: () => null, latestWindow: () => null },
      async routeIntent() { return { track: 'chat', source: 'llm_router' } },
    },
    createModel: () => async ({ role, periodic }) => {
      if (periodic) return { op: 'progress' }
      return role === 'fast' ? { op: 'done', text: '已经帮你继续搜索了。' } : { op: 'report', outcome: 'completed', text: '已经帮你继续搜索了。' }
    },
  })
  const interaction = create({
    clientType: 'desktop', provider: audio, ownerId: 'desktop', sessionId: 's',
    logger: { info() {}, warn() {} },
    canSubmit: () => true, modeChanged() {}, async appendContext() {},
    async requestSpeech(text, current) { speech.push({ text, valid: current() }); return { completed: true } },
    onError() {}, onSettled: settled.resolve,
  })
  t.after(() => interaction.close('disconnect'))
  const turnId = 'turn-buranne'
  interaction.onSpeechStarted({ turnId })
  interaction.onInput({ type: 'transcript.final', role: 'user', content: '不然呢。', turnId })
  interaction.onSpeechStopped({ turnId })
  await tick()
  // Voice frontend calls silent `delegated` tool after router dropped it as chat -> MUST rescue!
  interaction.onDelegatedTurn(turnId)
  await settled.promise
  assert.equal(speech.length, 1)
  assert.match(speech[0].text.text, /已经帮你继续搜索了/)
})

test('final transcript revision while async semantic router is in flight executes the complete command instead of dropping it', { timeout: 2000 }, async t => {
  const port = new EventEmitter()
  const executed = []
  const routedTexts = []
  const settled = Promise.withResolvers()
  port.postMessage = message => {
    if (message.type !== 'pixel-request') return
    executed.push(message.action)
    queueMicrotask(() => port.emit('message', { data: { ...message, type: 'pixel-reply', value: { ok: true } } }))
  }
  const slowRoute = Promise.withResolvers()
  const create = createSkydiveInteractionFactory({
    port, enabled: true, env: {},
    vesperBrain: {
      isPureChat: () => false,
      contextMemory: { recordAction() {}, resolveFollowUp: () => null, latestWindow: () => null },
      async routeIntent(text) {
        routedTexts.push(text)
        if (text === '打开An') return slowRoute.promise
        return { track: 'gui_skydive', source: 'llm_router' }
      },
    },
    createModel: () => async () => ({ op: 'done', text: 'fallback' }),
  })
  const interaction = create({
    clientType: 'desktop', provider: audio, ownerId: 'desktop', sessionId: 's',
    logger: { info() {}, warn() {} },
    canSubmit: () => true, modeChanged() {}, async appendContext() {},
    async requestSpeech() { return { completed: true } },
    onError() {}, onSettled: settled.resolve,
  })
  t.after(() => interaction.close('disconnect'))
  const turnId = 'turn-anthropic-race'
  interaction.onSpeechStarted({ turnId })
  // Partial stream triggers slow async routeIntent
  interaction.onInput({ type: 'transcript.delta', role: 'user', content: '打开An', turnId })
  interaction.onSpeechStopped({ turnId })
  // 89ms later, complete final arrives BEFORE slowRoute resolves!
  interaction.onInput({ type: 'transcript.final', role: 'user', content: '打开Anthropic。', turnId })
  slowRoute.resolve({ track: 'gui_skydive' })
  await settled.promise
  assert.deepEqual(routedTexts, ['打开An'])
  assert.equal(executed.length, 1)
  assert.equal(executed[0].op, 'open_url')
  assert.equal(executed[0].url, 'https://www.anthropic.com')
})

test('final transcript revision while async router is in flight re-routes full Skydive instruction cleanly', { timeout: 2000 }, async t => {
  const port = new EventEmitter()
  const seenInstructions = []
  const settled = Promise.withResolvers()
  port.postMessage = message => {
    if (message.type !== 'pixel-request') return
    const reply = message.action.op === 'frame'
      ? { value: { width: 100, height: 100, data: 'fake' } }
      : { value: { ok: true } }
    queueMicrotask(() => port.emit('message', { data: { ...message, type: 'pixel-reply', ...reply } }))
  }
  const slowFirst = Promise.withResolvers()
  const create = createSkydiveInteractionFactory({
    port, enabled: true, env: {},
    vesperBrain: {
      isPureChat: () => false,
      contextMemory: { recordAction() {}, resolveFollowUp: () => null, latestWindow: () => null },
      async routeIntent(text) {
        if (text === '去我的系统托盘') return slowFirst.promise
        return { track: 'gui_skydive', source: 'llm_router' }
      },
    },
    createModel: () => async ({ role, periodic, history }) => {
      if (periodic) return { op: 'progress' }
      if (role === 'fast') {
        seenInstructions.push(history.at(-1).user)
        return { op: 'done', text: '已在系统托盘打开 QQ。' }
      }
      return { op: 'report', outcome: 'completed', text: '已在系统托盘打开 QQ。' }
    },
  })
  const interaction = create({
    clientType: 'desktop', provider: audio, ownerId: 'desktop', sessionId: 's',
    logger: { info() {}, warn() {} },
    canSubmit: () => true, modeChanged() {}, async appendContext() {},
    async requestSpeech() { return { completed: true } },
    onError() {}, onSettled: settled.resolve,
  })
  t.after(() => interaction.close('disconnect'))
  const turnId = 'turn-tray-qq-race'
  interaction.onSpeechStarted({ turnId })
  interaction.onInput({ type: 'transcript.delta', role: 'user', content: '去我的系统托盘', turnId })
  interaction.onSpeechStopped({ turnId })
  interaction.onInput({ type: 'transcript.final', role: 'user', content: '去我的系统托盘里面打开QQ。', turnId })
  slowFirst.resolve({ track: 'gui_skydive' })
  await settled.promise
  assert.deepEqual(seenInstructions, ['去我的系统托盘里面打开QQ。'])
})

test('angry complaint and in-app music search never hijack into Bing open_url, and partial stream + final fires only one clean search', { timeout: 2000 }, async t => {
  const { VesperContextMemory, matchInstantOsTool } = await import('../../packages/vesper-engine/src/index.mjs')
  const port = new EventEmitter()
  const executed = []
  const skydivePrompts = []
  let resolveSettled
  const nextSettled = () => new Promise(r => { resolveSettled = r })
  port.postMessage = message => {
    if (message.type !== 'pixel-request') return
    executed.push(message.action)
    const reply = message.action.op === 'frame'
      ? { value: { width: 100, height: 100, data: 'fake' } }
      : { value: { ok: true } }
    queueMicrotask(() => port.emit('message', { data: { ...message, type: 'pixel-reply', ...reply } }))
  }
  const memory = new VesperContextMemory({ persist: false })
  const create = createSkydiveInteractionFactory({
    port, enabled: true, env: {},
    vesperBrain: {
      isPureChat: () => false,
      contextMemory: memory,
      async routeIntent() { return { track: 'gui_skydive', source: 'llm_router' } },
    },
    createModel: () => async ({ role, periodic, history }) => {
      if (periodic) return { op: 'progress' }
      if (role === 'fast') {
        skydivePrompts.push(history.at(-1).user)
        return { op: 'done', text: '已在 QQ音乐 中操作。' }
      }
      return { op: 'report', outcome: 'completed', text: '已在 QQ音乐 中操作。' }
    },
  })
  const interaction = create({
    clientType: 'desktop', provider: audio, ownerId: 'desktop', sessionId: 's',
    logger: { info() {}, warn() {} },
    canSubmit: () => true, modeChanged() {}, async appendContext() {},
    async requestSpeech() { return { completed: true } },
    onError() {}, onSettled: () => resolveSettled?.(),
  })
  t.after(() => interaction.close('disconnect'))

  // 1. Partial stream + rapid final revision -> MUST open ONLY ONE clean tab ("数据结构", stripping "不是手机结构")
  let p = nextSettled()
  interaction.onSpeechStarted({ turnId: 't-bili' })
  interaction.onInput({ type: 'transcript.delta', role: 'user', content: '打开B站搜索手机', turnId: 't-bili' })
  interaction.onSpeechStopped({ turnId: 't-bili' })
  interaction.onInput({ type: 'transcript.final', role: 'user', content: '打开B站，搜索数据结构，不是手机结构。', turnId: 't-bili' })
  await p
  const openUrls = executed.filter(a => a.op === 'open_url')
  assert.equal(openUrls.length, 1)
  assert.equal(openUrls[0].url, 'https://search.bilibili.com/all?keyword=%E6%95%B0%E6%8D%AE%E7%BB%93%E6%9E%84')

  // 2. Angry complaint mentioning "打开浏览器搜索" MUST NOT open Bing! Goes to Skydive instead.
  p = nextSettled()
  interaction.onSpeechStarted({ turnId: 't-qq' })
  interaction.onInput({ type: 'transcript.final', role: 'user', content: '我不是打开QQ音乐了吗？你在QQ音乐里面搜索，为什么要打开浏览器搜索？', turnId: 't-qq' })
  interaction.onSpeechStopped({ turnId: 't-qq' })
  await p
  assert.equal(executed.filter(a => a.op === 'open_url').length, 1)
  assert.equal(skydivePrompts.length, 1)

  // 3. Battery question routes in 0ms to system_info
  assert.deepEqual(matchInstantOsTool('我现在电脑的电量是多少？'), { track: 'os_tool', tool: 'system_info', args: {} })
})
