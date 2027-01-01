import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import test from 'node:test'
import { migrateRealtimeFileEnvironment, realtimeRuntimeEnvironment, realtimeSettingsFromEnvironment } from '../shared/realtime-provider-definitions.mjs'
import { resolveRealtimeFrontendConfiguration } from '../shared/realtime-provider-catalog.mjs'
import { createSettingsStore } from '../desktop/src/settings-store.mjs'
import { resolveConfigModel, updateRealtimeModelConfig } from '../cli/src/config-command.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'vesper-provider-isolation-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const configDir = join(root, 'config')
  mkdirSync(configDir)
  return { root, configDir, clientDir: join(root, 'client'), env: {} }
}
const encode = values => Object.entries(values).map(([key, value]) => key + '=' + value).join('\n') + '\n'

test('legacy normalization is idempotent and never mutates input or other module keys', () => {
  const input = {
    VESPER_AUDIO_REALTIME_PROVIDER: 'stepfun', STEPFUN_API_KEY: 'step-key',
    STEPFUN_REALTIME_MODEL: 'stepaudio-3-realtime-preview', STEPFUN_REALTIME_URL: 'wss://step.example/realtime',
    STEPFUN_REALTIME_VOICE: 'voice', DASHSCOPE_API_KEY: 'backend-key',
  }
  const result = migrateRealtimeFileEnvironment(input)
  assert.equal(result.VESPER_AUDIO_REALTIME_API_KEY, 'step-key')
  assert.equal(result.VESPER_AUDIO_REALTIME_MODEL, 'stepaudio-3-realtime-preview')
  assert.equal(result.VESPER_AUDIO_REALTIME_URL, 'wss://step.example/realtime')
  assert.equal(result.VESPER_AUDIO_REALTIME_VOICE, 'voice')
  assert.equal(result.DASHSCOPE_API_KEY, 'backend-key')
  assert.equal(input.VESPER_AUDIO_REALTIME_API_KEY, undefined)
  assert.deepEqual(migrateRealtimeFileEnvironment(result), result)
})

test('canonical frontend credential is independent of a different backend credential', () => {
  const input = { DASHSCOPE_API_KEY: 'backend-value', VESPER_AUDIO_REALTIME_API_KEY: 'frontend-value' }
  const result = migrateRealtimeFileEnvironment(input)
  assert.equal(result.DASHSCOPE_API_KEY, 'backend-value')
  assert.equal(resolveRealtimeFrontendConfiguration(result).credential, 'frontend-value')
})

test('serialization emits only the five active settings', () => {
  const input = {
    DASHSCOPE_API_KEY: 'dash-key', STEPFUN_API_KEY: 'step-key',
    VESPER_AUDIO_REALTIME_MODEL: 'qwen-audio-3.0-realtime-flash',
    VESPER_AUDIO_REALTIME_BASE_URL: 'wss://dash.example/realtime',
    VESPER_AUDIO_REALTIME_VOICE: 'dash-voice', VESPER_OMNI_REALTIME_VOICE: 'omni-voice',
  }
  assert.deepEqual(realtimeRuntimeEnvironment(realtimeSettingsFromEnvironment(input)), {
    VESPER_AUDIO_REALTIME_PROVIDER: 'dashscope', VESPER_AUDIO_REALTIME_API_KEY: 'dash-key',
    VESPER_AUDIO_REALTIME_MODEL: input.VESPER_AUDIO_REALTIME_MODEL,
    VESPER_AUDIO_REALTIME_URL: input.VESPER_AUDIO_REALTIME_BASE_URL,
    VESPER_AUDIO_REALTIME_VOICE: 'dash-voice',
  })
})

test('obsolete profile files cannot restore credentials on a provider switch', t => {
  const options = fixture(t)
  const configPath = join(options.configDir, 'config.env')
  writeFileSync(configPath, encode({
    VESPER_AUDIO_REALTIME_PROVIDER: 'stepfun', VESPER_AUDIO_REALTIME_API_KEY: 'step-key',
  }))
  writeFileSync(join(options.configDir, 'realtime-profiles.json'), JSON.stringify({
    activeProvider: 'dashscope', profiles: { dashscope: { credential: 'obsolete-key' } },
  }))
  const store = createSettingsStore(options)
  assert.equal(store.load().realtimeApiKey, 'step-key')
  store.save({ realtimeProvider: 'dashscope' })
  assert.equal(store.load().realtimeApiKey, '')
  assert.equal(parseEnv(readFileSync(configPath, 'utf8')).VESPER_AUDIO_REALTIME_API_KEY, '')
})

test('CLI model edits use the canonical field and preserve unrelated keys', t => {
  const options = fixture(t)
  const path = join(options.configDir, 'config.env')
  writeFileSync(path, encode({
    VESPER_AUDIO_REALTIME_PROVIDER: 'stepfun', STEPFUN_REALTIME_MODEL: 'stepaudio-3-realtime-preview',
    DASHSCOPE_API_KEY: 'backend-key',
  }))
  const result = updateRealtimeModelConfig(path, 'stepaudio-3-realtime-preview')
  assert.equal(result.environment, 'VESPER_AUDIO_REALTIME_MODEL')
  const after = parseEnv(readFileSync(path, 'utf8'))
  assert.equal(after.VESPER_AUDIO_REALTIME_MODEL, 'stepaudio-3-realtime-preview')
  assert.equal(after.DASHSCOPE_API_KEY, 'backend-key')
  assert.equal(resolveConfigModel({}, readFileSync(path, 'utf8')), 'stepaudio-3-realtime-preview')
})

test('CLI model display does not retain the previous provider model across source overrides', () => {
  assert.equal(resolveConfigModel({ VESPER_AUDIO_REALTIME_PROVIDER: 'stepfun' },
    'VESPER_AUDIO_REALTIME_PROVIDER=dashscope\nVESPER_AUDIO_REALTIME_MODEL=qwen-audio-3.0-realtime-plus\n'),
  'stepaudio-3-realtime-preview')
  assert.equal(resolveConfigModel({ VESPER_AUDIO_REALTIME_PROVIDER: 'minicpm-o' }), 'openbmb/MiniCPM-o-4_5')
})

test('CLI normalizes legacy OpenAI provider aliases while preserving unrelated configuration', t => {
  const options = fixture(t)
  const path = join(options.configDir, 'config.env')
  writeFileSync(path, encode({
    VESPER_AUDIO_REALTIME_PROVIDER: 'gpt-live',
    OPENAI_REALTIME_MODEL: 'gpt-realtime-2.1',
    OPENAI_REALTIME_URL: 'wss://legacy.example/realtime',
    OPENAI_REALTIME_VOICE: 'marin',
    OPENAI_API_KEY: 'service-key',
    DASHSCOPE_API_KEY: 'backend-key',
  }))
  updateRealtimeModelConfig(path, 'gpt-live-1')
  const after = parseEnv(readFileSync(path, 'utf8'))
  assert.equal(after.VESPER_AUDIO_REALTIME_PROVIDER, 'openai')
  assert.equal(after.VESPER_AUDIO_REALTIME_MODEL, 'gpt-live-1')
  assert.equal(after.OPENAI_REALTIME_URL, 'wss://legacy.example/realtime')
  assert.equal(after.OPENAI_API_KEY, 'service-key')
  assert.equal(after.DASHSCOPE_API_KEY, 'backend-key')
  const reread = resolveRealtimeFrontendConfiguration(after)
  assert.equal(reread.active.adapter, 'openai-live')
  assert.equal(reread.active.endpoint, 'wss://api.openai.com/v1/live/sessions')
  assert.equal(reread.active.voice, '')
  assert.equal(reread.credential, 'service-key')
})

test('CLI migrates only a saved Realtime key alias across adapters and respects an explicit blank canonical key', t => {
  const options = fixture(t)
  const path = join(options.configDir, 'config.env')
  for (const canonical of [undefined, '']) {
    writeFileSync(path, encode({
      VESPER_AUDIO_REALTIME_PROVIDER: 'gpt-live',
      GPT_LIVE_API_KEY: '"saved # legacy key" # retained source comment',
      ...(canonical === undefined ? {} : { VESPER_AUDIO_REALTIME_API_KEY: canonical }),
    }))
    updateRealtimeModelConfig(path, 'gpt-live-1', { env: { VESPER_AUDIO_REALTIME_API_KEY: 'process-only-key' } })
    const content = readFileSync(path, 'utf8')
    const after = parseEnv(content)
    assert.doesNotMatch(content, /process-only-key/)
    assert.equal(after.VESPER_AUDIO_REALTIME_API_KEY, canonical === undefined ? 'saved # legacy key' : '')
    assert.equal(after.GPT_LIVE_API_KEY, 'saved # legacy key')
    assert.equal(resolveRealtimeFrontendConfiguration(after).credential, canonical === undefined ? 'saved # legacy key' : '')
    if (canonical === undefined) assert.match(content, /VESPER_AUDIO_REALTIME_API_KEY="saved # legacy key" # retained source comment/)
  }
})

test('CLI resets a saved ModelBest URL and key on both transitions, even with process overrides', t => {
  const path = join(fixture(t).configDir, 'config.env')
  for (const [from, to, endpoint] of [
    ['openbmb/MiniCPM-o-4_5', 'MiniCPM-o-5.5', 'wss://api.modelbest.cn/v1/realtime?model=MiniCPM-o-5.5&mode=audio'],
    ['MiniCPM-o-5.5', 'openbmb/MiniCPM-o-4_5', 'ws://127.0.0.1:8006/v1/realtime?mode=audio'],
  ]) {
    writeFileSync(path, encode({
      VESPER_AUDIO_REALTIME_PROVIDER: 'minicpmo', VESPER_AUDIO_REALTIME_MODEL: from,
      VESPER_AUDIO_REALTIME_API_KEY: 'saved-token', VESPER_AUDIO_REALTIME_URL: 'wss://old.example/audio',
    }))
    updateRealtimeModelConfig(path, to, {
      env: { VESPER_AUDIO_REALTIME_MODEL: to, VESPER_AUDIO_REALTIME_API_KEY: 'process-token' },
    })
    const content = readFileSync(path, 'utf8')
    assert.doesNotMatch(content, /saved-token|process-token|old.example/)
    const settings = realtimeSettingsFromEnvironment(parseEnv(content))
    assert.equal(settings.realtimeProvider, 'modelbest')
    assert.equal(settings.realtimeModel, to)
    assert.equal(settings.realtimeApiKey, '')
    assert.equal(settings.realtimeUrl, endpoint)
  }
})
