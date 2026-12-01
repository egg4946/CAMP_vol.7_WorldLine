# 自宅PCのNext.js(127.0.0.1:3000)を、VPSの127.0.0.1:<リモートポート>へSSHリバーストンネルで公開する。
# VPSのCaddyが公開ドメイン → 127.0.0.1:<リモートポート> へ転送する。
# 切断されたら10秒後に自動で再接続する。止めるときは Ctrl+C。
#
# 使い方: npm run tunnel
# 接続先は .env の TUNNEL_SSH_KEY / TUNNEL_SSH_HOST / TUNNEL_REMOTE_PORT / TUNNEL_LOCAL_PORT で指定する
# （VPSのアドレスや鍵の場所をGitに入れないため）。

$envFile = Join-Path $PSScriptRoot "..\.env"
if (Test-Path $envFile) {
  Get-Content $envFile -Encoding UTF8 | ForEach-Object {
    if ($_ -match '^\s*(TUNNEL_[A-Z_]+)\s*=\s*(.*)\s*$') {
      if (-not [Environment]::GetEnvironmentVariable($Matches[1])) {
        [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2].Trim('"'))
      }
    }
  }
}

$Key = $env:TUNNEL_SSH_KEY
$SshHost = $env:TUNNEL_SSH_HOST
$RemotePort = if ($env:TUNNEL_REMOTE_PORT) { $env:TUNNEL_REMOTE_PORT } else { "3001" }
$LocalPort = if ($env:TUNNEL_LOCAL_PORT) { $env:TUNNEL_LOCAL_PORT } else { "3000" }

if (-not $Key -or -not $SshHost) {
  Write-Error ".envにTUNNEL_SSH_KEYとTUNNEL_SSH_HOSTを設定してください。"
  exit 1
}
if (-not (Test-Path $Key)) {
  Write-Error "SSH鍵が見つかりません: $Key"
  exit 1
}

while ($true) {
  Write-Host "[$(Get-Date -Format 'HH:mm:ss')] トンネル接続: VPS 127.0.0.1:$RemotePort -> 127.0.0.1:$LocalPort"
  ssh -i $Key -N `
    -R "127.0.0.1:${RemotePort}:127.0.0.1:${LocalPort}" `
    -o ServerAliveInterval=30 `
    -o ServerAliveCountMax=3 `
    -o ExitOnForwardFailure=yes `
    $SshHost
  Write-Host "[$(Get-Date -Format 'HH:mm:ss')] 切断されました（終了コード $LASTEXITCODE）。10秒後に再接続します。"
  Start-Sleep -Seconds 10
}
