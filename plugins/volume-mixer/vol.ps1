param(
    [string]$Cmd = 'status',
    [string]$Arg1 = '',
    [string]$Arg2 = ''
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

$code = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class DeskGlazeVolCtl
{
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
        [PreserveSig] int GetSession(int SessionCount, out IAudioSessionControl2 Session);
    }

    [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionControl2
    {
        [PreserveSig] int GetState(out int pRetVal);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int NotImpl3(); int NotImpl4(); int NotImpl5(); int NotImpl6(); int NotImpl7(); int NotImpl8(); int NotImpl9();
        [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetProcessId(out uint pRetVal);
        [PreserveSig] int IsSystemSoundsSession();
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

    class AppGroup
    {
        public string Key;
        public string Name;
        public int Vol;
        public bool Mute;
        public bool Active;
        public bool Sys;
        public bool HasActiveVol;
    }

    static readonly Dictionary<string, string> KnownNames = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        { "cloudmusic", "\u7f51\u6613\u4e91\u97f3\u4e50" },
        { "qqmusic", "QQ \u97f3\u4e50" },
        { "chrome", "Chrome" },
        { "msedge", "Edge" },
        { "firefox", "Firefox" },
        { "wechat", "\u5fae\u4fe1" },
        { "weixin", "\u5fae\u4fe1" },
        { "qq", "QQ" },
        { "potplayermini64", "PotPlayer" },
        { "potplayermini", "PotPlayer" },
        { "wallpaper64", "Wallpaper Engine" },
        { "wallpaper32", "Wallpaper Engine" },
        { "spotify", "Spotify" },
        { "discord", "Discord" },
        { "telegram", "Telegram" },
        { "vlc", "VLC" },
        { "obs64", "OBS Studio" },
    };

    static string GetFriendlyDeviceName(IMMDevice d)
    {
        try
        {
            IPropertyStore ps;
            if (d.OpenPropertyStore(0, out ps) != 0 || ps == null) return "";
            var pk = new PROPERTYKEY { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };
            PROPVARIANT pv;
            string s = "";
            if (ps.GetValue(ref pk, out pv) == 0 && pv.vt == 31 && pv.p != IntPtr.Zero)
                s = Marshal.PtrToStringUni(pv.p);
            PropVariantClear(ref pv);
            return s ?? "";
        }
        catch { return ""; }
    }

    static bool GetProcessInfo(uint pid, out string key, out string displayName)
    {
        key = "";
        displayName = "";
        if (pid == 0) return false;
        try
        {
            using (var p = Process.GetProcessById((int)pid))
            {
                string pn = p.ProcessName ?? "";
                if (string.IsNullOrEmpty(pn)) return false;
                key = pn.ToLowerInvariant();
                string known;
                if (KnownNames.TryGetValue(key, out known))
                {
                    displayName = known;
                    return true;
                }
                try
                {
                    string path = p.MainModule != null ? p.MainModule.FileName : null;
                    if (!string.IsNullOrEmpty(path) && File.Exists(path))
                    {
                        var fv = FileVersionInfo.GetVersionInfo(path);
                        string desc = (fv.FileDescription ?? "").Trim();
                        if (string.IsNullOrEmpty(desc)) desc = (fv.ProductName ?? "").Trim();
                        if (!string.IsNullOrEmpty(desc) && desc.Length <= 32)
                        {
                            displayName = desc;
                            return true;
                        }
                    }
                }
                catch { }
                displayName = pn;
                return true;
            }
        }
        catch { return false; }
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

    public static string GetStatus()
    {
        var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDevice def = null;
        string defId = "";
        int masterVol = 0;
        bool masterMute = false;

        if (en.GetDefaultAudioEndpoint(0, 0, out def) == 0 && def != null)
        {
            def.GetId(out defId);
            Guid epVolIid = typeof(IAudioEndpointVolume).GUID;
            object volObj;
            if (def.Activate(ref epVolIid, 23, IntPtr.Zero, out volObj) == 0 && volObj != null)
            {
                var epv = (IAudioEndpointVolume)volObj;
                float lv;
                if (epv.GetMasterVolumeLevelScalar(out lv) == 0) masterVol = (int)Math.Round(lv * 100.0);
                epv.GetMute(out masterMute);
            }
        }

        var outputs = new List<Tuple<string, string, bool>>();
        IMMDeviceCollection col;
        if (en.EnumAudioEndpoints(0, 1, out col) == 0 && col != null)
        {
            uint cnt;
            col.GetCount(out cnt);
            for (uint i = 0; i < cnt; i++)
            {
                IMMDevice d;
                if (col.Item(i, out d) != 0 || d == null) continue;
                string id;
                d.GetId(out id);
                string name = GetFriendlyDeviceName(d);
                if (string.IsNullOrEmpty(name)) name = id;
                outputs.Add(Tuple.Create(id, name, id == defId));
            }
        }

        var groups = new Dictionary<string, AppGroup>(StringComparer.OrdinalIgnoreCase);
        if (def != null)
        {
            Guid mgrIid = typeof(IAudioSessionManager2).GUID;
            object mgrObj;
            if (def.Activate(ref mgrIid, 23, IntPtr.Zero, out mgrObj) == 0 && mgrObj != null)
            {
                var mgr = (IAudioSessionManager2)mgrObj;
                IAudioSessionEnumerator se;
                if (mgr.GetSessionEnumerator(out se) == 0 && se != null)
                {
                    int sc;
                    se.GetCount(out sc);
                    for (int i = 0; i < sc; i++)
                    {
                        IAudioSessionControl2 s;
                        if (se.GetSession(i, out s) != 0 || s == null) continue;
                        int st;
                        s.GetState(out st);
                        if (st == 2) continue;

                        bool isSys = s.IsSystemSoundsSession() == 0;
                        uint pid;
                        s.GetProcessId(out pid);

                        string key, name;
                        if (isSys)
                        {
                            key = "__sys__";
                            name = "\u7cfb\u7edf\u58f0\u97f3";
                        }
                        else
                        {
                            if (!GetProcessInfo(pid, out key, out name)) continue;
                            if (key == "deskglaze") continue;
                        }

                        var sv = (ISimpleAudioVolume)s;
                        float lv;
                        bool mu;
                        sv.GetMasterVolume(out lv);
                        sv.GetMute(out mu);
                        int volPct = Math.Max(0, Math.Min(100, (int)Math.Round(lv * 100.0)));
                        bool active = (st == 1);

                        AppGroup g;
                        if (!groups.TryGetValue(key, out g))
                        {
                            g = new AppGroup { Key = key, Name = name, Vol = volPct, Mute = mu, Active = active, Sys = isSys, HasActiveVol = active };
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
                            else if (active)
                            {
                                g.Vol = Math.Max(g.Vol, volPct);
                                g.Mute = g.Mute && mu;
                            }
                            g.Active |= active;
                        }
                    }
                }
            }
        }

        var apps = new List<AppGroup>(groups.Values);
        apps.Sort((a, b) =>
        {
            int c = a.Sys.CompareTo(b.Sys);
            if (c != 0) return c;
            c = b.Active.CompareTo(a.Active);
            if (c != 0) return c;
            return string.Compare(a.Name, b.Name, StringComparison.OrdinalIgnoreCase);
        });

        var sb = new StringBuilder();
        sb.Append("{\"master\":{\"vol\":").Append(masterVol).Append(",\"mute\":").Append(masterMute ? "true" : "false").Append("},\"outputs\":[");
        for (int i = 0; i < outputs.Count; i++)
        {
            if (i > 0) sb.Append(',');
            sb.Append("{\"id\":\"").Append(JsonEsc(outputs[i].Item1))
              .Append("\",\"name\":\"").Append(JsonEsc(outputs[i].Item2))
              .Append("\",\"isDefault\":").Append(outputs[i].Item3 ? "true" : "false").Append('}');
        }
        sb.Append("],\"apps\":[");
        for (int i = 0; i < apps.Count; i++)
        {
            var a = apps[i];
            if (i > 0) sb.Append(',');
            sb.Append("{\"key\":\"").Append(JsonEsc(a.Key))
              .Append("\",\"name\":\"").Append(JsonEsc(a.Name))
              .Append("\",\"vol\":").Append(a.Vol)
              .Append(",\"mute\":").Append(a.Mute ? "true" : "false")
              .Append(",\"active\":").Append(a.Active ? "true" : "false")
              .Append(",\"sys\":").Append(a.Sys ? "true" : "false").Append('}');
        }
        sb.Append("]}");
        return sb.ToString();
    }

    public static bool SetMaster(int volPct, bool hasVol, bool muteVal, bool hasMute)
    {
        var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDevice def;
        if (en.GetDefaultAudioEndpoint(0, 0, out def) != 0 || def == null) return false;
        Guid iid = typeof(IAudioEndpointVolume).GUID;
        object o;
        if (def.Activate(ref iid, 23, IntPtr.Zero, out o) != 0 || o == null) return false;
        var epv = (IAudioEndpointVolume)o;
        Guid ctx = Guid.Empty;
        if (hasVol)
        {
            float f = Math.Max(0f, Math.Min(1f, volPct / 100f));
            epv.SetMasterVolumeLevelScalar(f, ref ctx);
            if (volPct > 0) epv.SetMute(false, ref ctx);
        }
        if (hasMute) epv.SetMute(muteVal, ref ctx);
        return true;
    }

    public static bool SetApp(string targetKey, int volPct, bool hasVol, bool muteVal, bool hasMute)
    {
        var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDevice def;
        if (en.GetDefaultAudioEndpoint(0, 0, out def) != 0 || def == null) return false;
        Guid mgrIid = typeof(IAudioSessionManager2).GUID;
        object mgrObj;
        if (def.Activate(ref mgrIid, 23, IntPtr.Zero, out mgrObj) != 0 || mgrObj == null) return false;
        var mgr = (IAudioSessionManager2)mgrObj;
        IAudioSessionEnumerator se;
        if (mgr.GetSessionEnumerator(out se) != 0 || se == null) return false;
        int sc;
        se.GetCount(out sc);
        bool hit = false;
        Guid ctx = Guid.Empty;
        for (int i = 0; i < sc; i++)
        {
            IAudioSessionControl2 s;
            if (se.GetSession(i, out s) != 0 || s == null) continue;
            bool isSys = s.IsSystemSoundsSession() == 0;
            string key;
            if (isSys) key = "__sys__";
            else
            {
                uint pid;
                s.GetProcessId(out pid);
                string dummy;
                if (!GetProcessInfo(pid, out key, out dummy)) continue;
            }
            if (!key.Equals(targetKey, StringComparison.OrdinalIgnoreCase)) continue;
            var sv = (ISimpleAudioVolume)s;
            if (hasVol)
            {
                float f = Math.Max(0f, Math.Min(1f, volPct / 100f));
                sv.SetMasterVolume(f, ref ctx);
                if (volPct > 0) sv.SetMute(false, ref ctx);
                hit = true;
            }
            if (hasMute)
            {
                sv.SetMute(muteVal, ref ctx);
                hit = true;
            }
        }
        return hit;
    }

    public static bool SetOutput(string devId)
    {
        try
        {
            var pc = (IPolicyConfig)new PolicyConfigClient();
            bool ok = false;
            for (int role = 0; role <= 2; role++)
            {
                if (pc.SetDefaultEndpoint(devId, role) == 0) ok = true;
            }
            return ok;
        }
        catch { return false; }
    }
}
'@

if (-not ('DeskGlazeVolCtl' -as [type])) {
    Add-Type -TypeDefinition $code -Language CSharp
}

switch ($Cmd.ToLowerInvariant()) {
    'status' {
        [DeskGlazeVolCtl]::GetStatus()
    }
    'master' {
        $v = [int]$Arg1
        $ok = [DeskGlazeVolCtl]::SetMaster($v, $true, $false, $false)
        "{`"ok`":$($ok.ToString().ToLower())}"
    }
    'mastermute' {
        $m = ($Arg1 -eq '1' -or $Arg1 -eq 'true')
        $ok = [DeskGlazeVolCtl]::SetMaster(0, $false, $m, $true)
        "{`"ok`":$($ok.ToString().ToLower())}"
    }
    'app' {
        $v = [int]$Arg2
        $ok = [DeskGlazeVolCtl]::SetApp($Arg1, $v, $true, $false, $false)
        "{`"ok`":$($ok.ToString().ToLower())}"
    }
    'appmute' {
        $m = ($Arg2 -eq '1' -or $Arg2 -eq 'true')
        $ok = [DeskGlazeVolCtl]::SetApp($Arg1, 0, $false, $m, $true)
        "{`"ok`":$($ok.ToString().ToLower())}"
    }
    'output' {
        $ok = [DeskGlazeVolCtl]::SetOutput($Arg1)
        "{`"ok`":$($ok.ToString().ToLower())}"
    }
    default {
        '{"ok":false,"error":"usage"}'
        exit 1
    }
}
