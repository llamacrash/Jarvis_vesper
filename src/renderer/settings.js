const form = document.querySelector('#settings-form')
const pageTitle = document.querySelector('#page-title')
const dirtyPill = document.querySelector('#dirty-pill')
const navIndicator = document.querySelector('#nav-indicator')
const tabs = [...document.querySelectorAll('.nav-item[role="tab"]')]
const panels = {
  brain: document.querySelector('#panel-brain'),
  voice: document.querySelector('#panel-voice'),
  system: document.querySelector('#panel-system'),
}
const tabTitles = {
  brain: '主大脑模型',
  voice: '语音唤醒与转写',
  system: '安全防护与运行',
}

const modelGrid = document.querySelector('#model-grid')
const customModelWrap = document.querySelector('#custom-model-wrap')
const customModelInput = document.querySelector('#brainModelCustom')
const baseUrlInput = document.querySelector('#brainBaseUrl')
const apiKeyInput = document.querySelector('#brainApiKey')
const keyStateBadge = document.querySelector('#key-state-badge')
const toggleKeyBtn = document.querySelector('#toggle-key-btn')
const wakeEnabledInput = document.querySelector('#wakeWordEnabled')
const wakeRecorder = document.querySelector('#wake-recorder')
const wakeKeycaps = document.querySelector('#wake-keycaps')
const stopRecorder = document.querySelector('#stop-recorder')
const stopKeycaps = document.querySelector('#stop-keycaps')
const activeWindowInput = document.querySelector('#activeWindowSeconds')
const windowVal = document.querySelector('#window-val')
const maxStepsInput = document.querySelector('#maxSteps')
const stepsVal = document.querySelector('#steps-val')
const asrModelInput = document.querySelector('#asrModel')
const asrUrlInput = document.querySelector('#asrUrl')
const testBtn = document.querySelector('#test-btn')
const saveBtn = document.querySelector('#save-btn')
const statusToast = document.querySelector('#status-toast')
const statusText = document.querySelector('#status-text')
const railModel = document.querySelector('#rail-model')
const railDot = document.querySelector('#rail-dot')
const railHint = document.querySelector('#rail-hint')
const brandOrb = document.querySelector('#brand-orb')
const btnMin = document.querySelector('#btn-min')
const btnClose = document.querySelector('#btn-close')

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

let selectedModelId = 'qwen3.8-max'
let wakeShortcutVal = 'Alt+Space'
let stopShortcutVal = 'Alt+Shift+Escape'
let activeRecorder = null
let isDirty = false
let pointerX = 0
let pointerY = 0
let gazeX = 0
let gazeY = 0
let orbTime = 0
let orbRaf = null

// --- 1. Living Retina Vesper Brand Orb (Synced with Capsule Material Language) ---
const orbCtx = brandOrb?.getContext('2d')

function renderBrandOrb() {
  orbRaf = null
  if (!orbCtx || document.hidden) return
  if (!prefersReducedMotion) orbTime += 0.018
  gazeX += (pointerX - gazeX) * 0.12
  gazeY += (pointerY - gazeY) * 0.12

  const w = brandOrb.width
  const h = brandOrb.height
  const cx = w / 2
  const cy = h / 2
  const r = w * 0.44
  const gx = cx + gazeX * r * 0.18
  const gy = cy + gazeY * r * 0.18

  orbCtx.clearRect(0, 0, w, h)
  orbCtx.save()
  orbCtx.beginPath()
  orbCtx.arc(cx, cy, r, 0, Math.PI * 2)
  orbCtx.clip()

  const base = orbCtx.createRadialGradient(gx - r * 0.25, gy - r * 0.28, r * 0.08, cx, cy, r * 1.1)
  base.addColorStop(0, '#eef9ff')
  base.addColorStop(0.36, '#5cc8ff')
  base.addColorStop(0.76, '#1554b8')
  base.addColorStop(1, '#061326')
  orbCtx.fillStyle = base
  orbCtx.fillRect(0, 0, w, h)

  for (let i = 0; i < 2; i += 1) {
    const a = orbTime * (1 + i * 0.45) + i * 2.4
    const ox = gx + Math.cos(a) * r * 0.34
    const oy = gy + Math.sin(a * 1.2) * r * 0.30
    const b = orbCtx.createRadialGradient(ox, oy, 0, ox, oy, r * 0.65)
    b.addColorStop(0, i === 0 ? 'rgba(255,255,255,0.82)' : 'rgba(125,211,252,0.7)')
    b.addColorStop(1, 'rgba(14,165,233,0)')
    orbCtx.fillStyle = b
    orbCtx.beginPath()
    orbCtx.arc(ox, oy, r * 0.65, 0, Math.PI * 2)
    orbCtx.fill()
  }
  orbCtx.restore()

  orbRaf = requestAnimationFrame(renderBrandOrb)
}

function startOrb() {
  if (!orbRaf && !document.hidden) orbRaf = requestAnimationFrame(renderBrandOrb)
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && orbRaf) {
    cancelAnimationFrame(orbRaf)
    orbRaf = null
  } else {
    startOrb()
  }
})

window.addEventListener('pointermove', ev => {
  pointerX = Math.max(-1, Math.min(1, (ev.clientX / Math.max(1, window.innerWidth) - 0.5) * 2))
  pointerY = Math.max(-1, Math.min(1, (ev.clientY / Math.max(1, window.innerHeight) - 0.5) * 2))
})
startOrb()

// --- 2. Pointer-Tracking Chamfer Spotlight for Interactive Cards ---
function bindSpotlight(el) {
  el.addEventListener('pointermove', ev => {
    const rect = el.getBoundingClientRect()
    el.style.setProperty('--mx', `${(ev.clientX - rect.left).toFixed(1)}px`)
    el.style.setProperty('--my', `${(ev.clientY - rect.top).toFixed(1)}px`)
  })
}
document.querySelectorAll('.spotlight-surface').forEach(bindSpotlight)

// --- 3. Smooth Sliding Tab Navigation (Keyboard & Mouse Accessible) ---
function selectTab(key, focusTab = false) {
  const idx = tabs.findIndex(t => t.dataset.tab === key)
  if (idx < 0) return

  tabs.forEach((t, i) => {
    const active = i === idx
    t.setAttribute('aria-selected', active ? 'true' : 'false')
    t.tabIndex = active ? 0 : -1
    if (active && focusTab) t.focus()
  })

  if (navIndicator) {
    const targetTab = tabs[idx]
    navIndicator.style.transform = `translateY(${targetTab.offsetTop}px)`
  }

  pageTitle.textContent = tabTitles[key] || '设置'

  for (const [panelKey, panelEl] of Object.entries(panels)) {
    const show = panelKey === key
    panelEl.hidden = !show
    if (show) {
      panelEl.classList.remove('entering')
      void panelEl.offsetWidth
      panelEl.classList.add('entering')
    }
  }
}

tabs.forEach((tab, idx) => {
  tab.addEventListener('click', () => selectTab(tab.dataset.tab))
  tab.addEventListener('keydown', ev => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowRight') {
      ev.preventDefault()
      selectTab(tabs[(idx + 1) % tabs.length].dataset.tab, true)
    } else if (ev.key === 'ArrowUp' || ev.key === 'ArrowLeft') {
      ev.preventDefault()
      selectTab(tabs[(idx - 1 + tabs.length) % tabs.length].dataset.tab, true)
    } else if (ev.key === 'Home') {
      ev.preventDefault()
      selectTab(tabs[0].dataset.tab, true)
    } else if (ev.key === 'End') {
      ev.preventDefault()
      selectTab(tabs[tabs.length - 1].dataset.tab, true)
    }
  })
})

// --- 4. Dirty State & Toast Helper ---
function markDirty(flag = true) {
  isDirty = flag
  dirtyPill.hidden = !flag
}

function showToast(text, kind = 'idle') {
  statusToast.dataset.kind = kind
  statusText.textContent = text
}

// --- 5. Visual Model Cards ---
function parseModelLabel(rawLabel, fallbackId) {
  const m = /^(.+?)[（(](.+?)[)）]$/.exec(rawLabel || '')
  if (m) return { title: m[1].trim(), desc: m[2].trim() }
  return { title: rawLabel || fallbackId, desc: fallbackId }
}

function syncModelUI() {
  const isCustom = selectedModelId === '__custom__'
  customModelWrap.classList.toggle('open', isCustom)
  const displayId = isCustom ? (customModelInput.value.trim() || '自定义模型') : selectedModelId
  railModel.textContent = displayId
}

function buildModelCards(models, currentModel) {
  modelGrid.replaceChildren()
  const known = models.some(m => m.id === currentModel)
  selectedModelId = known ? currentModel : '__custom__'

  const items = [
    ...models.map(m => ({ id: m.id, ...parseModelLabel(m.label, m.id), wide: false })),
    { id: '__custom__', title: '自定义模型接口', desc: '手动填写 Claude / GPT / 本地兼容模型 ID', wide: true },
  ]

  for (const item of items) {
    const label = document.createElement('label')
    label.className = `model-card${item.wide ? ' wide' : ''}`

    const radio = document.createElement('input')
    radio.type = 'radio'
    radio.name = 'brainModel'
    radio.value = item.id
    radio.className = 'visually-hidden'
    radio.checked = item.id === selectedModelId
    radio.addEventListener('change', () => {
      if (!radio.checked) return
      selectedModelId = item.id
      syncModelUI()
      markDirty(true)
      if (item.id === '__custom__') customModelInput.focus()
    })

    const meta = document.createElement('span')
    meta.className = 'model-meta'
    const titleEl = document.createElement('span')
    titleEl.className = 'model-title'
    titleEl.textContent = item.title
    const descEl = document.createElement('span')
    descEl.className = 'model-desc'
    descEl.textContent = item.desc
    meta.append(titleEl, descEl)

    const check = document.createElement('span')
    check.className = 'model-check'
    check.setAttribute('aria-hidden', 'true')
    check.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2.2 6.2l2.6 2.6 5-5.2"/></svg>'

    label.append(radio, meta, check)
    bindSpotlight(label)
    modelGrid.appendChild(label)
  }

  if (!known) customModelInput.value = currentModel || ''
  syncModelUI()
}

// --- 6. Accessible Password Visibility Toggle ---
toggleKeyBtn?.addEventListener('click', () => {
  const show = apiKeyInput.type === 'password'
  apiKeyInput.type = show ? 'text' : 'password'
  toggleKeyBtn.setAttribute('aria-pressed', show ? 'true' : 'false')
  toggleKeyBtn.querySelector('.eye-open').hidden = show
  toggleKeyBtn.querySelector('.eye-closed').hidden = !show
})

// --- 7. Interactive Keycap Hotkey Recorders ---
function renderKeycaps(container, shortcut) {
  container.replaceChildren()
  const parts = String(shortcut || '').split('+').map(s => s.trim()).filter(Boolean)
  parts.forEach((part, i) => {
    if (i > 0) {
      const plus = document.createElement('span')
      plus.className = 'key-plus'
      plus.textContent = '+'
      container.appendChild(plus)
    }
    const cap = document.createElement('kbd')
    cap.className = 'keycap'
    cap.textContent = part === 'Escape' ? 'Esc' : part
    container.appendChild(cap)
  })
}

function stopRecording() {
  if (!activeRecorder) return
  activeRecorder.el.classList.remove('recording')
  activeRecorder.el.querySelector('.rec-tag').textContent = '点击录制'
  renderKeycaps(activeRecorder.caps, activeRecorder.getValue())
  activeRecorder = null
}

function startRecording(el, caps, getValue, setValue) {
  if (activeRecorder?.el === el) {
    stopRecording()
    return
  }
  stopRecording()
  activeRecorder = { el, caps, getValue, setValue }
  el.classList.add('recording')
  el.querySelector('.rec-tag').textContent = '请按键…'
  caps.textContent = ''
}

wakeRecorder?.addEventListener('click', () => startRecording(
  wakeRecorder, wakeKeycaps, () => wakeShortcutVal, v => { wakeShortcutVal = v },
))
stopRecorder?.addEventListener('click', () => startRecording(
  stopRecorder, stopKeycaps, () => stopShortcutVal, v => { stopShortcutVal = v },
))

window.addEventListener('keydown', ev => {
  if (!activeRecorder) {
    if (ev.key === 'Escape') window.vesperSettings.close()
    return
  }
  ev.preventDefault()
  ev.stopPropagation()

  if (ev.key === 'Escape' && !ev.altKey && !ev.ctrlKey && !ev.shiftKey && !ev.metaKey) {
    stopRecording()
    return
  }

  const modKeys = new Set(['Control', 'Shift', 'Alt', 'Meta'])
  if (modKeys.has(ev.key)) return

  const parts = []
  if (ev.ctrlKey) parts.push('Ctrl')
  if (ev.altKey) parts.push('Alt')
  if (ev.shiftKey) parts.push('Shift')
  if (ev.metaKey) parts.push('Super')

  let mainKey = ev.key
  if (ev.code === 'Space') mainKey = 'Space'
  else if (mainKey.length === 1) mainKey = mainKey.toUpperCase()
  else if (mainKey === 'Escape') mainKey = 'Escape'

  if (!parts.length) return // Require at least one modifier key for global desktop shortcuts
  parts.push(mainKey)
  const combo = parts.join('+')
  activeRecorder.setValue(combo)
  markDirty(true)
  stopRecording()
})

// --- 8. Range Slider Progress Fill & Live Readouts ---
function syncRange(input, readoutEl, suffix) {
  const min = Number(input.min) || 0
  const max = Number(input.max) || 100
  const val = Number(input.value) || min
  const pct = ((val - min) / Math.max(1, max - min)) * 100
  input.style.setProperty('--pct', `${pct.toFixed(1)}%`)
  readoutEl.textContent = `${val} ${suffix}`
}

activeWindowInput.addEventListener('input', () => {
  syncRange(activeWindowInput, windowVal, '秒')
  markDirty(true)
})

maxStepsInput.addEventListener('input', () => {
  syncRange(maxStepsInput, stepsVal, '步')
  markDirty(true)
})

// Track dirty state on text/checkbox controls
for (const el of [customModelInput, baseUrlInput, apiKeyInput, wakeEnabledInput, asrModelInput, asrUrlInput]) {
  el.addEventListener('input', () => {
    if (el === customModelInput) syncModelUI()
    markDirty(true)
  })
  el.addEventListener('change', () => markDirty(true))
}

// --- 9. Load, Test Connection & Save ---
function collectPatch() {
  const model = selectedModelId === '__custom__'
    ? customModelInput.value.trim()
    : selectedModelId
  return {
    brainModel: model,
    brainBaseUrl: baseUrlInput.value.trim(),
    brainApiKey: apiKeyInput.value.trim(),
    wakeWordEnabled: wakeEnabledInput.checked,
    wakeShortcut: wakeShortcutVal || 'Alt+Space',
    stopShortcut: stopShortcutVal || 'Alt+Shift+Escape',
    activeWindowSeconds: Number(activeWindowInput.value) || 15,
    maxSteps: Number(maxStepsInput.value) || 14,
    asrModel: asrModelInput.value.trim() || 'qwen3-asr-flash-realtime',
    asrUrl: asrUrlInput.value.trim(),
  }
}

async function init() {
  const cfg = await window.vesperSettings.load()
  buildModelCards(cfg.recommendedModels || [], cfg.brainModel || 'qwen3.8-max')

  baseUrlInput.value = cfg.brainBaseUrl || ''
  apiKeyInput.placeholder = cfg.brainApiKeyConfigured ? '已配置，留空保持不变' : '请输入 API Key'
  keyStateBadge.textContent = cfg.brainApiKeyConfigured ? '已配置' : '待填写'
  keyStateBadge.dataset.state = cfg.brainApiKeyConfigured ? 'ready' : 'empty'
  railDot.dataset.state = cfg.brainApiKeyConfigured ? 'ready' : 'warn'
  railHint.textContent = cfg.brainApiKeyConfigured ? '密钥仅保存在本机' : '请先填写 API Key'

  wakeEnabledInput.checked = cfg.wakeWordEnabled !== false
  wakeShortcutVal = cfg.wakeShortcut || 'Alt+Space'
  stopShortcutVal = cfg.stopShortcut || 'Alt+Shift+Escape'
  renderKeycaps(wakeKeycaps, wakeShortcutVal)
  renderKeycaps(stopKeycaps, stopShortcutVal)

  activeWindowInput.value = String(cfg.activeWindowSeconds || 15)
  syncRange(activeWindowInput, windowVal, '秒')
  maxStepsInput.value = String(cfg.maxSteps || 14)
  syncRange(maxStepsInput, stepsVal, '步')

  asrModelInput.value = cfg.asrModel || 'qwen3-asr-flash-realtime'
  asrUrlInput.value = cfg.asrUrl || ''
  markDirty(false)
}

testBtn.addEventListener('click', async () => {
  testBtn.disabled = true
  showToast('正在探测主大脑模型延迟…', 'testing')
  try {
    const res = await window.vesperSettings.testConnection(collectPatch())
    if (res?.ok) {
      railDot.dataset.state = 'ready'
      railHint.textContent = `最近连通 · ${res.ms} ms`
      showToast(`已连通 · ${res.model} · ${res.ms} ms`, 'ok')
    } else {
      railDot.dataset.state = 'err'
      showToast(`连接失败：${res?.error || '请检查地址或 API Key'}`, 'err')
    }
  } finally {
    testBtn.disabled = false
  }
})

form.addEventListener('submit', async ev => {
  ev.preventDefault()
  saveBtn.disabled = true
  try {
    const saved = await window.vesperSettings.save(collectPatch())
    apiKeyInput.value = ''
    apiKeyInput.placeholder = saved.brainApiKeyConfigured ? '已配置，留空保持不变' : '请输入 API Key'
    keyStateBadge.textContent = saved.brainApiKeyConfigured ? '已配置' : '待填写'
    keyStateBadge.dataset.state = saved.brainApiKeyConfigured ? 'ready' : 'empty'
    railDot.dataset.state = saved.brainApiKeyConfigured ? 'ready' : 'warn'
    railModel.textContent = saved.brainModel
    markDirty(false)

    saveBtn.classList.remove('flash')
    void saveBtn.offsetWidth
    saveBtn.classList.add('flash')
    showToast('配置已保存并热生效', 'ok')
  } catch (err) {
    showToast(`保存失败：${err?.message || err}`, 'err')
  } finally {
    saveBtn.disabled = false
  }
})

btnMin?.addEventListener('click', () => window.vesperSettings.minimize())
btnClose?.addEventListener('click', () => window.vesperSettings.close())

void init()
