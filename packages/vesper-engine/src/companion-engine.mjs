/**
 * Vesper Phase 2A — Proactive Companion & Zero-Token Screen Awareness Engine
 * (豆包视频通话级「主动陪伴 + 零 Token 屏幕感知」引擎)
 *
 * Architecture:
 *   Layer 1 (0 Token, <30ms): Lightweight local foreground-window & dwell observer
 *            + Hard Privacy/Focus Shield (passwords, payments, private chat, meetings, fullscreen media/games).
 *   Layer 2 (Anti-Nag Guard): Global cooldown, per-scene 15-min dedup, post-conversation breathing room,
 *            daily soft cap, and instant voice snooze ("安静一会儿" / "别打扰我").
 *   Layer 3 (Companion Brain): Only invoked when Layer 1 + Layer 2 both qualify.
 *            Uses qwen-flash (text context) or deepseek-v4.1-flash-1214 (optional visual peek),
 *            emitting short (15-35 chars), natural, human-like Doubao-style spoken remarks
 *            with a strict "speak or stay silent" gate.
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const PRIVACY_OR_BUSY_PATTERNS = [
  /1password|bitwarden|keepass|lastpass|keychain|钥匙串/iu,
  /支付宝|alipay|微信支付|收银台|网银|银行|付款|结算|支付|支付密码|安全控件/iu,
  /密码|登录|sign\s*in|log\s*in|验证码|2fa|otp|authenticator/iu,
  /无痕|隐私浏览|inprivate|incognito/iu,
  /腾讯会议|wemeet|zoom\s*meeting|microsoft\s*teams|钉钉会议|飞书会议|voov/iu,
  /^(?:微信|wechat|qq|telegram|whatsapp|signal|discord)$/iu,
  /vesper\s*设置|vesper\s*setup|vesper$/iu,
]

const FULLSCREEN_MEDIA_OR_GAME_PROCS = /^(?:vlc|potplayer|potplayermini64|mpv|steam|epicgameslauncher|genshinimpact|yuanshen|valorant|league of legends|cs2|dota2|eldenring|cyberpunk2077|blackmyth)$/iu

const ERROR_STUCK_PATTERN = /(?:error|exception|traceback|failed|syntaxerror|typeerror|referenceerror|segfault|panic|报错|错误|异常|编译失败|构建失败|调试|debug|\b404\b|\b500\b|\b502\b|\b503\b|err_)/iu

const STUDY_VIDEO_PATTERN = /(?:bilibili|哔哩哔哩|b站|youtube|慕课|coursera|leetcode|力扣|数据结构|算法|教程|课程|论文|arxiv|知乎|csdn|掘金|juejin|github|mdn|stackoverflow|文档|docs|笔记|obsidian|notion|pdf)/iu

const CODING_WORK_PROC_PATTERN = /^(?:code|cursor|idea64|pycharm64|webstorm64|clion64|devenv|windsurf|antigravity|winword|wps|obsidian|notion)$/iu

const COMPARE_SHOP_PATTERN = /(?:京东|淘宝|天猫|拼多多|苏宁|amazon|对比|评测|哪个好|推荐|排行榜|知乎|百度|bing|google|搜索)/iu

const ROBOTIC_BOILERPLATE_PATTERN = /(?:请问还有什么可以帮您|很高兴为您服务|检测到您正在|监测到您正在|您好，我是|千问|qwen)/iu

function parseBoolEnv(value, fallback = true) {
  if (value === undefined || value === null || value === '') return fallback
  const raw = String(value).trim().toLowerCase()
  if (['0', 'false', 'off', 'no'].includes(raw)) return false
  if (['1', 'true', 'on', 'yes'].includes(raw)) return true
  return fallback
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}

function sceneKeyFor(sceneType, win) {
  const proc = String(win?.processName || '').trim().toLowerCase()
  const title = String(win?.title || '').trim().toLowerCase().slice(0, 64)
  return `${sceneType}::${proc}::${title}`
}

/**
 * Pure deterministic Privacy & Focus Shield (0 tokens).
 */
export function isPrivateOrBusyWindow(win) {
  if (!win || (!win.title && !win.processName)) {
    return { blocked: true, reason: 'no_active_window' }
  }
  const title = String(win.title || '').trim()
  const proc = String(win.processName || '').trim()
  const combined = `${proc} ${title}`.trim()
  for (const re of PRIVACY_OR_BUSY_PATTERNS) {
    if (re.test(title) || re.test(proc)) {
      return { blocked: true, reason: 'privacy_shield' }
    }
  }
  if (win.isFullscreen === true) {
    return { blocked: true, reason: 'fullscreen_focus' }
  }
  if (FULLSCREEN_MEDIA_OR_GAME_PROCS.test(proc)) {
    return { blocked: true, reason: 'media_or_game' }
  }
  if (/微信|wechat|qq/iu.test(proc) && !/浏览器|chrome|edge/iu.test(combined)) {
    return { blocked: true, reason: 'private_chat_app' }
  }
  return { blocked: false, reason: null }
}

/**
 * Lightweight Win32 foreground window inspector (0 tokens, windowsHide: true).
 * Returns { title, processName, isFullscreen } or null.
 */
export async function probeWindowsForegroundWindow() {
  if (process.platform !== 'win32') return null
  const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class VesperWinProbe {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
}
"@ -ErrorAction SilentlyContinue
$h = [VesperWinProbe]::GetForegroundWindow()
if ($h -eq [IntPtr]::Zero) { exit 0 }
$sb = New-Object System.Text.StringBuilder 512
[void][VesperWinProbe]::GetWindowText($h, $sb, 512)
$pidOut = [uint32]0
[void][VesperWinProbe]::GetWindowThreadProcessId($h, [ref]$pidOut)
$proc = ''
try { $proc = (Get-Process -Id $pidOut -ErrorAction Stop).ProcessName } catch {}
$rect = New-Object VesperWinProbe+RECT
[void][VesperWinProbe]::GetWindowRect($h, [ref]$rect)
$sw = [VesperWinProbe]::GetSystemMetrics(0)
$sh = [VesperWinProbe]::GetSystemMetrics(1)
$fs = ($sw -gt 0 -and $sh -gt 0 -and ($rect.Right - $rect.Left) -ge $sw -and ($rect.Bottom - $rect.Top) -ge $sh -and $rect.Left -le 0 -and $rect.Top -le 0)
[PSCustomObject]@{ title = $sb.ToString(); processName = $proc; isFullscreen = $fs } | ConvertTo-Json -Compress
`.trim()
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 2800, windowsHide: true },
    )
    const raw = String(stdout || '').trim()
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return {
      title: String(parsed?.title || '').trim(),
      processName: String(parsed?.processName || '').trim(),
      isFullscreen: parsed?.isFullscreen === true,
    }
  } catch {
    return null
  }
}

/**
 * Fast fallback Windows screen JPEG capture (960px wide, JPEG quality 72, windowsHide: true).
 * Used ONLY after Privacy Shield + scene dwell pass when no Electron desktop host is attached.
 */
export async function captureWindowsScreenJpeg({ maxWidth = 960, quality = 72 } = {}) {
  if (process.platform !== 'win32') return null
  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$scale = [Math]::Min(1.0, ${maxWidth} / [Math]::Max(1.0, $b.Width))
$nw = [Math]::Max(1, [int][Math]::Round($b.Width * $scale))
$nh = [Math]::Max(1, [int][Math]::Round($b.Height * $scale))
$dst = New-Object System.Drawing.Bitmap($nw, $nh)
$g2 = [System.Drawing.Graphics]::FromImage($dst)
$g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
$g2.DrawImage($bmp, 0, 0, $nw, $nh)
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]${quality})
$ms = New-Object System.IO.MemoryStream
$dst.Save($ms, $codec, $ep)
$b64 = [Convert]::ToBase64String($ms.ToArray())
$g2.Dispose(); $dst.Dispose(); $g.Dispose(); $bmp.Dispose(); $ms.Dispose()
[PSCustomObject]@{ width = $nw; height = $nh; data = $b64 } | ConvertTo-Json -Compress
`.trim()
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 3500, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
    )
    const raw = String(stdout || '').trim()
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed?.data) return null
    return {
      blocked: false,
      width: Number(parsed.width || maxWidth),
      height: Number(parsed.height || 540),
      data: String(parsed.data),
    }
  } catch {
    return null
  }
}

/**
 * 0ms deterministic voice control matcher for Companion Mode.
 */
export function matchCompanionVoiceControl(rawText) {
  const text = String(rawText || '').trim()
  if (!text || text.length > 60) return null

  if (/^(?:开启|打开|启动|恢复)(?:一下)?(?:主动陪伴|陪伴模式|主动搭话|豆包模式)/iu.test(text)) {
    return { action: 'enable' }
  }
  if (/^(?:关闭|关掉|停止|取消)(?:一下)?(?:主动陪伴|陪伴模式|主动搭话|豆包模式)/iu.test(text)) {
    return { action: 'disable' }
  }
  if (/^(?:先)?(?:别主动说话|别打扰我|安静一会儿|安静一下|先安静|闭嘴一会儿|暂停主动陪伴|不要主动说话)[吧呀啊哦啦。！!]*$/iu.test(text)) {
    return { action: 'snooze', minutes: 30 }
  }
  if (/^(?:陪我看看屏幕|主动看看屏幕|看看我现在在干嘛|评价一下我屏幕|聊聊我现在看的)/iu.test(text)) {
    return { action: 'manual_peek' }
  }
  return null
}

export class VesperCompanionEngine {
  constructor({
    env = process.env,
    modelPool = null,
    contextMemory = null,
    probeWindow = probeWindowsForegroundWindow,
    captureScreen = null,
    now = () => Date.now(),
    logger = null,
  } = {}) {
    this.modelPool = modelPool
    this.contextMemory = contextMemory
    this.probeWindow = probeWindow
    this.captureScreen = captureScreen
    this.now = now
    this.logger = logger

    this.enabled = parseBoolEnv(env?.VESPER_COMPANION_ENABLED, true)
    this.cooldownSec = clampNumber(env?.VESPER_COMPANION_COOLDOWN_SEC, 30, 600, 120)
    this.sameSceneCooldownSec = clampNumber(env?.VESPER_COMPANION_SAME_SCENE_SEC, 180, 3600, 900)
    this.dwellMsThreshold = clampNumber(env?.VESPER_COMPANION_DWELL_MS, 5000, 120000, 18000)
    this.focusCareMinutes = clampNumber(env?.VESPER_COMPANION_FOCUS_CARE_MIN, 15, 180, 45)
    this.dailyCap = clampNumber(env?.VESPER_COMPANION_DAILY_CAP, 5, 100, 30)
    this.visualPeek = parseBoolEnv(env?.VESPER_COMPANION_VISUAL_PEEK, true)

    this.currentWindowKey = ''
    this.currentWindowSince = 0
    this.currentWindow = null
    this.codingFocusSince = 0
    this.recentSwitches = [] // [{ key, title, processName, at }]
    this.seenScenes = new Map() // sceneKey -> timestamp
    this.lastSpokenAt = 0
    this.lastUserActivityAt = 0
    this.snoozedUntil = 0
    this.snoozeReason = ''
    this.dailyDate = ''
    this.dailySpoken = 0
    this.lastRemark = null
    this.evaluating = false

    this.stats = {
      totalTicks: 0,
      zeroTokenSkips: 0,
      privacySkips: 0,
      cooldownSkips: 0,
      llmChecks: 0,
      llmSilentDecides: 0,
      remarksSpoken: 0,
    }
  }

  #rollDailyBucket(ts) {
    const day = new Date(ts).toISOString().slice(0, 10)
    if (this.dailyDate !== day) {
      this.dailyDate = day
      this.dailySpoken = 0
    }
  }

  getStatus() {
    const ts = this.now()
    this.#rollDailyBucket(ts)
    const cooldownRemainingSec = this.lastSpokenAt
      ? Math.max(0, Math.ceil((this.lastSpokenAt + this.cooldownSec * 1000 - ts) / 1000))
      : 0
    const snoozeRemainingSec = this.snoozedUntil > ts
      ? Math.ceil((this.snoozedUntil - ts) / 1000)
      : 0
    return {
      enabled: this.enabled,
      cooldownSec: this.cooldownSec,
      visualPeek: this.visualPeek,
      dailyCap: this.dailyCap,
      dailySpoken: this.dailySpoken,
      cooldownRemainingSec,
      snoozed: snoozeRemainingSec > 0,
      snoozeRemainingSec,
      snoozeReason: snoozeRemainingSec > 0 ? this.snoozeReason : '',
      currentWindow: this.currentWindow,
      lastRemark: this.lastRemark,
      stats: { ...this.stats },
    }
  }

  updateConfig(patch = {}) {
    if (typeof patch.enabled === 'boolean') {
      this.enabled = patch.enabled
      if (this.enabled) {
        this.snoozedUntil = 0
        this.snoozeReason = ''
      }
    }
    if (patch.cooldownSec !== undefined) {
      this.cooldownSec = clampNumber(patch.cooldownSec, 30, 600, this.cooldownSec)
    }
    if (typeof patch.visualPeek === 'boolean') {
      this.visualPeek = patch.visualPeek
    }
    if (patch.dailyCap !== undefined) {
      this.dailyCap = clampNumber(patch.dailyCap, 5, 100, this.dailyCap)
    }
    return this.getStatus()
  }

  snooze(minutes = 30, reason = 'user_requested') {
    const mins = clampNumber(minutes, 1, 240, 30)
    this.snoozedUntil = this.now() + mins * 60 * 1000
    this.snoozeReason = reason
    return this.getStatus()
  }

  noteUserActivity() {
    this.lastUserActivityAt = this.now()
  }

  /**
   * Pure Layer-1 zero-token scene detector.
   * Returns { trigger: { type, priority, reason, window, dwellSec } | null, skipReason: string | null }
   */
  detectScene(win, { manual = false } = {}) {
    const ts = this.now()
    this.#rollDailyBucket(ts)

    const privacy = isPrivateOrBusyWindow(win)
    if (privacy.blocked && !manual) {
      this.stats.privacySkips += 1
      this.stats.zeroTokenSkips += 1
      return { trigger: null, skipReason: privacy.reason }
    }

    const winKey = `${String(win?.processName || '').toLowerCase()}::${String(win?.title || '').trim()}`
    if (winKey !== this.currentWindowKey) {
      this.currentWindowKey = winKey
      this.currentWindowSince = ts
      this.currentWindow = win
      this.recentSwitches.push({ key: winKey, title: win?.title || '', processName: win?.processName || '', at: ts })
      this.recentSwitches = this.recentSwitches.filter(s => ts - s.at <= 90_000).slice(-12)
    } else {
      this.currentWindow = win
    }

    const dwellMs = Math.max(0, ts - this.currentWindowSince)
    const dwellSec = Math.round(dwellMs / 1000)
    const title = String(win?.title || '')
    const proc = String(win?.processName || '')

    // Track continuous coding/writing focus for gentle health care
    if (CODING_WORK_PROC_PATTERN.test(proc)) {
      if (!this.codingFocusSince) this.codingFocusSince = ts
    } else if (dwellMs > 120_000) {
      this.codingFocusSince = 0
    }

    if (manual) {
      return {
        trigger: {
          type: 'manual_peek',
          priority: 'high',
          reason: '用户主动邀请搭话看看当前屏幕',
          window: win,
          dwellSec,
        },
        skipReason: null,
      }
    }

    // Cooldown & fatigue checks (0 tokens)
    if (!this.enabled) {
      this.stats.zeroTokenSkips += 1
      return { trigger: null, skipReason: 'disabled' }
    }
    if (this.snoozedUntil > ts) {
      this.stats.cooldownSkips += 1
      this.stats.zeroTokenSkips += 1
      return { trigger: null, skipReason: 'snoozed' }
    }
    if (this.dailySpoken >= this.dailyCap) {
      this.stats.cooldownSkips += 1
      this.stats.zeroTokenSkips += 1
      return { trigger: null, skipReason: 'daily_cap' }
    }
    if (this.lastSpokenAt && ts - this.lastSpokenAt < this.cooldownSec * 1000) {
      this.stats.cooldownSkips += 1
      this.stats.zeroTokenSkips += 1
      return { trigger: null, skipReason: 'global_cooldown' }
    }
    // Give 20s breathing room after the user just talked/interacted
    if (this.lastUserActivityAt && ts - this.lastUserActivityAt < 20_000) {
      this.stats.cooldownSkips += 1
      this.stats.zeroTokenSkips += 1
      return { trigger: null, skipReason: 'recent_user_activity' }
    }

    let candidate = null

    // Trigger 1: Error / Debugging stuck
    if (ERROR_STUCK_PATTERN.test(title) && dwellMs >= this.dwellMsThreshold) {
      candidate = {
        type: 'error_stuck',
        priority: 'high',
        reason: `用户已在报错/调试画面停留 ${dwellSec} 秒`,
        window: win,
        dwellSec,
      }
    }
    // Trigger 2: Rapid comparison across >= 3 shopping/search/docs pages in 90s
    else {
      const compareDistinct = new Set(
        this.recentSwitches
          .filter(s => COMPARE_SHOP_PATTERN.test(s.title))
          .map(s => s.key),
      )
      if (compareDistinct.size >= 3) {
        candidate = {
          type: 'compare_research',
          priority: 'medium',
          reason: `用户 90 秒内连续切换查看了 ${compareDistinct.size} 个搜索/对比页面`,
          window: win,
          dwellSec,
          recentTitles: [...new Set(this.recentSwitches.map(s => s.title).filter(Boolean))].slice(-4),
        }
      }
    }

    // Trigger 3: Study / Tutorial / Coding video / Docs dwell
    if (!candidate && STUDY_VIDEO_PATTERN.test(`${proc} ${title}`) && dwellMs >= this.dwellMsThreshold) {
      candidate = {
        type: 'study_video',
        priority: 'medium',
        reason: `用户正在看学习/视频/技术文档页面（已停留 ${dwellSec} 秒）`,
        window: win,
        dwellSec,
      }
    }

    // Trigger 4: Long continuous coding/writing focus care (>= 45 min)
    if (!candidate && this.codingFocusSince && ts - this.codingFocusSince >= this.focusCareMinutes * 60_000) {
      candidate = {
        type: 'deep_coding_care',
        priority: 'care',
        reason: `用户已在 ${proc} 连续专注超过 ${Math.round((ts - this.codingFocusSince) / 60_000)} 分钟`,
        window: win,
        dwellSec,
      }
    }

    if (!candidate) {
      this.stats.zeroTokenSkips += 1
      return { trigger: null, skipReason: 'no_meaningful_scene' }
    }

    // Same-scene 15-min deduplication
    const sKey = sceneKeyFor(candidate.type, win)
    const lastSeen = this.seenScenes.get(sKey) || 0
    if (lastSeen && ts - lastSeen < this.sameSceneCooldownSec * 1000) {
      this.stats.cooldownSkips += 1
      this.stats.zeroTokenSkips += 1
      return { trigger: null, skipReason: 'same_scene_dedup' }
    }

    return { trigger: candidate, skipReason: null }
  }

  /**
   * Layer 3: Doubao-style true visual Companion Brain.
   * Captures a single stealth compressed JPEG frame ONLY after passing Layer 1 Privacy + Dwell + Cooldown,
   * then feeds it to deepseek-v4.1-flash-1214 (visionFast) so remarks reference actual on-screen content!
   */
  async evaluateTick({
    activeWindow = null,
    screenshotBase64 = null,
    captureScreen = null,
    manual = false,
    signal,
  } = {}) {
    this.stats.totalTicks += 1
    if (this.evaluating) {
      return { spoken: false, reason: 'already_evaluating', remark: null }
    }

    const win = activeWindow || await this.probeWindow().catch(() => null)
    const { trigger, skipReason } = this.detectScene(win, { manual })
    if (!trigger) {
      return { spoken: false, reason: skipReason || 'skipped', remark: null }
    }

    if (!this.modelPool?.isConfigured?.('router') && !this.modelPool?.isConfigured?.('visionFast')) {
      return { spoken: false, reason: 'model_unconfigured', remark: null }
    }

    this.evaluating = true
    try {
      let frameBase64 = screenshotBase64 || null
      let frameWin = trigger.window
      const canVision = this.visualPeek && this.modelPool.isConfigured('visionFast')
      const captureFn = captureScreen || this.captureScreen
      if (!frameBase64 && canVision && trigger.type !== 'deep_coding_care' && typeof captureFn === 'function') {
        const captured = await captureFn().catch(() => null)
        if (captured?.blocked) {
          this.stats.privacySkips += 1
          this.stats.zeroTokenSkips += 1
          return { spoken: false, reason: captured.reason || 'privacy_shield', remark: null }
        }
        if (captured?.data) {
          frameBase64 = captured.data
          if (captured.windowInfo?.title || captured.windowInfo?.processName) {
            frameWin = { ...frameWin, ...captured.windowInfo }
          }
        }
      }

      this.stats.llmChecks += 1
      const recentContext = this.contextMemory?.formatContextBlock?.() || ''
      const useVision = Boolean(frameBase64 && canVision)
      const role = useVision ? 'visionFast' : 'router'

      const systemPrompt = [
        '你是 Vesper（维斯珀），像手机豆包视频通话一样坐在用户旁边的私人电脑搭档。',
        useVision
          ? '你现在直接看到了用户的实时电脑屏幕画面！请仔细看清画面里的具体细节（比如报错信息、代码内容、视频主题、页面图表或文字），而不是泛泛念窗口标题。'
          : '现在触发了一个「主动陪伴观察瞬间」，你要判断是否值得自然地开口搭一句话。',
        '严格要求：',
        '1. 默认宁缺毋滥：如果画面里全是隐私内容（密码、聊天记录、余额支付）或实在没什么好聊的，返回 {"speak":false}。',
        '2. 如果值得开口（或用户主动邀请 manual_peek）：用 15~42 个中文字说一句自然、具体、有洞察的口语短句。',
        '3. 一定要点出你真正看到的细节，像真朋友坐在旁边一起看电脑（例如：“哎，你终端里报的是缺 pandas 模块，要我直接帮你装上吗？” 或 “你这页红黑树左旋图讲得挺直观，卡在颜色翻转那步随时叫我！”）。',
        '4. 绝对禁止客服腔和播音腔（严禁说“检测到您正在”、“请问还有什么可以帮您”、“您好我是”），绝不提千问或模型名。',
        '5. 只输出一个合法 JSON：{"speak":true|false,"tone":"warm|curious|helpful|care","text":"简短自然口语"}。',
      ].join('\n')

      const userSummary = JSON.stringify({
        triggerType: trigger.type,
        triggerReason: trigger.reason,
        activeWindow: {
          processName: frameWin?.processName || '',
          title: frameWin?.title || '',
        },
        dwellSec: trigger.dwellSec,
        recentTitles: trigger.recentTitles || undefined,
        recentMemory: recentContext || undefined,
        manual,
        hasVisualScreenshot: useVision,
      })

      const userContent = useVision
        ? [
            { type: 'text', text: userSummary },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${frameBase64}` } },
          ]
        : userSummary

      const { json, elapsedMs, model } = await this.modelPool.chatJson({
        role,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
        temperature: 0.6,
        maxTokens: 180,
        enableThinking: false,
        timeoutMs: 14_000,
        signal,
      })

      const speak = json?.speak === true || (manual && Boolean(String(json?.text || '').trim()))
      const text = String(json?.text || '').trim().replace(/^["「『]|["」』]$/gu, '')

      if (!speak || !text || text.length > 70 || ROBOTIC_BOILERPLATE_PATTERN.test(text)) {
        this.stats.llmSilentDecides += 1
        return { spoken: false, reason: 'model_chose_silence', remark: null }
      }

      const ts = this.now()
      this.#rollDailyBucket(ts)
      this.lastSpokenAt = ts
      this.dailySpoken += 1
      this.seenScenes.set(sceneKeyFor(trigger.type, frameWin), ts)
      if (trigger.type === 'deep_coding_care') {
        this.codingFocusSince = ts
      }

      const remark = {
        at: ts,
        type: trigger.type,
        tone: ['warm', 'curious', 'helpful', 'care'].includes(json?.tone) ? json.tone : 'warm',
        text,
        visual: useVision,
        windowTitle: frameWin?.title || '',
        processName: frameWin?.processName || '',
        model,
        elapsedMs,
      }
      this.lastRemark = remark
      this.stats.remarksSpoken += 1

      this.contextMemory?.recordAction?.({
        kind: 'companion_remark',
        label: trigger.type,
        summary: `Vesper ${useVision ? '看屏' : ''}主动搭话：${text}`,
      })
      this.logger?.info?.('vesper.companion_spoken', {
        type: trigger.type,
        tone: remark.tone,
        visual: useVision,
        elapsedMs,
        model,
        chars: text.length,
      })

      return { spoken: true, reason: 'spoken', remark }
    } catch (error) {
      this.logger?.warn?.('vesper.companion_eval_failed', { error: error.message })
      return { spoken: false, reason: 'eval_error', error: error.message, remark: null }
    } finally {
      this.evaluating = false
    }
  }
}
