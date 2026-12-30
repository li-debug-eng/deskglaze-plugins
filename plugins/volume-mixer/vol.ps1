param(
    [string]$Cmd = 'status',
    [string]$Arg1 = '',
    [string]$Arg2 = '',
    [string]$Arg3 = ''
)

if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') {
    '{"ok":false,"error":"constrained_language"}'
    exit 0
}

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

$code = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

public static class DeskGlazeVolCtl
{
    const int MAX_UTF8_BYTES = 56000;
    const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
    const string SYS_KEY = "sys:system";
    const string APP_KEY_PREFIX = "app:";

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class MMDeviceEnumerator { }

    [StructLayout(LayoutKind.Sequential)]
    struct PROPERTYKEY { public Guid fmtid; public uint pid; }

    [StructLayout(LayoutKind.Sequential)]
    struct PROPVARIANT { public ushort vt; public ushort r1, r2, r3; public IntPtr p; public IntPtr p2; }

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, uint dwStateMask, out IMMDeviceCollection ppDevices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
        [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);
    }

    [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceCollection
    {
        [PreserveSig] int GetCount(out uint pcDevices);
        [PreserveSig] int Item(uint nDevice, out IMMDevice ppDevice);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, uint dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
        [PreserveSig] int OpenPropertyStore(uint stgmAccess, out IPropertyStore ppProperties);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
        [PreserveSig] int GetState(out uint pdwState);
    }

    [Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore
    {
        [PreserveSig] int GetCount(out uint cProps);
        [PreserveSig] int GetAt(uint iProp, out PROPERTYKEY pkey);
        [PreserveSig] int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
    }

    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume
    {
        int RegisterControlChangeNotify(IntPtr pNotify);
        int UnregisterControlChangeNotify(IntPtr pNotify);
        int GetChannelCount(out uint pnChannelCount);
        int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
        [PreserveSig] int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
        int GetMasterVolumeLevel(out float pfLevelDB);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float pfLevel);
        int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
        int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
        int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
        int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
    }

    [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionManager2
    {
        int NotImpl1();
        int NotImpl2();
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
    }

    [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int SessionCount);
        [PreserveSig] int GetSession(int SessionCount, out IAudioSessionControl Session);
    }

    [Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionControl
    {
        [PreserveSig] int GetState(out int pRetVal);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
        int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
        int GetGroupingParam(out Guid pRetVal);
        int SetGroupingParam(ref Guid Override, ref Guid EventContext);
        int RegisterAudioSessionNotification(IntPtr NewNotifications);
        int UnregisterAudioSessionNotification(IntPtr NewNotifications);
    }

    [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionControl2
    {
        [PreserveSig] int GetState(out int pRetVal);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
        int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
        int GetGroupingParam(out Guid pRetVal);
        int SetGroupingParam(ref Guid Override, ref Guid EventContext);
        int RegisterAudioSessionNotification(IntPtr NewNotifications);
        int UnregisterAudioSessionNotification(IntPtr NewNotifications);
        [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetProcessId(out uint pRetVal);
        [PreserveSig] int IsSystemSoundsSession();
        int SetDuckingPreference([MarshalAs(UnmanagedType.Bool)] bool optOut);
    }

    [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISimpleAudioVolume
    {
        [PreserveSig] int SetMasterVolume(float fLevel, ref Guid EventContext);
        [PreserveSig] int GetMasterVolume(out float pfLevel);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid EventContext);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
    }

    [ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")]
    class PolicyConfigClient { }

    [Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPolicyConfig
    {
        [PreserveSig] int m1(); [PreserveSig] int m2(); [PreserveSig] int m3(); [PreserveSig] int m4(); [PreserveSig] int m5();
        [PreserveSig] int m6(); [PreserveSig] int m7(); [PreserveSig] int m8(); [PreserveSig] int m9(); [PreserveSig] int m10();
        [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string wszDeviceId, int role);
    }

    [DllImport("ole32.dll")]
    static extern int PropVariantClear(ref PROPVARIANT pvar);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool QueryFullProcessImageNameW(IntPtr hProcess, uint dwFlags, StringBuilder lpExeName, ref uint lpdwSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    class OutputItem
    {
        public string Id;
        public string Name;
        public string Kind;
        public bool IsDefault;
        public bool AllRolesDefault;
    }

    class AppGroup
    {
        public string Key;
        public string Name;
        public int NameRank; // 0=raw proc, 1=session display, 2=file desc
        public bool NameActive;
        public int Vol;
        public bool Mute;
        public bool HasMutedSession;
        public bool Active;
        public bool Sys;
        public bool HasActiveVol;
    }

    class ProcKeyEntry
    {
        public bool Valid;
        public string ProcKey;
        public string RawName;
        public string ImagePath;
    }

    class ProcMetaEntry
    {
        public bool Valid;
        public string AppKey;
        public string FileDesc;
        public string RawName;
    }

    static bool IsDisallowedLabelChar(char c)
    {
        if (c < 0x20 || (c >= 0x7F && c <= 0x9F)) return true;
        if (c == '\u061C' || c == '\u200E' || c == '\u200F') return true;
        if (c >= '\u2028' && c <= '\u202E') return true;
        if (c >= '\u2066' && c <= '\u2069') return true;
        return false;
    }

    static string SanitizeLabel(string s, int maxLen)
    {
        if (string.IsNullOrEmpty(s)) return "";
        var sb = new StringBuilder(Math.Min(s.Length, maxLen));
        for (int i = 0; i < s.Length; i++)
        {
            char c = s[i];
            if (IsDisallowedLabelChar(c)) continue;
            sb.Append(c);
            if (sb.Length >= maxLen) break;
        }
        return sb.ToString().Trim();
    }

    static bool IsNoReparseSegment(string p, Dictionary<string, bool> attrCache)
    {
        bool ok;
        if (attrCache != null && attrCache.TryGetValue(p, out ok)) return ok;
        ok = false;
        try
        {
            FileAttributes attrs = File.GetAttributes(p);
            ok = ((attrs & FileAttributes.ReparsePoint) == 0);
        }
        catch
        {
            ok = false;
        }
        if (attrCache != null) attrCache[p] = ok;
        return ok;
    }

    static bool IsLocalFixedNoReparsePath(string path, Dictionary<char, bool> driveCache, Dictionary<string, bool> attrCache)
    {
        if (string.IsNullOrEmpty(path) || path.Length < 3) return false;
        if (path[0] == '\\') return false;
        char d = char.ToUpperInvariant(path[0]);
        if (d < 'A' || d > 'Z' || path[1] != ':' || path[2] != '\\') return false;

        bool isFixed;
        if (driveCache == null || !driveCache.TryGetValue(d, out isFixed))
        {
            isFixed = false;
            try
            {
                var di = new DriveInfo(d.ToString());
                isFixed = (di.DriveType == DriveType.Fixed);
            }
            catch
            {
                isFixed = false;
            }
            if (driveCache != null) driveCache[d] = isFixed;
        }
        if (!isFixed) return false;

        string root = path.Substring(0, 3);
        if (!IsNoReparseSegment(root, attrCache)) return false;

        string rel = path.Substring(3);
        if (rel.Length == 0) return false;
        string[] segs = rel.Split('\\');
        string cur = root;
        for (int i = 0; i < segs.Length; i++)
        {
            string seg = segs[i];
            if (string.IsNullOrEmpty(seg) || seg == "." || seg == "..") return false;
            cur = Path.Combine(cur, seg);
            if (!IsNoReparseSegment(cur, attrCache)) return false;
        }
        return true;
    }

    static bool IsBetterLabel(int candRank, bool candActive, string candName, int curRank, bool curActive, string curName)
    {
        if (string.IsNullOrEmpty(candName)) return false;
        if (string.IsNullOrEmpty(curName)) return true;
        if (candRank != curRank) return candRank > curRank;
        if (candActive != curActive) return candActive;
        return string.CompareOrdinal(candName, curName) < 0;
    }

    static void ReadDeviceMetadata(IMMDevice d, out string friendlyName, out string kind)
    {
        friendlyName = "";
        kind = "speaker";
        try
        {
            IPropertyStore ps;
            if (d.OpenPropertyStore(0, out ps) < 0 || ps == null) return;

            var pkName = new PROPERTYKEY { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };
            PROPVARIANT pvName;
            if (ps.GetValue(ref pkName, out pvName) >= 0)
            {
                if (pvName.vt == 31 && pvName.p != IntPtr.Zero)
                    friendlyName = SanitizeLabel(Marshal.PtrToStringUni(pvName.p) ?? "", 80);
                PropVariantClear(ref pvName);
            }

            // PKEY_AudioEndpoint_FormFactor: 3=Headphones, 5=Headset, 6=Handset, 9=DigitalAudioDisplayDevice
            var pkForm = new PROPERTYKEY { fmtid = new Guid("1da5d803-d492-4edd-8c23-e0c0ffee7f0e"), pid = 0 };
            PROPVARIANT pvForm;
            if (ps.GetValue(ref pkForm, out pvForm) >= 0)
            {
                if (pvForm.vt == 19)
                {
                    uint ff = (uint)(pvForm.p.ToInt64() & 0xFFFFFFFFL);
                    if (ff == 3 || ff == 5 || ff == 6) kind = "headset";
                    else if (ff == 9) kind = "display";
                }
                PropVariantClear(ref pvForm);
            }
        }
        catch { }
    }

    static string GetProcessImagePath(uint pid)
    {
        if (pid == 0) return null;
        IntPtr h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (h == IntPtr.Zero) return null;
        try
        {
            uint size = 1024;
            var sb = new StringBuilder((int)size);
            if (QueryFullProcessImageNameW(h, 0, sb, ref size))
                return sb.ToString();
            if (Marshal.GetLastWin32Error() == 122)
            {
                size = 32768;
                sb = new StringBuilder((int)size);
                if (QueryFullProcessImageNameW(h, 0, sb, ref size))
                    return sb.ToString();
            }
            return null;
        }
        catch
        {
            return null;
        }
        finally
        {
            CloseHandle(h);
        }
    }

    static bool GetProcessKeyCached(uint pid, Dictionary<uint, ProcKeyEntry> keyCache, out string procKey, out string rawName, out string imagePath)
    {
        procKey = "";
        rawName = "";
        imagePath = null;
        if (pid == 0) return false;

        ProcKeyEntry cached;
        if (keyCache != null && keyCache.TryGetValue(pid, out cached))
        {
            if (!cached.Valid) return false;
            procKey = cached.ProcKey;
            rawName = cached.RawName;
            imagePath = cached.ImagePath;
            return true;
        }

        bool ok = false;
        try
        {
            string path = GetProcessImagePath(pid);
            if (!string.IsNullOrEmpty(path))
            {
                imagePath = path;
                string pn = Path.GetFileNameWithoutExtension(path);
                if (!string.IsNullOrEmpty(pn))
                {
                    rawName = SanitizeLabel(pn, 80);
                    procKey = pn.ToLowerInvariant();
                    ok = !string.IsNullOrEmpty(procKey);
                }
            }
        }
        catch { }

        if (!ok)
        {
            try
            {
                using (var p = Process.GetProcessById((int)pid))
                {
                    string pn = p.ProcessName ?? "";
                    if (!string.IsNullOrEmpty(pn))
                    {
                        rawName = SanitizeLabel(pn, 80);
                        procKey = pn.ToLowerInvariant();
                        ok = !string.IsNullOrEmpty(procKey);
                    }
                }
            }
            catch { }
        }

        if (keyCache != null)
        {
            keyCache[pid] = new ProcKeyEntry
            {
                Valid = ok,
                ProcKey = procKey,
                RawName = rawName,
                ImagePath = imagePath
            };
        }
        return ok;
    }

    static string CleanSessionDisplayName(string s)
    {
        string clean = SanitizeLabel(s, 48);
        if (clean.Length == 0) return "";
        if (clean[0] == '@' || clean.IndexOf('%') >= 0 || clean.IndexOf('\\') >= 0) return "";
        return clean;
    }

    static bool GetProcessInfo(
        uint pid,
        string sessionDisplayName,
        Dictionary<uint, ProcKeyEntry> keyCache,
        Dictionary<uint, ProcMetaEntry> metaCache,
        Dictionary<char, bool> driveCache,
        Dictionary<string, bool> attrCache,
        out string appKey,
        out string displayName,
        out int nameRank)
    {
        appKey = "";
        displayName = "";
        nameRank = 0;
        if (pid == 0) return false;

        ProcMetaEntry meta = null;
        if (metaCache == null || !metaCache.TryGetValue(pid, out meta))
        {
            string procKey, rawName, path;
            if (!GetProcessKeyCached(pid, keyCache, out procKey, out rawName, out path))
            {
                if (metaCache != null) metaCache[pid] = new ProcMetaEntry { Valid = false };
                return false;
            }

            string fileDesc = "";
            try
            {
                if (IsLocalFixedNoReparsePath(path, driveCache, attrCache) && File.Exists(path))
                {
                    var fv = FileVersionInfo.GetVersionInfo(path);
                    string desc = SanitizeLabel(fv.FileDescription ?? "", 48);
                    if (string.IsNullOrEmpty(desc)) desc = SanitizeLabel(fv.ProductName ?? "", 48);
                    fileDesc = desc;
                }
            }
            catch { }

            meta = new ProcMetaEntry
            {
                Valid = true,
                AppKey = APP_KEY_PREFIX + procKey,
                FileDesc = fileDesc,
                RawName = !string.IsNullOrEmpty(rawName) ? rawName : procKey
            };
            if (metaCache != null) metaCache[pid] = meta;
        }

        if (meta == null || !meta.Valid) return false;
        appKey = meta.AppKey;
        if (!string.IsNullOrEmpty(meta.FileDesc))
        {
            displayName = meta.FileDesc;
            nameRank = 2;
            return true;
        }

        string cleanSessName = CleanSessionDisplayName(sessionDisplayName);
        if (!string.IsNullOrEmpty(cleanSessName))
        {
            displayName = cleanSessName;
            nameRank = 1;
            return true;
        }

        displayName = meta.RawName;
        nameRank = 0;
        return true;
    }

    static string ComputeOutputsSignature(string def0, string def1, string def2, List<string> outputIds)
    {
        var sorted = new List<string>(outputIds);
        sorted.Sort(StringComparer.Ordinal);
        var sb = new StringBuilder();
        sb.Append(def0 ?? "");
        sb.Append('|');
        sb.Append(def1 ?? "");
        sb.Append('|');
        sb.Append(def2 ?? "");
        for (int i = 0; i < sorted.Count; i++)
        {
            sb.Append('|');
            sb.Append(sorted[i]);
        }
        using (var sha = SHA256.Create())
        {
            byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(sb.ToString()));
            var hex = new StringBuilder(16);
            for (int i = 0; i < 8; i++) hex.Append(hash[i].ToString("x2"));
            return hex.ToString();
        }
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

    static bool TryDecodeArg(string s, out string value)
    {
        value = "";
        if (string.IsNullOrEmpty(s)) return true;
        if (s.StartsWith("b64:", StringComparison.Ordinal))
        {
            string raw = s.Substring(4);
            if (raw.Length == 0 || (raw.Length % 4) == 1) return false;
            for (int i = 0; i < raw.Length; i++)
            {
                char ch = raw[i];
                bool okChar = (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '-' || ch == '_';
                if (!okChar) return false;
            }
            string b = raw.Replace('-', '+').Replace('_', '/');
            int rem = b.Length % 4;
            if (rem == 2) b += "==";
            else if (rem == 3) b += "=";
            try
            {
                byte[] bytes = Convert.FromBase64String(b);
                string canonical = Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
                if (!string.Equals(canonical, raw, StringComparison.Ordinal)) return false;
                string decoded = new UTF8Encoding(false, true).GetString(bytes);
                if (decoded.IndexOf('\0') >= 0) return false;
                value = decoded;
                return true;
            }
            catch
            {
                value = "";
                return false;
            }
        }
        if (s.IndexOf('\0') >= 0) return false;
        value = s;
        return true;
    }

    static bool TryParseBoolFlag(string s, out bool val)
    {
        val = false;
        if (string.Equals(s, "1", StringComparison.Ordinal) || string.Equals(s, "true", StringComparison.OrdinalIgnoreCase))
        {
            val = true;
            return true;
        }
        if (string.Equals(s, "0", StringComparison.Ordinal) || string.Equals(s, "false", StringComparison.OrdinalIgnoreCase))
        {
            val = false;
            return true;
        }
        return false;
    }

    static string GetDefaultEndpointId(IMMDeviceEnumerator en, int role)
    {
        IMMDevice dev;
        if (en.GetDefaultAudioEndpoint(0, role, out dev) < 0 || dev == null) return "";
        string id;
        return dev.GetId(out id) >= 0 && !string.IsNullOrEmpty(id) ? id : "";
    }

    static IMMDevice GetExplicitEndpoint(IMMDeviceEnumerator en, string endpointId)
    {
        if (string.IsNullOrEmpty(endpointId)) return null;
        IMMDevice dev;
        if (en.GetDevice(endpointId, out dev) < 0 || dev == null) return null;
        uint devState;
        if (dev.GetState(out devState) < 0 || devState != 1) return null;
        return dev;
    }

    public static string GetBrief(string helperPath)
    {
        var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDevice def = null;
        string defId0 = "";
        string defId1 = GetDefaultEndpointId(en, 1);
        string defId2 = GetDefaultEndpointId(en, 2);
        string outputName = "";
        string outputKind = "speaker";
        bool hasEndpoint = false;
        bool masterAvailable = false;
        int masterVol = 0;
        bool masterMute = false;
        int outputsCount = 0;
        int activeApps = 0;
        var outputIds = new List<string>();

        if (en.GetDefaultAudioEndpoint(0, 0, out def) >= 0 && def != null)
        {
            if (def.GetId(out defId0) >= 0 && !string.IsNullOrEmpty(defId0))
            {
                hasEndpoint = true;
                ReadDeviceMetadata(def, out outputName, out outputKind);
            }
            Guid epVolIid = typeof(IAudioEndpointVolume).GUID;
            object volObj;
            if (def.Activate(ref epVolIid, 23, IntPtr.Zero, out volObj) >= 0 && volObj != null)
            {
                var epv = (IAudioEndpointVolume)volObj;
                float lv;
                bool mu;
                if (epv.GetMasterVolumeLevelScalar(out lv) >= 0 && epv.GetMute(out mu) >= 0)
                {
                    masterVol = Math.Max(0, Math.Min(100, (int)Math.Round(lv * 100.0)));
                    masterMute = mu;
                    masterAvailable = true;
                }
            }
        }

        IMMDeviceCollection col;
        if (en.EnumAudioEndpoints(0, 1, out col) >= 0 && col != null)
        {
            uint cnt;
            if (col.GetCount(out cnt) >= 0)
            {
                for (uint i = 0; i < cnt; i++)
                {
                    IMMDevice d;
                    if (col.Item(i, out d) < 0 || d == null) continue;
                    string id;
                    if (d.GetId(out id) < 0 || string.IsNullOrEmpty(id)) continue;
                    outputIds.Add(id);
                }
                outputsCount = outputIds.Count;
            }
        }
        string outputsSig = ComputeOutputsSignature(defId0, defId1, defId2, outputIds);

        if (def != null && hasEndpoint)
        {
            Guid mgrIid = typeof(IAudioSessionManager2).GUID;
            object mgrObj;
            if (def.Activate(ref mgrIid, 23, IntPtr.Zero, out mgrObj) >= 0 && mgrObj != null)
            {
                var mgr = (IAudioSessionManager2)mgrObj;
                IAudioSessionEnumerator se;
                if (mgr.GetSessionEnumerator(out se) >= 0 && se != null)
                {
                    int sc;
                    if (se.GetCount(out sc) >= 0)
                    {
                        var keyCache = new Dictionary<uint, ProcKeyEntry>();
                        var activeKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                        for (int i = 0; i < sc; i++)
                        {
                            IAudioSessionControl sBase;
                            if (se.GetSession(i, out sBase) < 0 || sBase == null) continue;
                            var s = sBase as IAudioSessionControl2;
                            if (s == null) continue;
                            int st;
                            if (s.GetState(out st) < 0 || st != 1) continue;
                            int sysHr = s.IsSystemSoundsSession();
                            if (sysHr != 1) continue; // only S_FALSE (1) is an ordinary app session
                            uint pid;
                            if (s.GetProcessId(out pid) < 0) continue;
                            string procKey, raw, imgPath;
                            if (!GetProcessKeyCached(pid, keyCache, out procKey, out raw, out imgPath)) continue;
                            if (procKey == "deskglaze") continue;
                            activeKeys.Add(procKey);
                        }
                        activeApps = activeKeys.Count;
                    }
                }
            }
        }

        string helperPart = !string.IsNullOrEmpty(helperPath) ? ",\"helper\":\"" + JsonEsc(helperPath) + "\"" : "";
        return "{\"ok\":true" + helperPart
            + ",\"hasEndpoint\":" + (hasEndpoint ? "true" : "false")
            + ",\"masterAvailable\":" + (masterAvailable ? "true" : "false")
            + ",\"endpointId\":\"" + JsonEsc(defId0)
            + "\",\"outputKind\":\"" + outputKind
            + "\",\"outputName\":\"" + JsonEsc(outputName)
            + "\",\"outputsCount\":" + outputsCount
            + ",\"outputsSig\":\"" + outputsSig
            + "\",\"activeApps\":" + activeApps
            + ",\"master\":{\"vol\":" + masterVol + ",\"mute\":" + (masterMute ? "true" : "false") + "}}";
    }

    public static string GetStatus(bool activeOnly, bool syncCalls, string helperPath)
    {
        var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDevice def = null;
        string defId0 = "";
        string defId1 = GetDefaultEndpointId(en, 1);
        string defId2 = GetDefaultEndpointId(en, 2);
        string defName = "";
        string defKind = "speaker";
        bool hasEndpoint = false;
        bool masterAvailable = false;
        int masterVol = 0;
        bool masterMute = false;

        if (en.GetDefaultAudioEndpoint(0, 0, out def) >= 0 && def != null)
        {
            if (def.GetId(out defId0) >= 0 && !string.IsNullOrEmpty(defId0))
            {
                hasEndpoint = true;
                ReadDeviceMetadata(def, out defName, out defKind);
            }
            Guid epVolIid = typeof(IAudioEndpointVolume).GUID;
            object volObj;
            if (def.Activate(ref epVolIid, 23, IntPtr.Zero, out volObj) >= 0 && volObj != null)
            {
                var epv = (IAudioEndpointVolume)volObj;
                float lv;
                bool mu;
                if (epv.GetMasterVolumeLevelScalar(out lv) >= 0 && epv.GetMute(out mu) >= 0)
                {
                    masterVol = Math.Max(0, Math.Min(100, (int)Math.Round(lv * 100.0)));
                    masterMute = mu;
                    masterAvailable = true;
                }
            }
        }

        var outputs = new List<OutputItem>();
        var allOutputIds = new List<string>();
        IMMDeviceCollection col;
        if (en.EnumAudioEndpoints(0, 1, out col) >= 0 && col != null)
        {
            uint cnt;
            if (col.GetCount(out cnt) >= 0)
            {
                for (uint i = 0; i < cnt; i++)
                {
                    IMMDevice d;
                    if (col.Item(i, out d) < 0 || d == null) continue;
                    string id;
                    if (d.GetId(out id) < 0 || string.IsNullOrEmpty(id)) continue;
                    allOutputIds.Add(id);
                    string fname, kind;
                    ReadDeviceMetadata(d, out fname, out kind);
                    string name = !string.IsNullOrEmpty(fname) ? fname : SanitizeLabel(id, 80);
                    bool isDef = hasEndpoint && id == defId0;
                    bool allDef = isDef && id == defId1 && (!syncCalls || id == defId2);
                    outputs.Add(new OutputItem
                    {
                        Id = id,
                        Name = name,
                        Kind = kind,
                        IsDefault = isDef,
                        AllRolesDefault = allDef
                    });
                }
            }
        }
        string outputsSig = ComputeOutputsSignature(defId0, defId1, defId2, allOutputIds);
        outputs.Sort((a, b) =>
        {
            int c = b.IsDefault.CompareTo(a.IsDefault);
            if (c != 0) return c;
            int n = string.Compare(a.Name, b.Name, StringComparison.OrdinalIgnoreCase);
            if (n != 0) return n;
            return string.Compare(a.Id, b.Id, StringComparison.Ordinal);
        });
        int outputsTotal = outputs.Count;
        if (outputs.Count > 24) outputs = outputs.GetRange(0, 24);

        var groups = new Dictionary<string, AppGroup>(StringComparer.OrdinalIgnoreCase);
        var keyCache = new Dictionary<uint, ProcKeyEntry>();
        var metaCache = new Dictionary<uint, ProcMetaEntry>();
        var driveCache = new Dictionary<char, bool>();
        var attrCache = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
        if (def != null && hasEndpoint)
        {
            Guid mgrIid = typeof(IAudioSessionManager2).GUID;
            object mgrObj;
            if (def.Activate(ref mgrIid, 23, IntPtr.Zero, out mgrObj) >= 0 && mgrObj != null)
            {
                var mgr = (IAudioSessionManager2)mgrObj;
                IAudioSessionEnumerator se;
                if (mgr.GetSessionEnumerator(out se) >= 0 && se != null)
                {
                    int sc;
                    if (se.GetCount(out sc) >= 0)
                    {
                        for (int i = 0; i < sc; i++)
                        {
                            IAudioSessionControl sBase;
                            if (se.GetSession(i, out sBase) < 0 || sBase == null) continue;
                            var s = sBase as IAudioSessionControl2;
                            if (s == null) continue;
                            int st;
                            if (s.GetState(out st) < 0 || st == 2) continue;

                            int sysHr = s.IsSystemSoundsSession();
                            if (sysHr != 0 && sysHr != 1) continue;
                            bool isSys = (sysHr == 0);

                            string key, name;
                            int nameRank = 2;
                            if (isSys)
                            {
                                key = SYS_KEY;
                                name = "System Sounds";
                            }
                            else
                            {
                                uint pid;
                                if (s.GetProcessId(out pid) < 0) continue;
                                string sessDisp = null;
                                try { s.GetDisplayName(out sessDisp); } catch { sessDisp = null; }
                                if (!GetProcessInfo(pid, sessDisp, keyCache, metaCache, driveCache, attrCache, out key, out name, out nameRank)) continue;
                                if (string.Equals(key, APP_KEY_PREFIX + "deskglaze", StringComparison.OrdinalIgnoreCase)) continue;
                            }

                            var sv = sBase as ISimpleAudioVolume;
                            if (sv == null) continue;
                            float lv;
                            bool mu;
                            if (sv.GetMasterVolume(out lv) < 0) lv = 0f;
                            if (sv.GetMute(out mu) < 0) mu = false;
                            int volPct = Math.Max(0, Math.Min(100, (int)Math.Round(lv * 100.0)));
                            bool active = (st == 1);
                            string cleanName = SanitizeLabel(name, 80);

                            AppGroup g;
                            if (!groups.TryGetValue(key, out g))
                            {
                                g = new AppGroup
                                {
                                    Key = key,
                                    Name = cleanName,
                                    NameRank = nameRank,
                                    NameActive = active,
                                    Vol = volPct,
                                    Mute = mu,
                                    HasMutedSession = mu,
                                    Active = active,
                                    Sys = isSys,
                                    HasActiveVol = active
                                };
                                groups[key] = g;
                            }
                            else
                            {
                                if (active && !g.HasActiveVol)
                                {
                                    g.Vol = volPct;
                                    g.Mute = mu;
                                    g.HasActiveVol = true;
                                }
                                else if (active || !g.HasActiveVol)
                                {
                                    g.Vol = Math.Max(g.Vol, volPct);
                                    g.Mute = g.Mute && mu;
                                }
                                if (IsBetterLabel(nameRank, active, cleanName, g.NameRank, g.NameActive, g.Name))
                                {
                                    g.Name = cleanName;
                                    g.NameRank = nameRank;
                                    g.NameActive = active;
                                }
                                g.HasMutedSession |= mu;
                                g.Active |= active;
                            }
                        }
                    }
                }
            }
        }

        var nonSysApps = new List<AppGroup>();
        AppGroup sysApp = null;
        int activeAppsUncapped = 0;
        int mutedAppsUncapped = 0;
        foreach (var g in groups.Values)
        {
            if (g.Sys)
            {
                sysApp = g;
                continue;
            }
            if (g.Active) activeAppsUncapped++;
            if (g.HasMutedSession) mutedAppsUncapped++;
            if (activeOnly && !g.Active) continue;
            nonSysApps.Add(g);
        }
        nonSysApps.Sort((a, b) =>
        {
            int c = b.Active.CompareTo(a.Active);
            if (c != 0) return c;
            int n = string.Compare(a.Name, b.Name, StringComparison.OrdinalIgnoreCase);
            if (n != 0) return n;
            return string.Compare(a.Key, b.Key, StringComparison.OrdinalIgnoreCase);
        });
        int appsTotal = nonSysApps.Count + (sysApp != null ? 1 : 0);
        int maxNonSys = sysApp != null ? 59 : 60;
        if (nonSysApps.Count > maxNonSys) nonSysApps = nonSysApps.GetRange(0, maxNonSys);
        var apps = new List<AppGroup>(nonSysApps);
        if (sysApp != null) apps.Add(sysApp);

        // Enforce strict UTF-8 byte budget (< 64 KB DeskGlaze pipe limit) without truncating keys or device IDs
        var sb = new StringBuilder();
        string helperPart = !string.IsNullOrEmpty(helperPath) ? ",\"helper\":\"" + JsonEsc(helperPath) + "\"" : "";
        string header = "{\"ok\":true" + helperPart
            + ",\"hasEndpoint\":" + (hasEndpoint ? "true" : "false")
            + ",\"masterAvailable\":" + (masterAvailable ? "true" : "false")
            + ",\"endpointId\":\"" + JsonEsc(defId0)
            + "\",\"outputKind\":\"" + defKind
            + "\",\"outputName\":\"" + JsonEsc(defName)
            + "\",\"outputsSig\":\"" + outputsSig
            + "\",\"activeApps\":" + activeAppsUncapped
            + ",\"mutedApps\":" + mutedAppsUncapped
            + ",\"master\":{\"vol\":" + masterVol + ",\"mute\":" + (masterMute ? "true" : "false")
            + "},\"outputsTotal\":" + outputsTotal
            + ",\"appsTotal\":" + appsTotal
            + ",\"outputs\":[";
        sb.Append(header);
        int usedBytes = Encoding.UTF8.GetByteCount(header) + 16; // reserve closing ],"apps":[]}

        int emittedOutputs = 0;
        for (int i = 0; i < outputs.Count; i++)
        {
            var o = outputs[i];
            string entry = (emittedOutputs > 0 ? "," : "")
                + "{\"id\":\"" + JsonEsc(o.Id)
                + "\",\"name\":\"" + JsonEsc(o.Name)
                + "\",\"kind\":\"" + o.Kind
                + "\",\"isDefault\":" + (o.IsDefault ? "true" : "false")
                + ",\"allRolesDefault\":" + (o.AllRolesDefault ? "true" : "false") + "}";
            int b = Encoding.UTF8.GetByteCount(entry);
            if (usedBytes + b > MAX_UTF8_BYTES) break;
            sb.Append(entry);
            usedBytes += b;
            emittedOutputs++;
        }

        sb.Append("],\"apps\":[");
        int emittedApps = 0;
        for (int i = 0; i < apps.Count; i++)
        {
            var a = apps[i];
            string entry = (emittedApps > 0 ? "," : "")
                + "{\"key\":\"" + JsonEsc(a.Key)
                + "\",\"name\":\"" + JsonEsc(a.Name)
                + "\",\"vol\":" + a.Vol
                + ",\"mute\":" + (a.Mute ? "true" : "false")
                + ",\"hasMuted\":" + (a.HasMutedSession ? "true" : "false")
                + ",\"active\":" + (a.Active ? "true" : "false")
                + ",\"sys\":" + (a.Sys ? "true" : "false") + "}";
            int b = Encoding.UTF8.GetByteCount(entry);
            if (usedBytes + b > MAX_UTF8_BYTES) break;
            sb.Append(entry);
            usedBytes += b;
            emittedApps++;
        }
        sb.Append("]}");
        return sb.ToString();
    }

    public static bool SetMaster(int volPct, bool hasVol, bool muteVal, bool hasMute, string endpointId)
    {
        if (!hasVol && !hasMute) return false;
        var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDevice def = GetExplicitEndpoint(en, endpointId);
        if (def == null) return false;
        Guid iid = typeof(IAudioEndpointVolume).GUID;
        object o;
        if (def.Activate(ref iid, 23, IntPtr.Zero, out o) < 0 || o == null) return false;
        var epv = (IAudioEndpointVolume)o;
        Guid ctx = Guid.Empty;
        bool ok = true;
        if (hasVol)
        {
            float f = Math.Max(0f, Math.Min(1f, volPct / 100f));
            if (epv.SetMasterVolumeLevelScalar(f, ref ctx) < 0)
            {
                ok = false;
            }
            else if (volPct > 0 && epv.SetMute(false, ref ctx) < 0)
            {
                ok = false;
            }
        }
        if (hasMute)
        {
            if (epv.SetMute(muteVal, ref ctx) < 0) ok = false;
        }
        return ok;
    }

    public static bool SetApp(string targetKey, int volPct, bool hasVol, bool muteVal, bool hasMute, string endpointId)
    {
        if ((!hasVol && !hasMute) || string.IsNullOrEmpty(targetKey)) return false;
        var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDevice def = GetExplicitEndpoint(en, endpointId);
        if (def == null) return false;
        Guid mgrIid = typeof(IAudioSessionManager2).GUID;
        object mgrObj;
        if (def.Activate(ref mgrIid, 23, IntPtr.Zero, out mgrObj) < 0 || mgrObj == null) return false;
        var mgr = (IAudioSessionManager2)mgrObj;
        IAudioSessionEnumerator se;
        if (mgr.GetSessionEnumerator(out se) < 0 || se == null) return false;
        int sc;
        if (se.GetCount(out sc) < 0) return false;
        int matched = 0;
        bool allOk = true;
        Guid ctx = Guid.Empty;
        var keyCache = new Dictionary<uint, ProcKeyEntry>();
        for (int i = 0; i < sc; i++)
        {
            IAudioSessionControl sBase;
            if (se.GetSession(i, out sBase) < 0 || sBase == null) { allOk = false; continue; }
            var s = sBase as IAudioSessionControl2;
            if (s == null) { allOk = false; continue; }
            int st;
            if (s.GetState(out st) < 0) { allOk = false; continue; }
            if (st == 2) continue;
            int sysHr = s.IsSystemSoundsSession();
            if (sysHr != 0 && sysHr != 1) { allOk = false; continue; }
            bool isSys = (sysHr == 0);
            string key;
            if (isSys)
            {
                key = SYS_KEY;
            }
            else
            {
                uint pid;
                if (s.GetProcessId(out pid) < 0) { allOk = false; continue; }
                string procKey, dummy, imgPath;
                if (!GetProcessKeyCached(pid, keyCache, out procKey, out dummy, out imgPath)) continue;
                key = APP_KEY_PREFIX + procKey;
            }
            if (!key.Equals(targetKey, StringComparison.OrdinalIgnoreCase)) continue;
            matched++;
            var sv = sBase as ISimpleAudioVolume;
            if (sv == null) { allOk = false; continue; }
            if (hasVol)
            {
                float f = Math.Max(0f, Math.Min(1f, volPct / 100f));
                if (sv.SetMasterVolume(f, ref ctx) < 0)
                {
                    allOk = false;
                }
                else if (volPct > 0 && sv.SetMute(false, ref ctx) < 0)
                {
                    allOk = false;
                }
            }
            if (hasMute)
            {
                if (sv.SetMute(muteVal, ref ctx) < 0) allOk = false;
            }
        }
        return matched > 0 && allOk;
    }

    public static string UnmuteAllApps(string endpointId)
    {
        var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDevice def = GetExplicitEndpoint(en, endpointId);
        if (def == null) return "{\"ok\":false,\"error\":\"invalid_endpoint\"}";
        Guid mgrIid = typeof(IAudioSessionManager2).GUID;
        object mgrObj;
        if (def.Activate(ref mgrIid, 23, IntPtr.Zero, out mgrObj) < 0 || mgrObj == null) return "{\"ok\":false}";
        var mgr = (IAudioSessionManager2)mgrObj;
        IAudioSessionEnumerator se;
        if (mgr.GetSessionEnumerator(out se) < 0 || se == null) return "{\"ok\":false}";
        int sc;
        if (se.GetCount(out sc) < 0) return "{\"ok\":false}";
        int changed = 0;
        int failed = 0;
        Guid ctx = Guid.Empty;
        var keyCache = new Dictionary<uint, ProcKeyEntry>();
        for (int i = 0; i < sc; i++)
        {
            IAudioSessionControl sBase;
            if (se.GetSession(i, out sBase) < 0 || sBase == null) { failed++; continue; }
            var s = sBase as IAudioSessionControl2;
            if (s == null) { failed++; continue; }
            int st;
            if (s.GetState(out st) < 0) { failed++; continue; }
            if (st == 2) continue;
            int sysHr = s.IsSystemSoundsSession();
            if (sysHr == 0) continue; // skip system sounds
            if (sysHr != 1) { failed++; continue; }
            uint pid;
            if (s.GetProcessId(out pid) < 0) { failed++; continue; }
            string procKey, dummy, imgPath;
            if (!GetProcessKeyCached(pid, keyCache, out procKey, out dummy, out imgPath)) { failed++; continue; }
            if (procKey == "deskglaze") continue;
            var sv = sBase as ISimpleAudioVolume;
            if (sv == null) { failed++; continue; }
            bool mu;
            if (sv.GetMute(out mu) < 0) { failed++; continue; }
            if (!mu) continue;
            if (sv.SetMute(false, ref ctx) < 0) failed++;
            else changed++;
        }
        if (failed > 0)
            return "{\"ok\":false,\"error\":\"partial_failure\",\"changed\":" + changed + ",\"failed\":" + failed + "}";
        return "{\"ok\":true,\"changed\":" + changed + ",\"failed\":0}";
    }

    public static bool SetOutput(string devId, bool syncCalls)
    {
        if (string.IsNullOrEmpty(devId)) return false;
        try
        {
            var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
            if (GetExplicitEndpoint(en, devId) == null) return false;
            var pc = (IPolicyConfig)new PolicyConfigClient();
            int maxRole = syncCalls ? 2 : 1;
            bool allOk = true;
            for (int role = 0; role <= maxRole; role++)
            {
                if (pc.SetDefaultEndpoint(devId, role) < 0) allOk = false;
            }
            return allOk;
        }
        catch { return false; }
    }

    public static string Dispatch(string cmd, string arg1, string arg2, string arg3, string helperPath)
    {
        string c = (cmd ?? "status").ToLowerInvariant();
        string a1, a2, a3;
        if (!TryDecodeArg(arg1, out a1) || !TryDecodeArg(arg2, out a2) || !TryDecodeArg(arg3, out a3))
            return "{\"ok\":false,\"error\":\"invalid_arg\"}";

        switch (c)
        {
            case "brief":
                return GetBrief(helperPath);
            case "status":
            {
                bool activeOnly = string.Equals(a1, "active", StringComparison.Ordinal);
                bool syncCalls = false;
                if (!string.IsNullOrEmpty(a2) && !TryParseBoolFlag(a2, out syncCalls))
                    return "{\"ok\":false,\"error\":\"invalid_bool\"}";
                return GetStatus(activeOnly, syncCalls, helperPath);
            }
            case "master":
            {
                int v;
                if (!int.TryParse(a1, out v) || v < 0 || v > 100) return "{\"ok\":false,\"error\":\"invalid_vol\"}";
                if (string.IsNullOrEmpty(a2)) return "{\"ok\":false,\"error\":\"invalid_endpoint\"}";
                bool ok = SetMaster(v, true, false, false, a2);
                return ok ? "{\"ok\":true}" : "{\"ok\":false}";
            }
            case "mastermute":
            {
                bool m;
                if (!TryParseBoolFlag(a1, out m)) return "{\"ok\":false,\"error\":\"invalid_bool\"}";
                if (string.IsNullOrEmpty(a2)) return "{\"ok\":false,\"error\":\"invalid_endpoint\"}";
                bool ok = SetMaster(0, false, m, true, a2);
                return ok ? "{\"ok\":true}" : "{\"ok\":false}";
            }
            case "app":
            {
                int v;
                if (string.IsNullOrEmpty(a1)) return "{\"ok\":false,\"error\":\"invalid_app\"}";
                if (!int.TryParse(a2, out v) || v < 0 || v > 100) return "{\"ok\":false,\"error\":\"invalid_vol\"}";
                if (string.IsNullOrEmpty(a3)) return "{\"ok\":false,\"error\":\"invalid_endpoint\"}";
                bool ok = SetApp(a1, v, true, false, false, a3);
                return ok ? "{\"ok\":true}" : "{\"ok\":false}";
            }
            case "appmute":
            {
                bool m;
                if (string.IsNullOrEmpty(a1)) return "{\"ok\":false,\"error\":\"invalid_app\"}";
                if (!TryParseBoolFlag(a2, out m)) return "{\"ok\":false,\"error\":\"invalid_bool\"}";
                if (string.IsNullOrEmpty(a3)) return "{\"ok\":false,\"error\":\"invalid_endpoint\"}";
                bool ok = SetApp(a1, 0, false, m, true, a3);
                return ok ? "{\"ok\":true}" : "{\"ok\":false}";
            }
            case "unmuteall":
                if (string.IsNullOrEmpty(a1)) return "{\"ok\":false,\"error\":\"invalid_endpoint\"}";
                return UnmuteAllApps(a1);
            case "output":
            {
                bool syncCalls = false;
                if (string.IsNullOrEmpty(a1)) return "{\"ok\":false,\"error\":\"invalid_endpoint\"}";
                if (!string.IsNullOrEmpty(a2) && !TryParseBoolFlag(a2, out syncCalls))
                    return "{\"ok\":false,\"error\":\"invalid_bool\"}";
                bool ok = SetOutput(a1, syncCalls);
                return ok ? "{\"ok\":true}" : "{\"ok\":false}";
            }
            default:
                return "{\"ok\":false,\"error\":\"usage\"}";
        }
    }

    [MTAThread]
    public static int Main(string[] args)
    {
        try
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            string cmd = args != null && args.Length > 0 ? args[0] : "status";
            string a1 = args != null && args.Length > 1 ? args[1] : "";
            string a2 = args != null && args.Length > 2 ? args[2] : "";
            string a3 = args != null && args.Length > 3 ? args[3] : "";
            Console.WriteLine(Dispatch(cmd, a1, a2, a3, null));
            return 0;
        }
        catch
        {
            Console.WriteLine("{\"ok\":false,\"error\":\"helper_unavailable\"}");
            return 0;
        }
    }
}
'@

$script:HelperExePath = ''
$script:VolCtlType = $null
$script:ProvRegPath = 'Software\DeskGlaze\VolumeMixerCache'
$script:DangerousWriteMask = [uint32]0x500D0156

function Test-NotReparsePoint([string]$p) {
    try {
        $attrs = [System.IO.File]::GetAttributes($p)
        return (($attrs -band [System.IO.FileAttributes]::ReparsePoint) -eq 0)
    } catch {
        return $false
    }
}

function Test-NoReparseAncestors([string]$fullPath) {
    try {
        $root = [System.IO.Path]::GetPathRoot($fullPath)
        if ([string]::IsNullOrEmpty($root) -or $root -notmatch '^[A-Za-z]:\\$') { return $false }
        $rel = $fullPath.Substring($root.Length).TrimEnd('\')
        $cur = $root
        if (-not (Test-NotReparsePoint $cur)) { return $false }
        if ($rel.Length -eq 0) { return $true }
        foreach ($seg in $rel.Split('\')) {
            if ([string]::IsNullOrEmpty($seg) -or $seg -eq '.' -or $seg -eq '..') { return $false }
            $cur = [System.IO.Path]::Combine($cur, $seg)
            if (-not ([System.IO.Directory]::Exists($cur) -or [System.IO.File]::Exists($cur))) { return $false }
            if (-not (Test-NotReparsePoint $cur)) { return $false }
        }
        return $true
    } catch {
        return $false
    }
}

function Test-PrivateAcl([string]$p, [bool]$isDir, [System.Security.Principal.SecurityIdentifier]$meSid, [bool]$allowTrustedInstaller) {
    try {
        $acl = if ($isDir) { [System.IO.Directory]::GetAccessControl($p) } else { [System.IO.File]::GetAccessControl($p) }
        $owner = $acl.GetOwner([System.Security.Principal.SecurityIdentifier])
        $allowedSids = @($meSid.Value, 'S-1-5-18', 'S-1-5-32-544')
        if ($allowTrustedInstaller) {
            $allowedSids += 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'
        }
        if ($owner.Value -notin $allowedSids) { return $false }
        $rules = $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])
        foreach ($r in $rules) {
            if ($r.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) { continue }
            $sid = $r.IdentityReference.Value
            if ($sid -in $allowedSids) { continue }
            $rawMask = [System.BitConverter]::ToUInt32([System.BitConverter]::GetBytes([int]$r.FileSystemRights), 0)
            if (($rawMask -band $script:DangerousWriteMask) -ne 0) { return $false }
        }
        return $true
    } catch {
        return $false
    }
}

function New-PrivateDirSecurity([System.Security.Principal.SecurityIdentifier]$meSid) {
    $sec = New-Object System.Security.AccessControl.DirectorySecurity
    $sec.SetAccessRuleProtection($true, $false)
    $inherit = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
    $prop = [System.Security.AccessControl.PropagationFlags]::None
    $allow = [System.Security.AccessControl.AccessControlType]::Allow
    $full = [System.Security.AccessControl.FileSystemRights]::FullControl
    foreach ($sid in @($meSid, (New-Object System.Security.Principal.SecurityIdentifier('S-1-5-18')), (New-Object System.Security.Principal.SecurityIdentifier('S-1-5-32-544')))) {
        $sec.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($sid, $full, $inherit, $prop, $allow)))
    }
    return $sec
}

function Test-TrustedDirChain([string]$dirPath, [System.Security.Principal.SecurityIdentifier]$meSid) {
    try {
        if (-not [System.IO.Directory]::Exists($dirPath)) { return $false }
        if (-not (Test-NoReparseAncestors $dirPath)) { return $false }
        $root = [System.IO.Path]::GetPathRoot($dirPath)
        $dir = $dirPath.TrimEnd('\')
        while (-not [string]::IsNullOrEmpty($dir) -and (-not ($dir + '\').Equals($root, [System.StringComparison]::OrdinalIgnoreCase))) {
            $parent = [System.IO.Path]::GetDirectoryName($dir)
            $isTopDir = [string]::IsNullOrEmpty($parent) -or $parent.Equals($root, [System.StringComparison]::OrdinalIgnoreCase)
            if (-not (Test-PrivateAcl $dir $true $meSid $isTopDir)) { return $false }
            $dir = $parent
        }
        return $true
    } catch {
        return $false
    }
}

function Test-TrustedFileChain([string]$filePath, [System.Security.Principal.SecurityIdentifier]$meSid) {
    try {
        if (-not [System.IO.File]::Exists($filePath)) { return $false }
        if (-not (Test-NotReparsePoint $filePath)) { return $false }
        if (-not (Test-PrivateAcl $filePath $false $meSid $false)) { return $false }
        $dir = [System.IO.Path]::GetDirectoryName($filePath)
        return (Test-TrustedDirChain $dir $meSid)
    } catch {
        return $false
    }
}

function Get-Sha256Hex([byte[]]$bytes) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        return ([System.BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant())
    } finally {
        $sha.Dispose()
    }
}

function Read-ProvenanceDigest([string]$hashKey, [byte[]]$entropy) {
    try {
        $rk = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($script:ProvRegPath, $false)
        if ($null -eq $rk) { return @{ Status = 'missing'; Digest = $null } }
        try {
            $blob = $rk.GetValue($hashKey)
            if ($null -eq $blob) { return @{ Status = 'missing'; Digest = $null } }
            if (-not ($blob -is [byte[]]) -or $blob.Length -eq 0) { return @{ Status = 'corrupt'; Digest = $null } }
            try {
                $plain = [System.Security.Cryptography.ProtectedData]::Unprotect($blob, $entropy, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
            } catch {
                return @{ Status = 'error'; Digest = $null }
            }
            $digest = [System.Text.Encoding]::UTF8.GetString($plain)
            if ($digest -match '^[0-9a-f]{64}$') { return @{ Status = 'ok'; Digest = $digest } }
            return @{ Status = 'corrupt'; Digest = $null }
        } finally {
            $rk.Dispose()
        }
    } catch {
        return @{ Status = 'error'; Digest = $null }
    }
}

function Write-ProvenanceDigest([string]$hashKey, [string]$digest, [byte[]]$entropy) {
    try {
        $rk = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($script:ProvRegPath)
        if ($null -eq $rk) { return $false }
        try {
            $blob = [System.Security.Cryptography.ProtectedData]::Protect(
                [System.Text.Encoding]::UTF8.GetBytes($digest),
                $entropy,
                [System.Security.Cryptography.DataProtectionScope]::CurrentUser
            )
            $rk.SetValue($hashKey, $blob, [Microsoft.Win32.RegistryValueKind]::Binary)
            return $true
        } finally {
            $rk.Dispose()
        }
    } catch {
        return $false
    }
}

function Get-VerifiedVolCtlType([System.Reflection.Assembly]$asm) {
    if ($null -eq $asm) { return $null }
    try {
        $t = $asm.GetType('DeskGlazeVolCtl', $false, $false)
        if ($null -eq $t) { return $null }
        $flags = [System.Reflection.BindingFlags]::Public -bor [System.Reflection.BindingFlags]::Static -bor [System.Reflection.BindingFlags]::DeclaredOnly
        foreach ($m in $t.GetMethods($flags)) {
            if ($m.Name -ne 'Dispatch' -or $m.ReturnType -ne [string]) { continue }
            if ($m.IsGenericMethod -or $m.ContainsGenericParameters) { continue }
            $ps = $m.GetParameters()
            if ($ps.Length -ne 5) { continue }
            $exact = $true
            for ($i = 0; $i -lt 5; $i++) {
                if ($ps[$i].ParameterType -ne [string]) { $exact = $false; break }
            }
            if ($exact) { return $t }
        }
        return $null
    } catch {
        return $null
    }
}

function Ensure-SafeCacheDir([System.Security.Principal.SecurityIdentifier]$meSid) {
    $localAppData = [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::LocalApplicationData)
    if ([string]::IsNullOrWhiteSpace($localAppData)) { return $null }
    if ($localAppData -notmatch '^[A-Za-z]:\\') { return $null }
    $canon = [System.IO.Path]::GetFullPath($localAppData).TrimEnd('\')
    if (-not $canon.Equals($localAppData.TrimEnd('\'), [System.StringComparison]::OrdinalIgnoreCase)) { return $null }
    $drive = New-Object System.IO.DriveInfo($canon.Substring(0, 1))
    if ($drive.DriveType -ne [System.IO.DriveType]::Fixed) { return $null }

    # Require the entire existing ancestor chain to be local, non-reparse, and privately writable BEFORE creating cache paths
    if (-not (Test-TrustedDirChain $canon $meSid)) { return $null }

    $dirSec = New-PrivateDirSecurity $meSid
    $cur = $canon
    foreach ($seg in @('DeskGlaze', 'cache', 'volume-mixer')) {
        $cur = [System.IO.Path]::Combine($cur, $seg)
        if ([System.IO.File]::Exists($cur)) { return $null }
        if ([System.IO.Directory]::Exists($cur)) {
            if (-not (Test-NotReparsePoint $cur)) { return $null }
            if (-not (Test-PrivateAcl $cur $true $meSid $false)) { return $null }
        } else {
            [void][System.IO.Directory]::CreateDirectory($cur, $dirSec)
            if (-not (Test-NotReparsePoint $cur)) { return $null }
            if (-not (Test-PrivateAcl $cur $true $meSid $false)) { return $null }
        }
    }

    if (-not (Test-TrustedDirChain $cur $meSid)) { return $null }
    return $cur
}

function Read-LockedFileBytes([string]$filePath, [System.Security.Principal.SecurityIdentifier]$meSid) {
    if (-not (Test-TrustedFileChain $filePath $meSid)) { return @{ Status = 'unsafe'; Bytes = $null } }
    try {
        $fs = [System.IO.File]::Open($filePath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read)
        try {
            if ($fs.Length -le 0 -or $fs.Length -gt 2097152) { return @{ Status = 'corrupt'; Bytes = $null } }
            $bytes = New-Object byte[] ([int]$fs.Length)
            $off = 0
            while ($off -lt $bytes.Length) {
                $n = $fs.Read($bytes, $off, $bytes.Length - $off)
                if ($n -le 0) { break }
                $off += $n
            }
            if ($off -ne $bytes.Length) { return @{ Status = 'corrupt'; Bytes = $null } }
            return @{ Status = 'ok'; Bytes = $bytes }
        } finally {
            $fs.Dispose()
        }
    } catch {
        return @{ Status = 'io_error'; Bytes = $null }
    }
}

function Load-VerifiedBytes([string]$exePath, [hashtable]$prov, [System.Security.Principal.SecurityIdentifier]$meSid) {
    if ($prov.Status -eq 'error') { return 'prov_error' }
    if (-not [System.IO.File]::Exists($exePath)) { return 'missing' }
    $rd = Read-LockedFileBytes $exePath $meSid
    if ($rd.Status -ne 'ok') { return $rd.Status }
    if ($prov.Status -ne 'ok' -or [string]::IsNullOrEmpty($prov.Digest)) { return 'mismatch' }

    $actualDigest = Get-Sha256Hex $rd.Bytes
    if (-not $actualDigest.Equals($prov.Digest, [System.StringComparison]::Ordinal)) { return 'mismatch' }

    $asm = $null
    try {
        $asm = [System.Reflection.Assembly]::Load($rd.Bytes)
    } catch [System.BadImageFormatException] {
        return 'corrupt'
    } catch {
        return 'policy_or_load_error'
    }

    $verifiedType = Get-VerifiedVolCtlType $asm
    if ($null -eq $verifiedType) { return 'bad_contract' }
    $script:VolCtlType = $verifiedType
    return 'ok'
}

function Load-VolHelper {
    if ($null -ne $script:VolCtlType) { return }

    $tmpBin = $null
    $meSid = $null
    $mutex = $null
    $acquired = $false
    try {
        if (-not ('System.Security.Cryptography.ProtectedData' -as [type])) {
            try {
                [void][System.Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a')
            } catch {
                Add-Type -AssemblyName System.Security
            }
        }
        $meSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
        $cacheDir = Ensure-SafeCacheDir $meSid
        if ($cacheDir) {
            $tag = "$code|$([System.Environment]::Is64BitProcess)|$($PSVersionTable.PSVersion)|$($PSVersionTable.CLRVersion)"
            $entropy = [System.Text.Encoding]::UTF8.GetBytes($tag)
            $hash = (Get-Sha256Hex $entropy).Substring(0, 16)
            $exeName = "volctl_$hash.exe"
            $exePath = [System.IO.Path]::Combine($cacheDir, $exeName)

            # Fast read-only path: verify provenance digest and load verified bytes with zero TOCTOU
            $prov = Read-ProvenanceDigest $hash $entropy
            $loadState = Load-VerifiedBytes $exePath $prov $meSid
            if ($loadState -eq 'ok') {
                if (Test-TrustedFileChain $exePath $meSid) {
                    $script:HelperExePath = $exePath
                }
                return
            }

            if ($loadState -in @('prov_error', 'policy_or_load_error', 'unsafe', 'io_error')) {
                # Preserve existing binary on provenance access error, policy block, or transient IO failure
                throw 'cache_bypass'
            }

            # Serialize build/repair/prune with a per-user local mutex
            $mutex = New-Object System.Threading.Mutex($false, 'Local\DeskGlazeVolMixerCache')
            try {
                $acquired = $mutex.WaitOne(5000)
            } catch [System.Threading.AbandonedMutexException] {
                $acquired = $true
            }
            if (-not $acquired) { throw 'mutex_timeout' }

            # Re-verify directory chain and re-check cache under mutex
            if (-not (Test-TrustedDirChain $cacheDir $meSid)) { throw 'cache_bypass' }
            $prov = Read-ProvenanceDigest $hash $entropy
            $loadState = Load-VerifiedBytes $exePath $prov $meSid
            if ($loadState -eq 'ok') {
                if (Test-TrustedFileChain $exePath $meSid) {
                    $script:HelperExePath = $exePath
                }
                return
            }
            if ($loadState -in @('prov_error', 'policy_or_load_error', 'unsafe', 'io_error')) {
                throw 'cache_bypass'
            }

            # Only remove verifiable corrupt/mismatched/bad-contract artifact beneath trusted chain
            if ([System.IO.File]::Exists($exePath) -and (Test-TrustedFileChain $exePath $meSid)) {
                try { [System.IO.File]::Delete($exePath) } catch { }
            }

            if (-not [System.IO.File]::Exists($exePath) -and (Test-TrustedDirChain $cacheDir $meSid)) {
                $tmpBin = [System.IO.Path]::Combine($cacheDir, "volctl_${hash}_${PID}_$([Guid]::NewGuid().ToString('N').Substring(0, 8)).tmp.exe")
                Add-Type -TypeDefinition $code -Language CSharp -OutputAssembly $tmpBin -OutputType ConsoleApplication
                $rdTmp = Read-LockedFileBytes $tmpBin $meSid
                if ($rdTmp.Status -eq 'ok') {
                    $compiledDigest = Get-Sha256Hex $rdTmp.Bytes
                    $asmTmp = [System.Reflection.Assembly]::Load($rdTmp.Bytes)
                    $verifiedType = Get-VerifiedVolCtlType $asmTmp
                    if ($null -ne $verifiedType) {
                        $script:VolCtlType = $verifiedType
                        if (Test-TrustedDirChain $cacheDir $meSid) {
                            [System.IO.File]::Move($tmpBin, $exePath)
                            $tmpBin = $null
                            if ((Write-ProvenanceDigest $hash $compiledDigest $entropy) -and (Test-TrustedFileChain $exePath $meSid)) {
                                $script:HelperExePath = $exePath
                            }
                        }
                    }
                    # Best-effort prune strictly matching old binaries (>24h) and orphaned temp files (>10m)
                    if (Test-TrustedDirChain $cacheDir $meSid) {
                        try {
                            $oldVerCutoff = [System.DateTime]::UtcNow.AddHours(-24)
                            $tmpCutoff = [System.DateTime]::UtcNow.AddMinutes(-10)
                            foreach ($f in [System.IO.Directory]::GetFiles($cacheDir)) {
                                $fn = [System.IO.Path]::GetFileName($f)
                                if ($fn -eq $exeName) { continue }
                                if (-not (Test-TrustedFileChain $f $meSid)) { continue }
                                if ($fn -match '^volctl_[0-9a-f]{16}_\d+_[0-9a-f]{8}\.tmp\.exe$') {
                                    if ([System.IO.File]::GetLastWriteTimeUtc($f) -lt $tmpCutoff) {
                                        try { [System.IO.File]::Delete($f) } catch { }
                                    }
                                } elseif ($fn -match '^(?:volctl_[0-9a-f]{16}\.exe|DeskGlazeVolCtl_[0-9a-f]{16}\.dll)$') {
                                    if ([System.IO.File]::GetLastWriteTimeUtc($f) -lt $oldVerCutoff) {
                                        try { [System.IO.File]::Delete($f) } catch { }
                                    }
                                }
                            }
                        } catch { }
                    }
                }
            }
        }
    } catch {
        # Fall back to in-memory compilation below
    } finally {
        if ($tmpBin) {
            try {
                if ($null -ne $meSid -and (Test-TrustedFileChain $tmpBin $meSid)) {
                    [System.IO.File]::Delete($tmpBin)
                }
            } catch { }
        }
        if ($null -ne $mutex) {
            if ($acquired) {
                try { $mutex.ReleaseMutex() } catch { }
            }
            $mutex.Dispose()
        }
    }

    if ($null -eq $script:VolCtlType) {
        $types = Add-Type -TypeDefinition $code -Language CSharp -PassThru
        foreach ($t in @($types)) {
            $vt = Get-VerifiedVolCtlType $t.Assembly
            if ($null -ne $vt) {
                $script:VolCtlType = $vt
                break
            }
        }
        if ($null -eq $script:VolCtlType) { throw 'contract_unavailable' }
    }
}

try {
    Load-VolHelper
    $script:VolCtlType::Dispatch($Cmd, $Arg1, $Arg2, $Arg3, $script:HelperExePath)
} catch {
    '{"ok":false,"error":"helper_unavailable"}'
}
