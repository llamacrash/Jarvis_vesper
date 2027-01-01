import assert from 'node:assert/strict'
import test from 'node:test'
import { startXOmni } from '../gateway.mjs'

test('X-Omni rejects a missing or blank visual model before starting the gateway', async t => {
  const original = process.env.VESPER_AUDIO_REALTIME_MODEL
  t.after(() => {
    if (original === undefined) delete process.env.VESPER_AUDIO_REALTIME_MODEL
    else process.env.VESPER_AUDIO_REALTIME_MODEL = original
  })
  delete process.env.VESPER_AUDIO_REALTIME_MODEL
  await assert.rejects(startXOmni({ envFile: null }), /VESPER_AUDIO_REALTIME_MODEL/)
  process.env.VESPER_AUDIO_REALTIME_MODEL = '  '
  await assert.rejects(startXOmni({ envFile: null }), /VESPER_AUDIO_REALTIME_MODEL/)
})
