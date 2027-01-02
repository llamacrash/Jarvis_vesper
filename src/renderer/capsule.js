const island = document.querySelector('#island')
const orbTrigger = document.querySelector('#orb-trigger')
const orbCanvas = document.querySelector('#orb-canvas')
const standbyLabel = document.querySelector('#standby-label')
const viewportWrap = document.querySelector('#viewport-wrap')
const viewportEl = document.querySelector('#viewport')
const liveImg = document.querySelector('#live-img')
const reticleEl = document.querySelector('#reticle')
const reticleTagEl = document.querySelector('#reticle-tag')
const rippleLayerEl = document.querySelector('#ripple-layer')
const captionWrap = document.querySelector('#caption-wrap')
const captionArea = document.querySelector('#caption-area')
const statusText = document.querySelector('#status-text')
const replyText = document.querySelector('#reply-text')
const approvalWrap = document.querySelector('#approval-wrap')
const approvalReason = document.querySelector('#approval-reason')
const approvalCancel = document.querySelector('#approval-cancel')
const approvalConfirm = document.querySelector('#approval-confirm')
const barForm = document.querySelector('#bar')
const eqBars = document.querySelector('#eq-bars')
const eqSpans = [...document.querySelectorAll('#eq-bars span')]
const cmdInput = document.querySelector('#cmd-input')
const micBtn = document.querySelector('#mic-btn')
const stopBtn = document.querySelector('#stop-btn')
const settingsBtn = document.querySelector('#settings-btn')
const sleepBtn = document.querySelector('#sleep-btn')

const BLANK_IMG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E"
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

let currentView = 'standby'
let currentPhase = 'idle'
let currentAudioMode = 'off' // 'off' | 'wake' | 'asr'
let pendingApprovalId = null
let audioCtx = null
let micStream = null
let processorNode = null
let voiceEnergy = 0
let smoothedEnergy = 0
let lastCursorSeq = -1
let dragActive = false
let dragMoved = false
let dragStartScreenX = 0
let dragStartScreenY = 0
let lastPassthrough = null

// --- 1. Living 60fps OpenAI-Skydive Fluid Crystal Orb (Canvas) ---
const ctx = orbCanvas?.getContext('2d')
let orbTime = 0

function renderFluidOrb() {
  if (!ctx) return
  const speed = currentPhase === 'thinking' || currentPhase === 'observing' ? 0.055
    : currentPhase === 'click' || currentPhase === 'type' ? 0.048
      : currentAudioMode === 'asr' ? 0.032 + smoothedEnergy * 0.08
        : 0.015
  if (!prefersReducedMotion) orbTime += speed
  smoothedEnergy += (voiceEnergy - smoothedEnergy) * 0.22
  voiceEnergy *= 0.88

  const w = orbCanvas.width
  const h = orbCanvas.height
  const cx = w / 2
  const cy = h / 2
  const r = w * 0.44

  ctx.clearRect(0, 0, w, h)
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.clip()

  // Deep sky-to-cloud liquid gradient (signature Skydive / ChatGPT Voice palette)
  const baseGrad = ctx.createRadialGradient(cx - r * 0.28, cy - r * 0.34, r * 0.1, cx, cy, r * 1.15)
  if (currentPhase === 'error') {
    baseGrad.addColorStop(0, '#ffd4d4')
    baseGrad.addColorStop(0.5, '#ef4444')
    baseGrad.addColorStop(1, '#7f1d1d')
  } else if (currentPhase === 'type') {
    baseGrad.addColorStop(0, '#fff7d6')
    baseGrad.addColorStop(0.52, '#f59e0b')
    baseGrad.addColorStop(1, '#451a03')
  } else if (currentView === 'standby') {
    baseGrad.addColorStop(0, '#f0f8ff')
    baseGrad.addColorStop(0.45, '#7dd3fc')
    baseGrad.addColorStop(0.85, '#1e60a8')
    baseGrad.addColorStop(1, '#0c2340')
  } else {
    baseGrad.addColorStop(0, '#ffffff')
    baseGrad.addColorStop(0.42, '#60c8ff')
    baseGrad.addColorStop(0.82, '#1d72d8')
    baseGrad.addColorStop(1, '#0b254a')
  }
  ctx.fillStyle = baseGrad
  ctx.fillRect(0, 0, w, h)

  // Moving organic cloud ribbons inside sphere
  const amp = 1 + smoothedEnergy * 0.9
  for (let i = 0; i < 3; i += 1) {
    const angle = orbTime * (1.05 + i * 0.35) + i * 2.1
    const ox = cx + Math.cos(angle) * r * 0.38 * amp
    const oy = cy + Math.sin(angle * 1.2) * r * 0.34 * amp
    const blobR = r * (0.62 + 0.12 * Math.sin(orbTime + i))
    const blob = ctx.createRadialGradient(ox, oy, 1, ox, oy, blobR)
    if (i === 0) {
      blob.addColorStop(0, 'rgba(255, 255, 255, 0.82)')
      blob.addColorStop(0.55, 'rgba(186, 234, 255, 0.35)')
      blob.addColorStop(1, 'rgba(186, 234, 255, 0)')
    } else if (i === 1) {
      blob.addColorStop(0, 'rgba(125, 211, 252, 0.72)')
      blob.addColorStop(1, 'rgba(37, 99, 235, 0)')
    } else {
      blob.addColorStop(0, 'rgba(255, 255, 255, 0.55)')
      blob.addColorStop(1, 'rgba(14, 165, 233, 0)')
    }
    ctx.fillStyle = blob
    ctx.beginPath()
    ctx.arc(ox, oy, blobR, 0, Math.PI * 2)
    ctx.fill()
  }

  // Crisp top specular highlight
  const spec = ctx.createRadialGradient(cx - r * 0.32, cy - r * 0.36, 0.5, cx - r * 0.25, cy - r * 0.30, r * 0.58)
  spec.addColorStop(0, 'rgba(255, 255, 255, 0.72)')
  spec.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = spec
  ctx.fillRect(0, 0, w, h)
  ctx.restore()

  // Update reactive 4-bar audio equalizer while ASR listening
  if (eqBars && eqBars.dataset.active === 'true') {
    for (let i = 0; i < eqSpans.length; i += 1) {
      const wave = 0.5 + 0.5 * Math.sin(orbTime * 3.4 + i * 1.45)
      const level = Math.max(0.18, Math.min(1, smoothedEnergy * 2.8 * (0.65 + wave * 0.55) + 0.14 * wave))
      eqSpans[i].style.height = `${Math.round(3 + level * 12)}px`
    }
  }

  requestAnimationFrame(renderFluidOrb)
}

requestAnimationFrame(renderFluidOrb)

// --- 2. Smart Click-Through Hit-Testing for Fixed Stage Window ---
function updatePassthrough(ignore) {
  if (lastPassthrough === ignore) return
  lastPassthrough = ignore
  window.vesper.setPassthrough(ignore)
}

function pointInIsland(clientX, clientY) {
  const rect = island.getBoundingClientRect()
  return (
    clientX >= rect.left - 4
    && clientX <= rect.right + 4
    && clientY >= rect.top - 4
    && clientY <= rect.bottom + 4
  )
}

window.addEventListener('mousemove', ev => {
  if (dragActive) {
    updatePassthrough(false)
    return
  }
  updatePassthrough(!pointInIsland(ev.clientX, ev.clientY))
})

island.addEventListener('mouseenter', () => updatePassthrough(false))
island.addEventListener('mouseleave', () => {
  if (!dragActive) updatePassthrough(true)
})

// --- 3. Audio Capture (16kHz PCM16 -> local Sherpa-ONNX or pure cloud ASR) ---
function float32ToPcm16Base64(float32) {
  const buf = new ArrayBuffer(float32.length * 2)
  const view = new DataView(buf)
  for (let i = 0; i < float32.length; i += 1) {
    const s = Math.max(-1, Math.min(1, float32[i]))
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  const bytes = new Uint8Array(buf)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

function downsampleTo16k(input, inputRate) {
  if (inputRate === 16000) return input
  const ratio = inputRate / 16000
  const outLen = Math.max(1, Math.round(input.length / ratio))
  const out = new Float32Array(outLen)
  let pos = 0
  for (let i = 0; i < outLen; i += 1) {
    const nextPos = Math.min(input.length, Math.round((i + 1) * ratio))
    let sum = 0
    let count = 0
    for (let j = pos; j < nextPos; j += 1) {
      sum += input[j]
      count += 1
    }
    out[i] = count ? sum / count : 0
    pos = nextPos
  }
  return out
}

async function ensureMicRunning() {
  if (micStream && audioCtx) return
  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    })
    audioCtx = new AudioContext()
    const source = audioCtx.createMediaStreamSource(micStream)
    processorNode = audioCtx.createScriptProcessor(2048, 1, 1)
    processorNode.onaudioprocess = ev => {
      if (currentAudioMode === 'off') return
      const input = ev.inputBuffer.getChannelData(0)
      let rms = 0
      for (let i = 0; i < input.length; i += 1) rms += input[i] * input[i]
      rms = Math.sqrt(rms / input.length)
      voiceEnergy = Math.min(1, rms * 8)
      const pcm16k = downsampleTo16k(input, audioCtx.sampleRate)
      window.vesper.sendAudioChunk(float32ToPcm16Base64(pcm16k), 16000)
    }
    source.connect(processorNode)
    processorNode.connect(audioCtx.destination)
  } catch {}
}

function stopMic() {
  if (processorNode) {
    try { processorNode.disconnect() } catch {}
    processorNode = null
  }
  if (audioCtx) {
    try { void audioCtx.close() } catch {}
    audioCtx = null
  }
  if (micStream) {
    for (const track of micStream.getTracks()) track.stop()
    micStream = null
  }
}

// --- 4. Smooth State Rendering ---
function updateReticle(cursor) {
  if (!reticleEl || !viewportWrap.classList.contains('open') || !cursor || typeof cursor.nx !== 'number') {
    reticleEl?.classList.remove('visible')
    return
  }
  const pctX = Math.max(2, Math.min(98, cursor.nx * 100))
  const pctY = Math.max(3, Math.min(97, cursor.ny * 100))
  reticleEl.dataset.kind = cursor.kind || 'click'
  reticleEl.classList.toggle('flip-x', cursor.nx > 0.56)
  reticleEl.classList.toggle('flip-y', cursor.ny > 0.65)
  reticleEl.style.left = `${pctX.toFixed(2)}%`
  reticleEl.style.top = `${pctY.toFixed(2)}%`
  reticleEl.classList.add('visible')
  reticleTagEl.textContent = cursor.label ? String(cursor.label).slice(0, 18) : ''

  if (cursor.seq && cursor.seq !== lastCursorSeq && cursor.kind === 'click') {
    lastCursorSeq = cursor.seq
    const ring = document.createElement('div')
    ring.className = 'vp-ring'
    ring.style.left = `${pctX.toFixed(2)}%`
    ring.style.top = `${pctY.toFixed(2)}%`
    rippleLayerEl.appendChild(ring)
    setTimeout(() => ring.remove(), 440)
  }
}

function applyState(state) {
  currentView = state.view || 'standby'
  currentPhase = state.phase || 'idle'
  document.body.dataset.view = currentView
  document.body.dataset.phase = currentPhase

  if (currentView === 'standby') {
    viewportWrap.classList.remove('open')
    captionWrap.classList.remove('open')
    approvalWrap.classList.remove('open')
    pendingApprovalId = null
    return
  }

  // Smooth spring live viewport
  const showViewport = currentView === 'live' && Boolean(state.liveFrame)
  viewportWrap.classList.toggle('open', showViewport)
  if (showViewport) {
    if (liveImg.getAttribute('src') !== state.liveFrame) liveImg.src = state.liveFrame
    updateReticle(state.cursor)
  } else {
    liveImg.src = BLANK_IMG
    updateReticle(null)
  }

  // Smooth spring caption/subtitle area
  const hasCaption = Boolean(state.status || state.assistantLine)
  captionWrap.classList.toggle('open', hasCaption)
  statusText.textContent = state.status || ''
  replyText.textContent = state.assistantLine || ''
  if (hasCaption) captionArea.scrollTop = captionArea.scrollHeight

  if (state.liveTranscript && document.activeElement !== cmdInput) {
    cmdInput.value = state.liveTranscript
  } else if (state.clearInput) {
    cmdInput.value = ''
  }

  const listening = Boolean(state.asrActive)
  micBtn.dataset.listening = listening ? 'true' : 'false'
  eqBars.dataset.active = listening ? 'true' : 'false'
  stopBtn.hidden = !state.running

  if (state.focusInput) {
    cmdInput.focus()
  }
}

window.vesper.onState(applyState)

window.vesper.onAudioMode(mode => {
  currentAudioMode = mode || 'off'
  if (currentAudioMode === 'off') stopMic()
  else void ensureMicRunning()
})

window.vesper.onApproval(req => {
  if (!req) {
    approvalWrap.classList.remove('open')
    pendingApprovalId = null
    return
  }
  pendingApprovalId = req.id
  approvalReason.textContent = req.reason || '该操作涉及高风险变更，请确认是否继续。'
  approvalWrap.classList.add('open')
})

approvalConfirm?.addEventListener('click', () => {
  if (!pendingApprovalId) return
  window.vesper.respondApproval(pendingApprovalId, true)
  approvalWrap.classList.remove('open')
  pendingApprovalId = null
})

approvalCancel?.addEventListener('click', () => {
  if (!pendingApprovalId) return
  window.vesper.respondApproval(pendingApprovalId, false)
  approvalWrap.classList.remove('open')
  pendingApprovalId = null
})

// Smooth drag anywhere on the island; crisp click on standby wakes seamlessly
island.addEventListener('pointerdown', ev => {
  if (ev.button !== 0 || ev.target.closest('input, button:not(#orb-trigger)')) return
  dragActive = true
  dragMoved = false
  dragStartScreenX = ev.screenX
  dragStartScreenY = ev.screenY
  updatePassthrough(false)
  window.vesper.dragStart()
  island.setPointerCapture?.(ev.pointerId)
})

island.addEventListener('pointermove', ev => {
  if (!dragActive) return
  const dx = ev.screenX - dragStartScreenX
  const dy = ev.screenY - dragStartScreenY
  if (Math.hypot(dx, dy) > 4) dragMoved = true
  if (dragMoved) window.vesper.dragMove(dx, dy)
})

island.addEventListener('pointerup', ev => {
  if (!dragActive) return
  dragActive = false
  island.releasePointerCapture?.(ev.pointerId)
  window.vesper.dragEnd()
  if (!dragMoved && currentView === 'standby') {
    window.vesper.wake()
  }
})

orbTrigger?.addEventListener('click', () => {
  if (dragMoved) return
  if (currentView === 'standby') window.vesper.wake()
  else window.vesper.toggleMic()
})

standbyLabel?.addEventListener('click', () => {
  if (!dragMoved && currentView === 'standby') window.vesper.wake()
})

barForm?.addEventListener('submit', ev => {
  ev.preventDefault()
  const text = cmdInput.value.trim()
  if (!text) return
  cmdInput.value = ''
  void window.vesper.submitText(text)
})

cmdInput?.addEventListener('keydown', ev => {
  if (ev.key === 'Escape') window.vesper.sleep()
})

micBtn?.addEventListener('click', () => window.vesper.toggleMic())
stopBtn?.addEventListener('click', () => window.vesper.stop())
settingsBtn?.addEventListener('click', () => window.vesper.openSettings())
sleepBtn?.addEventListener('click', () => window.vesper.sleep())

window.addEventListener('pagehide', stopMic)
window.vesper.ready()
