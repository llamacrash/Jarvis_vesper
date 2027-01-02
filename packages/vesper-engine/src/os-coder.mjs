/**
 * Vesper Native Coding & Windows OS Execution Engine
 * Inspired by Simular Agent S3 (Native Coding Agent) + Microsoft UFO² (GUI-API Hybrid Layer).
 *
 * Executes file organization, document/CSV/Excel/Markdown generation, local file search,
 * system diagnostics, clipboard, window management, and media controls in 0.2s~2s
 * deterministically — instead of slow, brittle screenshot pixel clicking.
 * Every script & command passes through ActionGuard (L0-L3) before execution.
 */

import { execFile } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir, cpus, totalmem, freemem } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { ActionGuard } from '../../../server/src/safety/action-guard.mjs'

const execFileAsync = promisify(execFile)

function resolvePythonBin() {
  return process.env.VESPER_PYTHON_BIN || process.env.PYTHON || 'python'
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${n} B`
}

export class VesperOsCoder {
  constructor({
    modelPool,
    actionGuard = new ActionGuard(),
    desktopDir = null,
    workspaceDir = process.cwd(),
    pythonBin = resolvePythonBin(),
    logger = null,
  } = {}) {
    this.modelPool = modelPool
    this.actionGuard = actionGuard
    this.desktopDir = desktopDir || resolve(homedir(), 'Desktop')
    this.workspaceDir = workspaceDir
    this.pythonBin = pythonBin
    this.logger = logger
  }

  /**
   * Built-in zero-LLM Windows OS primitives (<50ms, 0 tokens).
   */
  async runInstantOsTool({ tool, args = {}, desktopHost = null } = {}) {
    const t0 = performance.now()
    switch (tool) {
      case 'system_info': {
        const total = totalmem()
        const free = freemem()
        const usedPct = Math.round(((total - free) / total) * 100)
        const cpuCount = cpus().length
        let topProcs = []
        let battery = null
        if (process.platform === 'win32') {
          try {
            const { stdout } = await execFileAsync('powershell.exe', [
              '-NoProfile', '-Command',
              '$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1 EstimatedChargeRemaining, BatteryStatus; $p = Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 5 ProcessName, @{N="MB";E={[math]::Round($_.WorkingSet64/1MB)}}; @{battery=$b; procs=@($p)} | ConvertTo-Json -Compress -Depth 3',
            ], { timeout: 4500, windowsHide: true })
            const parsed = JSON.parse(stdout.trim() || '{}')
            if (Array.isArray(parsed.procs)) topProcs = parsed.procs
            if (parsed.battery && parsed.battery.EstimatedChargeRemaining != null) {
              const pct = Number(parsed.battery.EstimatedChargeRemaining)
              const statusCode = Number(parsed.battery.BatteryStatus)
              const charging = [2, 6, 7, 8, 9].includes(statusCode)
              const statusLabel = statusCode === 3 ? '已充满' : charging ? '正在充电' : '使用电池中'
              battery = { percent: pct, charging, statusLabel }
            }
          } catch {}
        }
        const batteryText = battery
          ? `当前电量 ${battery.percent}%（${battery.statusLabel}）。`
          : ''
        const topText = topProcs.length
          ? `最占内存的是 ${topProcs.slice(0, 3).map(p => `${p.ProcessName}(${p.MB}MB)`).join('、')}。`
          : ''
        return {
          ok: true,
          tool,
          elapsedMs: Math.round(performance.now() - t0),
          data: { cpuCount, totalMem: formatBytes(total), freeMem: formatBytes(free), usedPct, topProcs, battery },
          spokenSummary: `${batteryText}当前内存已用 ${usedPct}%（剩余 ${formatBytes(free)} / 共 ${formatBytes(total)}）。${topText}`,
        }
      }

      case 'clipboard_read': {
        let text = ''
        if (desktopHost?.call) {
          const res = await desktopHost.call({ op: 'clipboard_read' }).catch(() => null)
          text = String(res?.text || '')
        } else if (process.platform === 'win32') {
          const { stdout } = await execFileAsync('powershell.exe', [
            '-NoProfile', '-Command', 'Get-Clipboard -Raw',
          ], { timeout: 3000, windowsHide: true }).catch(() => ({ stdout: '' }))
          text = String(stdout || '')
        }
        const trimmed = text.trim()
        return {
          ok: true,
          tool,
          elapsedMs: Math.round(performance.now() - t0),
          data: { text: trimmed, length: trimmed.length },
          spokenSummary: trimmed
            ? `剪贴板里共有 ${trimmed.length} 个字，开头是：${trimmed.slice(0, 60)}${trimmed.length > 60 ? '…' : ''}`
            : '当前剪贴板里没有文字内容。',
        }
      }

      case 'clipboard_write': {
        const text = String(args.text || '')
        if (!text) return { ok: false, spokenSummary: '没有提供要写入剪贴板的文字。' }
        if (desktopHost?.call) {
          await desktopHost.call({ op: 'clipboard_write', text })
        } else if (process.platform === 'win32') {
          await execFileAsync('powershell.exe', [
            '-NoProfile', '-Command', 'Set-Clipboard -Value $args[0]', '--', text,
          ], { timeout: 3000, windowsHide: true })
        }
        return {
          ok: true,
          tool,
          elapsedMs: Math.round(performance.now() - t0),
          spokenSummary: '已经把内容复制到你的剪贴板了。',
        }
      }

      case 'list_windows': {
        let windows = []
        if (desktopHost?.call) {
          const res = await desktopHost.call({ op: 'list_windows' }).catch(() => null)
          windows = res?.windows || []
        }
        const topNames = windows.slice(0, 6).map(w => w.title || w.processName).filter(Boolean)
        return {
          ok: true,
          tool,
          elapsedMs: Math.round(performance.now() - t0),
          data: { windows },
          spokenSummary: topNames.length
            ? `当前打开了 ${windows.length} 个窗口，包括：${topNames.slice(0, 4).join('、')}。`
            : '当前没有检测到其他可见桌面窗口。',
        }
      }

      case 'focus_window': {
        const query = String(args.query || args.title || args.app || '').trim()
        if (!query) return { ok: false, spokenSummary: '请告诉我你想切换到哪个窗口。' }
        if (desktopHost?.call) {
          const res = await desktopHost.call({ op: 'focus_window', query }).catch(e => ({ ok: false, error: e.message }))
          if (res?.ok) {
            return {
              ok: true,
              tool,
              elapsedMs: Math.round(performance.now() - t0),
              data: res,
              spokenSummary: `已为你切到「${res.title || query}」。`,
            }
          }
          return { ok: false, spokenSummary: `当前没找到包含「${query}」的打开窗口。` }
        }
        return { ok: false, spokenSummary: '当前桌面桥接未就绪，无法切换窗口。' }
      }

      case 'volume_control': {
        const action = String(args.action || 'mute').toLowerCase()
        const steps = Math.max(1, Math.min(15, Number(args.steps || 4)))
        if (desktopHost?.call) {
          await desktopHost.call({ op: 'volume_control', action, steps })
          const label = action === 'mute' ? '已切换静音状态' : action === 'up' ? '已调高音量' : '已调低音量'
          return { ok: true, tool, elapsedMs: Math.round(performance.now() - t0), spokenSummary: `${label}。` }
        }
        return { ok: false, spokenSummary: '当前无法调节系统音量。' }
      }

      case 'search_files': {
        const query = String(args.query || '').trim().toLowerCase()
        const extFilter = String(args.extension || '').trim().toLowerCase().replace(/^\./, '')
        const roots = [
          this.desktopDir,
          resolve(homedir(), 'Documents'),
          resolve(homedir(), 'Downloads'),
        ].filter(dir => dir && existsSync(dir))

        const matches = []
        const scanDir = (dir, depth = 0) => {
          if (depth > 3 || matches.length >= 25) return
          let entries
          try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
          for (const entry of entries) {
            if (matches.length >= 25) break
            if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
            const full = join(dir, entry.name)
            if (entry.isDirectory()) {
              scanDir(full, depth + 1)
            } else {
              const lower = entry.name.toLowerCase()
              const ext = extname(lower).replace(/^\./, '')
              const okQuery = !query || lower.includes(query)
              const okExt = !extFilter || ext === extFilter
              if (okQuery && okExt) {
                let size = 0
                let mtimeMs = 0
                try {
                  const st = statSync(full)
                  size = st.size
                  mtimeMs = st.mtimeMs
                } catch {}
                matches.push({ name: entry.name, path: full, size, sizeText: formatBytes(size), mtimeMs })
              }
            }
          }
        }
        for (const root of roots) scanDir(root, 0)
        matches.sort((a, b) => b.mtimeMs - a.mtimeMs)
        const top = matches.slice(0, 5)
        return {
          ok: true,
          tool,
          elapsedMs: Math.round(performance.now() - t0),
          data: { count: matches.length, files: top },
          openablePath: top[0]?.path || null,
          spokenSummary: top.length
            ? `找到了 ${matches.length} 个匹配文件，最新的包括：${top.slice(0, 3).map(f => f.name).join('、')}。`
            : `在桌面、文档和下载目录里没找到匹配「${args.query || args.extension}」的文件。`,
          proactiveHint: top[0]?.path ? '要不要我直接帮你打开第一个文件？' : '',
        }
      }

      case 'open_path': {
        const target = String(args.path || '').trim()
        if (!target || !existsSync(target)) {
          return { ok: false, spokenSummary: '目标文件或文件夹不存在。' }
        }
        if (process.platform === 'win32') {
          await execFileAsync('cmd.exe', ['/c', 'start', '', target], { timeout: 4000, windowsHide: true })
        }
        return {
          ok: true,
          tool,
          elapsedMs: Math.round(performance.now() - t0),
          spokenSummary: `已为你打开 ${basename(target)}。`,
        }
      }

      default:
        return { ok: false, spokenSummary: `不支持的系统工具：${tool}` }
    }
  }

  async #execPython(code, { timeoutMs = 15_000, signal } = {}) {
    const started = performance.now()
    try {
      const { stdout, stderr } = await execFileAsync(this.pythonBin, ['-X', 'utf8', '-c', code], {
        cwd: this.workspaceDir,
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
        signal,
        env: {
          ...process.env,
          PYTHONIOENCODING: 'utf-8',
          VESPER_DESKTOP_DIR: this.desktopDir,
          VESPER_WORKSPACE_DIR: this.workspaceDir,
        },
      })
      return {
        ok: true,
        stdout: String(stdout || '').trim(),
        stderr: String(stderr || '').trim(),
        elapsedMs: Math.round(performance.now() - started),
      }
    } catch (error) {
      return {
        ok: false,
        stdout: String(error.stdout || '').trim(),
        stderr: String(error.stderr || error.message || '').trim(),
        elapsedMs: Math.round(performance.now() - started),
      }
    }
  }

  /**
   * Agent S3-style Native Coding Executor:
   * Generates a compact, safe Python 3 script via qwen3-coder-flash, enforces ActionGuard L0-L3,
   * runs it locally with 1 automatic self-repair retry on runtime error, and returns a crisp result.
   */
  async runCodingTask({
    goal,
    contextText = '',
    preGenerated = null,
    approvedSignature = null,
    signal,
  } = {}) {
    const t0 = performance.now()
    const cleanGoal = String(goal || '').trim()
    if (!cleanGoal) return { ok: false, spokenSummary: '请告诉我需要执行的具体任务。' }

    if (approvedSignature) {
      this.actionGuard.approveSignature(approvedSignature)
    }

    let plan = preGenerated
    if (!plan) {
      if (!this.modelPool?.isConfigured?.('coder')) {
        return { ok: false, spokenSummary: '代码执行引擎缺少模型密钥配置，请先检查百炼 API Key。' }
      }
      const { json } = await this.modelPool.chatJson({
        role: 'coder',
        signal,
        maxTokens: 1200,
        timeoutMs: 14_000,
        messages: [
          {
            role: 'system',
            content: [
              '你是 Vesper 的 Windows 原生代码执行专家（Agent S3 架构）。',
              '把用户的电脑任务写成一段短小、健壮、无外部重依赖的 Python 3 脚本直接完成。',
              '环境变量：VESPER_DESKTOP_DIR（用户桌面路径）、VESPER_WORKSPACE_DIR（当前工作区路径）。',
              '强制规范：',
              '1. 优先使用 Python 标准库（os, pathlib, shutil, csv, json, zipfile, datetime, re, urllib 等）；若需写表格优先生成带 UTF-8 BOM 的 .csv（Excel 直接双击打开不乱码）或尝试 openpyxl；若需读剪贴板可用 tkinter 或 subprocess 调用 powershell Get-Clipboard。',
              '2. 绝对不要擅自永久删除用户文件，整理文件请使用移动/新建子文件夹；只有用户明确要求删除时才写删除代码。',
              '3. 脚本最后必须用 import json; print(json.dumps({"summary": "一句简短中文口语结果", "createdPath": str(out_path), "details": "可选要点"}, ensure_ascii=False)) 输出唯一一行合法 JSON（严禁用 f-string 手拼 JSON）。',
              '4. 严格返回 JSON：{"summary": "准备执行的操作简述(20字内)", "code": "完整可执行的Python代码"}。不要输出任何解释或 Markdown。',
            ].join('\n'),
          },
          {
            role: 'user',
            content: `${contextText ? `最近上下文：\n${contextText}\n\n` : ''}桌面路径：${this.desktopDir}\n用户任务：${cleanGoal}`,
          },
        ],
      })
      plan = {
        summary: String(json?.summary || cleanGoal.slice(0, 28)).trim(),
        code: String(json?.code || '').trim(),
      }
    }

    if (!plan.code) {
      return { ok: false, spokenSummary: '没能为这个任务生成可执行的本地脚本。' }
    }

    // Deterministic ActionGuard L0-L3 check BEFORE executing a single line of code!
    const guardAction = { op: 'python', label: plan.summary, command: plan.code }
    const signature = `python:${plan.summary}`
    const verdict = await this.actionGuard.check(guardAction, { processName: 'python.exe' })
    if (verdict.blocked) {
      return {
        ok: false,
        blocked: true,
        spokenSummary: verdict.reason,
      }
    }
    if (verdict.requiresApproval) {
      return {
        ok: false,
        needsApproval: true,
        approvalSignature: signature,
        plan,
        spokenSummary: `${verdict.reason} 如果确认执行，请直接说“确认”。`,
      }
    }

    let execRes = await this.#execPython(plan.code, { signal })

    // Single fast self-repair cycle if runtime error occurred (and not aborted)
    if (!execRes.ok && !signal?.aborted && this.modelPool?.isConfigured?.('coder') && !preGenerated) {
      try {
        const { json: fixed } = await this.modelPool.chatJson({
          role: 'coder',
          signal,
          maxTokens: 1200,
          timeoutMs: 12_000,
          messages: [
            {
              role: 'system',
              content: '你是 Python 脚本修复专家。修复下面 Windows Python 3 脚本的报错，严格返回 JSON：{"summary": "简述", "code": "修复后的完整Python代码"}。最后一行必须 print JSON {"summary": "...", "createdPath": "..."}。',
            },
            {
              role: 'user',
              content: `任务：${cleanGoal}\n原代码：\n${plan.code}\n报错信息：\n${execRes.stderr.slice(0, 600)}`,
            },
          ],
        })
        const fixedCode = String(fixed?.code || '').trim()
        if (fixedCode) {
          const retryVerdict = await this.actionGuard.check({ op: 'python', label: plan.summary, command: fixedCode }, { processName: 'python.exe' })
          if (retryVerdict.allowed) {
            plan.code = fixedCode
            execRes = await this.#execPython(fixedCode, { signal })
          }
        }
      } catch {}
    }

    const totalMs = Math.round(performance.now() - t0)
    if (!execRes.ok) {
      this.logger?.warn('vesper.os_coder_failed', { goal: cleanGoal, stderr: execRes.stderr.slice(0, 300) })
      return {
        ok: false,
        totalMs,
        stderr: execRes.stderr,
        spokenSummary: `本地脚本执行遇到错误：${execRes.stderr.split('\n').pop()?.slice(0, 80) || '未知错误'}`,
      }
    }

    // Parse last JSON line from stdout (tolerant of unescaped Windows backslashes in paths)
    let parsed = null
    const lines = execRes.stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]
      try {
        const obj = JSON.parse(line)
        if (obj && typeof obj === 'object') { parsed = obj; break }
      } catch {
        // Retry by escaping stray single Windows backslashes like D:\Temp\a.csv
        try {
          const repaired = line.replace(/\\(?![\\/"bfnrtu])/g, '\\\\')
          const obj = JSON.parse(repaired)
          if (obj && typeof obj === 'object') { parsed = obj; break }
        } catch {}
      }
    }

    const spokenSummary = String(parsed?.summary || lines.at(-1) || `已完成：${plan.summary}`).slice(0, 220)
    const createdPath = parsed?.createdPath && existsSync(String(parsed.createdPath))
      ? String(parsed.createdPath)
      : null

    return {
      ok: true,
      totalMs,
      summary: plan.summary,
      spokenSummary,
      createdPath,
      details: parsed?.details || execRes.stdout.slice(0, 1200),
      proactiveHint: createdPath ? `要不要我现在帮你打开 ${basename(createdPath)}？` : '',
    }
  }
}
