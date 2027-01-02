const statusEl = document.querySelector('#status')
const telemetryEl = document.querySelector('#telemetry')
const toggleVoiceBtn = document.querySelector('#toggle-voice')
const iconMuted = document.querySelector('#icon-muted')
const iconSound = document.querySelector('#icon-sound')
const voiceModeLabel = document.querySelector('#voice-mode-label')
const stopAllBtn = document.querySelector('#stop-all')
const closeBtn = document.querySelector('#close')

const viewportEl = document.querySelector('#viewport')
const snapshotEl = document.querySelector('#snapshot')
const videoEl = document.querySelector('#live')
const waitingEl = document.querySelector('#waiting')
const liveBadgeEl = document.querySelector('#live-badge')
const liveBadgeTextEl = document.querySelector('#live-badge-text')
const reticleEl = document.querySelector('#reticle')
const reticleTagEl = document.querySelector('#reticle-tag')
const rippleLayerEl = document.querySelector('#ripple-layer')
const missionsEl = document.querySelector('#missions')

const subtitlePaneEl = document.querySelector('#subtitle-pane')
const userLineEl = document.querySelector('#user-line')
const assistantLineEl = document.querySelector('#assistant-line')

const BLANK_IMG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E"
let sourceId = null
let sourceGeneration = 0
let streamReady
let frame
let lastCursorSeq = -1

function showLive(live) {
  if (!frame) return
  videoEl.hidden = !live
  snapshotEl.hidden = live || !frame.image
  const label = live ? frame.liveLabel : frame.snapshotLabel
  viewportEl.setAttribute('aria-label', label || '实时操作画面')
  waitingEl.hidden = live || Boolean(frame.image) || frame.phase === 'failed' || Boolean(frame.missions?.length)
  waitingEl.textContent = waitingEl.hidden ? '' : (label || '')
  liveBadgeEl.hidden = !(live || frame.streaming || frame.image)
  if (liveBadgeTextEl) {
    liveBadgeTextEl.textContent = live || frame.streaming ? 'LIVE' : 'FRAME'
  }
}

function updateReticle(cursor) {
  if (!reticleEl || !viewportEl || viewportEl.hidden || !cursor || typeof cursor.nx !== 'number' || typeof cursor.ny !== 'number') {
    reticleEl?.classList.remove('visible')
    return
  }
  const w = viewportEl.clientWidth || 300
  const h = viewportEl.clientHeight || 168
  const px = Math.max(4, Math.min(w - 4, Math.round(cursor.nx * w)))
  const py = Math.max(4, Math.min(h - 4, Math.round(cursor.ny * h)))
  reticleEl.dataset.kind = cursor.kind || 'click'
  reticleEl.classList.toggle('flip-x', px > w * 0.56)
  reticleEl.classList.toggle('flip-y', py > h * 0.68)
  reticleEl.style.transform = `translate3d(${px}px, ${py}px, 0)`
  reticleEl.classList.add('visible')
  if (reticleTagEl) reticleTagEl.textContent = cursor.label ? String(cursor.label).slice(0, 16) : ''

  if (cursor.seq && cursor.seq !== lastCursorSeq && cursor.kind === 'click' && rippleLayerEl) {
    lastCursorSeq = cursor.seq
    const ring = document.createElement('div')
    ring.className = 'vp-ring'
    ring.style.left = `${px}px`
    ring.style.top = `${py}px`
    rippleLayerEl.appendChild(ring)
    setTimeout(() => ring.remove(), 400)
  }
}

function renderMissions(missions = []) {
  if (!missionsEl) return
  if (!Array.isArray(missions) || !missions.length) {
    missionsEl.hidden = true
    missionsEl.replaceChildren()
    return
  }
  missionsEl.hidden = false
  const fragment = document.createDocumentFragment()
  for (const m of missions.slice(-3).reverse()) {
    const card = document.createElement('div')
    card.className = 'mission-row'

    const dot = document.createElement('span')
    dot.className = 'mission-dot'
    dot.dataset.status = m.status || 'running'
    dot.setAttribute('aria-hidden', 'true')

    const title = document.createElement('div')
    title.className = 'mission-title'
    const elapsed = `${Math.round((m.elapsedMs || 0) / 100) / 10}s`
    title.textContent = `${m.title || '后台任务'} · ${elapsed}`

    const actions = document.createElement('div')
    actions.className = 'mission-actions'
    if (m.topUrl) {
      const fgBtn = document.createElement('button')
      fgBtn.type = 'button'
      fgBtn.className = 'mission-btn'
      fgBtn.textContent = '打开'
      fgBtn.addEventListener('click', () => window.computerUsePreview.missionAction('foreground', m.id))
      actions.appendChild(fgBtn)
    }
    if (m.status === 'running' || m.status === 'preview') {
      const stopBtn = document.createElement('button')
      stopBtn.type = 'button'
      stopBtn.className = 'mission-btn stop'
      stopBtn.textContent = '停止'
      stopBtn.addEventListener('click', () => window.computerUsePreview.missionAction('cancel', m.id))
      actions.appendChild(stopBtn)
    }

    const step = document.createElement('div')
    step.className = 'mission-step'
    step.textContent = m.step || ''

    const bar = document.createElement('div')
    bar.className = 'mission-bar'
    const fill = document.createElement('span')
    fill.style.width = `${Math.max(4, Math.min(100, Number(m.progress || 0)))}%`
    bar.appendChild(fill)

    card.append(dot, title, actions, step, bar)
    fragment.appendChild(card)
  }
  missionsEl.replaceChildren(fragment)
}

function stopStream(stream = videoEl.srcObject) {
  for (const track of stream?.getTracks() ?? []) track.stop()
  if (stream === videoEl.srcObject) videoEl.srcObject = null
}

function updateSource(id) {
  if (sourceId === id) return streamReady
  const generation = ++sourceGeneration
  sourceId = id
  stopStream()
  showLive(false)
  streamReady = id ? startStream(id, generation) : null
  return streamReady
}

async function startStream(id, generation) {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxFrameRate: 15 } },
    })
    if (sourceGeneration !== generation) {
      stopStream(stream)
      return
    }
    videoEl.srcObject = stream
    const track = stream.getVideoTracks()[0]
    track.addEventListener('ended', () => {
      if (videoEl.srcObject !== stream) return
      stopStream(stream)
      sourceId = null
      showLive(false)
    }, { once: true })
    await videoEl.play()
    if (videoEl.srcObject === stream && track.readyState === 'live') {
      showLive(true)
      return stream
    }
  } catch (error) {
    if (sourceGeneration === generation) {
      stopStream()
      sourceId = null
      showLive(false)
    }
  }
}

window.computerUsePreview.onCapture(async ({ id, sourceId: requestedSource }) => {
  let data = null
  try {
    const stream = await updateSource(requestedSource)
    if (stream && videoEl.srcObject === stream && sourceId === requestedSource && videoEl.videoWidth && videoEl.videoHeight) {
      const scale = Math.min(1, 1280 / Math.max(videoEl.videoWidth, videoEl.videoHeight))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(videoEl.videoWidth * scale))
      canvas.height = Math.max(1, Math.round(videoEl.videoHeight * scale))
      canvas.getContext('2d').drawImage(videoEl, 0, 0, canvas.width, canvas.height)
      data = canvas.toDataURL('image/jpeg', 0.82).split(',')[1]
    }
  } catch {} finally {
    window.computerUsePreview.captured(id, requestedSource, data)
  }
})

window.computerUsePreview.onFrame(next => {
  frame = next
  document.body.dataset.orbSkin = frame.skin || 'fluid'
  document.body.dataset.phase = frame.phase || 'idle'
  document.body.dataset.mode = frame.expanded ? 'expanded' : 'compact'
  document.body.dataset.running = frame.running ? 'true' : 'false'

  const userText = String(frame.userLine || '').trim()
  const assistantText = String(frame.assistantLine || '').trim()
  const showViewport = Boolean(frame.expanded)

  // Compact translucent header line: show user line when talking, or live step when operating
  if (userLineEl && statusEl) {
    if (showViewport || !userText) {
      userLineEl.hidden = true
      statusEl.hidden = false
      statusEl.textContent = frame.label || ''
      statusEl.title = frame.label || ''
    } else {
      statusEl.hidden = true
      userLineEl.hidden = false
      userLineEl.textContent = `你 · ${userText}`
      userLineEl.title = userText
    }
  }

  if (telemetryEl) {
    const t = String(frame.telemetry || '').trim()
    telemetryEl.hidden = !t
    telemetryEl.textContent = t
  }

  // Mute-Voice / Subtitle-Only hover icon button
  const muted = frame.subtitleOnly === true
  if (toggleVoiceBtn) {
    toggleVoiceBtn.dataset.active = muted ? 'true' : 'false'
    toggleVoiceBtn.setAttribute('aria-pressed', muted ? 'true' : 'false')
    toggleVoiceBtn.title = muted ? '静音字幕中（点击切换语音播报）' : '语音播报中（点击切换静音字幕）'
    if (iconMuted) iconMuted.hidden = !muted
    if (iconSound) iconSound.hidden = muted
  }

  if (stopAllBtn) {
    stopAllBtn.hidden = !frame.running
  }

  if (closeBtn && frame.closeLabel) {
    closeBtn.setAttribute('aria-label', frame.closeLabel)
    closeBtn.title = frame.closeLabel
  }

  // Live 16:10 viewport visibility
  if (viewportEl) viewportEl.hidden = !showViewport
  if (showViewport) {
    if (!frame.image) snapshotEl.src = BLANK_IMG
    else if (snapshotEl.getAttribute('src') !== frame.image) snapshotEl.src = frame.image
    renderMissions(frame.missions)
    showLive(!videoEl.hidden && sourceId === frame.sourceId)
    void updateSource(frame.sourceId)
    updateReticle(frame.cursor)
  } else {
    renderMissions([])
    updateReticle(null)
  }

  // Live streaming subtitle line directly beneath the orb
  if (assistantLineEl) {
    assistantLineEl.textContent = assistantText || (showViewport ? '' : (frame.label || ''))
    if (subtitlePaneEl) subtitlePaneEl.scrollTop = subtitlePaneEl.scrollHeight
  }
})

toggleVoiceBtn?.addEventListener('click', () => window.computerUsePreview.toggleSubtitleOnly())
stopAllBtn?.addEventListener('click', () => window.computerUsePreview.stopAll())
closeBtn?.addEventListener('click', () => window.computerUsePreview.close())
window.addEventListener('pagehide', () => { sourceGeneration += 1; stopStream() })
window.computerUsePreview.ready()
