# 破甲向导 Windows 双击入口
# 用法：右键“使用 PowerShell 运行”，或在本目录执行：.\install.ps1
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$node = (Get-Command node -ErrorAction SilentlyContinue)
if (-not $node) {
    Write-Host "[pojia][error] 找不到 node，请先安装 Node.js 18+ 或使用 DSH 自带 Node。" -ForegroundColor Red
    exit 1
}
$argsList = @("$here\install.mjs") + $args
& node @argsList
exit $LASTEXITCODE
