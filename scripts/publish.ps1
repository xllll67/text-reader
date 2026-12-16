<#
  一键发布：把书稿装进 books/，重建 books.json，必要时递增 Service Worker 版本号，
  然后 commit + push；GitHub Actions 会自动构建并发布到 GitHub Pages。

  用法（在仓库根目录双击 update.bat，或把书稿拖到 update.bat 上）：
    update.bat "书稿.md"                 新增一本书（标题相同的作品会就地更新）
    update.bat "书稿.md" "另一篇.md"     一次发布多本
    update.bat "某目录"                  发布目录下所有 md / txt / html
    update.bat "书稿.md" -Author "张三" -Order 3
    update.bat "书稿.md" -DryRun         只装书并重建书单，不提交
    update.bat "书稿.md" -Watch          推送后等线上生效
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0, ValueFromRemainingArguments = $true)][string[]]$Path,
  [string]$Id,
  [string]$Title,
  [string]$Author,
  [string]$Order,
  [switch]$DryRun,
  [switch]$Watch,
  [switch]$NoPush
)

$ErrorActionPreference = "Continue"
$env:PYTHONIOENCODING = "utf-8"
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
$Repo = Split-Path -Parent $PSScriptRoot
$BooksDir = Join-Path $Repo "books"
$ManifestPath = Join-Path $Repo "books.json"
$Exts = @(".md", ".txt", ".html", ".htm")

function Step($m) { Write-Host ("==> " + $m) -ForegroundColor Cyan }
function Info($m) { Write-Host ("    " + $m) }
function Ok($m) { Write-Host ("    " + $m) -ForegroundColor Green }
function Warn($m) { Write-Host ("    " + $m) -ForegroundColor Yellow }
function Fail($m) { Write-Host ("[x] " + $m) -ForegroundColor Red; exit 1 }

function Read-TextFile([string]$p) {
  $bytes = [System.IO.File]::ReadAllBytes($p)
  if ($bytes.Length -ge 2 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE) {
    return [System.Text.Encoding]::Unicode.GetString($bytes, 2, $bytes.Length - 2)
  }
  if ($bytes.Length -ge 2 -and $bytes[0] -eq 0xFE -and $bytes[1] -eq 0xFF) {
    return [System.Text.Encoding]::BigEndianUnicode.GetString($bytes, 2, $bytes.Length - 2)
  }
  if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
    return [System.Text.Encoding]::UTF8.GetString($bytes, 3, $bytes.Length - 3)
  }
  $strict = New-Object System.Text.UTF8Encoding($false, $true)
  try { return $strict.GetString($bytes) } catch {
    try { return ([System.Text.Encoding]::GetEncoding(54936)).GetString($bytes) } catch {
      return ([System.Text.Encoding]::GetEncoding(936)).GetString($bytes)
    }
  }
}

function Write-TextFile([string]$p, [string]$text) {
  $enc = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($p, $text, $enc)
}

function Split-FrontMatter([string]$text) {
  $re = [regex]::new("\A\uFEFF?---\r?\n(?<body>.*?)\r?\n---[ \t]*(?:\r?\n|\z)", [System.Text.RegularExpressions.RegexOptions]::Singleline)
  $m = $re.Match($text)
  if (-not $m.Success) { return @{ Meta = @{}; Body = $text } }
  $meta = @{}
  foreach ($line in ($m.Groups["body"].Value -split "\r?\n")) {
    $i = $line.IndexOf(":")
    if ($i -gt 0) {
      $k = $line.Substring(0, $i).Trim().ToLowerInvariant()
      $v = $line.Substring($i + 1).Trim().Trim('"').Trim("'")
      if ($k) { $meta[$k] = $v }
    }
  }
  return @{ Meta = $meta; Body = $text.Substring($m.Length) }
}

function Guess-Title([string]$body, [string]$ext) {
  if ($ext -eq ".md") {
    $m = [regex]::Match($body, "(?m)^#[ \t]+(.+)$")
    if ($m.Success) { return ($m.Groups[1].Value -replace "\*\*|__|`\*|_", "").Trim() }
  }
  if ($ext -eq ".html" -or $ext -eq ".htm") {
    $m = [regex]::Match($body, "(?is)<h1[^>]*>(.*?)</h1>")
    if ($m.Success) {
      $t = [regex]::Replace($m.Groups[1].Value, "<[^>]+>", " ")
      $t = [System.Net.WebUtility]::HtmlDecode($t)
      return ([regex]::Replace($t, "\s+", " ")).Trim()
    }
  }
  return ""
}

function ConvertTo-BookId([string]$name) {
  $base = [System.IO.Path]::GetFileNameWithoutExtension($name)
  $base = [regex]::Replace($base, "[\\/:*?`"<>|]", "-")
  $base = [regex]::Replace($base, "\s+", "-")
  $base = $base.Trim("-")
  if (-not $base) { $base = "book" }
  return $base
}

function Build-FrontMatter($meta) {
  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add("---")
  foreach ($k in @("title", "author", "order")) {
    if ($meta.Contains($k) -and $meta[$k]) { $lines.Add($k + ": " + $meta[$k]) }
  }
  foreach ($k in $meta.Keys) {
    if (@("title", "author", "order") -notcontains $k -and $meta[$k]) { $lines.Add($k + ": " + $meta[$k]) }
  }
  $lines.Add("---")
  return (($lines -join "`n") + "`n`n")
}

function Find-Python {
  $c = Get-Command python -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { return @{ Exe = $c.Source; Pre = @() } }
  $c = Get-Command py -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { return @{ Exe = $c.Source; Pre = @("-3") } }
  $cand = @((Join-Path $env:LOCALAPPDATA "Programs\Python\Python314\python.exe"))
  foreach ($p in $cand) { if (Test-Path -LiteralPath $p) { return @{ Exe = $p; Pre = @() } } }
  return $null
}

function Find-Git {
  $c = Get-Command git -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { return $c.Source }
  $cand = @(
    (Join-Path $Repo "..\tools\git\cmd\git.exe"),
    (Join-Path $env:LOCALAPPDATA "Programs\Git\cmd\git.exe"),
    "C:\Program Files\Git\cmd\git.exe"
  )
  foreach ($p in $cand) { if (Test-Path -LiteralPath $p) { return (Resolve-Path -LiteralPath $p).Path } }
  return $null
}

function Live-Url {
  $gitExe = Find-Git
  if (-not $gitExe) { return "" }
  $remote = & $gitExe -C $Repo remote get-url origin 2>$null
  if (-not $remote) { return "" }
  $m = [regex]::Match($remote.Trim(), "github\.com[:/](?<owner>[^/]+)/(?<name>[^/]+?)(?:\.git)?$")
  if (-not $m.Success) { return "" }
  $owner = $m.Groups["owner"].Value.ToLowerInvariant()
  $name = $m.Groups["name"].Value
  return "https://" + $owner + ".github.io/" + $name + "/"
}

# ---------- 0. 参数 ----------
if (-not $Path -or $Path.Count -eq 0) {
  Write-Host "" 
  Write-Host "把书稿（md / txt / html 文件，或一个目录）拖到本窗口后回车：" -ForegroundColor Yellow
  $line = Read-Host
  if (-not $line) { Fail "没有提供书稿，已退出。" }
  $Path = @($line.Trim().Trim('"'))
}

Step ("仓库：" + $Repo)

$sources = New-Object System.Collections.Generic.List[System.IO.FileInfo]
foreach ($p in $Path) {
  $full = $p.Trim().Trim('"')
  if (-not [System.IO.Path]::IsPathRooted($full)) { $full = Join-Path (Get-Location).Path $full }
  if (Test-Path -LiteralPath $full -PathType Container) {
    $found = Get-ChildItem -LiteralPath $full -Recurse -File | Where-Object { $Exts -contains $_.Extension.ToLowerInvariant() }
    if (-not $found) { Warn ("目录里没有 md / txt / html：" + $full) }
    foreach ($f in $found) { $sources.Add($f) }
  } elseif (Test-Path -LiteralPath $full -PathType Leaf) {
    if ($Exts -notcontains ([System.IO.Path]::GetExtension($full)).ToLowerInvariant()) {
      Fail ("不支持的文件类型：" + $full + "（只支持 .md / .txt / .html）")
    }
    $sources.Add((Get-Item -LiteralPath $full))
  } else {
    Fail ("找不到文件或目录：" + $full)
  }
}
if ($sources.Count -eq 0) { Fail "没有可发布的书稿。" }

$existing = @()
if (Test-Path -LiteralPath $ManifestPath) {
  try { $existing = (Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json).books } catch { $existing = @() }
}

# ---------- 1. 装书 ----------
$results = New-Object System.Collections.Generic.List[object]
foreach ($src in $sources) {
  $ext = $src.Extension.ToLowerInvariant()
  $raw = (Read-TextFile $src.FullName) -replace "`r`n", "`n"
  $parsed = Split-FrontMatter $raw
  $meta = $parsed.Meta
  $body = $parsed.Body

  $bookTitle = $Title
  if (-not $bookTitle -and $meta.ContainsKey("title")) { $bookTitle = $meta["title"] }
  if (-not $bookTitle) { $bookTitle = Guess-Title $body $ext }
  if (-not $bookTitle) { $bookTitle = [System.IO.Path]::GetFileNameWithoutExtension($src.Name) }

  $targetId = $Id
  if (-not $targetId) {
    $hit = $existing | Where-Object { $_.title -eq $bookTitle } | Select-Object -First 1
    if ($hit) { $targetId = $hit.id } else { $targetId = ConvertTo-BookId $src.Name }
  }
  $existedBefore = $false
  $rel = $targetId
  if (-not [System.IO.Path]::GetExtension($rel)) { $rel = $rel + $ext }
  $dest = Join-Path $BooksDir $rel
  $destDir = Split-Path -Parent $dest
  if (-not (Test-Path -LiteralPath $destDir)) { New-Item -ItemType Directory -Force -Path $destDir | Out-Null }

  $baseMeta = @{}
  if (Test-Path -LiteralPath $dest) {
    $existedBefore = $true
    $prevText = ((Read-TextFile $dest) -replace "`r`n", "`n")
    $baseMeta = (Split-FrontMatter $prevText).Meta
  }

  $newMeta = [ordered]@{}
  foreach ($k in $baseMeta.Keys) { if ($baseMeta[$k]) { $newMeta[$k] = $baseMeta[$k] } }
  if ($meta.ContainsKey("title") -and $meta["title"]) { $newMeta["title"] = $meta["title"] }
  if ($meta.ContainsKey("author") -and $meta["author"]) { $newMeta["author"] = $meta["author"] }
  if ($meta.ContainsKey("order") -and $meta["order"]) { $newMeta["order"] = $meta["order"] }
  foreach ($k in $meta.Keys) {
    if (-not $newMeta.Contains($k) -and $meta[$k]) { $newMeta[$k] = $meta[$k] }
  }
  $newMeta["title"] = $bookTitle
  if ($Author) { $newMeta["author"] = $Author }
  if (-not $newMeta.Contains("author")) { $newMeta["author"] = "未署名" }
  if ($Order) { $newMeta["order"] = $Order }
  if (-not $newMeta.Contains("order")) { $newMeta["order"] = "100" }

  if ($ext -eq ".md" -or $ext -eq ".txt") {
    $out = (Build-FrontMatter $newMeta) + ($body.TrimStart([char]10))
  } else {
    $prefix = ""
    if (-not [regex]::IsMatch($body, "^\s*<!--")) {
      $prefix = "<!--`ntitle: " + $newMeta["title"] + "`nauthor: " + $newMeta["author"] + "`norder: " + $newMeta["order"] + "`n-->`n"
    }
    $out = $prefix + $body
  }

  $changed = $true
  if (Test-Path -LiteralPath $dest) {
    $old = ""
    try { $old = ([System.IO.File]::ReadAllText($dest, (New-Object System.Text.UTF8Encoding($false, $true)))) -replace "`r`n", "`n" } catch { $old = "" }
    if ($old -eq $out) { $changed = $false }
  }
  if ($changed) { Write-TextFile $dest $out }

  $state = "更新"
  if (-not $existedBefore) { $state = "新增" }
  if (-not $changed) { $state = "未变化" }
  $results.Add([pscustomobject]@{ Id = $rel; Title = $bookTitle; State = $state; Path = $dest })
  Write-Host ("    [" + $state + "] " + $rel + "  <- " + $src.FullName)
}

# ---------- 2. 重建书单 ----------
Step "重建书单 books.json"
$py = Find-Python
if (-not $py) { Fail "找不到 Python，无法重建书单。请安装 Python 3 并确保 python 在 PATH 中。" }
$manifestScript = Join-Path $Repo "scripts\build_manifest.py"
$pyArgs = @()
$pyArgs += $py.Pre
$pyArgs += $manifestScript
$pyOut = & $py.Exe @pyArgs 2>&1
$pyCode = $LASTEXITCODE
foreach ($line in $pyOut) { Info ([string]$line) }
if ($pyCode -ne 0) { Fail "书单生成失败（python 退出码 " + $pyCode + "）。" }

if ($DryRun) {
  Step "DryRun：已装书并重建书单，未提交、未推送。"
  exit 0
}

# ---------- 3. git ----------
$gitExe = Find-Git
if (-not $gitExe) { Fail "找不到 git。请安装 Git，或确认仓库旁的 tools\git\cmd\git.exe 存在。" }
Ok ("git：" + $gitExe)

$branch = (& $gitExe -C $Repo rev-parse --abbrev-ref HEAD 2>$null)
if (-not $branch) { Fail "当前目录不是 git 仓库：" + $Repo }
$branch = $branch.Trim()

$status = @(& $gitExe -C $Repo status --porcelain 2>$null)
if ($status.Count -eq 0) {
  Step "内容没有任何变化，无需提交。"
  exit 0
}

$touched = New-Object System.Collections.Generic.List[string]
foreach ($line in $status) {
  $p = $line
  if ($p.Length -gt 3) { $p = $p.Substring(3).Trim().Trim('"') }
  if ($p) { $touched.Add($p) }
}

$needBump = $false
foreach ($p in $touched) {
  $norm = $p -replace "\\", "/"
  if ($norm -match "^(assets/|vendor/|icons/|index\.html$|sw\.js$|manifest\.webmanifest$)") { $needBump = $true }
}

if ($needBump) {
  $swPath = Join-Path $Repo "sw.js"
  $swText = [System.IO.File]::ReadAllText($swPath)
  $m = [regex]::Match($swText, "text-reader-v(\d+)")
  if ($m.Success) {
    $next = [int]$m.Groups[1].Value + 1
    $swText = $swText.Replace($m.Value, "text-reader-v" + $next)
    Write-TextFile $swPath $swText
    Ok ("程序文件有变化，已把离线缓存版本号升到 text-reader-v" + $next)
  }
}

$titles = @()
foreach ($r in $results) { if ($r.State -ne "未变化") { $titles += $r.Title } }
if ($titles.Count -eq 0) {
  $bookLabel = "内容微调"
} elseif ($titles.Count -eq 1) {
  $bookLabel = $titles[0]
} else {
  $bookLabel = ($titles.Count.ToString() + " 本书")
}
$message = "content: " + $bookLabel

Step "提交并推送"
& $gitExe -C $Repo add -A 2>&1 | ForEach-Object { if ($_) { Info ([string]$_) } }
& $gitExe -C $Repo commit -m $message 2>&1 | ForEach-Object { if ($_) { Info ([string]$_) } }
if ($LASTEXITCODE -ne 0) { Fail "提交失败，请检查上面的 git 输出。" }

if ($NoPush) {
  Step "NoPush：已提交，未推送。"
  exit 0
}

$tmp = Join-Path $Repo ".publish-tmp"
if (-not (Test-Path -LiteralPath $tmp)) { New-Item -ItemType Directory -Force -Path $tmp | Out-Null }
$env:TEMP = $tmp
$env:TMP = $tmp
$env:GCM_INTERACTIVE = "never"
$env:GIT_TERMINAL_PROMPT = "0"

$pushOut = & $gitExe -C $Repo -c credential.helper= -c credential.helper=manager push origin $branch 2>&1
$pushCode = $LASTEXITCODE
foreach ($line in $pushOut) { Info ([string]$line) }
if ($pushCode -ne 0) {
  Warn "推送失败。常见原因：网络连不上 github.com，或凭据过期。"
  Warn "已提交到本地，重试只需再运行一次本脚本；若凭据失效，先跑一次 git 登录。"
  exit 1
}
$head = (& $gitExe -C $Repo rev-parse --short HEAD 2>$null)
Ok ("已推送 " + ($head -as [string]).Trim() + " 到 origin/" + $branch)

$url = Live-Url
if ($url) { Ok ("线上地址：" + $url) }

if ($Watch) {
  if (-not $url) { Warn "无法推断线上地址，跳过等待。" ; exit 0 }
  Step "等待 GitHub Actions 部署（最多 4 分钟）"
  $deadline = (Get-Date).AddMinutes(4)
  $ok = $false
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 10
    try {
      $probe = $url + "books.json?t=" + [int][double]::Parse((Get-Date).ToString("yyyyMMddHHmmss"))
      $resp = Invoke-WebRequest -Uri $probe -UseBasicParsing -TimeoutSec 20
      $data = $resp.Content | ConvertFrom-Json
      Info ("线上书单：" + $data.count + " 本")
      $ok = $true
      break
    } catch {
      Info "还没好，继续等…"
    }
  }
  if ($ok) { Ok "线上已经是新版本。" } else { Warn "等待超时，去 Actions 页面看看：" + $url + " 仓库的 Actions 标签页。" }
}

Step "完成。"