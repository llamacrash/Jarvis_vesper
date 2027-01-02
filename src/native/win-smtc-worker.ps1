# Vesper Island — Resident Zero-Dependency Windows WinRT SMTC Media Bridge
# Stays alive in memory (~0.1% CPU), polls active Windows media sessions (QQ Music,
# NetEase Cloud Music, Spotify, Edge/Chrome Bilibili/YouTube, etc.) and emits compact
# JSON diff lines over stdout while accepting play_pause / next / prev over stdin.

[Console]::InputEncoding  = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRT($WinRtTask, $ResultType) {
  if ($null -eq $WinRtTask) { return $null }
  $netTask = $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
  if (-not $netTask.Wait(2200)) { return $null }
  return $netTask.Result
}

[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.DataReader,Windows.Storage.Streams,ContentType=WindowsRuntime]

function Read-ThumbDataUrl($thumbRef) {
  if ($null -eq $thumbRef) { return $null }
  try {
    $stream = Await-WinRT ($thumbRef.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    if ($null -eq $stream) { return $null }
    $size = [uint32]$stream.Size
    if ($size -eq 0 -or $size -gt 650000) { $stream.Dispose(); return $null }
    $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
    $loadOp = $reader.LoadAsync($size)
    $loadTask = $asTaskGeneric.MakeGenericMethod([uint32]).Invoke($null, @($loadOp))
    $loadTask.Wait(1800) | Out-Null
    $bytes = New-Object byte[] $size
    $reader.ReadBytes($bytes)
    $mime = $stream.ContentType
    if (-not $mime) { $mime = 'image/png' }
    $reader.Dispose()
    $stream.Dispose()
    return "data:$mime;base64," + [Convert]::ToBase64String($bytes)
  } catch {
    return $null
  }
}

$mgr = Await-WinRT ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
if ($null -eq $mgr) {
  [Console]::Out.WriteLine('{"ready":false,"error":"smtc_unavailable"}')
  [Console]::Out.Flush()
  exit 1
}

[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()

$stdinTask = [Console]::In.ReadLineAsync()
$lastTrackKey = ''
$cachedThumb = $null
$lastEmitted = ''

function Normalize-SourceName($appId) {
  $s = [string]$appId
  if (-not $s) { return '媒体' }
  $lower = $s.ToLowerInvariant()
  if ($lower -match 'qqmusic') { return 'QQ 音乐' }
  if ($lower -match 'cloudmusic|netease') { return '网易云音乐' }
  if ($lower -match 'spotify') { return 'Spotify' }
  if ($lower -match 'chrome') { return 'Chrome' }
  if ($lower -match 'msedge|edge') { return 'Edge' }
  if ($lower -match 'applemusic') { return 'Apple Music' }
  if ($lower -match 'potplayer|vlc|mpv') { return '视频播放器' }
  if ($lower -match 'foobar|musicbee|aimp') { return '本地音乐' }
  $parts = $s -split '[!\\.]'
  $cand = ($parts | Where-Object { $_ -and $_ -notmatch '^(exe|com|app|win32)$' } | Select-Object -Last 1)
  if ($cand) { return $cand.Substring(0, [Math]::Min(18, $cand.Length)) }
  return '媒体'
}

while ($true) {
  # Handle non-blocking stdin commands immediately
  while ($stdinTask.IsCompleted) {
    $cmdLine = $stdinTask.Result
    if ($null -eq $cmdLine) { exit 0 }
    $stdinTask = [Console]::In.ReadLineAsync()
    $cmdLine = $cmdLine.Trim()
    if ($cmdLine) {
      try {
        $cmd = $cmdLine | ConvertFrom-Json
        $sess = $mgr.GetCurrentSession()
        if ($sess) {
          switch ($cmd.cmd) {
            'play_pause' { [void](Await-WinRT ($sess.TryTogglePlayPauseAsync()) ([bool])) }
            'next'       { [void](Await-WinRT ($sess.TrySkipNextAsync()) ([bool])) }
            'prev'       { [void](Await-WinRT ($sess.TrySkipPreviousAsync()) ([bool])) }
          }
          $lastEmitted = ''
        }
      } catch {}
    }
  }

  try {
    $sess = $mgr.GetCurrentSession()
    if ($null -eq $sess) {
      $payload = @{ active = $false }
      $json = $payload | ConvertTo-Json -Compress
      if ($json -ne $lastEmitted) {
        $lastEmitted = $json
        $lastTrackKey = ''
        $cachedThumb = $null
        [Console]::Out.WriteLine($json)
        [Console]::Out.Flush()
      }
    } else {
      $pi = $sess.GetPlaybackInfo()
      $statusNum = [int]$pi.PlaybackStatus
      # 4 = Playing, 5 = Paused
      $playing = ($statusNum -eq 4)
      $props = Await-WinRT ($sess.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $title = if ($props -and $props.Title) { [string]$props.Title } else { '' }
      $artist = if ($props -and $props.Artist) { [string]$props.Artist } else { '' }
      $album = if ($props -and $props.AlbumTitle) { [string]$props.AlbumTitle } else { '' }
      $source = Normalize-SourceName $sess.SourceAppUserModelId

      $trackKey = "$source|$title|$artist"
      if ($trackKey -ne $lastTrackKey) {
        $lastTrackKey = $trackKey
        $cachedThumb = if ($props) { Read-ThumbDataUrl $props.Thumbnail } else { $null }
      }

      $tl = $sess.GetTimelineProperties()
      $posSec = if ($tl) { [Math]::Max(0, [Math]::Round($tl.Position.TotalSeconds)) } else { 0 }
      $durSec = if ($tl) { [Math]::Max(0, [Math]::Round($tl.EndTime.TotalSeconds)) } else { 0 }

      $payload = @{
        active   = [bool]($title.Length -gt 0 -or $playing)
        playing  = $playing
        title    = $title.Substring(0, [Math]::Min(80, $title.Length))
        artist   = $artist.Substring(0, [Math]::Min(60, $artist.Length))
        album    = $album.Substring(0, [Math]::Min(60, $album.Length))
        source   = $source
        position = $posSec
        duration = $durSec
        thumb    = $cachedThumb
      }
      $json = $payload | ConvertTo-Json -Compress
      if ($json -ne $lastEmitted) {
        $lastEmitted = $json
        [Console]::Out.WriteLine($json)
        [Console]::Out.Flush()
      }
    }
  } catch {}

  Start-Sleep -Milliseconds 850
}
