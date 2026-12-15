# 从 GitHub 拉最新版本，覆盖扩展文件夹里的 5 个扩展文件。
# 用法：双击 update.bat（或把本文件放在扩展文件夹里 / 它的上一级）。
# 不会动 update.* 自己；更新完要到 chrome://extensions 点「重新加载」，再刷新课程页。

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# 换成自己的仓库时改这里（要和 ext/popup.js 里的 REPO_RAW 一致）。
# 按顺序试，第一个能下的就用它。第二个是 Release 附件：国内拉不到 raw 时走它（需要先发过 Release）。
$Urls = @(
    'https://raw.githubusercontent.com/WSure00/auto-study-extension/main/auto-learn-extension.zip'
    'https://github.com/WSure00/auto-study-extension/releases/latest/download/auto-learn-extension.zip'
)
$Files = @('manifest.json', 'content.js', 'popup.html', 'popup.js', 'popup.css')

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (Test-Path (Join-Path $here 'manifest.json')) {
    $target = $here
} elseif (Test-Path (Join-Path $here 'ext\manifest.json')) {
    $target = Join-Path $here 'ext'
} else {
    Write-Host "没找到扩展文件夹：$here 里没有 manifest.json，也没有 ext\manifest.json"
    exit 1
}

function Get-Ver($path) {
    return (Get-Content $path -Raw | ConvertFrom-Json).version
}

# a 比 b 新返回 $true
function Test-Newer($a, $b) {
    $pa = $a.Split('.'); $pb = $b.Split('.')
    for ($i = 0; $i -lt 3; $i++) {
        $x = if ($i -lt $pa.Count) { [int]$pa[$i] } else { 0 }
        $y = if ($i -lt $pb.Count) { [int]$pb[$i] } else { 0 }
        if ($x -ne $y) { return ($x -gt $y) }
    }
    return $false
}

$tmp = Join-Path $env:TEMP ('auto-learn-update-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
    $pkg = $null
    foreach ($u in $Urls) {
        Write-Host "正在下载：$u"
        for ($try = 1; $try -le 2; $try++) {
            try {
                $zip = Join-Path $tmp 'pkg.zip'
                Invoke-WebRequest -Uri $u -OutFile $zip -UseBasicParsing
                $candidate = Join-Path $tmp 'pkg'
                if (Test-Path $candidate) { Remove-Item $candidate -Recurse -Force }
                Expand-Archive -Path $zip -DestinationPath $candidate -Force
                $pkg = $candidate
                break
            } catch {
                if ($try -eq 1) {
                    Write-Host '  失败，2 秒后重试'
                    Start-Sleep -Seconds 2
                }
            }
        }
        if ($pkg) { break }
        Write-Host '  失败，换下一个来源'
    }
    if (-not $pkg) {
        Write-Host '下载失败：拉不到 GitHub（国内网络可能需要代理）'
        exit 1
    }

    foreach ($f in $Files) {
        if (-not (Test-Path (Join-Path $pkg $f))) {
            Write-Host "下载到的包里没有 $f，已放弃更新"
            exit 1
        }
    }

    $before = Get-Ver (Join-Path $target 'manifest.json')
    $after = Get-Ver (Join-Path $pkg 'manifest.json')
    if ($before -eq $after) {
        Write-Host "已经是最新版本（$after）"
        exit 0
    }
    if (-not (Test-Newer $after $before)) {
        Write-Host "下载到的版本（$after）不比本地（$before）新，跳过更新"
        exit 0
    }

    foreach ($f in $Files) {
        Copy-Item (Join-Path $pkg $f) (Join-Path $target $f) -Force
    }
    Write-Host "已更新：$before -> $after"
    Write-Host '接下来：打开 chrome://extensions，找到「课程自动连续学习助手」点「重新加载」，然后刷新课程页。'
} finally {
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
