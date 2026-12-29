# 每週自動更新班表

市府的班表網站擋國外主機，GitHub 雲端讀不到，所以由一台在台灣的 Windows 電腦每週一 12:30 下載；有變動才上傳 `data/xitun.json`。沒開機時，下次登入後會補做。

## 換電腦
1. 新電腦安裝 Node.js、Git、GitHub CLI（`gh`）、PowerShell 7（`pwsh`）。
2. 登入 GitHub：`gh auth login`，再執行 `gh auth setup-git`。
3. 下載專案：`gh repo clone h73467-cpu/garbage-truck`
4. 在專案資料夾執行：`pwsh -File scripts\setup.ps1`
5. 立刻試跑：`Start-ScheduledTask GarbageTruck-WeeklyUpdate`，再看記錄最後一行是不是「完成」。
6. 舊電腦如果還會用，在舊電腦執行：`pwsh -File scripts\setup.ps1 -Remove`

## 檔案
- `setup.ps1`：建立或取消排程 `GarbageTruck-WeeklyUpdate`。
- `update.ps1`：排程執行的內容。失敗會重試 3 次，還是不行就跳視窗通知，網頁繼續用上次的班表。
- `build-data.js`：下載、整理、檢查。收運點或收運次數少超過一成就不更新；確定是市府真的大改時，設環境變數 `FORCE=1` 再執行。
- 記錄：`%LOCALAPPDATA%\garbage-truck-update\更新記錄.log`

新增的收運點不會自動有座標（`coords.json`），只能用路名找到，不會出現在「附近」。
