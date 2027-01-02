const island = document.querySelector('#island')
const wakeSweep = document.querySelector('#wake-sweep')
const clickRipples = document.querySelector('#click-ripples')
const orbTrigger = document.querySelector('#orb-trigger')
const orbCanvas = document.querySelector('#orb-canvas')
const miniCover = document.querySelector('#mini-cover')
const standbyCluster = document.querySelector('#standby-cluster')
const standbyIcon = document.querySelector('#standby-icon')
const standbyPrimary = document.querySelector('#standby-primary')
const miniMusicEq = document.querySelector('#mini-music-eq')
const standbyClock = document.querySelector('#standby-clock')
const standbyBat = document.querySelector('#standby-bat')

const hubWrap = document.querySelector('#hub-wrap')
const modeTabs = [...document.querySelectorAll('.mode-tab')]
const tabPill = document.querySelector('#tab-pill')
const dotMedia = document.querySelector('#dot-media')
const badgeMemo = document.querySelector('#badge-memo')
const badgeShelf = document.querySelector('#badge-shelf')

const panes = {
  ai: document.querySelector('#pane-ai'),
  media: document.querySelector('#pane-media'),
  life: document.querySelector('#pane-life'),
  tools: document.querySelector('#pane-tools'),
}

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
const aiShelfBar = document.querySelector('#ai-shelf-bar')
const aiShelfLabel = document.querySelector('#ai-shelf-label')
const aiShelfRun = document.querySelector('#ai-shelf-run')

const barForm = document.querySelector('#bar')
const eqBars = document.querySelector('#eq-bars')
const eqSpans = [...document.querySelectorAll('#eq-bars span')]
const cmdInput = document.querySelector('#cmd-input')
const micBtn = document.querySelector('#mic-btn')
const stopBtn = document.querySelector('#stop-btn')
const settingsBtn = document.querySelector('#settings-btn')
const sleepBtn = document.querySelector('#sleep-btn')
const magButtons = [...document.querySelectorAll('.mag-btn')]

// Media + Synced Lyrics elements
const mediaActiveCard = document.querySelector('#media-active-card')
const mediaEmpty = document.querySelector('#media-empty')
const mediaCover = document.querySelector('#media-cover')
const mediaCoverFallback = document.querySelector('#media-cover-fallback')
const mediaTitle = document.querySelector('#media-title')
const mediaSource = document.querySelector('#media-source')
const mediaArtist = document.querySelector('#media-artist')
const mediaTrack = document.querySelector('#media-track')
const mediaFill = document.querySelector('#media-fill')
const mediaTime = document.querySelector('#media-time')
const lyricPrev = document.querySelector('#lyric-prev')
const lyricCurr = document.querySelector('#lyric-curr')
const lyricNext = document.querySelector('#lyric-next')
const btnPrev = document.querySelector('#btn-prev')
const btnPlay = document.querySelector('#btn-play')
const iconPlay = document.querySelector('#icon-play')
const iconPause = document.querySelector('#icon-pause')
const btnNext = document.querySelector('#btn-next')
const btnAiMusic = document.querySelector('#btn-ai-music')
const btnEmptyMusic = document.querySelector('#btn-empty-music')

// Weather + Memo elements
const weatherCard = document.querySelector('#weather-card')
const wIcon = document.querySelector('#w-icon')
const wTemp = document.querySelector('#w-temp')
const wCity = document.querySelector('#w-city')
const wCond = document.querySelector('#w-cond')
const wRange = document.querySelector('#w-range')
const wCityInput = document.querySelector('#w-city-input')
const wRefreshBtn = document.querySelector('#w-refresh-btn')
const wTip = document.querySelector('#w-tip')
const memoInput = document.querySelector('#memo-input')
const memoTime = document.querySelector('#memo-time')
const memoAddBtn = document.querySelector('#memo-add-btn')
const memoList = document.querySelector('#memo-list')
const memoEmpty = document.querySelector('#memo-empty')

// Shelf + Tools elements
const hudBattery = document.querySelector('#hud-battery')
const hudRam = document.querySelector('#hud-ram')
const timerDisplay = document.querySelector('#timer-display')
const timerToggle = document.querySelector('#timer-toggle')
const timerReset = document.querySelector('#timer-reset')
const volMute = document.querySelector('#vol-mute')
const volDown = document.querySelector('#vol-down')
const volUp = document.querySelector('#vol-up')
const btnShelfAdd = document.querySelector('#btn-shelf-add')
const btnShelfClear = document.querySelector('#btn-shelf-clear')
const shelfList = document.querySelector('#shelf-list')
const shelfEmpty = document.querySelector('#shelf-empty')
const clipList = document.querySelector('#clip-list')
const clipEmpty = document.querySelector('#clip-empty')
const btnClipClear = document.querySelector('#btn-clip-clear')

const BLANK_IMG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E"
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

// Authored crisp 1.7px stroke SVG weather & memo icons (zero ugly system emoji!)
const ICONS = {
  clear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/></svg>',
  partly: '<svg viewBox="0 0 24 24"><path d="M8.5 18h8a3.5 3.5 0 0 0 .7-6.9A5 5 0 0 0 7.6 9.8a3.5 3.5 0 0 0 .9 8.2z"/><path d="M14.5 5.2a3.5 3.5 0 0 1 4.2 3.3"/></svg>',
  cloudy: '<svg viewBox="0 0 24 24"><path d="M6.5 18h10a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 6.8 9a4 4 0 0 0-.3 9z"/></svg>',
  fog: '<svg viewBox="0 0 24 24"><path d="M4 10h16M5 14h14M7 18h10"/></svg>',
  rain: '<svg viewBox="0 0 24 24"><path d="M6 14.5h11a3.5 3.5 0 0 0 .7-6.9A5 5 0 0 0 7.5 6.8a3.8 3.8 0 0 0-1.5 7.7z"/><path d="M8.5 17.5l-1 3M13 17.5l-1 3M17 17.5l-1 3"/></svg>',
  snow: '<svg viewBox="0 0 24 24"><path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/></svg>',
  storm: '<svg viewBox="0 0 24 24"><path d="M6 14h11a3.5 3.5 0 0 0 .7-6.9A5 5 0 0 0 7.5 6.3 3.8 3.8 0 0 0 6 14z"/><path d="M12.5 14l-2 4.5h3l-1.5 3.5"/></svg>',
  memo: '<svg viewBox="0 0 24 24"><path d="M12 17v4M8 4h8l-1 6 2.5 2.5v1.5h-11v-1.5L9 10 8 4z"/></svg>',
  timer: '<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="7.5"/><path d="M12 9.5v4l2.5 1.8M9 3h6"/></svg>',
}

let currentView = 'standby'
let currentPhase = 'idle'
let currentTab = 'ai'
let currentAudioMode = 'off'
let pendingApprovalId = null
let audioCtx = null
let micStream = null
let processorNode = null
let voiceEnergy = 0
let smoothedEnergy = 0
let lastCursorSeq = -1
let lastReplyLine = ''
let lastStandbyText = ''
let lastLyricCurr = ''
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

// Island live data
let islandData = {
  media: { active: false, playing: false, title: '', artist: '', source: '', position: 0, positionMs: 0, duration: 0, durationMs: 0, thumb: null, currentLyric: '', prevLyric: '', nextLyric: '', canSeek: false },
  weather: null,
  memos: [],
  battery: null,
  ramPct: 0,
  fullscreen: false,
  clipboard: [],
  shelf: [],
}
let activeToast = null
let toastTimer = null
let fileDragDepth = 0
let standbyLensOverride = null // null = auto smart priority, or 'lyrics' | 'weather' | 'memo' | 'timer'
let carouselIndex = 0

// Focus Pomodoro Timer
let focusTotalSec = 25 * 60
let focusRemainSec = 25 * 60
let focusRunning = false
let focusInterval = null

// --- 1. Damped Harmonic Spring Physics ---
const spring = { x: 0, vx: 0, tx: 0, y: 0, vy: 0, ty: 0, rx: 0, vrx: 0, trx: 0, ry: 0, vry: 0, try: 0 }

function stepSpringAxis(pos, vel, target, stiffness = 0.16, damping = 0.74) {
  const nextVel = (vel + (target - pos) * stiffness) * damping
  const nextPos = pos + nextVel
  if (Math.abs(target - nextPos) < 0.008 && Math.abs(nextVel) < 0.008) return [target, 0]
  return [nextPos, nextVel]
}

const btnSprings = new Map()
for (const btn of magButtons) {
  const st = { x: 0, vx: 0, tx: 0, y: 0, vy: 0, ty: 0 }
  btnSprings.set(btn, st)
  btn.addEventListener('pointermove', ev => {
    if (prefersReducedMotion || dragActive) return
    const r = btn.getBoundingClientRect()
    const nx = Math.max(-1, Math.min(1, ((ev.clientX - r.left) / Math.max(1, r.width) - 0.5) * 2))
    const ny = Math.max(-1, Math.min(1, ((ev.clientY - r.top) / Math.max(1, r.height) - 0.5) * 2))
    st.tx = nx * 3.0
    st.ty = ny * 3.0
  })
  btn.addEventListener('pointerleave', () => { st.tx = 0; st.ty = 0 })
}

function spawnClickWave(clientX, clientY) {
  if (!clickRipples || prefersReducedMotion || (!clientX && !clientY)) return
  const rect = island.getBoundingClientRect()
  const wave = document.createElement('span')
  wave.className = 'click-wave'
  wave.style.left = `${(clientX - rect.left).toFixed(1)}px`
  wave.style.top = `${(clientY - rect.top).toFixed(1)}px`
  clickRipples.appendChild(wave)
  setTimeout(() => wave.remove(), 540)
}

function triggerWakeSweep() {
  if (!wakeSweep || prefersReducedMotion) return
  wakeSweep.classList.remove('fire')
  void wakeSweep.offsetWidth
  wakeSweep.classList.add('fire')
}

// --- 2. Retina High-DPI Optical Aurora Orb + 60fps Physics Loop ---
const ctx = orbCanvas?.getContext('2d')
let orbTime = 0

function syncOrbDpr() {
  if (!orbCanvas) return
  const dpr = Math.max(2, Math.min(3, window.devicePixelRatio || 2))
  const target = Math.round(26 * dpr)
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
      blob.addColorStop(0, 'rgba(192, 132, 252, 0.62)')
      blob.addColorStop(1, 'rgba(99, 102, 241, 0)')
    }
    ctx.fillStyle = blob
    ctx.beginPath()
    ctx.arc(ox, oy, blobR, 0, Math.PI * 2)
    ctx.fill()
  }

  if (currentAudioMode === 'asr' && smoothedEnergy > 0.04) {
    ctx.strokeStyle = `rgba(255, 255, 255, ${(0.24 + smoothedEnergy * 0.48).toFixed(2)})`
    ctx.lineWidth = Math.max(1.2, w * 0.022)
    ctx.beginPath()
    ctx.arc(cx, cy, r * (0.42 + smoothedEnergy * 0.44), 0, Math.PI * 2)
    ctx.stroke()
  }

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

  const spec = ctx.createRadialGradient(gx - r * 0.30, gy - r * 0.34, r * 0.02, gx - r * 0.24, gy - r * 0.28, r * 0.48)
  spec.addColorStop(0, 'rgba(255, 255, 255, 0.86)')
  spec.addColorStop(0.45, 'rgba(255, 255, 255, 0.16)')
  spec.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = spec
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

function startLoop() { if (!rafId && !document.hidden) rafId = requestAnimationFrame(renderFrame) }
document.addEventListener('visibilitychange', () => {
  if (document.hidden && rafId) { cancelAnimationFrame(rafId); rafId = null }
  else startLoop()
})
startLoop()

// --- 3. Smart Click-Through + Magnetic Pull & 3D Tilt ---
function updatePassthrough(ignore) {
  if (lastPassthrough === ignore) return
  lastPassthrough = ignore
  window.vesper.setPassthrough(ignore)
}

let cachedRect = island.getBoundingClientRect()
const resizeObserver = new ResizeObserver(() => { cachedRect = island.getBoundingClientRect() })
resizeObserver.observe(island)

function pointInIsland(clientX, clientY) {
  if (document.body.dataset.hidden === 'true') return false
  const rect = cachedRect
  return clientX >= rect.left - 8 && clientX <= rect.right + 8 && clientY >= rect.top - 8 && clientY <= rect.bottom + 8
}

function resetCapsuleMagnetic() {
  pointerNormX = 0; pointerNormY = 0
  spring.tx = 0; spring.ty = 0; spring.trx = 0; spring.try = 0
}

window.addEventListener('pointermove', ev => {
  cachedRect = island.getBoundingClientRect()
  const inside = pointInIsland(ev.clientX, ev.clientY)
  if (dragActive || fileDragDepth > 0) {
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
      const pullAmpX = currentView === 'standby' ? 4.2 : 2.2
      const pullAmpY = currentView === 'standby' ? 2.8 : 1.5
      const tiltAmp = currentView === 'standby' ? 4.2 : 1.8
      spring.tx = pointerNormX * pullAmpX
      spring.ty = pointerNormY * pullAmpY
      spring.trx = -pointerNormY * tiltAmp
      spring.try = pointerNormX * tiltAmp
    }
  } else {
    resetCapsuleMagnetic()
  }
})

island.addEventListener('pointerenter', () => { if (document.body.dataset.hidden !== 'true') updatePassthrough(false) })
island.addEventListener('pointerleave', () => {
  resetCapsuleMagnetic()
  if (!dragActive && fileDragDepth === 0) updatePassthrough(true)
})

// Mouse wheel over collapsed Dynamic Island smoothly cycles between Live Lyrics / Weather / Pinned Memo / Timer!
island.addEventListener('wheel', ev => {
  if (currentView !== 'standby') return
  const avail = availableStandbyLenses()
  if (avail.length <= 1) return
  ev.preventDefault()
  const curLens = resolveStandbyLens(avail)
  const idx = avail.indexOf(curLens)
  const dir = ev.deltaY > 0 ? 1 : -1
  standbyLensOverride = avail[(idx + dir + avail.length) % avail.length]
  refreshStandbyPill(true)
}, { passive: false })

// --- 4. Drag-and-Drop Files onto Dynamic Island ---
window.addEventListener('dragenter', ev => {
  if (!ev.dataTransfer?.types?.includes('Files')) return
  ev.preventDefault()
  fileDragDepth += 1
  document.body.dataset.dragOver = 'true'
  updatePassthrough(false)
})
window.addEventListener('dragover', ev => {
  if (!ev.dataTransfer?.types?.includes('Files')) return
  ev.preventDefault()
  ev.dataTransfer.dropEffect = 'copy'
})
window.addEventListener('dragleave', () => {
  if (fileDragDepth <= 0) return
  fileDragDepth = Math.max(0, fileDragDepth - 1)
  if (fileDragDepth === 0) document.body.dataset.dragOver = 'false'
})
window.addEventListener('drop', async ev => {
  ev.preventDefault()
  fileDragDepth = 0
  document.body.dataset.dragOver = 'false'
  const files = [...(ev.dataTransfer?.files || [])]
  const paths = files.map(f => window.vesper.getPathForFile(f)).filter(Boolean)
  if (!paths.length) return
  await window.vesper.addShelfFiles(paths)
  if (currentView === 'standby') window.vesper.wake({ tab: 'tools', enableAsr: false, focusInput: false })
  else selectModeTab('tools')
  triggerWakeSweep()
})

// --- 5. Smart Collapsed Dynamic Island Lens (Live Lyrics / Weather+Umbrella / Pinned Memo / Timer — ZERO "V.."!) ---
function formatClock() {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function formatMMSS(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

function getPinnedMemo() {
  return (islandData.memos || []).find(m => !m.done && m.pinned) || null
}

function availableStandbyLenses() {
  const list = []
  if (islandData.media?.active && islandData.media?.title) list.push('lyrics')
  if (focusRunning) list.push('timer')
  if (getPinnedMemo()) list.push('memo')
  list.push('weather')
  return list
}

function resolveStandbyLens(avail) {
  if (standbyLensOverride && avail.includes(standbyLensOverride)) return standbyLensOverride
  // Active playing music ALWAYS gets top priority (real-time lyrics!)
  if (islandData.media?.active && islandData.media?.playing) return 'lyrics'
  if (focusRunning) return 'timer'
  const pinned = getPinnedMemo()
  const urgentWeather = Boolean(islandData.weather?.urgent)
  if (pinned && urgentWeather) return carouselIndex % 2 === 0 ? 'weather' : 'memo'
  if (pinned) return carouselIndex % 2 === 0 ? 'memo' : 'weather'
  if (islandData.media?.active) return 'lyrics'
  return 'weather'
}

function setStandbyTextAnimated(text) {
  if (text === lastStandbyText) return
  lastStandbyText = text
  standbyPrimary.textContent = text
  if (!prefersReducedMotion) {
    standbyPrimary.classList.remove('swap')
    void standbyPrimary.offsetWidth
    standbyPrimary.classList.add('swap')
  }
}

function refreshStandbyPill(forceSwap = false) {
  if (forceSwap) lastStandbyText = ''
  const clock = formatClock()
  standbyClock.textContent = clock

  // Subtle compact battery pill ONLY when charging (<100%) or low (<=25%) — never squishes text!
  const bat = islandData.battery
  if (bat && (bat.percent <= 25 || (bat.charging && bat.percent < 99))) {
    standbyBat.hidden = false
    standbyBat.textContent = `${bat.percent}%`
    standbyBat.classList.toggle('low', bat.percent <= 25 && !bat.charging)
  } else {
    standbyBat.hidden = true
  }

  // Toast takes brief priority
  if (activeToast) {
    document.body.dataset.standbyMode = 'toast'
    miniCover.hidden = true
    orbCanvas.style.opacity = '1'
    standbyIcon.innerHTML = ''
    standbyIcon.className = 'standby-icon'
    miniMusicEq.hidden = true
    setStandbyTextAnimated(activeToast.text || '')
    return
  }

  const avail = availableStandbyLenses()
  const lens = resolveStandbyLens(avail)

  if (lens === 'lyrics' && islandData.media?.active) {
    const m = islandData.media
    document.body.dataset.standbyMode = 'lyrics'
    const hasThumb = currentView === 'standby' && Boolean(m.thumb)
    miniCover.hidden = !hasThumb
    orbCanvas.style.opacity = hasThumb ? '0' : '1'
    if (hasThumb && miniCover.getAttribute('src') !== m.thumb) miniCover.src = m.thumb
    standbyIcon.innerHTML = ''
    standbyIcon.className = 'standby-icon'
    miniMusicEq.hidden = false
    miniMusicEq.classList.toggle('playing', Boolean(m.playing))
    // Show real-time synced lyric line when playing; fallback gracefully to Song · Artist!
    const line = (m.playing && m.currentLyric) ? m.currentLyric : (m.artist ? `${m.title} · ${m.artist}` : m.title)
    setStandbyTextAnimated(line)
    return
  }

  miniCover.hidden = true
  orbCanvas.style.opacity = '1'
  miniMusicEq.hidden = true

  if (lens === 'timer' && focusRunning) {
    document.body.dataset.standbyMode = 'timer'
    standbyIcon.innerHTML = ICONS.timer
    standbyIcon.className = 'standby-icon'
    setStandbyTextAnimated(`专注 ${formatMMSS(focusRemainSec)}`)
    return
  }

  if (lens === 'memo') {
    const pinned = getPinnedMemo()
    if (pinned) {
      document.body.dataset.standbyMode = 'memo'
      standbyIcon.innerHTML = ICONS.memo
      standbyIcon.className = 'standby-icon memo'
      setStandbyTextAnimated(pinned.remindAt ? `${pinned.remindAt} ${pinned.text}` : pinned.text)
      return
    }
  }

  // Weather + Proactive Umbrella Alert lens (replaces ugly "V.." forever!)
  const w = islandData.weather
  if (w) {
    document.body.dataset.standbyMode = w.urgent ? 'weather-urgent' : 'weather'
    standbyIcon.innerHTML = ICONS[w.kind] || ICONS.cloudy
    standbyIcon.className = `standby-icon ${w.kind === 'clear' ? 'sun' : w.urgent ? 'rain' : ''}`
    const line = w.urgent ? w.shortTip : `${w.city} · ${w.shortTip}`
    setStandbyTextAnimated(line)
  } else {
    document.body.dataset.standbyMode = 'weather'
    standbyIcon.innerHTML = ICONS.partly
    standbyIcon.className = 'standby-icon'
    setStandbyTextAnimated('点击唤醒 · 或说 Vesper')
  }
}

// Gentle 10s Smart Stack carousel between Weather & Pinned Memo when no music is playing
setInterval(() => {
  if (currentView !== 'standby') return
  carouselIndex += 1
  if (!standbyLensOverride) refreshStandbyPill()
}, 10_000)

function showLiveToast(toast) {
  if (!toast?.text) return
  activeToast = toast
  clearTimeout(toastTimer)
  refreshStandbyPill(true)
  triggerWakeSweep()
  toastTimer = setTimeout(() => {
    activeToast = null
    refreshStandbyPill(true)
  }, 2800)
}
window.vesper.onToast(showLiveToast)

// --- 6. Mode Tab Switching ---
function selectModeTab(tabKey) {
  const idx = modeTabs.findIndex(t => t.dataset.tab === tabKey)
  if (idx < 0) return
  currentTab = tabKey
  document.body.dataset.tab = tabKey
  modeTabs.forEach((t, i) => t.setAttribute('aria-selected', i === idx ? 'true' : 'false'))
  if (tabPill) tabPill.style.transform = `translateX(calc(${idx * 100}% + ${idx * 2}px))`

  for (const [k, el] of Object.entries(panes)) {
    const show = k === tabKey
    el.hidden = !show
    if (show) {
      el.classList.remove('entering')
      void el.offsetWidth
      el.classList.add('entering')
    }
  }
}

modeTabs.forEach(tab => {
  tab.addEventListener('click', ev => {
    spawnClickWave(ev.clientX, ev.clientY)
    selectModeTab(tab.dataset.tab)
  })
})

// --- 7. Render Island Live Data (Lyrics, Weather+Umbrella, Memos, File Shelf, Clipboard) ---
function renderIslandData() {
  const { media, weather, memos, battery, ramPct, shelf, clipboard } = islandData

  // Tab indicators
  dotMedia.hidden = !(media?.active && media?.playing)
  const activeMemoCount = (memos || []).filter(m => !m.done).length
  badgeMemo.hidden = activeMemoCount === 0
  badgeMemo.textContent = String(activeMemoCount)
  const shelfCount = shelf?.length || 0
  badgeShelf.hidden = shelfCount === 0
  badgeShelf.textContent = String(shelfCount)

  // AI staged-file banner
  if (shelfCount > 0) {
    aiShelfBar.hidden = false
    aiShelfLabel.textContent = shelfCount === 1 ? `岛内已暂存：${shelf[0].name}` : `岛内已暂存 ${shelfCount} 个文件`
  } else {
    aiShelfBar.hidden = true
  }

  // Media + 3-Line Synced Lyrics Stage
  if (media?.active) {
    mediaActiveCard.hidden = false
    mediaEmpty.hidden = true
    mediaTitle.textContent = media.title || '正在播放'
    mediaArtist.textContent = media.artist || media.album || ''
    mediaSource.textContent = media.source || '媒体'
    iconPlay.toggleAttribute('hidden', Boolean(media.playing))
    iconPause.toggleAttribute('hidden', !media.playing)
    if (media.thumb) {
      if (mediaCover.getAttribute('src') !== media.thumb) mediaCover.src = media.thumb
      mediaCover.hidden = false
      mediaCoverFallback.hidden = true
    } else {
      mediaCover.hidden = true
      mediaCoverFallback.hidden = false
    }
    const pct = media.durationMs > 0 ? Math.max(0, Math.min(100, (media.positionMs / media.durationMs) * 100)) : 0
    mediaFill.style.width = `${pct.toFixed(1)}%`
    mediaTime.textContent = media.duration > 0
      ? `${formatMMSS(media.position)} / ${formatMMSS(media.duration)}`
      : formatMMSS(media.position)

    // Synced 3-line lyrics stage
    lyricPrev.textContent = media.prevLyric || ''
    const nextCurr = media.currentLyric || (media.playing ? '♪ 音乐演奏中…' : '已暂停')
    if (nextCurr !== lastLyricCurr) {
      lastLyricCurr = nextCurr
      lyricCurr.textContent = nextCurr
      if (!prefersReducedMotion) {
        lyricCurr.classList.remove('swap')
        void lyricCurr.offsetWidth
        lyricCurr.classList.add('swap')
      }
    }
    lyricNext.textContent = media.nextLyric || ''
  } else {
    mediaActiveCard.hidden = true
    mediaEmpty.hidden = false
  }

  // Live Weather + Umbrella Care Card
  if (weather) {
    weatherCard.classList.toggle('urgent', Boolean(weather.urgent))
    wIcon.innerHTML = ICONS[weather.kind] || ICONS.cloudy
    wIcon.className = `w-icon ${weather.urgent ? 'rain' : weather.kind === 'clear' ? '' : 'cloud'}`
    wTemp.textContent = `${weather.tempC}°`
    wCity.textContent = weather.city
    wCond.textContent = weather.condition
    wRange.textContent = `${weather.lowC}° ~ ${weather.highC}° · 体感 ${weather.feelsC}° · 湿度 ${weather.humidity}%`
    wTip.textContent = weather.detail
  }

  // Sticky Memos & Timed Reminders
  memoList.replaceChildren()
  const items = memos || []
  memoEmpty.hidden = items.length > 0
  for (const m of items.slice(0, 8)) {
    const row = document.createElement('div')
    row.className = `memo-row${m.pinned ? ' pinned' : ''}${m.done ? ' done' : ''}`

    const chk = document.createElement('button')
    chk.type = 'button'
    chk.className = `memo-check${m.done ? ' checked' : ''}`
    chk.setAttribute('aria-label', m.done ? '标记未完成' : '标记已完成')
    chk.addEventListener('click', () => void window.vesper.toggleMemo(m.id))

    const copy = document.createElement('div')
    copy.className = 'row-copy'
    const title = document.createElement('div')
    title.className = 'row-title'
    title.textContent = m.text
    copy.appendChild(title)

    const actions = document.createElement('div')
    actions.className = 'row-actions'

    if (m.remindAt) {
      const tag = document.createElement('span')
      tag.className = 'memo-time-tag'
      tag.textContent = m.remindAt
      actions.appendChild(tag)
    }

    const pinBtn = document.createElement('button')
    pinBtn.type = 'button'
    pinBtn.className = `tiny-icon-btn${m.pinned ? ' active' : ''}`
    pinBtn.title = m.pinned ? '取消置顶到灵动岛' : '置顶显示在顶部灵动岛'
    pinBtn.innerHTML = ICONS.memo
    pinBtn.addEventListener('click', () => void window.vesper.pinMemo(m.id))

    const delBtn = document.createElement('button')
    delBtn.type = 'button'
    delBtn.className = 'tiny-icon-btn'
    delBtn.title = '删除备忘'
    delBtn.innerHTML = '<svg viewBox="0 0 16 16"><path d="M4.8 4.8l6.4 6.4m0-6.4l-6.4 6.4"/></svg>'
    delBtn.addEventListener('click', () => void window.vesper.removeMemo(m.id))

    actions.append(pinBtn, delBtn)
    row.append(chk, copy, actions)
    memoList.appendChild(row)
  }

  // System HUD
  hudBattery.textContent = battery ? `${battery.percent}%${battery.charging ? ' 充电' : ''}` : '桌面电源'
  hudRam.textContent = `${ramPct || 0}%`

  // File Shelf List
  shelfList.replaceChildren()
  btnShelfClear.hidden = shelfCount === 0
  shelfEmpty.hidden = shelfCount > 0
  for (const item of shelf || []) {
    const row = document.createElement('div')
    row.className = 'shelf-row'
    row.draggable = true
    row.title = `按住拖出到其他软件 · ${item.path}`
    row.addEventListener('dragstart', ev => { ev.preventDefault(); window.vesper.startShelfDrag(item.path) })

    const badge = document.createElement('span')
    badge.className = `ext-badge ${item.kind || 'file'}`
    badge.textContent = (item.ext || 'FILE').slice(0, 4)

    const copy = document.createElement('div')
    copy.className = 'row-copy'
    const title = document.createElement('div')
    title.className = 'row-title'
    title.textContent = item.name
    copy.appendChild(title)

    const actions = document.createElement('div')
    actions.className = 'row-actions'

    const aiBtn = document.createElement('button')
    aiBtn.type = 'button'
    aiBtn.className = 'micro-chip-btn accent'
    aiBtn.textContent = 'AI 处理'
    aiBtn.addEventListener('click', ev => {
      ev.stopPropagation()
      spawnClickWave(ev.clientX, ev.clientY)
      selectModeTab('ai')
      void window.vesper.submitText(`请读取并分析灵动岛中转站里的文件「${item.name}」（路径：${item.path}），简明总结核心内容。`)
    })

    const openBtn = document.createElement('button')
    openBtn.type = 'button'
    openBtn.className = 'tiny-icon-btn'
    openBtn.title = '打开所在文件夹'
    openBtn.innerHTML = '<svg viewBox="0 0 16 16"><path d="M2.5 5A1.5 1.5 0 0 1 4 3.5h2.4l1.2 1.4H12A1.5 1.5 0 0 1 13.5 6.4v4.6a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 11V5z"/></svg>'
    openBtn.addEventListener('click', ev => { ev.stopPropagation(); window.vesper.revealShelfFile(item.path) })

    const delBtn = document.createElement('button')
    delBtn.type = 'button'
    delBtn.className = 'tiny-icon-btn'
    delBtn.title = '移除文件'
    delBtn.innerHTML = '<svg viewBox="0 0 16 16"><path d="M4.8 4.8l6.4 6.4m0-6.4l-6.4 6.4"/></svg>'
    delBtn.addEventListener('click', ev => { ev.stopPropagation(); void window.vesper.removeShelfFile(item.id) })

    actions.append(aiBtn, openBtn, delBtn)
    row.append(badge, copy, actions)
    shelfList.appendChild(row)
  }

  // Clipboard History
  clipList.replaceChildren()
  const clips = clipboard || []
  btnClipClear.hidden = clips.length === 0
  clipEmpty.hidden = clips.length > 0
  for (const c of clips.slice(0, 5)) {
    const row = document.createElement('div')
    row.className = 'clip-row'
    const copy = document.createElement('div')
    copy.className = 'row-copy'
    const title = document.createElement('div')
    title.className = 'row-title'
    title.textContent = c.preview
    copy.appendChild(title)
    const actions = document.createElement('div')
    actions.className = 'row-actions'

    const cpBtn = document.createElement('button')
    cpBtn.type = 'button'
    cpBtn.className = 'micro-chip-btn'
    cpBtn.textContent = '复制'
    cpBtn.addEventListener('click', () => void window.vesper.copyClip(c.id))

    const askBtn = document.createElement('button')
    askBtn.type = 'button'
    askBtn.className = 'micro-chip-btn accent'
    askBtn.textContent = '问 AI'
    askBtn.addEventListener('click', ev => {
      spawnClickWave(ev.clientX, ev.clientY)
      selectModeTab('ai')
      void window.vesper.submitText(`帮我简洁解释或整理这段刚复制的内容：\n${c.text.slice(0, 600)}`)
    })

    actions.append(cpBtn, askBtn)
    row.append(copy, actions)
    clipList.appendChild(row)
  }

  refreshStandbyPill()
}

window.vesper.onIslandData(data => {
  islandData = { ...islandData, ...data }
  renderIslandData()
})

// --- 8. Focus Pomodoro Logic ---
function syncTimerUI() {
  timerDisplay.textContent = formatMMSS(focusRemainSec)
  timerToggle.textContent = focusRunning ? '暂停' : '专注'
  timerReset.hidden = focusRemainSec === focusTotalSec && !focusRunning
  if (currentView === 'standby') refreshStandbyPill()
}

function stopFocusTimer() {
  focusRunning = false
  clearInterval(focusInterval)
  focusInterval = null
  syncTimerUI()
}

timerToggle?.addEventListener('click', () => {
  if (focusRunning) { stopFocusTimer(); return }
  if (focusRemainSec <= 0) focusRemainSec = focusTotalSec
  focusRunning = true
  syncTimerUI()
  focusInterval = setInterval(() => {
    focusRemainSec -= 1
    if (focusRemainSec <= 0) {
      focusRemainSec = 0
      stopFocusTimer()
      showLiveToast({ kind: 'timer', text: '专注倒计时已完成，休息一下吧' })
      return
    }
    syncTimerUI()
  }, 1000)
})

timerReset?.addEventListener('click', () => {
  stopFocusTimer()
  focusRemainSec = focusTotalSec
  syncTimerUI()
})
syncTimerUI()

// --- 9. Audio Capture ---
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
    for (let j = pos; j < nextPos; j += 1) { sum += input[j]; count += 1 }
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
      window.vesper.sendAudioChunk(float32ToPcm16Base64(downsampleTo16k(input, audioCtx.sampleRate)), 16000)
    }
    source.connect(processorNode)
    processorNode.connect(audioCtx.destination)
  } catch {}
}

function stopMic() {
  if (processorNode) { try { processorNode.disconnect() } catch {}; processorNode = null }
  if (audioCtx) { try { void audioCtx.close() } catch {}; audioCtx = null }
  if (micStream) { for (const track of micStream.getTracks()) track.stop(); micStream = null }
}

// --- 10. Step Telemetry & State Sync ---
function setRunTimer(running) {
  if (running) {
    if (!runStartedAt) runStartedAt = performance.now()
    stepTimerEl.hidden = false
    if (!runTimerId) {
      const tick = () => { stepTimerEl.textContent = `${((performance.now() - runStartedAt) / 1000).toFixed(1)}s` }
      tick()
      runTimerId = setInterval(tick, 100)
    }
  } else {
    if (runTimerId) { clearInterval(runTimerId); runTimerId = null }
    if (runStartedAt) {
      stepTimerEl.textContent = `${((performance.now() - runStartedAt) / 1000).toFixed(1)}s`
      runStartedAt = 0
    } else {
      stepTimerEl.hidden = true
      stepTimerEl.textContent = ''
    }
  }
}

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
  document.body.dataset.dock = state.dock || 'top'
  document.body.dataset.hidden = state.fullscreenHidden ? 'true' : 'false'

  if (state.activeTab && state.activeTab !== currentTab) selectModeTab(state.activeTab)
  if (prevView === 'standby' && currentView !== 'standby') triggerWakeSweep()

  if (currentView === 'standby') {
    hubWrap.classList.remove('open')
    viewportWrap.classList.remove('open')
    captionWrap.classList.remove('open')
    approvalWrap.classList.remove('open')
    pendingApprovalId = null
    lastReplyLine = ''
    setRunTimer(false)
    stepTimerEl.hidden = true
    refreshStandbyPill()
    return
  }

  hubWrap.classList.add('open')
  if (state.running && currentTab !== 'ai') selectModeTab('ai')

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

  cmdInput.placeholder = currentPhase === 'listening' && state.asrActive ? '正在聆听，或直接输入指令…' : '说句话，或直接输入指令…'
  if (state.liveTranscript && document.activeElement !== cmdInput) cmdInput.value = state.liveTranscript
  else if (state.clearInput) cmdInput.value = ''

  const listening = Boolean(state.asrActive)
  micBtn.dataset.listening = listening ? 'true' : 'false'
  eqBars.dataset.active = listening ? 'true' : 'false'
  stopBtn.hidden = !state.running

  if (state.focusInput) cmdInput.focus()
  refreshStandbyPill()
}

window.vesper.onState(applyState)
window.vesper.onAudioMode(mode => {
  currentAudioMode = mode || 'off'
  if (currentAudioMode === 'off') stopMic()
  else void ensureMicRunning()
})
window.vesper.onApproval(req => {
  if (!req) { approvalWrap.classList.remove('open'); pendingApprovalId = null; return }
  selectModeTab('ai')
  pendingApprovalId = req.id
  approvalReason.textContent = req.reason || '该操作涉及高风险变更，请确认是否继续。'
  approvalWrap.classList.add('open')
})

approvalConfirm?.addEventListener('click', () => { if (pendingApprovalId) { window.vesper.respondApproval(pendingApprovalId, true); approvalWrap.classList.remove('open'); pendingApprovalId = null } })
approvalCancel?.addEventListener('click', () => { if (pendingApprovalId) { window.vesper.respondApproval(pendingApprovalId, false); approvalWrap.classList.remove('open'); pendingApprovalId = null } })

// --- 11. Interactive Controls ---
island.addEventListener('pointerdown', ev => {
  if (ev.button !== 0 || ev.target.closest('input, button:not(#orb-trigger), .shelf-row, .clip-row, .memo-row, .media-track')) return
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
  if (Math.hypot(dx, dy) > 4) { dragMoved = true; island.classList.add('dragging') }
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
    const mode = document.body.dataset.standbyMode
    if (ev.target.closest('#orb-trigger')) {
      window.vesper.wake({ tab: 'ai', enableAsr: true, focusInput: true })
    } else if (mode === 'lyrics') {
      window.vesper.wake({ tab: 'media', enableAsr: false, focusInput: false })
    } else if (mode === 'weather' || mode === 'weather-urgent' || mode === 'memo') {
      window.vesper.wake({ tab: 'life', enableAsr: false, focusInput: false })
    } else if (mode === 'timer') {
      window.vesper.wake({ tab: 'tools', enableAsr: false, focusInput: false })
    } else {
      window.vesper.wake({ tab: 'ai', enableAsr: true, focusInput: true })
    }
  }
})

orbTrigger?.addEventListener('click', ev => {
  if (dragMoved) return
  spawnClickWave(ev.clientX, ev.clientY)
  if (currentView === 'standby') window.vesper.wake({ tab: 'ai', enableAsr: true, focusInput: true })
  else { selectModeTab('ai'); window.vesper.toggleMic() }
})

barForm?.addEventListener('submit', ev => {
  ev.preventDefault()
  const text = cmdInput.value.trim()
  if (!text) return
  cmdInput.value = ''
  selectModeTab('ai')
  triggerWakeSweep()
  void window.vesper.submitText(text)
})

cmdInput?.addEventListener('keydown', ev => { if (ev.key === 'Escape') window.vesper.sleep() })
micBtn?.addEventListener('click', ev => { spawnClickWave(ev.clientX, ev.clientY); selectModeTab('ai'); window.vesper.toggleMic() })
stopBtn?.addEventListener('click', ev => { spawnClickWave(ev.clientX, ev.clientY); window.vesper.stop() })
settingsBtn?.addEventListener('click', ev => { spawnClickWave(ev.clientX, ev.clientY); window.vesper.openSettings() })
sleepBtn?.addEventListener('click', () => window.vesper.sleep())

// Media + Click-to-Seek on Progress Bar!
btnPrev?.addEventListener('click', ev => { spawnClickWave(ev.clientX, ev.clientY); void window.vesper.mediaControl('prev') })
btnPlay?.addEventListener('click', ev => { spawnClickWave(ev.clientX, ev.clientY); void window.vesper.mediaControl('play_pause') })
btnNext?.addEventListener('click', ev => { spawnClickWave(ev.clientX, ev.clientY); void window.vesper.mediaControl('next') })
mediaTrack?.addEventListener('click', ev => {
  if (!islandData.media?.canSeek || !islandData.media?.durationMs) return
  const rect = mediaTrack.getBoundingClientRect()
  const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)))
  void window.vesper.mediaControl('seek', Math.round(ratio * islandData.media.durationMs))
})
btnAiMusic?.addEventListener('click', () => { selectModeTab('ai'); cmdInput.focus(); cmdInput.placeholder = '比如：帮我在 QQ 音乐放一首周杰伦的歌…' })
btnEmptyMusic?.addEventListener('click', () => { selectModeTab('ai'); void window.vesper.submitText('打开我电脑里的音乐软件准备听歌') })

// Weather + Memo actions
wRefreshBtn?.addEventListener('click', () => {
  const city = wCityInput.value.trim()
  void window.vesper.refreshWeather(city)
  wCityInput.value = ''
})
wCityInput?.addEventListener('keydown', ev => {
  if (ev.key === 'Enter') { ev.preventDefault(); wRefreshBtn.click() }
})

async function submitMemo() {
  const raw = memoInput.value.trim()
  if (!raw) return
  let text = raw
  let remindAt = memoTime.value.trim()
  // Smart inline time parsing: "18:00 记得带伞" -> remindAt="18:00", text="记得带伞"
  if (!remindAt) {
    const m = /^([01]?\d|2[0-3])[:：]([0-5]\d)\s+(.+)$/.exec(raw)
    if (m) {
      remindAt = `${String(m[1]).padStart(2, '0')}:${m[2]}`
      text = m[3].trim()
    }
  }
  memoInput.value = ''
  memoTime.value = ''
  standbyLensOverride = 'memo'
  await window.vesper.addMemo({ text, remindAt, pinned: true })
}
memoAddBtn?.addEventListener('click', () => void submitMemo())
memoInput?.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); void submitMemo() } })
memoTime?.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); void submitMemo() } })

// Shelf & Tools actions
btnShelfAdd?.addEventListener('click', () => void window.vesper.pickShelfFiles())
btnShelfClear?.addEventListener('click', () => void window.vesper.clearShelf())
aiShelfRun?.addEventListener('click', ev => {
  spawnClickWave(ev.clientX, ev.clientY)
  void window.vesper.submitText('请读取并分析当前灵动岛文件中转站里的所有暂存文件，简明总结它们的核心内容。')
})
volMute?.addEventListener('click', () => void window.vesper.volumeControl('mute'))
volDown?.addEventListener('click', () => void window.vesper.volumeControl('down'))
volUp?.addEventListener('click', () => void window.vesper.volumeControl('up'))
btnClipClear?.addEventListener('click', () => void window.vesper.clearClips())

window.addEventListener('keydown', ev => {
  if (ev.key === 'Escape' && currentView !== 'standby') window.vesper.sleep()
})
window.addEventListener('pagehide', stopMic)
refreshStandbyPill()
window.vesper.ready()
