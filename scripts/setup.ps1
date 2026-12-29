# 設定「每週自動更新班表」。換電腦後在新電腦執行一次；重複執行也沒關係。
#   設定：pwsh -File scripts\setup.ps1
#   取消：pwsh -File scripts\setup.ps1 -Remove
param([string]$Day = 'Monday', [string]$At = '12:30', [switch]$Remove)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$name = 'GarbageTruck-WeeklyUpdate'
$repo = 'https://github.com/h73467-cpu/garbage-truck.git'
$base = "$env:LOCALAPPDATA\garbage-truck-update"; $dir = "$base\repo"
if ($Remove) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false
  "已取消每週自動更新（$base 可以自行刪除）"; exit 0
}
foreach ($c in 'node', 'git', 'gh', 'pwsh') { if (-not (Get-Command $c -ErrorAction Ignore)) { throw "這台電腦還沒安裝 $c" } }
$node = (Get-Command node).Source; $git = (Get-Command git).Source; $pwsh = (Get-Command pwsh).Source
$me = gh api user | ConvertFrom-Json
if ($LASTEXITCODE -or -not $me.login) { throw '還沒登入 GitHub，請先執行 gh auth login' }
[void](New-Item -ItemType Directory -Force $base)
'這個資料夾給「每週自動更新垃圾車班表」專用，裡面的檔案每次都會重設，請不要放自己的東西。' | Set-Content "$base\專用資料夾.txt"
if (-not (Test-Path "$dir\.git")) { & $git clone -q $repo $dir; if ($LASTEXITCODE) { throw '下載專案失敗' } }
& $git -C $dir config user.name $me.login
& $git -C $dir config user.email "$($me.id)+$($me.login)@users.noreply.github.com"
$env:GIT_TERMINAL_PROMPT = '0'; $env:GCM_INTERACTIVE = 'never'
& $git -C $dir push -q --dry-run origin HEAD:main
if ($LASTEXITCODE) { throw '沒有上傳權限，請先執行 gh auth login，再執行 gh auth setup-git' }

$run = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$dir\scripts\update.ps1`" -Node `"$node`" -Git `"$git`""
$action = New-ScheduledTaskAction -Execute $pwsh -Argument $run -WorkingDirectory $base
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $Day -At $At
$set = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 40)
$who = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
[void](Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $set -Principal $who -Description '下載臺中市清運班表，有變動才上傳到 garbage-truck' -Force)
"已設定 $name，下次執行：$((Get-ScheduledTaskInfo $name).NextRunTime.ToString('yyyy-MM-dd HH:mm'))"
