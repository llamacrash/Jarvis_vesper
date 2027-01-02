const island = document.querySelector('#island')
const wakeSweep = document.querySelector('#wake-sweep')
const clickRipples = document.querySelector('#click-ripples')
const orbTrigger = document.querySelector('#orb-trigger')
const orbCanvas = document.querySelector('#orb-canvas')
const standbyCluster = document.querySelector('#standby-cluster')
const standbyHint = document.querySelector('#standby-hint')
const viewportWrap = document.querySelector('#viewport-wrap')
const liveImg = document.querySelector('#live-img')
const reticleEl = document.querySelector('#reticle')
const reticleTagEl = document.querySelector('#reticle-tag')
const rippleLayerEl = document.querySelector('#ripple-layer')
const captionWrap = document.querySelector('#caption-wrap')
const captionArea = document.querySelector('#caption-area')
const statusText = document.querySelector('#status-text')
const stepTimerEl = document.querySelector('#step-timer')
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
const magButtons = [...document.querySelectorAll('.mag-btn')]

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
let lastReplyLine = ''
let dragActive = false
let dragMoved = false
let dragStartScreenX = 0
let dragStartScreenY = 0
let lastPassthrough = null
let pointerNormX = 0
let pointerNormY = 0
let gazeX = 0
let gazeY = 0
let runStartedAt = 0
let runTimerId = null
let rafId = null

// --- Damped Harmonic Spring Physics for Magnetic Capsule Pull + 3D Micro-Tilt ---
const spring = {
  x: 0, vx: 0, tx: 0,
  y: 0, vy: 0, ty: 0,
  rx: 0, vrx: 0, trx: 0,
  ry: 0, vry: 0, try: 0,
}

function stepSpringAxis(pos, vel, target, stiffness = 0.16, damping = 0.74) {
  const nextVel = (vel + (target - pos) * stiffness) * damping
  const nextPos = pos + nextVel
  if (Math.abs(target - nextPos) < 0.008 && Math.abs(nextVel) < 0.008) {
    return [target, 0]
  }
  return [nextPos, nextVel]
}

// Per-button magnetic pull spring states
const btnSprings = new Map()
for (const btn of magButtons) {
  const st = { x: 0, vx: 0, tx: 0, y: 0, vy: 0, ty: 0 }
  btnSprings.set(btn, st)
  btn.addEventListener('pointermove', ev => {
    if (prefersReducedMotion || dragActive) return
    const r = btn.getBoundingClientRect()
    const nx = ((ev.clientX - r.left) / Math.max(1, r.width) - 0.5) * 2
    const ny = ((ev.clientY - r.top) / Math.max(1, r.height) - 0.5) * 2
    st.tx = Math.max(-1, Math.min(1, nx)) * 3.2
    st.ty = Math.max(-1, Math.min(1, ny)) * 3.2
  })
  btn.addEventListener('pointerleave', () => {
    st.tx = 0
    st.ty = 0
  })
}

// --- Pointer-origin aurora shockwave ripple ---
function spawnClickWave(clientX, clientY) {
  if (!clickRipples || prefersReducedMotion) return
  const rect = island.getBoundingClientRect()
  const wave = document.createElement('span')
  wave.className = 'click-wave'
  wave.style.left = `${(clientX - rect.left).toFixed(1)}px`
  wave.style.top = `${(clientY - rect.top).toFixed(1)}px`
  clickRipples.appendChild(wave)
  setTimeout(() => wave.remove(), 560)
}

// --- 1. Retina High-DPI Optical Aurora-Sapphire Orb + Spring Physics Tick (60fps) ---
const ctx = orbCanvas?.getContext('2d')
let orbTime = 0

function syncOrbDpr() {
  if (!orbCanvas) return
  const dpr = Math.max(2, Math.min(3, window.devicePixelRatio || 2))
  const target = Math.round(28 * dpr)
  if (orbCanvas.width !== target || orbCanvas.height !== target) {
    orbCanvas.width = target
    orbCanvas.height = target
  }
}
syncOrbDpr()
window.addEventListener('resize', syncOrbDpr)

function renderFrame() {
  rafId = null
  if (!ctx || document.hidden) return

  // Update damped magnetic spring physics for capsule & buttons
  if (!prefersReducedMotion) {
    ;[spring.x, spring.vx] = stepSpringAxis(spring.x, spring.vx, spring.tx, 0.16, 0.72)
    ;[spring.y, spring.vy] = stepSpringAxis(spring.y, spring.vy, spring.ty, 0.16, 0.72)
    ;[spring.rx, spring.vrx] = stepSpringAxis(spring.rx, spring.vrx, spring.trx, 0.14, 0.74)
    ;[spring.ry, spring.vry] = stepSpringAxis(spring.ry, spring.vry, spring.try, 0.14, 0.74)
    island.style.setProperty('--pull-x', `${spring.x.toFixed(2)}px`)
    island.style.setProperty('--pull-y', `${spring.y.toFixed(2)}px`)
    island.style.setProperty('--tilt-x', `${spring.rx.toFixed(2)}deg`)
    island.style.setProperty('--tilt-y', `${spring.ry.toFixed(2)}deg`)

    for (const [btn, st] of btnSprings) {
      if (st.x !== st.tx || st.y !== st.ty || st.vx !== 0 || st.vy !== 0) {
        ;[st.x, st.vx] = stepSpringAxis(st.x, st.vx, st.tx, 0.22, 0.70)
        ;[st.y, st.vy] = stepSpringAxis(st.y, st.vy, st.ty, 0.22, 0.70)
        btn.style.setProperty('--bx', `${st.x.toFixed(2)}px`)
        btn.style.setProperty('--by', `${st.y.toFixed(2)}px`)
      }
    }
  }

  const isBusy = currentPhase === 'thinking' || currentPhase === 'observing'
  const speed = isBusy ? 0.064
    : currentPhase === 'click' || currentPhase === 'type' ? 0.052
      : currentAudioMode === 'asr' ? 0.032 + smoothedEnergy * 0.095
        : 0.015

  if (!prefersReducedMotion) orbTime += speed
  smoothedEnergy += (voiceEnergy - smoothedEnergy) * 0.24
  voiceEnergy *= 0.87

  gazeX += (pointerNormX - gazeX) * 0.15
  gazeY += (pointerNormY - gazeY) * 0.15

  const w = orbCanvas.width
  const h = orbCanvas.height
  const cx = w / 2
  const cy = h / 2
  const r = w * 0.45

  ctx.clearRect(0, 0, w, h)
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.clip()

  const gx = cx + gazeX * r * 0.20
  const gy = cy + gazeY * r * 0.20
  const baseGrad = ctx.createRadialGradient(gx - r * 0.24, gy - r * 0.28, r * 0.06, cx, cy, r * 1.08)
  if (currentPhase === 'error') {
    baseGrad.addColorStop(0, '#ffe2e2')
    baseGrad.addColorStop(0.42, '#ef4444')
    baseGrad.addColorStop(0.85, '#7f1d1d')
    baseGrad.addColorStop(1, '#26080a')
  } else if (currentPhase === 'type') {
    baseGrad.addColorStop(0, '#fff5cc')
    baseGrad.addColorStop(0.42, '#f59e0b')
    baseGrad.addColorStop(0.85, '#78350f')
    baseGrad.addColorStop(1, '#1e0e04')
  } else {
    baseGrad.addColorStop(0, '#f0f9ff')
    baseGrad.addColorStop(0.30, '#5cc8ff')
    baseGrad.addColorStop(0.68, '#2b5ce0')
    baseGrad.addColorStop(1, '#0c102e')
  }
  ctx.fillStyle = baseGrad
  ctx.fillRect(0, 0, w, h)

  // Swirling cyan-violet aurora ribbons inside optical sapphire core
  const amp = 1 + smoothedEnergy * 0.95
  for (let i = 0; i < 3; i += 1) {
    const a = orbTime * (1.0 + i * 0.38) + i * 2.15
    const ox = gx + Math.cos(a) * r * 0.34 * amp
    const oy = gy + Math.sin(a * 1.25) * r * 0.30 * amp
    const blobR = r * (0.56 + 0.12 * Math.sin(orbTime * 1.1 + i) + smoothedEnergy * 0.16)
    const blob = ctx.createRadialGradient(ox, oy, 0, ox, oy, blobR)
    if (currentPhase === 'error') {
      blob.addColorStop(0, 'rgba(255, 224, 224, 0.78)')
      blob.addColorStop(1, 'rgba(239, 68, 68, 0)')
    } else if (currentPhase === 'type') {
      blob.addColorStop(0, 'rgba(255, 248, 210, 0.80)')
      blob.addColorStop(1, 'rgba(245, 158, 11, 0)')
    } else if (i === 0) {
      blob.addColorStop(0, 'rgba(255, 255, 255, 0.90)')
      blob.addColorStop(0.45, 'rgba(176, 232, 255, 0.38)')
      blob.addColorStop(1, 'rgba(176, 232, 255, 0)')
    } else if (i === 1) {
      blob.addColorStop(0, 'rgba(104, 208, 255, 0.80)')
      blob.addColorStop(1, 'rgba(37, 99, 235, 0)')
    } else {
      // Prismatic aurora violet dispersion lobe
      blob.addColorStop(0, 'rgba(192, 132, 252, 0.62)')
      blob.addColorStop(1, 'rgba(99, 102, 241, 0)')
    }
    ctx.fillStyle = blob
    ctx.beginPath()
    ctx.arc(ox, oy, blobR, 0, Math.PI * 2)
    ctx.fill()
  }

  // Acoustic sonar pulse ring when listening
  if (currentAudioMode === 'asr' && smoothedEnergy > 0.04) {
    ctx.strokeStyle = `rgba(255, 255, 255, ${(0.24 + smoothedEnergy * 0.48).toFixed(2)})`
    ctx.lineWidth = Math.max(1.2, w * 0.022)
    ctx.beginPath()
    ctx.arc(cx, cy, r * (0.42 + smoothedEnergy * 0.44), 0, Math.PI * 2)
    ctx.stroke()
  }

  // Dual luminous orbital comet arcs when thinking/observing
  if (isBusy) {
    const startA = orbTime * 2.3
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)'
    ctx.lineCap = 'round'
    ctx.lineWidth = Math.max(1.6, w * 0.032)
    ctx.beginPath()
    ctx.arc(cx, cy, r * 0.76, startA, startA + Math.PI * 0.60)
    ctx.stroke()

    ctx.strokeStyle = 'rgba(192, 132, 252, 0.72)'
    ctx.lineWidth = Math.max(1.2, w * 0.024)
    ctx.beginPath()
    ctx.arc(cx, cy, r * 0.76, startA + Math.PI, startA + Math.PI * 1.42)
    ctx.stroke()
  }

  // Glass crescent specular highlight + bottom prismatic bounce
  const spec = ctx.createRadialGradient(
    gx - r * 0.30, gy - r * 0.34, r * 0.02,
    gx - r * 0.24, gy - r * 0.28, r * 0.48,
  )
  spec.addColorStop(0, 'rgba(255, 255, 255, 0.86)')
  spec.addColorStop(0.45, 'rgba(255, 255, 255, 0.16)')
  spec.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = spec
  ctx.fillRect(0, 0, w, h)

  const rimGrad = ctx.createRadialGradient(cx + r * 0.16, cy + r * 0.56, r * 0.05, cx, cy, r)
  rimGrad.addColorStop(0, 'rgba(192, 132, 252, 0.44)')
  rimGrad.addColorStop(1, 'rgba(92, 200, 255, 0)')
  ctx.fillStyle = rimGrad
  ctx.fillRect(0, 0, w, h)

  ctx.restore()

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)'
  ctx.lineWidth = Math.max(1, w * 0.016)
  ctx.beginPath()
  ctx.arc(cx, cy, r - ctx.lineWidth * 0.5, 0, Math.PI * 2)
  ctx.stroke()

  if (eqBars && eqBars.dataset.active === 'true') {
    const weights = [0.42, 0.72, 0.94, 1.0, 0.94, 0.72, 0.42]
    for (let i = 0; i < eqSpans.length; i += 1) {
      const wave = 0.5 + 0.5 * Math.sin(orbTime * 3.8 + i * 1.15)
      const level = Math.max(0.14, Math.min(1, (smoothedEnergy * 2.7 + 0.12) * weights[i] * (0.62 + wave * 0.52)))
      eqSpans[i].style.height = `${Math.round(3 + level * 13)}px`
    }
  }

  rafId = requestAnimationFrame(renderFrame)
}

function startLoop() {
  if (!rafId && !document.hidden) rafId = requestAnimationFrame(renderFrame)
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && rafId) {
    cancelAnimationFrame(rafId)
    rafId = null
  } else {
    startLoop()
  }
})
startLoop()

// --- 2. Smart Click-Through + Magnetic Pull & 3D Tilt Tracking ---
function updatePassthrough(ignore) {
  if (lastPassthrough === ignore) return
  lastPassthrough = ignore
  window.vesper.setPassthrough(ignore)
}

let cachedRect = island.getBoundingClientRect()
const resizeObserver = new ResizeObserver(() => {
  cachedRect = island.getBoundingClientRect()
})
resizeObserver.observe(island)

function pointInIsland(clientX, clientY) {
  const rect = cachedRect
  return (
    clientX >= rect.left - 8
    && clientX <= rect.right + 8
    && clientY >= rect.top - 8
    && clientY <= rect.bottom + 8
  )
}

function resetCapsuleMagnetic() {
  pointerNormX = 0
  pointerNormY = 0
  spring.tx = 0
  spring.ty = 0
  spring.trx = 0
  spring.try = 0
}

window.addEventListener('pointermove', ev => {
  cachedRect = island.getBoundingClientRect()
  const inside = pointInIsland(ev.clientX, ev.clientY)
  if (dragActive) {
    updatePassthrough(false)
    resetCapsuleMagnetic()
    return
  }
  updatePassthrough(!inside)
  if (inside && cachedRect.width > 0 && cachedRect.height > 0) {
    const px = ev.clientX - cachedRect.left
    const py = ev.clientY - cachedRect.top
    island.style.setProperty('--mx', `${px.toFixed(1)}px`)
    island.style.setProperty('--my', `${py.toFixed(1)}px`)
    pointerNormX = Math.max(-1, Math.min(1, (px / cachedRect.width - 0.5) * 2))
    pointerNormY = Math.max(-1, Math.min(1, (py / cachedRect.height - 0.5) * 2))

    if (!prefersReducedMotion) {
      const pullAmpX = currentView === 'standby' ? 5.5 : 2.6
      const pullAmpY = currentView === 'standby' ? 3.8 : 2.0
      const tiltAmp = currentView === 'standby' ? 5.5 : 2.4
      spring.tx = pointerNormX * pullAmpX
      spring.ty = pointerNormY * pullAmpY - (currentView === 'standby' ? 1.5 : 0)
      spring.trx = -pointerNormY * tiltAmp
      spring.try = pointerNormX * tiltAmp
    }
  } else {
    resetCapsuleMagnetic()
  }
})

island.addEventListener('pointerenter', () => updatePassthrough(false))
island.addEventListener('pointerleave', () => {
  resetCapsuleMagnetic()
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

// --- 4. Live Step Elapsed Telemetry Timer ---
function setRunTimer(running) {
  if (running) {
    if (!runStartedAt) runStartedAt = performance.now()
    stepTimerEl.hidden = false
    if (!runTimerId) {
      const tick = () => {
        const elapsed = ((performance.now() - runStartedAt) / 1000).toFixed(1)
        stepTimerEl.textContent = `${elapsed}s`
      }
      tick()
      runTimerId = setInterval(tick, 100)
    }
  } else {
    if (runTimerId) {
      clearInterval(runTimerId)
      runTimerId = null
    }
    if (runStartedAt) {
      const elapsed = ((performance.now() - runStartedAt) / 1000).toFixed(1)
      stepTimerEl.textContent = `${elapsed}s`
      runStartedAt = 0
    } else {
      stepTimerEl.hidden = true
      stepTimerEl.textContent = ''
    }
  }
}

function triggerWakeSweep() {
  if (!wakeSweep || prefersReducedMotion) return
  wakeSweep.classList.remove('fire')
  void wakeSweep.offsetWidth
  wakeSweep.classList.add('fire')
}

// --- 5. Smooth State Rendering ---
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
  const prevView = currentView
  currentView = state.view || 'standby'
  currentPhase = state.phase || 'idle'
  document.body.dataset.view = currentView
  document.body.dataset.phase = currentPhase

  if (state.wakeShortcut && standbyHint) {
    standbyHint.textContent = state.wakeShortcut
  }

  if (prevView === 'standby' && currentView !== 'standby') {
    triggerWakeSweep()
  }

  if (currentView === 'standby') {
    viewportWrap.classList.remove('open')
    captionWrap.classList.remove('open')
    approvalWrap.classList.remove('open')
    pendingApprovalId = null
    lastReplyLine = ''
    setRunTimer(false)
    stepTimerEl.hidden = true
    return
  }

  const showViewport = currentView === 'live' && Boolean(state.liveFrame)
  viewportWrap.classList.toggle('open', showViewport)
  if (showViewport) {
    if (liveImg.getAttribute('src') !== state.liveFrame) liveImg.src = state.liveFrame
    updateReticle(state.cursor)
  } else {
    liveImg.src = BLANK_IMG
    updateReticle(null)
  }

  const statusStr = String(state.status || '')
  const replyStr = String(state.assistantLine || '')
  const isIdlePrompt = !replyStr && !state.running && (currentPhase === 'listening' || currentPhase === 'idle')
  const showCaption = Boolean(replyStr || state.running || currentPhase === 'error' || (statusStr && !isIdlePrompt))

  captionWrap.classList.toggle('open', showCaption)
  statusText.textContent = statusStr
  setRunTimer(Boolean(state.running))
  if (!state.running && !replyStr) stepTimerEl.hidden = true

  if (replyStr !== lastReplyLine) {
    lastReplyLine = replyStr
    replyText.textContent = replyStr
    if (replyStr && !prefersReducedMotion) {
      replyText.classList.remove('fresh')
      void replyText.offsetWidth
      replyText.classList.add('fresh')
    }
  }
  if (showCaption) captionArea.scrollTop = captionArea.scrollHeight

  cmdInput.placeholder = currentPhase === 'listening' && state.asrActive
    ? '正在聆听，或直接输入指令…'
    : '说句话，或直接输入指令…'

  if (state.liveTranscript && document.activeElement !== cmdInput) {
    cmdInput.value = state.liveTranscript
  } else if (state.clearInput) {
    cmdInput.value = ''
  }

  const listening = Boolean(state.asrActive)
  micBtn.dataset.listening = listening ? 'true' : 'false'
  eqBars.dataset.active = listening ? 'true' : 'false'
  stopBtn.hidden = !state.running

  if (state.focusInput) cmdInput.focus()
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

// Smooth drag anywhere on the island; crisp aurora ripple click on standby wakes seamlessly
island.addEventListener('pointerdown', ev => {
  if (ev.button !== 0 || ev.target.closest('input, button:not(#orb-trigger)')) return
  dragActive = true
  dragMoved = false
  dragStartScreenX = ev.screenX
  dragStartScreenY = ev.screenY
  resetCapsuleMagnetic()
  updatePassthrough(false)
  window.vesper.dragStart()
  island.setPointerCapture?.(ev.pointerId)
})

island.addEventListener('pointermove', ev => {
  if (!dragActive) return
  const dx = ev.screenX - dragStartScreenX
  const dy = ev.screenY - dragStartScreenY
  if (Math.hypot(dx, dy) > 4) {
    dragMoved = true
    island.classList.add('dragging')
  }
  if (dragMoved) window.vesper.dragMove(dx, dy)
})

island.addEventListener('pointerup', ev => {
  if (!dragActive) return
  dragActive = false
  island.classList.remove('dragging')
  island.releasePointerCapture?.(ev.pointerId)
  window.vesper.dragEnd()
  if (!dragMoved && currentView === 'standby') {
    spawnClickWave(ev.clientX, ev.clientY)
    window.vesper.wake()
  }
})

orbTrigger?.addEventListener('click', ev => {
  if (dragMoved) return
  spawnClickWave(ev.clientX, ev.clientY)
  if (currentView === 'standby') window.vesper.wake()
  else window.vesper.toggleMic()
})

standbyCluster?.addEventListener('click', ev => {
  if (!dragMoved && currentView === 'standby') {
    spawnClickWave(ev.clientX, ev.clientY)
    window.vesper.wake()
  }
})

barForm?.addEventListener('submit', ev => {
  ev.preventDefault()
  const text = cmdInput.value.trim()
  if (!text) return
  cmdInput.value = ''
  triggerWakeSweep()
  void window.vesper.submitText(text)
})

cmdInput?.addEventListener('keydown', ev => {
  if (ev.key === 'Escape') window.vesper.sleep()
})

micBtn?.addEventListener('click', ev => { spawnClickWave(ev.clientX, ev.clientY); window.vesper.toggleMic() })
stopBtn?.addEventListener('click', ev => { spawnClickWave(ev.clientX, ev.clientY); window.vesper.stop() })
settingsBtn?.addEventListener('click', ev => { spawnClickWave(ev.clientX, ev.clientY); window.vesper.openSettings() })
sleepBtn?.addEventListener('click', () => window.vesper.sleep())

window.addEventListener('pagehide', stopMic)
window.vesper.ready()
