/**
 * Vesper Deterministic Safety Action Guard (L0 ~ L3)
 * Independently enforces risk tiers before ANY desktop, browser, file, or shell
 * action executes — never relies solely on LLM prompt compliance.
 */

export const RISK_LEVEL = Object.freeze({
  L0_READ_ONLY: 'L0',
  L1_REVERSIBLE: 'L1',
  L2_CONFIRM_REQUIRED: 'L2',
  L3_FORBIDDEN_AUTO: 'L3',
})

const L3_URL_OR_WINDOW_PATTERN = /(alipay|wxpay|paypal|stripe\.com\/pay|checkout|payment|billing|收银台|付款|支付|转账|网银|网上银行|1password|keepass|bitwarden|lastpass|密码管理|验证码|login.*password|regedit|gpedit)/iu
const L3_SHELL_PATTERN = /(\brm\s+-[a-z]*rf\s+[/\\]|format\s+[a-z]:|\bdel\s+\/[sfq]+\s+[a-z]:\\windows|bcdedit|diskpart|cipher\s+\/w|reg\s+delete\s+hklm|shutil\.rmtree\s*\(\s*['"][a-z]:[/\\]{1,2}['"]|windows\\system32\\config\\sam|chrome\\user data\\default\\login data)/iu
const L2_SHELL_PATTERN = /(\brm\b|\bdel\b|\berase\b|\bremove-item\b|\brmdir\b|\breg\s+add\b|\breg\s+delete\b|\bnetsh\b|\bshutdown\b|\brestart-computer\b|\bstop-computer\b|\btaskkill\b|\bstop-process\b|\bset-executionpolicy\b|\bos\.remove\b|\bos\.unlink\b|\bshutil\.rmtree\b|\.unlink\s*\(|\bsmtplib\b)/iu
const L2_DESTRUCTIVE_HOTKEYS = new Set([
  'shift+delete', 'alt+f4', 'ctrl+shift+delete', 'win+r',
])
const L2_TEXT_OR_TARGET_PATTERN = /(确认删除|永久删除|清空回收站|提交订单|立即支付|确认转账|发送邮件|群发|确认发送|send\s+email|delete\s+permanently|submit\s+order)/iu
const L0_OPS = new Set([
  'observe', 'wait', 'annotate_screen', 'explain_screen', 'draw_screen',
  'clear_annotations', 'hud', 'uia_tree', 'active_window', 'list_windows',
  'clipboard_read', 'system_info', 'search_files',
  'browser_search', 'browser_read', 'browser_extract', 'browser_observe',
  'file_list', 'file_read',
])

const ORAL_STOP_PATTERNS = [
  /^(?:vesper|小维|维斯珀)?[,，\s]*(?:停|停下|停一下|停止|别动|不要动|快停|立刻停|暂停|暂停操作|停止操作|取消操作|别点了|别弄了|住手)[!！。.\s]*$/iu,
  /^(?:vesper[, ]*)?(?:stop|halt|abort|freeze|cancel|stop\s+now|hands\s+off)[!.\s]*$/iu,
]

export function isEmergencyStopCommand(text) {
  const cleaned = String(text || '').trim()
  if (!cleaned || cleaned.length > 32) return false
  return ORAL_STOP_PATTERNS.some(pattern => pattern.test(cleaned))
}

function normalizeHotkey(keys) {
  const list = Array.isArray(keys) ? keys : String(keys || '').split('+')
  return list.map(k => String(k).trim().toLowerCase()).filter(Boolean).join('+')
}

/**
 * Evaluate an action + context and return a deterministic security verdict.
 * @returns {{ level: 'L0'|'L1'|'L2'|'L3', allowed: boolean, requiresApproval: boolean, blocked: boolean, reason: string }}
 */
export function evaluateActionRisk(action = {}, context = {}) {
  const op = String(action?.op || '').trim().toLowerCase()
  const windowTitle = String(context.windowTitle || '').trim()
  const processName = String(context.processName || '').trim()
  const url = String(context.url || '').trim()
  const targetLabel = String(action.label || action.name || action.targetName || context.targetName || '').trim()
  const combinedSurface = `${windowTitle} ${processName} ${url}`

  // L3: Sensitive payment / credential / security surfaces always require human takeover
  if (context.isSensitive === true || L3_URL_OR_WINDOW_PATTERN.test(combinedSurface)) {
    if (!L0_OPS.has(op) || op === 'browser_read' || op === 'uia_tree') {
      return {
        level: RISK_LEVEL.L3_FORBIDDEN_AUTO,
        allowed: false,
        requiresApproval: false,
        blocked: true,
        reason: `当前涉及受保护的支付/密码/系统敏感界面（${windowTitle || processName || url}），禁止自动操作，已交还你亲自处理。`,
      }
    }
  }

  // L0: Read-only & visual annotation
  if (L0_OPS.has(op)) {
    return {
      level: RISK_LEVEL.L0_READ_ONLY,
      allowed: true,
      requiresApproval: false,
      blocked: false,
      reason: '只读观察或透明层标注操作',
    }
  }

  // Batch actions: escalate to highest risk among sub-actions
  if (op === 'batch' && Array.isArray(action.actions)) {
    const order = { L0: 0, L1: 1, L2: 2, L3: 3 }
    let worst = { level: RISK_LEVEL.L1_REVERSIBLE, allowed: true, requiresApproval: false, blocked: false, reason: '批处理可逆操作' }
    for (const sub of action.actions) {
      const verdict = evaluateActionRisk(sub, context)
      if (order[verdict.level] > order[worst.level]) worst = verdict
    }
    return worst
  }

  // Shell / Python / native code execution checks
  if (op === 'shell' || op === 'command' || op === 'powershell' || op === 'python' || op === 'code') {
    const cmd = String(action.command || action.code || action.text || '')
    if (L3_SHELL_PATTERN.test(cmd)) {
      return {
        level: RISK_LEVEL.L3_FORBIDDEN_AUTO,
        allowed: false,
        requiresApproval: false,
        blocked: true,
        reason: `代码或命令包含高危不可逆系统破坏/隐私敏感模式，已硬拦截：${cmd.slice(0, 80)}`,
      }
    }
    if (L2_SHELL_PATTERN.test(cmd)) {
      return {
        level: RISK_LEVEL.L2_CONFIRM_REQUIRED,
        allowed: false,
        requiresApproval: true,
        blocked: false,
        reason: `即将执行涉及删除文件、结束进程或修改系统的操作，需要你二次确认：${action.label || cmd.slice(0, 60)}`,
      }
    }
  }

  // File deletion / overwrite / send actions
  if (['file_delete', 'send_message', 'send_email', 'submit_payment', 'system_setting'].includes(op)) {
    const isL3 = op === 'submit_payment'
    return {
      level: isL3 ? RISK_LEVEL.L3_FORBIDDEN_AUTO : RISK_LEVEL.L2_CONFIRM_REQUIRED,
      allowed: false,
      requiresApproval: !isL3,
      blocked: isL3,
      reason: isL3
        ? '支付类操作禁止自动执行，请亲自确认完成。'
        : `高风险外部/破坏性操作（${op}），执行前需要你明确二次确认。`,
    }
  }

  // Hotkey & destructive key checks
  if (op === 'hotkey') {
    const chord = normalizeHotkey(action.keys)
    if (L2_DESTRUCTIVE_HOTKEYS.has(chord)) {
      return {
        level: RISK_LEVEL.L2_CONFIRM_REQUIRED,
        allowed: false,
        requiresApproval: true,
        blocked: false,
        reason: `即将触发高风险快捷键（${chord}），请二次确认。`,
      }
    }
  }
  if (op === 'press' && ['delete', 'del'].includes(String(action.key || '').toLowerCase())) {
    if (/explorer|资源管理器|file/i.test(processName + ' ' + windowTitle)) {
      return {
        level: RISK_LEVEL.L2_CONFIRM_REQUIRED,
        allowed: false,
        requiresApproval: true,
        blocked: false,
        reason: '即将在资源管理器中执行删除操作，请二次确认。',
      }
    }
  }

  // Text or target label indicating external send / irreversible commit
  if (L2_TEXT_OR_TARGET_PATTERN.test(targetLabel) || (op === 'text' && L2_TEXT_OR_TARGET_PATTERN.test(String(action.text || '')))) {
    return {
      level: RISK_LEVEL.L2_CONFIRM_REQUIRED,
      allowed: false,
      requiresApproval: true,
      blocked: false,
      reason: `目标操作涉及发送/提交/永久删除（${targetLabel || '敏感文本'}），请二次确认。`,
    }
  }

  return {
    level: RISK_LEVEL.L1_REVERSIBLE,
    allowed: true,
    requiresApproval: false,
    blocked: false,
    reason: '常规低风险可逆操作',
  }
}

export class ActionGuard {
  constructor({ audit = null, logger = null, onApprovalRequired = null } = {}) {
    this.audit = audit
    this.logger = logger
    this.onApprovalRequired = onApprovalRequired
    this.approvedOnce = new Set()
  }

  approveSignature(signature) {
    if (signature) this.approvedOnce.add(signature)
  }

  async check(action, context = {}) {
    const verdict = evaluateActionRisk(action, context)
    const signature = `${action?.op || ''}:${action?.label || action?.command || action?.keys || ''}`
    if (verdict.requiresApproval && this.approvedOnce.has(signature)) {
      this.approvedOnce.delete(signature)
      const approved = { ...verdict, allowed: true, requiresApproval: false, approvedByUser: true }
      this.audit?.record({ type: 'vesper.guard', action: action?.op, verdict: approved, context: { processName: context.processName, url: context.url } })
      return approved
    }
    if (verdict.requiresApproval && typeof this.onApprovalRequired === 'function') {
      const granted = await this.onApprovalRequired({ action, context, verdict }).catch(() => false)
      const resolved = { ...verdict, allowed: Boolean(granted), requiresApproval: !granted, approvedByUser: Boolean(granted) }
      this.audit?.record({ type: 'vesper.guard', action: action?.op, verdict: resolved })
      return resolved
    }
    this.audit?.record({
      type: 'vesper.guard',
      action: action?.op,
      level: verdict.level,
      allowed: verdict.allowed,
      blocked: verdict.blocked,
      requiresApproval: verdict.requiresApproval,
      reason: verdict.reason,
    })
    if (!verdict.allowed) {
      this.logger?.warn('vesper.guard.intercepted', {
        op: action?.op,
        level: verdict.level,
        reason: verdict.reason,
      })
    }
    return verdict
  }
}
