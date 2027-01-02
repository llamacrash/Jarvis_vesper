const { ipcRenderer } = require('electron')

function drawCallout(ctx, { coords, ink, text }, obstacles) {
  const [x, y, x2, y2] = coords
  const cx = (x + x2) / 2
  const cy = (y + y2) / 2
  const margin = 16
  const gap = 48
  const lineHeight = 20
  const limit = Math.min(248, innerWidth - 2 * margin - 28)
  ctx.font = '500 14px "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", -apple-system, sans-serif'
  ctx.textBaseline = 'middle'
  const lines = []
  let line = ''
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    if (line && ctx.measureText(line + segment).width > limit) {
      lines.push(line)
      line = ''
    }
    line += segment
  }
  lines.push(line)
  const w = Math.ceil(Math.max(...lines.map(l => ctx.measureText(l).width))) + 26
  const h = lines.length * lineHeight + 16
  const clamp = (v, max) => Math.max(margin, Math.min(v, max - margin))
  const left = clamp(cx - w / 2, innerWidth - w)
  const top = clamp(cy - h / 2, innerHeight - h)
  const candidates = [
    [x2 + gap, top, x2, cy, 0, h / 2],
    [x - gap - w, top, x, cy, w, h / 2],
    [left, y2 + gap, cx, y2, w / 2, 0],
    [left, y - gap - h, cx, y, w / 2, h],
  ].filter(([l, t]) => l >= margin && t >= margin && l + w <= innerWidth - margin && t + h <= innerHeight - margin)
  if (!candidates.length) {
    const t = clamp(y + gap, innerHeight - h)
    candidates.push([left, t, cx, y, w / 2, 0])
  }
  const overlap = ([l, t]) => obstacles.reduce((sum, [a, b, c, d]) => sum
    + Math.max(0, Math.min(l + w, c + 8) - Math.max(l, a - 8))
    * Math.max(0, Math.min(t + h, d + 8) - Math.max(t, b - 8)), 0)
  const [l, t, sx, sy, dx, dy] = candidates.sort((a, b) => overlap(a) - overlap(b))[0]
  obstacles.push([l, t, l + w, t + h])

  ctx.save()
  ctx.beginPath()
  ctx.moveTo(sx, sy)
  ctx.lineTo(l + dx, t + dy)
  ctx.strokeStyle = 'rgba(16, 17, 21, 0.55)'
  ctx.lineWidth = 3.5
  ctx.stroke()
  ctx.strokeStyle = ink || 'rgba(244, 244, 246, 0.85)'
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(sx, sy, 3.2, 0, 2 * Math.PI)
  ctx.fillStyle = ink || '#f4f4f6'
  ctx.fill()

  ctx.shadowColor = 'rgba(0, 0, 0, 0.28)'
  ctx.shadowBlur = 14
  ctx.shadowOffsetX = 0
  ctx.shadowOffsetY = 6
  ctx.beginPath()
  ctx.roundRect(l, t, w, h, 9)
  ctx.fillStyle = 'rgba(22, 23, 27, 0.92)'
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
  ctx.stroke()

  ctx.fillStyle = '#f4f4f6'
  lines.forEach((value, i) => ctx.fillText(value, l + 13, t + 8 + (i + 0.5) * lineHeight))
  ctx.restore()
}

function spawnTapRing(x, y, phase = 'click') {
  const el = document.createElement('div')
  el.className = 'tap-ring'
  el.dataset.phase = phase
  el.style.left = `${Math.round(x)}px`
  el.style.top = `${Math.round(y)}px`
  document.body.appendChild(el)
  setTimeout(() => el.remove(), 380)
}

window.addEventListener('DOMContentLoaded', () => {
  const canvas = document.getElementById('ink')
  const toast = document.getElementById('hud-toast')
  const toastTitle = document.getElementById('hud-toast-title')
  const toastDetail = document.getElementById('hud-toast-detail')
  const targetBox = document.getElementById('hud-target-box')
  const cursor = document.getElementById('vesper-cursor')
  const cursorTag = document.getElementById('vesper-cursor-tag')
  let clickPulseTimer = null

  ipcRenderer.on('capture-mask', (_, masked) => {
    document.documentElement.classList.toggle('capture-masked', Boolean(masked))
  })

  ipcRenderer.on('hud', (_, state = {}) => {
    const mode = state.mode || 'idle'
    const phase = state.phase || state.cursor?.kind || (mode === 'approval' ? 'approval' : mode === 'observing' ? 'observing' : 'move')

    if (toast && toastTitle && toastDetail) {
      if (['observing', 'acting', 'preview', 'approval'].includes(mode)) {
        const title = state.title || state.label || (mode === 'approval' ? '等待你的确认' : mode === 'observing' ? '正在查看屏幕' : '正在操作')
        toast.dataset.phase = phase
        toastTitle.textContent = title
        toastDetail.textContent = state.detail || ''
        toast.classList.remove('handoff')
        toast.classList.add('visible')
      } else if (mode === 'handoff') {
        toast.classList.add('handoff')
        toast.classList.remove('visible')
      } else {
        toast.classList.remove('visible', 'handoff')
      }
    }

    if (cursor && cursorTag) {
      const c = state.cursor
      if (mode !== 'idle' && c && Number.isFinite(c.x) && Number.isFinite(c.y)) {
        const cx = Math.max(4, Math.min(innerWidth - 4, Math.round(c.x)))
        const cy = Math.max(4, Math.min(innerHeight - 4, Math.round(c.y)))
        cursor.dataset.phase = c.kind || phase
        cursor.style.transform = `translate3d(${cx}px, ${cy}px, 0)`
        cursor.classList.toggle('flip-x', cx > innerWidth - 230)
        cursor.classList.toggle('flip-y', cy > innerHeight - 72)
        cursorTag.textContent = c.label || ''
        cursor.classList.add('visible')
        if (c.kind === 'click') {
          cursor.classList.add('clicking')
          clearTimeout(clickPulseTimer)
          clickPulseTimer = setTimeout(() => cursor.classList.remove('clicking'), 170)
          spawnTapRing(cx, cy, 'click')
        } else if (c.kind === 'type') {
          spawnTapRing(cx, cy, 'type')
        }
      } else if (mode === 'idle') {
        cursor.classList.remove('visible', 'clicking')
        cursorTag.textContent = ''
      }
    }

    if (targetBox) {
      const r = state.rect
      if (mode !== 'idle' && Array.isArray(r) && r.length === 4 && r[2] > r[0] && r[3] > r[1]) {
        targetBox.dataset.phase = phase
        targetBox.style.left = `${r[0]}px`
        targetBox.style.top = `${r[1]}px`
        targetBox.style.width = `${r[2] - r[0]}px`
        targetBox.style.height = `${r[3] - r[1]}px`
        targetBox.classList.add('visible')
      } else {
        targetBox.classList.remove('visible')
      }
    }
  })

  ipcRenderer.on('ink', (_, { id, marks }) => {
    const dpr = window.devicePixelRatio
    canvas.width = Math.round(innerWidth * dpr)
    canvas.height = Math.round(innerHeight * dpr)
    const ctx = canvas.getContext('2d')
    ctx.scale(dpr, dpr)
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    for (const { coords, box, weight, ink } of marks) {
      const [x, y, x2, y2] = coords
      ctx.beginPath()
      if (box) ctx.roundRect(x, y, x2 - x, y2 - y, 6)
      else {
        ctx.moveTo(x, y)
        for (let i = 2; i < coords.length; i += 2) ctx.lineTo(coords[i], coords[i + 1])
      }
      ctx.lineWidth = weight + (box ? 2 : 1)
      ctx.strokeStyle = box ? 'rgba(15, 17, 21, 0.55)' : 'rgba(15, 17, 21, 0.35)'
      ctx.stroke()
      ctx.lineWidth = weight
      ctx.strokeStyle = ink
      ctx.stroke()
    }
    const obstacles = marks.filter(m => m.box).map(m => m.coords)
    const boxes = obstacles.length
    const callouts = marks.filter(m => m.text)
    for (const mark of callouts) drawCallout(ctx, mark, obstacles)
    if (id) requestAnimationFrame(() => ipcRenderer.send('ink-rendered', id, marks.length, boxes, callouts.length))
  })
})
