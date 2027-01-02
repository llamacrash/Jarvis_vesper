import { inputBridge } from './pixel-bridge.mjs'
import { winNativeAvailable } from './win-input-bridge.mjs'
import { existsSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

// Development capability checks must not initialize Electron
// or request input access when the host is running in ordinary voice mode.
export function nativeInputAvailable() {
  if (process.platform === 'win32') return winNativeAvailable()
  return process.platform === 'darwin' && existsSync(new URL('../dist/pixel-input.node', import.meta.url))
}

const codes = {
  a:0,s:1,d:2,f:3,h:4,g:5,z:6,x:7,c:8,v:9,b:11,q:12,w:13,e:14,r:15,y:16,t:17,
  1:18,2:19,3:20,4:21,6:22,5:23,'=':24,9:25,7:26,'-':27,8:28,0:29,']':30,o:31,u:32,
  '[':33,i:34,p:35,enter:36,return:36,l:37,j:38,"'":39,k:40,';':41,'\\':42,',':43,
  '/':44,n:45,m:46,'.':47,tab:48,space:49,'`':50,backspace:51,escape:53,esc:53,
  cmd:55,shift:56,alt:58,ctrl:59,home:115,pageup:116,delete:117,end:119,pagedown:121,
  left:123,right:124,down:125,up:126,f1:122,f2:120,f3:99,f4:118,f5:96,f6:97,
  f7:98,f8:100,f9:101,f10:109,f11:103,f12:111,
}
const flags = { cmd:1<<20, shift:1<<17, alt:1<<19, ctrl:1<<18 }
function keyName(value) {
  if (value === ' ') return 'space'
  if (typeof value !== 'string') throw Error('Expected a key name')
  const name = String(value).trim().toLowerCase().replace(/^arrow/, '')
    .replace(/^(?:command|meta|commandorcontrol|⌘)$/, 'cmd').replace(/^option$/, 'alt').replace(/^control$/, 'ctrl')
  if (!Object.hasOwn(codes, name)) throw Error('Unknown key: ' + name)
  return name
}
function hotkeyKeys(value) {
  const names = typeof value === 'string' ? value.split('+') : value
  if (!Array.isArray(names) || !names.length || names.length > 6) throw Error('Expected 1–6 keys')
  // Validate the complete chord before pressing even the first modifier.
  return [...new Set(names.map(keyName))]
}
function integer(value, low, high) {
  if (!Number.isInteger(value) || value < low || value > high) throw Error('Invalid coordinate or input value')
  return value
}
export function createInput(post, draw = () => {}, cursor = () => null, owner = 'Electron') {
  function move(p) {
    const from = cursor()
    post(1,...p)
    draw({kind:'move', x:p[0], y:p[1], from})
  }
  const held = new Set()
  const mask = () => [...held].reduce((m,k) => m | (flags[k] || 0), 0)
  function key(name, down) {
    if (down) held.add(name)
    else held.delete(name)
    post(down ? 6 : 7, codes[name], mask())
  }
  let drag
  function release() {
    if (drag) post(3, ...drag)
    drag = null
    for (const name of [...held].reverse()) key(name, false)
  }
  async function execute(a, view, valid) {
    if (a.op === 'release') return release()
    // Check in the process posting the event, including when a long
    // drag or text operation resumes. Never cache the launch-time grant.
    const check = () => {
      if (!valid()) throw Error('Computer mode ended')
      if (!post(0)) {
        const error = Error('请在 macOS「系统设置 → 隐私与安全性 → 辅助功能」中允许 ' + owner + ' 控制电脑，然后重新下达指令。')
        error.code = 'input_permission_denied'
        throw error
      }
    }
    check()
    const point = (x,y) => [
      Math.floor(integer(x,0,view.width-1)*view.w/view.width),
      Math.floor(integer(y,0,view.height-1)*view.h/view.height),
    ]
    const button = integer(['left','right','middle'].indexOf(a.button ?? 'left'),0,2)
    switch (a.op) {
      case 'move': return move(point(a.x,a.y))
      case 'click': {
        const p = point(a.x,a.y)
        const count = integer(a.count ?? 1,1,3)
        move(p)
        for (let i=1;i<=count;i++) {
          post(2,...p,button,i)
          post(3,...p,button,i)
        }
        draw({kind:'click', x:p[0], y:p[1]})
        return
      }
      case 'drag': {
        const p = point(a.x,a.y)
        const end = point(a.to_x,a.to_y)
        move(p)
        drag = [...p,button,1]
        post(2,...drag)
        try {
          for (let i=1;i<=10;i++) {
            await delay(8)
            check()
            drag = [...p.map((v,j)=>Math.round(v+(end[j]-v)*i/10)),button,1]
            post(4,...drag)
            draw({kind:'drag',x:drag[0],y:drag[1]})
          }
        } finally { if (drag) post(3,...drag); drag = null }
        return
      }
      case 'scroll':
        if (a.x != null || a.y != null) move(point(a.x,a.y))
        return post(5,integer(a.dx ?? 0,-5000,5000),integer(a.dy ?? 0,-5000,5000))
      case 'text':
        if (typeof a.text !== 'string' || a.text.length > 4000) throw Error('Expected up to 4000 characters')
        for (const [index, chunk] of (a.text.match(/.{1,14}/gsu) || []).entries()) {
          if (index) {
            await delay(4)
            check()
          }
          post(6,0,0,0,0,chunk)
          post(7,0,0,0,0,chunk)
        }
        return
      case 'hold': return key(keyName(a.key),true)
      case 'press': case 'hotkey': {
        const keys = a.op === 'press' ? [keyName(a.key)] : hotkeyKeys(a.keys)
        const added = keys.filter(k=>!held.has(k))
        try { for (const k of added) key(k,true) }
        finally { for (const k of added.reverse()) if (held.has(k)) key(k,false) }
        return
      }
      default: throw Error('Unknown desktop action')
    }
  }
  return { execute, release }
}

// Keep all actions in overview pixels. The detail image is a read-only view
// of the same source, so movement between separate captures cannot skew it.
export async function captureObservation(desktopCapturer,{size,id,scaleFactor},cursor) {
  const scale = Math.min(scaleFactor || 1,3456/size.width,2234/size.height)
  const sources = await desktopCapturer.getSources({types:['screen'],thumbnailSize:{
    width:Math.round(size.width*scale),height:Math.round(size.height*scale),
  }})
  const source = sources.find(s=>s.display_id===String(id))?.thumbnail
  if (!source || source.isEmpty()) throw Error('Primary screen capture unavailable')
  const {width:w,height:h} = source.getSize()
  const p = cursor()
  const time = Date.now()
  const ratio = Math.min(1,1280/w,800/h)
  const overview = ratio===1 ? source : source.resize({
    width:Math.round(w*ratio),height:Math.round(h*ratio),quality:'best',
  })
  const {width,height} = overview.getSize()
  const x = Math.floor(p.x*width/size.width), y = Math.floor(p.y*height/size.height)
  const frame = {width,height,x,y,time,data:overview.toJPEG(84).toString('base64')}
  if (ratio===1 || x<0 || y<0 || x>=width || y>=height) return frame
  const cw = Math.min(640,w), ch = Math.min(400,h)
  const left = Math.max(0,Math.min(w-cw,Math.round(p.x*w/size.width-cw/2)))
  const top = Math.max(0,Math.min(h-ch,Math.round(p.y*h/size.height-ch/2)))
  const detail = source.crop({x:left,y:top,width:cw,height:ch})
  frame.detail = {
    width:cw,height:ch,x:Math.round(left*width/w),y:Math.round(top*height/h),
    x2:Math.round((left+cw)*width/w),y2:Math.round((top+ch)*height/h),
    data:detail.toJPEG(90).toString('base64'),
  }
  return frame
}

export function pixelHost({ screen, desktopCapturer, systemPreferences, globalShortcut, tray, onReady, onOverlayChange, onEmergency, onActivity, onPreviewEvent,
  platform = process.platform,
  input = inputBridge(onReady, onOverlayChange) }) {
  let active
  let registeredShortcut = null
  let liveStreamTimer = null
  let liveStreamBusy = false
  const emergencyShortcuts = platform === 'win32'
    ? ['Alt+Shift+Escape', 'CommandOrControl+Shift+Q', 'CommandOrControl+Alt+Escape']
    : ['CommandOrControl+Shift+Escape']
  function stopLiveStream() {
    if (liveStreamTimer) {
      clearInterval(liveStreamTimer)
      liveStreamTimer = null
    }
    liveStreamBusy = false
  }
  async function captureLivePreviewFrame(requireActive = true) {
    if (!onPreviewEvent || typeof desktopCapturer?.getSources !== 'function') return
    if (requireActive && !active) return
    if (liveStreamBusy) return
    liveStreamBusy = true
    try {
      const primary = screen.getPrimaryDisplay()
      const { size } = primary
      const scale = Math.min(1, 520 / Math.max(1, size.width), 325 / Math.max(1, size.height))
      const width = Math.max(1, Math.round(size.width * scale))
      const height = Math.max(1, Math.round(size.height * scale))
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width, height },
        fetchWindowIcons: false,
      })
      const match = sources.find(s => String(s.display_id) === String(primary.id)) ?? sources[0]
      if (!match || (requireActive && !active)) return
      const jpeg = match.thumbnail.toJPEG(66).toString('base64')
      const cur = screen.getCursorScreenPoint?.()
      const nx = cur && size.width ? Math.max(0, Math.min(1, (cur.x - (primary.bounds?.x || 0)) / size.width)) : null
      const ny = cur && size.height ? Math.max(0, Math.min(1, (cur.y - (primary.bounds?.y || 0)) / size.height)) : null
      onPreviewEvent({
        type: 'live_frame',
        image: `data:image/jpeg;base64,${jpeg}`,
        nx,
        ny,
      })
    } catch {} finally {
      liveStreamBusy = false
    }
  }
  function startLiveStream() {
    stopLiveStream()
    if (!onPreviewEvent || typeof desktopCapturer?.getSources !== 'function') return
    void captureLivePreviewFrame(true)
    liveStreamTimer = setInterval(() => {
      void captureLivePreviewFrame(true)
    }, 450)
    liveStreamTimer.unref?.()
  }
  function registerEmergencyShortcut() {
    for (const accelerator of emergencyShortcuts) {
      if (globalShortcut.register(accelerator, () => { stop(); onEmergency?.() })) {
        registeredShortcut = accelerator
        return accelerator
      }
    }
    return null
  }
  function stop() {
    stopLiveStream()
    if (!active) return
    active.child.off?.('exit',stop)
    active = null
    onActivity?.(false)
    onPreviewEvent?.({ type: 'stop' })
    input.release()
    if (registeredShortcut) {
      globalShortcut.unregister(registeredShortcut)
      registeredShortcut = null
    }
    tray.setTitle('')
  }
  async function run(child, id, action) {
    if (action.op === 'start') {
      if (active) throw Error('Desktop already in use')
      if (platform === 'darwin' && systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
        throw Error((input.owner || 'Electron') + ' 缺少屏幕录制权限')
      }
      if (!registerEmergencyShortcut()) throw Error('Emergency stop shortcut unavailable')
      active = { child, id }
      onActivity?.(true)
      onPreviewEvent?.({ type: 'start', label: '正在查看屏幕' })
      startLiveStream()
      child.once?.('exit',stop)
      tray.setTitle(' · Vesper')
      void input.setHud?.({ mode: 'observing', title: '正在查看屏幕', detail: '按 Alt+Shift+Esc 随时接管' }).catch?.(() => {})
      return { shortcut: registeredShortcut }
    }
    if (action.op === 'clear_annotations' && !active) return input.execute(action)
    if (action.op === 'companion_peek') {
      const primary = screen.getPrimaryDisplay()
      let winInfo = null
      if (typeof input.activeWindow === 'function') {
        winInfo = await input.activeWindow().catch(() => null)
        if (winInfo?.isSensitive) {
          return {
            blocked: true,
            reason: 'sensitive_window',
            windowInfo: {
              title: winInfo.title || '',
              processName: winInfo.processName || '',
              isSensitive: true,
            },
          }
        }
      }
      const { size } = primary
      const scale = Math.min(1, 960 / Math.max(1, size.width), 600 / Math.max(1, size.height))
      const width = Math.max(1, Math.round(size.width * scale))
      const height = Math.max(1, Math.round(size.height * scale))
      await input.setCaptureMask?.(true)
      try {
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width, height },
          fetchWindowIcons: false,
        })
        const match = sources.find(s => String(s.display_id) === String(primary.id)) ?? sources[0]
        if (!match) return { blocked: true, reason: 'no_screen_source' }
        const image = match.thumbnail
        const actual = image.getSize()
        return {
          blocked: false,
          width: actual.width,
          height: actual.height,
          data: image.toJPEG(72).toString('base64'),
          windowInfo: winInfo ? {
            title: winInfo.title || '',
            processName: winInfo.processName || '',
            isSensitive: Boolean(winInfo.isSensitive),
          } : null,
        }
      } finally {
        await input.setCaptureMask?.(false)
      }
    }
    if (['hud', 'preview_handoff', 'uia_tree', 'active_window', 'open_app', 'open_url',
      'list_windows', 'focus_window', 'clipboard_read', 'clipboard_write', 'volume_control'].includes(action.op)) {
      if (action.op === 'open_app' || action.op === 'open_url' || action.op === 'focus_window') {
        onPreviewEvent?.({
          type: 'action',
          op: action.op,
          phase: 'open',
          label: action.label || (action.op === 'open_app' ? `打开 ${action.app}` : action.op === 'focus_window' ? `切到 ${action.query}` : '打开网页'),
        })
        const result = await input.execute(action)
        // Capture quick live confirmation frames so even <80ms fast-path
        // launches appear visibly inside the Skydive live viewport.
        setTimeout(() => { void captureLivePreviewFrame(false) }, 300).unref?.()
        setTimeout(() => { void captureLivePreviewFrame(false) }, 1050).unref?.()
        return result
      }
      return input.execute(action)
    }
    const session = active
    if (!session || session.child !== child || session.id !== id) throw Error('Computer mode is off')
    if (action.op === 'stop') return stop()
    if (action.op === 'release_inputs') return input.release(true)
    const primary = screen.getPrimaryDisplay()
    const { size, id:display } = primary
    if (action.op === 'frame') {
      let winInfo = null
      if (typeof input.activeWindow === 'function') {
        winInfo = await input.activeWindow().catch(() => null)
        if (winInfo?.isSensitive) {
          const err = Error(`当前窗口「${winInfo.title || winInfo.processName}」属于受保护的隐私/支付界面，已拦截截屏上传。`)
          err.code = 'sensitive_window_blocked'
          throw err
        }
      }
      let frame, uiaSnapshot
      await input.setCaptureMask?.(true)
      try {
        ;[frame, uiaSnapshot] = await Promise.all([
          captureObservation(desktopCapturer, primary, () => screen.getCursorScreenPoint()),
          typeof input.uiaTree === 'function'
            ? input.uiaTree({ maxElements: 32, budgetMs: 85 }).catch(() => null)
            : Promise.resolve(null),
        ])
      } finally {
        await input.setCaptureMask?.(false)
      }
      if (active !== session) throw Error('Session changed')
      session.view = { width: frame.width, height: frame.height, w: size.width, h: size.height, display }
      if (winInfo) {
        frame.windowInfo = {
          windowTitle: winInfo.title || '',
          processName: winInfo.processName || '',
          isSensitive: Boolean(winInfo.isSensitive),
          isElevated: Boolean(winInfo.isElevated),
        }
      }
      onPreviewEvent?.({
        type: 'live_frame',
        image: `data:image/jpeg;base64,${frame.data}`,
        windowTitle: winInfo?.title || '',
        width: frame.width,
        height: frame.height,
        nx: frame.width ? frame.x / frame.width : null,
        ny: frame.height ? frame.y / frame.height : null,
      })
      if (uiaSnapshot?.elements?.length) {
        const sf = primary.scaleFactor || 1
        const bx = primary.bounds?.x || 0
        const by = primary.bounds?.y || 0
        frame.uia = uiaSnapshot.elements.slice(0, 30).map(el => {
          const dipX = (el.cx / sf) - bx
          const dipY = (el.cy / sf) - by
          const fx = Math.max(0, Math.min(frame.width - 1, Math.round(dipX * frame.width / Math.max(1, size.width))))
          const fy = Math.max(0, Math.min(frame.height - 1, Math.round(dipY * frame.height / Math.max(1, size.height))))
          const nx = Math.max(0, Math.min(1000, Math.round(dipX * 1000 / Math.max(1, size.width))))
          const ny = Math.max(0, Math.min(1000, Math.round(dipY * 1000 / Math.max(1, size.height))))
          return { id: el.id, type: el.type, name: el.name, x: fx, y: fy, nx, ny }
        })
      }
      return frame
    }
    const view = session.view
    if (!view || display!==view.display || size.width!==view.w || size.height!==view.h) throw Error('Wait for updated display')
    if (['click', 'move', 'drag', 'scroll', 'text', 'press', 'hotkey', 'uia_click', 'uia_set_text', 'batch'].includes(action.op)) {
      const nx = typeof action.x === 'number' && view.width ? Math.max(0, Math.min(1, action.x / view.width)) : null
      const ny = typeof action.y === 'number' && view.height ? Math.max(0, Math.min(1, action.y / view.height)) : null
      onPreviewEvent?.({
        type: 'action',
        op: action.op,
        phase: action.op === 'click' || action.op === 'uia_click' ? 'click'
          : action.op === 'text' || action.op === 'uia_set_text' ? 'type' : 'move',
        label: action.label || (action.op === 'text' ? `输入「${String(action.text || '').slice(0, 12)}」` : action.op),
        nx,
        ny,
      })
    }
    return input.execute(action,view)
  }
  return {
    get active() { return Boolean(active) },
    get emergencyShortcut() { return registeredShortcut || emergencyShortcuts[0] },
    stop,
    setHud: hud => input.setHud?.(hud),
    clearMarks: () => input.execute({op:'clear_annotations'},undefined,'tray'),
    permission: request => input.permission(request).catch(()=>'unknown'),
    close(reason) { stop(); input.close(reason) },
    async handle(child, message) {
      const { id, seq, action } = message
      const reply = { type:'pixel-reply', id, seq }
      try { reply.value = await run(child,id,action) }
      catch (error) {
        reply.error = error.message
        if (error.code) reply.errorCode = error.code
      }
      if (child.pid) {
        try { child.postMessage(reply) } catch { if (active?.child === child) stop() }
      }
    },
  }
}
