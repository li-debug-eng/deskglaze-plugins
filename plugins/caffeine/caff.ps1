param(
    [string]$Cmd = 'status',
    [string]$Arg1 = ''
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

$code = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class DeskGlazeCaffCtl
{
    const uint ES_SYSTEM_REQUIRED = 0x00000001;
    const uint ES_DISPLAY_REQUIRED = 0x00000002;
    const uint ACCESS_SCHEME = 16;

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint SetThreadExecutionState(uint esFlags);

    [DllImport("powrprof.dll", SetLastError = true)]
    static extern uint PowerGetActiveScheme(IntPtr UserRootPowerKey, out IntPtr ActivePolicyGuid);

    [DllImport("powrprof.dll", SetLastError = true)]
    static extern uint PowerSetActiveScheme(IntPtr UserRootPowerKey, ref Guid SchemeGuid);

    [DllImport("powrprof.dll", SetLastError = true)]
    static extern uint PowerEnumerate(
        IntPtr RootPowerKey, IntPtr SchemeGuid, IntPtr SubGroupOfPowerSettingsGuid,
        uint AccessFlags, uint Index, byte[] Buffer, ref uint BufferSize);

    [DllImport("powrprof.dll", SetLastError = true)]
    static extern uint PowerReadFriendlyName(
        IntPtr RootPowerKey, ref Guid SchemeGuid, IntPtr SubGroupOfPowerSettingsGuid,
        IntPtr PowerSettingGuid, byte[] Buffer, ref uint BufferSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr LocalFree(IntPtr hMem);

    static string JsonEsc(string s)
    {
        if (s == null) return "";
        var sb = new StringBuilder(s.Length + 8);
        foreach (char c in s)
        {
            switch (c)
            {
                case '\\': sb.Append("\\\\"); break;
                case '"': sb.Append("\\\""); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 32) sb.AppendFormat("\\u{0:X4}", (int)c);
                    else sb.Append(c);
                    break;
            }
        }
        return sb.ToString();
    }

    static string ReadFriendlyName(Guid g)
    {
        uint sz = 0;
        PowerReadFriendlyName(IntPtr.Zero, ref g, IntPtr.Zero, IntPtr.Zero, null, ref sz);
        if (sz == 0) return g.ToString();
        byte[] buf = new byte[sz];
        if (PowerReadFriendlyName(IntPtr.Zero, ref g, IntPtr.Zero, IntPtr.Zero, buf, ref sz) != 0)
            return g.ToString();
        return Encoding.Unicode.GetString(buf, 0, (int)sz).TrimEnd('\0');
    }

    public static string GetStatus()
    {
        Guid activeGuid = Guid.Empty;
        IntPtr pActive;
        if (PowerGetActiveScheme(IntPtr.Zero, out pActive) != 0 || pActive == IntPtr.Zero)
        {
            return "{\"ok\":false,\"error\":\"power_active_failed\"}";
        }
        try
        {
            activeGuid = (Guid)Marshal.PtrToStructure(pActive, typeof(Guid));
        }
        finally
        {
            LocalFree(pActive);
        }

        var plans = new List<Tuple<Guid, string, bool>>();
        var seen = new HashSet<Guid>();
        for (uint idx = 0; idx < 64 && plans.Count < 32; idx++)
        {
            uint sz = 16;
            byte[] buf = new byte[16];
            uint res = PowerEnumerate(IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, ACCESS_SCHEME, idx, buf, ref sz);
            if (res == 259) break;
            if (res != 0 || sz < 16)
            {
                return "{\"ok\":false,\"error\":\"power_enum_failed\"}";
            }
            Guid g = new Guid(buf);
            if (!seen.Add(g)) continue;
            string fname = ReadFriendlyName(g).Trim();
            if (fname.Length > 80) fname = fname.Substring(0, 80);
            plans.Add(Tuple.Create(g, fname, g == activeGuid));
        }

        var sb = new StringBuilder();
        sb.Append("{\"ok\":true,\"active\":\"").Append(activeGuid.ToString()).Append("\",\"plans\":[");
        for (int i = 0; i < plans.Count; i++)
        {
            if (i > 0) sb.Append(',');
            sb.Append("{\"guid\":\"").Append(plans[i].Item1.ToString())
              .Append("\",\"name\":\"").Append(JsonEsc(plans[i].Item2))
              .Append("\",\"active\":").Append(plans[i].Item3 ? "true" : "false").Append('}');
        }
        sb.Append("]}");
        return sb.ToString();
    }

    public static bool Pulse(bool keepDisplay)
    {
        uint flags = ES_SYSTEM_REQUIRED | (keepDisplay ? ES_DISPLAY_REQUIRED : 0);
        return SetThreadExecutionState(flags) != 0;
    }

    public static bool SetPlan(string guidStr)
    {
        Guid g;
        if (!Guid.TryParse(guidStr, out g)) return false;
        return PowerSetActiveScheme(IntPtr.Zero, ref g) == 0;
    }
}
'@

try {
    if (-not ('DeskGlazeCaffCtl' -as [type])) {
        Add-Type -TypeDefinition $code -Language CSharp
    }

    switch ($Cmd.ToLowerInvariant()) {
        'status' {
            [DeskGlazeCaffCtl]::GetStatus()
        }
        'pulse' {
            $keep = ($Arg1 -ne '0')
            $ok = [DeskGlazeCaffCtl]::Pulse($keep)
            "{`"ok`":$($ok.ToString().ToLower())}"
        }
        'plan' {
            $ok = [DeskGlazeCaffCtl]::SetPlan($Arg1)
            "{`"ok`":$($ok.ToString().ToLower())}"
        }
        default {
            '{"ok":false,"error":"usage"}'
        }
    }
} catch {
    '{"ok":false,"error":"helper_unavailable"}'
}
