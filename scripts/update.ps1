# 每週由 Windows 工作排程執行：下載班表，有變動才上傳。用 setup.ps1 設定，不要直接在開發資料夾執行。
# 只在自己專用的資料夾（預設 %LOCALAPPDATA%\garbage-truck-update\repo）工作，不碰開發中的檔案。
param(
  [string]$Dir = "$env:LOCALAPPDATA\garbage-truck-update\repo",
  [string]$Node = 'node', [string]$Git = 'git',
  [int]$Tries = 3, [int]$WaitSeconds = 300, [switch]$Quiet
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$env:GIT_TERMINAL_PROMPT = '0'; $env:GCM_INTERACTIVE = 'never'
$log = Join-Path (Split-Path $Dir) '更新記錄.log'
function Write-Log($m) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $m" | Tee-Object -FilePath $log -Append }
function Invoke-Step($what, $exe, [string[]]$a) {
  $out = (& $exe @a 2>&1 | Out-String).Trim()
  if ($LASTEXITCODE) { throw "$what：$out" }
  $out
}
if (-not (Test-Path (Join-Path (Split-Path $Dir) '專用資料夾.txt'))) { throw "$Dir 不是自動更新專用的資料夾，請先執行 setup.ps1" }
Write-Log '開始'
for ($i = 1; $i -le $Tries; $i++) {
  try {
    $g = '-C', $Dir
    [void](Invoke-Step '讀取 GitHub 失敗' $Git ($g + 'fetch', '-q', 'origin', 'main'))
    [void](Invoke-Step '同步失敗' $Git ($g + 'reset', '-q', '--hard', 'origin/main'))
    $built = Invoke-Step '整理班表失敗' $Node @((Join-Path $Dir 'scripts/build-data.js'))
    Write-Log $built
    if (Invoke-Step '比對失敗' $Git ($g + 'status', '--porcelain', '--', 'data')) {
      [void](Invoke-Step '存檔失敗' $Git ($g + 'commit', '-q', '-m', "自動更新班表 $(Get-Date -Format 'yyyy-MM-dd')", '--', 'data'))
      [void](Invoke-Step '上傳失敗' $Git ($g + 'push', '-q', 'origin', 'HEAD:main'))
      Write-Log '已上傳新班表'
    }
    Write-Log '完成'
    if (-not $Quiet -and $built -match '這幾區不更新') {
      [void](New-Object -ComObject WScript.Shell).Popup("有幾區的班表變動太大，先不更新，網頁繼續用上次的。`n`n$built`n`n記錄：$log", 600, '垃圾車班表', 48)
    }
    exit 0
  } catch {
    $err = "$_"
    Write-Log "第 $i 次失敗：$err"
    if ($i -lt $Tries) { Start-Sleep -Seconds $WaitSeconds }
  }
}
if (-not $Quiet) {
  [void](New-Object -ComObject WScript.Shell).Popup("這週的垃圾車班表沒有更新成功，網頁會繼續用上次的班表。`n`n$err`n`n記錄：$log", 600, '垃圾車班表', 48)
}
exit 1
