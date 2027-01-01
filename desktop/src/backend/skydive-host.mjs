import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

// Discovery is side-effect free. Do not load native code, request access or
// create an overlay until the user selects the desktop agent.
export async function loadSkydiveHost({
  platform, packaged, resourcesPath, BrowserWindow, ipcMain,
  requireNative = createRequire(import.meta.url),
}) {
  if (platform === 'win32') {
    const { pixelHost } = await import('../../../packages/skydive/desktop/pixel-control.mjs')
    const { createWinHostInput, winNativeAvailable } = await import('../../../packages/skydive/desktop/win-input-bridge.mjs')
    const packagedWorker = packaged && resourcesPath
      ? join(resourcesPath, 'runtime/native/win-desktop-worker.py')
      : null
    if (packaged) {
      if (!packagedWorker || !existsSync(packagedWorker)) return null
    } else if (!winNativeAvailable()) {
      return null
    }
    return options => {
      const { screen, onReady, onOverlayChange } = options
      const input = createWinHostInput({
        BrowserWindow,
        screen,
        ipcMain,
        onOverlayChange,
        // Mouse takeover pauses/aborts only the active run via thrown user_takeover
        // without permanently turning off Skydive mode.
        onUserTakeover: () => {},
      })
      const host = pixelHost({ ...options, platform: 'win32', input })
      void input.permission(false).then(status => onReady?.(status === 'granted'), () => onReady?.(false))
      return host
    }
  }
  if (platform !== 'darwin') return null
  const addon = packaged ? join(resourcesPath, 'runtime/native/pixel-input.node') : null
  if (packaged && !existsSync(addon)) return null
  const { nativeInputAvailable, pixelHost } = await import('../../../packages/skydive/desktop/pixel-control.mjs')
  if (!packaged) return nativeInputAvailable() ? pixelHost : null

  // The signed Vesper process must both request access and post the
  // events. Launching process.execPath again would open another app instance.
  const { createHostInput } = await import('../../../packages/skydive/desktop/host-input.mjs')
  return options => {
    const post = requireNative(addon)
    if (typeof post !== 'function') throw Error('Skydive 输入组件无法加载。')
    const { screen, onReady, onOverlayChange } = options
    const input = createHostInput({ BrowserWindow, screen, ipcMain, post, onOverlayChange })
    const host = pixelHost({ ...options, input })
    onReady?.(post(0))
    return host
  }
}
