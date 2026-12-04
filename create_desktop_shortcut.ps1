# Zeno Desktop AI Assistant — Create Desktop Shortcut
# Run this once with: powershell -ExecutionPolicy Bypass -File create_desktop_shortcut.ps1

$projectPath = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $projectPath) {
    $projectPath = (Get-Location).Path
}

$desktopPath = [Environment]::GetFolderPath("Desktop")
$shortcutPath = Join-Path $desktopPath "Zeno AI Assistant.lnk"
$pythonwPath  = Join-Path $projectPath ".venv\Scripts\pythonw.exe"
$pythonPath   = Join-Path $projectPath ".venv\Scripts\python.exe"
$mainPath     = Join-Path $projectPath "main.py"
$iconPath     = Join-Path $projectPath "zeno_icon.ico"

# Pick pythonw (windowless) if available, else python
$targetPy = if (Test-Path $pythonwPath) { $pythonwPath } elseif (Test-Path $pythonPath) { $pythonPath } else { "python" }

$wshShell = New-Object -ComObject WScript.Shell
$shortcut = $wshShell.CreateShortcut($shortcutPath)
$shortcut.TargetPath       = $targetPy
$shortcut.Arguments        = "`"$mainPath`""
$shortcut.WorkingDirectory  = $projectPath
$shortcut.Description      = "Zeno Desktop AI Assistant"
if (Test-Path $iconPath) {
    $shortcut.IconLocation = "$iconPath,0"
}
$shortcut.Save()

Write-Host ""
Write-Host "[OK] Desktop shortcut created successfully: $shortcutPath" -ForegroundColor Green
Write-Host "  Target : $targetPy" -ForegroundColor Cyan
Write-Host "  Script : $mainPath" -ForegroundColor Cyan
Write-Host ""
Write-Host "You can now double-click 'Zeno AI Assistant' on your Desktop to launch." -ForegroundColor Yellow
