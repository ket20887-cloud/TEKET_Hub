# Physics Hub: ขึ้นออนไลน์อัตโนมัติ (รันครั้งแรก = สร้าง repo + เปิดเว็บ / รันครั้งต่อไป = อัปเดต)
$ErrorActionPreference = 'Stop'
trap { Write-Host ('เกิดข้อผิดพลาด: ' + $_) -ForegroundColor Red; Read-Host 'กด Enter เพื่อปิด'; exit 1 }
Set-Location (Join-Path $PSScriptRoot '..')
$enc = New-Object System.Text.UTF8Encoding($false)

function Need($cmd, $id) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    Write-Host "ติดตั้ง $id ..."
    winget install --id $id -e --accept-source-agreements --accept-package-agreements
    $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { Write-Host "ติดตั้ง $id เสร็จแล้ว แต่ต้องเปิดสคริปต์ใหม่อีกครั้ง (ปิดหน้าต่างนี้ แล้วดับเบิลคลิก run-online.cmd ใหม่)" -ForegroundColor Yellow; Read-Host 'กด Enter เพื่อปิด'; exit 0 }
  }
}
Need git 'Git.Git'
Need gh 'GitHub.cli'

gh auth status 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) { gh auth login --web --git-protocol https }
gh auth setup-git

$owner = (gh api user --jq .login).Trim()
Write-Host "บัญชี GitHub: $owner"

if (-not (Test-Path .git)) {
  Write-Host "`n--- ครั้งแรก ---"
  $url  = (Read-Host 'วาง Project URL ของ Supabase (https://xxxx.supabase.co)').Trim()
  $key  = (Read-Host 'วาง publishable key (sb_publishable_...)').Trim()
  $repo = (Read-Host 'ชื่อ repo [physics-hub]').Trim(); if (-not $repo) { $repo = 'physics-hub' }
  if ($key -notmatch '^(sb_publishable_|eyJ)') { throw 'key นี้ไม่ใช่ publishable/anon key ห้ามใช้ secret หรือ service_role' }
  [IO.File]::WriteAllText((Resolve-Path 'docs\js\config.js'), "window.CONFIG = { url: '$url', key: '$key' };`n", $enc)
  git init -b main
  git add -A
  git commit -m 'Physics Hub'
  gh repo create "$owner/$repo" --public --source . --remote origin --push
  gh api -X POST "repos/$owner/$repo/pages" -f 'source[branch]=main' -f 'source[path]=/docs' 2>$null | Out-Null
  $site = "https://$owner.github.io/$repo/"
  Write-Host "`nเสร็จ รอ 1-2 นาที แล้วเปิด: $site"
  Write-Host "ครูเข้า: ${site}#/t"
  Write-Host "ขั้นสุดท้าย: Supabase > Authentication > URL Configuration > ใส่ $site ที่ Site URL"
  Set-Clipboard $site
} else {
  git add -A
  git commit -m ("update " + (Get-Date -Format 'yyyy-MM-dd HH:mm')) 2>$null
  git push
  Write-Host "`nอัปเดตแล้ว รอ 1 นาที แล้วกด Ctrl+F5 ที่เว็บ"
}
Read-Host 'กด Enter เพื่อปิด'
