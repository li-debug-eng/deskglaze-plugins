param(
    [string]$Cmd = 'ports',
    [string]$Arg1 = '',
    [string]$Arg2 = '',
    [string]$Arg3 = ''
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

$code = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;

public static class DeskGlazeDevCtl
{
    const int AF_INET = 2;
    const int AF_INET6 = 23;
    const int TCP_TABLE_OWNER_PID_LISTENER = 3;
    const uint PROCESS_TERMINATE = 0x0001;
    const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
    const uint TOKEN_QUERY = 0x0008;
    const int TokenUser = 1;

    static readonly HashSet<string> ProtectedNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "deskglaze", "explorer", "csrss", "lsass", "wininit", "services", "smss", "winlogon",
        "dwm", "svchost", "sihost", "ctfmon", "conhost", "runtimebroker", "audiodg",
        "fontdrvhost", "ntoskrnl", "system", "idle", "registry", "memory compression",
        "startmenuexperiencehost", "shellexperiencehost", "textinputhost", "werfault",
        "lsaiso", "spoolsv", "taskhostw", "searchhost", "dllhost", "WmiPrvSE"
    };

    [DllImport("iphlpapi.dll", SetLastError = true)]
    static extern uint GetExtendedTcpTable(IntPtr pTcpTable, ref int dwOutBufLen, bool sort, int ipVersion, int tblClass, uint reserved);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, int dwProcessId);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetProcessTimes(IntPtr hProcess, out long lpCreationTime, out long lpExitTime, out long lpKernelTime, out long lpUserTime);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool IsProcessCritical(IntPtr hProcess, [MarshalAs(UnmanagedType.Bool)] out bool critical);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool ProcessIdToSessionId(uint dwProcessId, out uint pSessionId);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);

    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool OpenProcessToken(IntPtr ProcessHandle, uint DesiredAccess, out IntPtr TokenHandle);

    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool GetTokenInformation(IntPtr TokenHandle, int TokenInformationClass, IntPtr TokenInformation, int TokenInformationLength, out int ReturnLength);

    class ListenEntry
    {
        public int Port;
        public int Pid;
        public string Addr;
    }

    class ProcMeta
    {
        public string Name;
        public long StartTicks;
        public bool SameUser;
        public bool SameSession;
        public bool Critical;
        public bool Protected;
        public bool Killable;
    }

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

    static string Trunc(string s, int maxLen)
    {
        if (string.IsNullOrEmpty(s)) return "";
        s = s.Trim();
        return s.Length > maxLen ? s.Substring(0, maxLen) : s;
    }

    static SecurityIdentifier GetCurrentUserSid()
    {
        using (var id = WindowsIdentity.GetCurrent())
        {
            return id != null ? id.User : null;
        }
    }

    static SecurityIdentifier GetProcessUserSid(IntPtr hProc)
    {
        IntPtr hTok = IntPtr.Zero;
        if (!OpenProcessToken(hProc, TOKEN_QUERY, out hTok) || hTok == IntPtr.Zero) return null;
        IntPtr buf = IntPtr.Zero;
        try
        {
            int needed = 0;
            GetTokenInformation(hTok, TokenUser, IntPtr.Zero, 0, out needed);
            if (needed <= 0) return null;
            buf = Marshal.AllocHGlobal(needed);
            if (!GetTokenInformation(hTok, TokenUser, buf, needed, out needed)) return null;
            IntPtr pSid = Marshal.ReadIntPtr(buf);
            if (pSid == IntPtr.Zero) return null;
            return new SecurityIdentifier(pSid);
        }
        catch
        {
            return null;
        }
        finally
        {
            if (buf != IntPtr.Zero) Marshal.FreeHGlobal(buf);
            CloseHandle(hTok);
        }
    }

    static bool CheckCriticalFailClosed(IntPtr hProc)
    {
        try
        {
            bool crit;
            if (!IsProcessCritical(hProc, out crit)) return true;
            return crit;
        }
        catch
        {
            return true;
        }
    }

    static List<ListenEntry> EnumListeners()
    {
        var list = new List<ListenEntry>();
        CollectListeners(AF_INET, list);
        CollectListeners(AF_INET6, list);
        return list;
    }

    static void CollectListeners(int ipVersion, List<ListenEntry> list)
    {
        int size = 0;
        GetExtendedTcpTable(IntPtr.Zero, ref size, false, ipVersion, TCP_TABLE_OWNER_PID_LISTENER, 0);
        if (size <= 0) return;
        IntPtr buf = Marshal.AllocHGlobal(size);
        try
        {
            if (GetExtendedTcpTable(buf, ref size, false, ipVersion, TCP_TABLE_OWNER_PID_LISTENER, 0) != 0) return;
            int count = Marshal.ReadInt32(buf, 0);
            int offset = 4;
            if (ipVersion == AF_INET)
            {
                const int rowSize = 24;
                if (4 + count * rowSize > size) return;
                for (int i = 0; i < count; i++)
                {
                    int row = offset + i * rowSize;
                    uint addrVal = (uint)Marshal.ReadInt32(buf, row + 4);
                    int rawPort = Marshal.ReadInt32(buf, row + 8);
                    int pid = Marshal.ReadInt32(buf, row + 20);
                    int port = ((rawPort & 0xFF) << 8) | ((rawPort >> 8) & 0xFF);
                    if (pid <= 4 || port <= 0) continue;
                    string addr = new IPAddress(addrVal).ToString();
                    list.Add(new ListenEntry { Port = port, Pid = pid, Addr = addr });
                }
            }
            else
            {
                const int rowSize = 56;
                if (4 + count * rowSize > size) return;
                byte[] addrBytes = new byte[16];
                for (int i = 0; i < count; i++)
                {
                    int row = offset + i * rowSize;
                    Marshal.Copy(new IntPtr(buf.ToInt64() + row), addrBytes, 0, 16);
                    int rawPort = Marshal.ReadInt32(buf, row + 20);
                    int pid = Marshal.ReadInt32(buf, row + 52);
                    int port = ((rawPort & 0xFF) << 8) | ((rawPort >> 8) & 0xFF);
                    if (pid <= 4 || port <= 0) continue;
                    string addr = "[" + new IPAddress(addrBytes).ToString() + "]";
                    list.Add(new ListenEntry { Port = port, Pid = pid, Addr = addr });
                }
            }
        }
        finally
        {
            Marshal.FreeHGlobal(buf);
        }
    }

    static ProcMeta InspectProcess(int pid, SecurityIdentifier currentSid, uint currentSession, Dictionary<int, string> nameMap)
    {
        string name;
        if (!nameMap.TryGetValue(pid, out name) || string.IsNullOrEmpty(name))
        {
            name = "PID " + pid;
        }
        bool isProtected = pid <= 4 || ProtectedNames.Contains(name);
        uint sess = 0;
        bool sameSession = ProcessIdToSessionId((uint)pid, out sess) && sess == currentSession;
        long startTicks = 0;
        bool sameUser = false;
        bool critical = true;

        IntPtr hProc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (hProc != IntPtr.Zero)
        {
            try
            {
                long c, e, k, u;
                if (GetProcessTimes(hProc, out c, out e, out k, out u)) startTicks = c;
                var procSid = GetProcessUserSid(hProc);
                sameUser = procSid != null && currentSid != null && procSid.Equals(currentSid);
                critical = CheckCriticalFailClosed(hProc);
            }
            finally
            {
                CloseHandle(hProc);
            }
        }

        bool killable = !isProtected && sameSession && sameUser && !critical && startTicks > 0;
        return new ProcMeta
        {
            Name = Trunc(name, 64),
            StartTicks = startTicks,
            SameUser = sameUser,
            SameSession = sameSession,
            Critical = critical,
            Protected = isProtected,
            Killable = killable
        };
    }

    public static string ListPorts(string filter, bool exactOnly)
    {
        filter = (filter ?? "").Trim();
        if (exactOnly && string.IsNullOrEmpty(filter))
        {
            return "{\"ok\":true,\"ports\":[]}";
        }

        bool isNum = false;
        int exactPort = -1;
        if (!string.IsNullOrEmpty(filter))
        {
            bool allDigits = true;
            for (int i = 0; i < filter.Length; i++)
            {
                if (filter[i] < '0' || filter[i] > '9') { allDigits = false; break; }
            }
            if (allDigits)
            {
                isNum = true;
                int parsed;
                if (!int.TryParse(filter, out parsed) || parsed < 1 || parsed > 65535)
                {
                    return "{\"ok\":true,\"ports\":[]}";
                }
                exactPort = parsed;
            }
        }

        var nameMap = new Dictionary<int, string>();
        foreach (var p in Process.GetProcesses())
        {
            try { nameMap[p.Id] = p.ProcessName; } catch { }
            finally { p.Dispose(); }
        }

        var currentSid = GetCurrentUserSid();
        uint currentSession = (uint)Process.GetCurrentProcess().SessionId;
        var metaCache = new Dictionary<int, ProcMeta>();
        var listeners = EnumListeners();
        var seen = new HashSet<string>();
        var matched = new List<Tuple<int, ListenEntry, ProcMeta>>();

        foreach (var item in listeners)
        {
            string dedup = item.Port + "/" + item.Pid;
            if (!seen.Add(dedup)) continue;

            ProcMeta meta;
            if (!metaCache.TryGetValue(item.Pid, out meta))
            {
                meta = InspectProcess(item.Pid, currentSid, currentSession, nameMap);
                metaCache[item.Pid] = meta;
            }

            if (!string.IsNullOrEmpty(filter))
            {
                if (isNum)
                {
                    if (exactOnly)
                    {
                        if (item.Port != exactPort) continue;
                    }
                    else
                    {
                        if (item.Port != exactPort && !item.Port.ToString().StartsWith(filter, StringComparison.Ordinal)) continue;
                    }
                }
                else
                {
                    if (exactOnly)
                    {
                        if (!meta.Name.Equals(filter, StringComparison.OrdinalIgnoreCase)) continue;
                    }
                    else
                    {
                        if (meta.Name.IndexOf(filter, StringComparison.OrdinalIgnoreCase) < 0) continue;
                    }
                }
            }

            int rank = (isNum && item.Port == exactPort) ? 0 : 1;
            matched.Add(Tuple.Create(rank, item, meta));
        }

        matched.Sort((a, b) =>
        {
            int c = a.Item1.CompareTo(b.Item1);
            if (c != 0) return c;
            c = a.Item2.Port.CompareTo(b.Item2.Port);
            if (c != 0) return c;
            return a.Item2.Pid.CompareTo(b.Item2.Pid);
        });

        int take = Math.Min(12, matched.Count);
        var sb = new StringBuilder();
        sb.Append("{\"ok\":true,\"ports\":[");
        for (int i = 0; i < take; i++)
        {
            var e = matched[i].Item2;
            var m = matched[i].Item3;
            if (i > 0) sb.Append(',');
            sb.Append("{\"port\":").Append(e.Port)
              .Append(",\"pid\":").Append(e.Pid)
              .Append(",\"name\":\"").Append(JsonEsc(m.Name))
              .Append("\",\"addr\":\"").Append(JsonEsc(e.Addr))
              .Append("\",\"startTicks\":\"").Append(m.StartTicks)
              .Append("\",\"killable\":").Append(m.Killable ? "true" : "false")
              .Append(",\"proto\":\"TCP\"}");
        }
        sb.Append("]}");
        return sb.ToString();
    }

    public static string SafeKill(string pidStr, string portStr, string ticksStr)
    {
        int pid, port;
        long expectedTicks;
        if (!int.TryParse(pidStr, out pid) || pid <= 4)
            return "{\"ok\":false,\"error\":\"invalid_pid\"}";
        if (!int.TryParse(portStr, out port) || port < 1 || port > 65535)
            return "{\"ok\":false,\"error\":\"invalid_port\"}";
        if (!long.TryParse(ticksStr, out expectedTicks) || expectedTicks <= 0)
            return "{\"ok\":false,\"error\":\"invalid_identity\"}";
        if (pid == Process.GetCurrentProcess().Id)
            return "{\"ok\":false,\"error\":\"protected_process\"}";

        string procName = "";
        try
        {
            using (var p = Process.GetProcessById(pid))
            {
                procName = p.ProcessName ?? "";
            }
        }
        catch
        {
            return "{\"ok\":false,\"error\":\"process_not_found\"}";
        }

        if (string.IsNullOrEmpty(procName) || ProtectedNames.Contains(procName))
            return "{\"ok\":false,\"error\":\"protected_process\"}";

        uint procSess;
        uint curSess = (uint)Process.GetCurrentProcess().SessionId;
        if (!ProcessIdToSessionId((uint)pid, out procSess) || procSess != curSess)
            return "{\"ok\":false,\"error\":\"wrong_session\"}";

        // Pin process handle with QUERY_LIMITED + TERMINATE before re-validating identity to prevent PID reuse race
        IntPtr hProc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE, false, pid);
        if (hProc == IntPtr.Zero)
            return "{\"ok\":false,\"error\":\"access_denied\"}";

        try
        {
            long c, e, k, u;
            if (!GetProcessTimes(hProc, out c, out e, out k, out u) || c != expectedTicks)
                return "{\"ok\":false,\"error\":\"pid_reused\"}";

            var curSid = GetCurrentUserSid();
            var procSid = GetProcessUserSid(hProc);
            if (curSid == null || procSid == null || !procSid.Equals(curSid))
                return "{\"ok\":false,\"error\":\"not_current_user\"}";

            if (CheckCriticalFailClosed(hProc))
                return "{\"ok\":false,\"error\":\"critical_process\"}";

            bool ownsPort = false;
            foreach (var l in EnumListeners())
            {
                if (l.Pid == pid && l.Port == port) { ownsPort = true; break; }
            }
            if (!ownsPort)
                return "{\"ok\":false,\"error\":\"port_not_owned\"}";

            if (!TerminateProcess(hProc, 1))
                return "{\"ok\":false,\"error\":\"kill_failed\"}";

            return "{\"ok\":true,\"pid\":" + pid + ",\"port\":" + port + ",\"name\":\"" + JsonEsc(Trunc(procName, 64)) + "\"}";
        }
        finally
        {
            CloseHandle(hProc);
        }
    }

    static int NextUnbiased(RandomNumberGenerator rng, int bound)
    {
        if (bound <= 1) return 0;
        int limit = 256 - (256 % bound);
        byte[] b = new byte[1];
        while (true)
        {
            rng.GetBytes(b);
            if (b[0] < limit) return b[0] % bound;
        }
    }

    static string GeneratePassword(RandomNumberGenerator rng, int len, bool withSymbols)
    {
        const string UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
        const string LOWER = "abcdefghijkmnopqrstuvwxyz";
        const string DIGIT = "23456789";
        const string SYM = "!@#$%^&*-_+=";
        string all = withSymbols ? (UPPER + LOWER + DIGIT + SYM) : (UPPER + LOWER + DIGIT);

        char[] chars = new char[len];
        int idx = 0;
        chars[idx++] = UPPER[NextUnbiased(rng, UPPER.Length)];
        chars[idx++] = LOWER[NextUnbiased(rng, LOWER.Length)];
        chars[idx++] = DIGIT[NextUnbiased(rng, DIGIT.Length)];
        if (withSymbols) chars[idx++] = SYM[NextUnbiased(rng, SYM.Length)];
        while (idx < len)
        {
            chars[idx++] = all[NextUnbiased(rng, all.Length)];
        }
        for (int i = len - 1; i > 0; i--)
        {
            int j = NextUnbiased(rng, i + 1);
            char tmp = chars[i];
            chars[i] = chars[j];
            chars[j] = tmp;
        }
        return new string(chars);
    }

    public static string GenerateRandom(string kind, string lenStr)
    {
        using (var rng = RandomNumberGenerator.Create())
        {
            if (string.Equals(kind, "uuid", StringComparison.OrdinalIgnoreCase))
            {
                byte[] b = new byte[16];
                rng.GetBytes(b);
                b[6] = (byte)((b[6] & 0x0F) | 0x40);
                b[8] = (byte)((b[8] & 0x3F) | 0x80);
                string hex = BitConverter.ToString(b).Replace("-", "").ToLowerInvariant();
                string uuid = hex.Substring(0, 8) + "-" + hex.Substring(8, 4) + "-" + hex.Substring(12, 4) + "-" + hex.Substring(16, 4) + "-" + hex.Substring(20, 12);
                return "{\"ok\":true,\"uuid\":\"" + uuid + "\"}";
            }
            if (string.Equals(kind, "pwd", StringComparison.OrdinalIgnoreCase))
            {
                int len;
                if (!int.TryParse(lenStr, out len) || len < 8 || len > 64)
                    return "{\"ok\":false,\"error\":\"invalid_len\"}";
                string strong = GeneratePassword(rng, len, true);
                string alnum = GeneratePassword(rng, len, false);
                return "{\"ok\":true,\"strong\":\"" + JsonEsc(strong) + "\",\"alnum\":\"" + JsonEsc(alnum) + "\"}";
            }
            return "{\"ok\":false,\"error\":\"invalid_kind\"}";
        }
    }

    public static string ListIps()
    {
        var parts = new List<string>();
        foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (ni.OperationalStatus != OperationalStatus.Up) continue;
            if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
            foreach (var ua in ni.GetIPProperties().UnicastAddresses)
            {
                if (ua.Address.AddressFamily == AddressFamily.InterNetwork)
                {
                    string ip = ua.Address.ToString();
                    if (!ip.StartsWith("169.254.", StringComparison.Ordinal))
                    {
                        parts.Add("{\"iface\":\"" + JsonEsc(Trunc(ni.Name, 64)) + "\",\"ip\":\"" + JsonEsc(ip) + "\"}");
                    }
                }
            }
        }
        return "{\"ok\":true,\"ips\":[" + string.Join(",", parts.ToArray()) + "]}";
    }
}
'@

if (-not ('DeskGlazeDevCtl' -as [type])) {
    Add-Type -TypeDefinition $code -Language CSharp
}

function Decode-Arg([string]$s) {
    if ([string]::IsNullOrEmpty($s)) { return '' }
    if ($s.StartsWith('b64:')) {
        $b = $s.Substring(4).Replace('-', '+').Replace('_', '/')
        switch ($b.Length % 4) {
            2 { $b += '==' }
            3 { $b += '=' }
            1 { return '' }
        }
        try {
            return [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($b))
        } catch {
            return ''
        }
    }
    return $s
}

$a1 = Decode-Arg $Arg1
$a2 = Decode-Arg $Arg2
$a3 = Decode-Arg $Arg3

try {
    switch ($Cmd.ToLowerInvariant()) {
        'ports' {
            [DeskGlazeDevCtl]::ListPorts($a1, $false)
        }
        'ports-exact' {
            [DeskGlazeDevCtl]::ListPorts($a1, $true)
        }
        'kill' {
            [DeskGlazeDevCtl]::SafeKill($a1, $a2, $a3)
        }
        'rand' {
            [DeskGlazeDevCtl]::GenerateRandom($a1, $a2)
        }
        'ip' {
            [DeskGlazeDevCtl]::ListIps()
        }
        default {
            '{"ok":false,"error":"usage"}'
        }
    }
} catch {
    '{"ok":false,"error":"internal_error"}'
}
