const standbyPill = document.querySelector('#standby-pill')
const activeBody = document.querySelector('#active-body')
const viewportEl = document.querySelector('#viewport')
const liveImg = document.querySelector('#live-img')
const reticleEl = document.querySelector('#reticle')
const reticleTagEl = document.querySelector('#reticle-tag')
const rippleLayerEl = document.querySelector('#ripple-layer')
const captionArea = document.querySelector('#caption-area')
const statusText = document.querySelector('#status-text')
const replyText = document.querySelector('#reply-text')
const approvalBar = document.querySelector('#approval-bar')
const approvalReason = document.querySelector('#approval-reason')
const approvalCancel = document.querySelector('#approval-cancel')
const approvalConfirm = document.querySelector('#approval-confirm')
const inputRow = document.querySelector('#input-row')
const cmdInput = document.querySelector('#cmd-input')
const micBtn = document.querySelector('#mic-btn')
const micPulse = document.querySelector('#mic-pulse')
const stopBtn = document.querySelector('#stop-btn')
const settingsBtn = document.querySelector('#settings-btn')
const sleepBtn = document.querySelector('#sleep-btn')

const BLANK_IMG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E"

let currentAudioMode = 'off' // 'off' | 'wake' | 'asr'
let pendingApprovalId = null
let audioCtx = null
let micStream = null
let processorNode = null
let lastCursorSeq = -1
let dragActive = false
let dragMoved = false
let dragStartScreenX = 0
let dragStartScreenY = 0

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
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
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
      if (currentAudioMode === 'asr' && micPulse) {
        const scale = Math.min(1.38, 0.85 + rms * 5.2)
        micPulse.style.transform = `scale(${scale.toFixed(2)})`
      }
      const pcm16k = downsampleTo16k(input, audioCtx.sampleRate)
      window.vesper.sendAudioChunk(float32ToPcm16Base64(pcm16k), 16000)
    }
    source.connect(processorNode)
    processorNode.connect(audioCtx.destination)
  } catch {
    // Microphone permission unavailable — keyboard input still works cleanly
  }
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

function updateReticle(cursor) {
  if (!reticleEl || viewportEl.hidden || !cursor || typeof cursor.nx !== 'number') {
    reticleEl?.classList.remove('visible')
    return
  }
  const w = viewportEl.clientWidth || 356
  const h = viewportEl.clientHeight || 164
  const px = Math.max(6, Math.min(w - 6, Math.round(cursor.nx * w)))
  const py = Math.max(6, Math.min(h - 6, Math.round(cursor.ny * h)))
  reticleEl.dataset.kind = cursor.kind || 'click'
  reticleEl.classList.toggle('flip-x', px > w * 0.56)
  reticleEl.classList.toggle('flip-y', py > h * 0.65)
  reticleEl.style.transform = `translate3d(${px}px, ${py}px, 0)`
  reticleEl.classList.add('visible')
  reticleTagEl.textContent = cursor.label ? String(cursor.label).slice(0, 18) : ''

  if (cursor.seq && cursor.seq !== lastCursorSeq && cursor.kind === 'click') {
    lastCursorSeq = cursor.seq
    const ring = document.createElement('div')
    ring.className = 'vp-ring'
    ring.style.left = `${px}px`
    ring.style.top = `${py}px`
    rippleLayerEl.appendChild(ring)
    setTimeout(() => ring.remove(), 420)
  }
}

function applyState(state) {
  const mode = state.view || 'standby' // 'standby' | 'active' | 'live'
  document.body.dataset.view = mode
  document.body.dataset.phase = state.phase || 'idle'
  document.body.dataset.wakeReady = state.wakeReady ? 'true' : 'false'

  const isStandby = mode === 'standby'
  standbyPill.hidden = !isStandby
  activeBody.hidden = isStandby

  if (isStandby) {
    approvalBar.hidden = true
    pendingApprovalId = null
    return
  }

  // Live video-stream viewport
  const showViewport = mode === 'live' && Boolean(state.liveFrame)
  viewportEl.hidden = !showViewport
  if (showViewport) {
    if (liveImg.getAttribute('src') !== state.liveFrame) liveImg.src = state.liveFrame
    updateReticle(state.cursor)
  } else {
    liveImg.src = BLANK_IMG
    updateReticle(null)
  }

  // Live caption & reply text
  const hasCaption = Boolean(state.status || state.assistantLine)
  captionArea.hidden = !hasCaption
  statusText.textContent = state.status || ''
  replyText.textContent = state.assistantLine || ''
  if (hasCaption) captionArea.scrollTop = captionArea.scrollHeight

  // Streaming voice transcript reflected live in the input field (never overwrites user typing)
  if (state.liveTranscript && document.activeElement !== cmdInput) {
    cmdInput.value = state.liveTranscript
  } else if (state.clearInput) {
    cmdInput.value = ''
  }

  micBtn.dataset.listening = state.asrActive ? 'true' : 'false'
  stopBtn.hidden = !state.running

  if (state.focusInput) {
    cmdInput.focus()
  }
}

window.vesper.onState(applyState)

window.vesper.onAudioMode(mode => {
  currentAudioMode = mode || 'off'
  if (currentAudioMode === 'off') {
    stopMic()
  } else {
    void ensureMicRunning()
  }
})

window.vesper.onApproval(req => {
  if (!req) {
    approvalBar.hidden = true
    pendingApprovalId = null
    return
  }
  pendingApprovalId = req.id
  approvalReason.textContent = req.reason || '该操作涉及高风险变更，请确认是否继续。'
  approvalBar.hidden = false
})

approvalConfirm?.addEventListener('click', () => {
  if (!pendingApprovalId) return
  window.vesper.respondApproval(pendingApprovalId, true)
  approvalBar.hidden = true
  pendingApprovalId = null
})

approvalCancel?.addEventListener('click', () => {
  if (!pendingApprovalId) return
  window.vesper.respondApproval(pendingApprovalId, false)
  approvalBar.hidden = true
  pendingApprovalId = null
})

// Drag the capsule anywhere smoothly; plain click on standby pill wakes Vesper
function bindDrag(el) {
  el?.addEventListener('pointerdown', ev => {
    if (ev.button !== 0 || ev.target.closest('input, button:not(#standby-pill)')) return
    dragActive = true
    dragMoved = false
    dragStartScreenX = ev.screenX
    dragStartScreenY = ev.screenY
    window.vesper.dragStart()
    el.setPointerCapture?.(ev.pointerId)
  })
  el?.addEventListener('pointermove', ev => {
    if (!dragActive) return
    const dx = ev.screenX - dragStartScreenX
    const dy = ev.screenY - dragStartScreenY
    if (Math.hypot(dx, dy) > 4) dragMoved = true
    if (dragMoved) window.vesper.dragMove(dx, dy)
  })
  el?.addEventListener('pointerup', ev => {
    if (!dragActive) return
    dragActive = false
    el.releasePointerCapture?.(ev.pointerId)
    window.vesper.dragEnd()
  })
}

bindDrag(standbyPill)
bindDrag(document.querySelector('#shell'))

standbyPill?.addEventListener('click', () => {
  if (dragMoved) return
  window.vesper.wake()
})

inputRow?.addEventListener('submit', ev => {
  ev.preventDefault()
  const text = cmdInput.value.trim()
  if (!text) return
  cmdInput.value = ''
  void window.vesper.submitText(text)
})

cmdInput?.addEventListener('keydown', ev => {
  if (ev.key === 'Escape') {
    window.vesper.sleep()
  }
})

micBtn?.addEventListener('click', () => window.vesper.toggleMic())
stopBtn?.addEventListener('click', () => window.vesper.stop())
settingsBtn?.addEventListener('click', () => window.vesper.openSettings())
sleepBtn?.addEventListener('click', () => window.vesper.sleep())

window.addEventListener('pagehide', stopMic)
window.vesper.ready()
