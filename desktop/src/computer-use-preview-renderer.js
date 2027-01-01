const status = document.querySelector('#status')
const close = document.querySelector('#close')
const snapshot = document.querySelector('#snapshot')
const video = document.querySelector('#live')
const content = document.querySelector('main')
const waiting = document.querySelector('#waiting')
const missionsEl = document.querySelector('#missions')
let sourceId = null
let sourceGeneration = 0
let streamReady
let frame

function showLive(live) {
  if (!frame) return
  video.hidden = !live
  snapshot.hidden = live || !frame.image
  const label = live ? frame.liveLabel : frame.snapshotLabel
  content.setAttribute('aria-label', label)
  waiting.hidden = live || Boolean(frame.image) || frame.phase === 'failed' || Boolean(frame.missions?.length)
  waiting.textContent = waiting.hidden ? '' : label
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
  for (const m of missions.slice(-4).reverse()) {
    const card = document.createElement('div')
    card.className = 'mission-card'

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

function stopStream(stream = video.srcObject) {
  for (const track of stream?.getTracks() ?? []) track.stop()
  if (stream === video.srcObject) video.srcObject = null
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
    video.srcObject = stream
    const track = stream.getVideoTracks()[0]
    track.addEventListener('ended', () => {
      if (video.srcObject !== stream) return
      stopStream(stream)
      sourceId = null
      showLive(false)
    }, { once: true })
    await video.play()
    if (video.srcObject === stream && track.readyState === 'live') {
      showLive(true)
      return stream
    }
  } catch (error) {
    if (sourceGeneration === generation) {
      stopStream()
      sourceId = null
      showLive(false)
      console.debug('Computer Use window stream unavailable:', error.name, error.message)
    }
  }
}

window.computerUsePreview.onCapture(async ({ id, sourceId: requestedSource }) => {
  let data = null
  try {
    const stream = await updateSource(requestedSource)
    if (stream && video.srcObject === stream && sourceId === requestedSource && video.videoWidth && video.videoHeight) {
      const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
      data = canvas.toDataURL('image/jpeg', 0.82).split(',')[1]
    }
  } catch (error) {
    console.debug('Computer Use screenshot unavailable:', error.name, error.message)
  } finally {
    window.computerUsePreview.captured(id, requestedSource, data)
  }
})

window.computerUsePreview.onFrame(next => {
  frame = next
  document.body.dataset.orbSkin = frame.skin
  if (frame.skinColor) document.body.style.setProperty('--orb-skin-color', frame.skinColor)
  else document.body.style.removeProperty('--orb-skin-color')
  if (status.textContent !== frame.label) status.textContent = frame.label
  status.dataset.phase = frame.phase
  status.title = frame.label
  close.setAttribute('aria-label', frame.closeLabel)
  close.title = frame.closeLabel
  if (!frame.image) snapshot.removeAttribute('src')
  else if (snapshot.getAttribute('src') !== frame.image) snapshot.src = frame.image
  renderMissions(frame.missions)
  showLive(!video.hidden && sourceId === frame.sourceId)
  void updateSource(frame.sourceId)
})
close.addEventListener('click', () => window.computerUsePreview.close())
window.addEventListener('pagehide', () => { sourceGeneration += 1; stopStream() })
window.computerUsePreview.ready()
