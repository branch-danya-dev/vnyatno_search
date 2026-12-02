# Windows PowerShell 5.1+; keep credentials in the project's existing .env.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

function Invoke-Docker {
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw "docker $args failed (exit $LASTEXITCODE)." }
}

function Wait-Health([string]$origin) {
    $deadline = (Get-Date).AddSeconds(90)
    do {
        try {
            $health = Invoke-RestMethod "$origin/api/v1/health" -UseBasicParsing -TimeoutSec 5 -MaximumRedirection 0
            if ($health.status -eq 'ok') { return }
        } catch { }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)
    throw "Health check failed: $origin/api/v1/health"
}

function Get-TunnelUrl([string]$origin, [string]$cache) {
    $record = Join-Path $cache 'process.json'
    $saved = $null
    if (Test-Path -LiteralPath $record) {
        try { $saved = Get-Content -Raw -LiteralPath $record | ConvertFrom-Json } catch { }
    }
    $tunnel = $null
    if ($saved -and $saved.origin -eq $origin) {
        $tunnel = Get-Process -Id $saved.pid -ErrorAction SilentlyContinue | Where-Object ProcessName -eq 'cloudflared'
        if ($tunnel -and $tunnel.StartTime.ToUniversalTime().Ticks.ToString() -ne $saved.started) {
            $tunnel = $null
        }
    }

    $pattern = 'https://[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.trycloudflare\.com'
    if ($tunnel) {
        if ($saved.url -match "^$pattern$") { return $saved.url }
        $log = $saved.log
    } else {
        $exe = (Get-Command cloudflared.exe -CommandType Application).Source
        $log = Join-Path $cache ('tunnel-' + [guid]::NewGuid().ToString('N') + '.log')
        $tunnel = Start-Process -FilePath $exe -ArgumentList @('tunnel','--url',$origin,'--logfile',('"{0}"' -f $log)) -WindowStyle Hidden -PassThru
        if ($tunnel.HasExited) { throw "cloudflared failed to start. Log: $log" }
        $saved = [pscustomobject]@{
            pid = $tunnel.Id; started = $tunnel.StartTime.ToUniversalTime().Ticks.ToString()
            origin = $origin; log = $log; url = $null
        }
        $saved | ConvertTo-Json | Set-Content -LiteralPath $record -Encoding UTF8
    }

    $deadline = (Get-Date).AddSeconds(90)
    do {
        if ($tunnel.HasExited) { throw "cloudflared stopped. Log: $log" }
        if (Test-Path -LiteralPath $log) {
            $line = Get-Content -LiteralPath $log -Tail 160 | Select-String -Pattern $pattern | Select-Object -Last 1
            if ($line) {
                $saved.url = $line.Matches[0].Value
                $saved | ConvertTo-Json | Set-Content -LiteralPath $record -Encoding UTF8
                return $saved.url
            }
        }
        Start-Sleep -Seconds 1
    } while ((Get-Date) -lt $deadline)
    throw "cloudflared did not report a URL. Log: $log"
}

$mutex = New-Object System.Threading.Mutex($false, 'Local\vnyatno-local-launch')
try {
    try { $locked = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $locked = $true }
    if (-not $locked) { throw 'Another vnyatno launch is already in progress.' }

    Invoke-Docker desktop start --timeout 180
    Invoke-Docker compose --profile telegram build
    Invoke-Docker compose up -d --wait frontend
    $binding = Invoke-Docker compose port frontend 8080
    if ($binding -notmatch '^127\.0\.0\.1:(\d+)$') { throw "Unexpected frontend port: $binding" }

    $cache = Join-Path $env:LOCALAPPDATA ('vnyatno\tunnel-' + $Matches[1])
    [void][IO.Directory]::CreateDirectory($cache)
    $local = "http://$binding"
    Wait-Health $local
    $public = Get-TunnelUrl $local $cache
    Wait-Health $public
    $env:MINI_APP_URL = $public
    Invoke-Docker compose --profile telegram up -d --wait
    Write-Host "Ready: $local | $public"
    Write-Host 'Telegram: https://t.me/vnyatno_app -> /start'
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
