param(
    [string]$Cmd = 'ports',
    [string]$Arg1 = ''
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

function JsonEsc([string]$s) {
    if ($null -eq $s) { return '' }
    return ($s -replace '\\', '\\' -replace '"', '\"' -replace "`r", '\r' -replace "`n", '\n' -replace "`t", '\t')
}

switch ($Cmd.ToLowerInvariant()) {
    'ports' {
        $procMap = @{}
        foreach ($p in [Diagnostics.Process]::GetProcesses()) {
            $procMap["$($p.Id)"] = $p.ProcessName
        }

        $filter = $Arg1.Trim()
        $isNum = $filter -match '^\d+$'
        $exactPort = if ($isNum) { [int]$filter } else { -1 }

        $seen = @{}
        $items = New-Object System.Collections.Generic.List[object]

        # 监听特征为远端端口 :0，不受系统语言影响
        foreach ($line in & "$env:SystemRoot\System32\netstat.exe" -ano) {
            if ($line -notmatch '^\s*TCP\s+(\S+):(\d+)\s+\S+:0\s+.*?(\d+)\s*$') { continue }
            $addr = $Matches[1]
            $port = [int]$Matches[2]
            $pidStr = $Matches[3]
            $pidNum = [int]$pidStr
            if ($pidNum -le 4) { continue }

            $k = "$port/$pidStr"
            if ($seen.ContainsKey($k)) { continue }
            $seen[$k] = $true

            $name = if ($procMap.ContainsKey($pidStr)) { $procMap[$pidStr] } else { "PID $pidStr" }
            if ($filter) {
                if ($isNum) {
                    if ($port -ne $exactPort -and -not ("$port".StartsWith($filter))) { continue }
                } else {
                    if ($name.IndexOf($filter, [StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
                }
            }

            $items.Add([pscustomobject]@{
                port  = $port
                pid   = $pidNum
                name  = $name
                addr  = $addr
                exact = if ($isNum -and $port -eq $exactPort) { 0 } else { 1 }
            })
        }

        $sorted = @($items | Sort-Object exact, port | Select-Object -First 12)
        $parts = foreach ($e in $sorted) {
            "{`"port`":$($e.port),`"pid`":$($e.pid),`"name`":`"$(JsonEsc $e.name)`",`"addr`":`"$(JsonEsc $e.addr)`",`"proto`":`"TCP`"}"
        }
        "{`"ports`":[$($parts -join ',')]}"
    }
    'kill' {
        if ($Arg1 -notmatch '^\d+$') {
            '{"ok":false,"error":"invalid_pid"}'
            exit 1
        }
        $pidNum = [int]$Arg1
        if ($pidNum -le 4) {
            '{"ok":false,"error":"protected_pid"}'
            exit 1
        }
        try {
            $proc = [Diagnostics.Process]::GetProcessById($pidNum)
            $pn = $proc.ProcessName.ToLowerInvariant()
            if ($pn -in @('deskglaze', 'explorer', 'csrss', 'lsass', 'wininit', 'services', 'smss', 'winlogon')) {
                '{"ok":false,"error":"protected_process"}'
                exit 1
            }
            $name = $proc.ProcessName
            $proc.Kill()
            "{`"ok`":true,`"pid`":$pidNum,`"name`":`"$(JsonEsc $name)`"}"
        } catch {
            "{`"ok`":false,`"error`":`"$(JsonEsc $_.Exception.Message)`"}"
            exit 1
        }
    }
    'ip' {
        $parts = New-Object System.Collections.Generic.List[string]
        foreach ($ni in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
            if ($ni.OperationalStatus -ne [System.Net.NetworkInformation.OperationalStatus]::Up) { continue }
            if ($ni.NetworkInterfaceType -eq [System.Net.NetworkInformation.NetworkInterfaceType]::Loopback) { continue }
            foreach ($ua in $ni.GetIPProperties().UnicastAddresses) {
                if ($ua.Address.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork) {
                    $ip = $ua.Address.ToString()
                    if (-not $ip.StartsWith('169.254.')) {
                        $parts.Add("{`"iface`":`"$(JsonEsc $ni.Name)`",`"ip`":`"$(JsonEsc $ip)`"}")
                    }
                }
            }
        }
        "{`"ips`":[$($parts -join ',')]}"
    }
    default {
        '{"ok":false,"error":"usage"}'
        exit 1
    }
}
