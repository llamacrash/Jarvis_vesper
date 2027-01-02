const form = document.querySelector('#settings-form')
const modelSelect = document.querySelector('#brainModelSelect')
const customModelField = document.querySelector('#customModelField')
const customModelInput = document.querySelector('#brainModelCustom')
const baseUrlInput = document.querySelector('#brainBaseUrl')
const apiKeyInput = document.querySelector('#brainApiKey')
const wakeEnabledInput = document.querySelector('#wakeWordEnabled')
const wakeShortcutInput = document.querySelector('#wakeShortcut')
const activeWindowInput = document.querySelector('#activeWindowSeconds')
const asrModelInput = document.querySelector('#asrModel')
const asrUrlInput = document.querySelector('#asrUrl')
const testBtn = document.querySelector('#test-btn')
const statusMsg = document.querySelector('#status-msg')

function showStatus(text, kind = 'ok') {
  statusMsg.textContent = text
  statusMsg.dataset.kind = kind
  statusMsg.hidden = false
}

function collectPatch() {
  const model = modelSelect.value === '__custom__'
    ? customModelInput.value.trim()
    : modelSelect.value
  return {
    brainModel: model,
    brainBaseUrl: baseUrlInput.value.trim(),
    brainApiKey: apiKeyInput.value.trim(),
    wakeWordEnabled: wakeEnabledInput.checked,
    wakeShortcut: wakeShortcutInput.value.trim() || 'Alt+Space',
    activeWindowSeconds: Number(activeWindowInput.value) || 15,
    asrModel: asrModelInput.value.trim() || 'qwen3-asr-flash-realtime',
    asrUrl: asrUrlInput.value.trim(),
  }
}

modelSelect.addEventListener('change', () => {
  customModelField.hidden = modelSelect.value !== '__custom__'
})

async function init() {
  const cfg = await window.vesperSettings.load()
  const models = cfg.recommendedModels || []
  modelSelect.replaceChildren()
  for (const m of models) {
    const opt = document.createElement('option')
    opt.value = m.id
    opt.textContent = m.label
    modelSelect.appendChild(opt)
  }
  const customOpt = document.createElement('option')
  customOpt.value = '__custom__'
  customOpt.textContent = '自定义模型…'
  modelSelect.appendChild(customOpt)

  if (models.some(m => m.id === cfg.brainModel)) {
    modelSelect.value = cfg.brainModel
    customModelField.hidden = true
  } else {
    modelSelect.value = '__custom__'
    customModelInput.value = cfg.brainModel || ''
    customModelField.hidden = false
  }

  baseUrlInput.value = cfg.brainBaseUrl || ''
  apiKeyInput.placeholder = cfg.brainApiKeyConfigured ? '已配置，留空保持不变' : '请输入 API Key'
  wakeEnabledInput.checked = cfg.wakeWordEnabled !== false
  wakeShortcutInput.value = cfg.wakeShortcut || 'Alt+Space'
  activeWindowInput.value = String(cfg.activeWindowSeconds || 15)
  asrModelInput.value = cfg.asrModel || 'qwen3-asr-flash-realtime'
  asrUrlInput.value = cfg.asrUrl || ''
}

testBtn.addEventListener('click', async () => {
  showStatus('正在测试大脑模型连接…', 'ok')
  const res = await window.vesperSettings.testConnection(collectPatch())
  if (res?.ok) {
    showStatus(`连接正常（${res.model} · ${res.ms}ms）`, 'ok')
  } else {
    showStatus(`连接失败：${res?.error || '请检查地址或 API Key'}`, 'err')
  }
})

form.addEventListener('submit', async ev => {
  ev.preventDefault()
  try {
    await window.vesperSettings.save(collectPatch())
    apiKeyInput.value = ''
    showStatus('已保存并立即生效。', 'ok')
  } catch (err) {
    showStatus(`保存失败：${err?.message || err}`, 'err')
  }
})

void init()
