param(
    [string]$Cmd = 'status',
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
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class DeskGlazeVolCtl
{
    const int MAX_UTF8_BYTES = 56000;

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
        public int Vol;
        public bool Mute;
        public bool Active;
        public bool Sys;
        public bool HasActiveVol;
    }

    static string TruncName(string s, int maxLen)
    {
        if (string.IsNullOrEmpty(s)) return "";
        s = s.Trim();
        return s.Length > maxLen ? s.Substring(0, maxLen) : s;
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
                    friendlyName = Marshal.PtrToStringUni(pvName.p) ?? "";
                PropVariantClear(ref pvName);
            }

            // PKEY_AudioEndpoint_FormFactor: 3=Headphones, 5=Headset, 6=Handset
            var pkForm = new PROPERTYKEY { fmtid = new Guid("1da5d803-d492-4edd-8c23-e0c0ffee7f0e"), pid = 0 };
            PROPVARIANT pvForm;
            if (ps.GetValue(ref pkForm, out pvForm) >= 0)
            {
                if (pvForm.vt == 19)
                {
                    uint ff = (uint)(pvForm.p.ToInt64() & 0xFFFFFFFFL);
                    if (ff == 3 || ff == 5 || ff == 6) kind = "headset";
                }
                PropVariantClear(ref pvForm);
            }
        }
        catch { }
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
                try
                {
                    string path = p.MainModule != null ? p.MainModule.FileName : null;
                    if (!string.IsNullOrEmpty(path) && File.Exists(path))
                    {
                        var fv = FileVersionInfo.GetVersionInfo(path);
                        string desc = (fv.FileDescription ?? "").Trim();
                        if (string.IsNullOrEmpty(desc)) desc = (fv.ProductName ?? "").Trim();
                        if (!string.IsNullOrEmpty(desc) && desc.Length <= 48)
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

    static string GetDefaultEndpointId(IMMDeviceEnumerator en, int role)
    {
        IMMDevice dev;
        if (en.GetDefaultAudioEndpoint(0, role, out dev) < 0 || dev == null) return "";
        string id;
        return dev.GetId(out id) >= 0 && !string.IsNullOrEmpty(id) ? id : "";
    }

    static IMMDevice GetTargetEndpoint(IMMDeviceEnumerator en, string endpointId)
    {
        IMMDevice dev;
        if (!string.IsNullOrEmpty(endpointId))
        {
            if (en.GetDevice(endpointId, out dev) < 0 || dev == null) return null;
            uint devState;
            if (dev.GetState(out devState) < 0 || devState != 1) return null;
            return dev;
        }
        if (en.GetDefaultAudioEndpoint(0, 0, out dev) < 0 || dev == null) return null;
        return dev;
    }

    public static string GetStatus(bool activeOnly, bool syncCalls)
    {
        var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDevice def = null;
        string defId0 = "";
        string defId1 = GetDefaultEndpointId(en, 1);
        string defId2 = syncCalls ? GetDefaultEndpointId(en, 2) : "";
        bool hasEndpoint = false;
        bool masterAvailable = false;
        int masterVol = 0;
        bool masterMute = false;

        if (en.GetDefaultAudioEndpoint(0, 0, out def) >= 0 && def != null)
        {
            if (def.GetId(out defId0) >= 0 && !string.IsNullOrEmpty(defId0))
            {
                hasEndpoint = true;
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
                    string fname, kind;
                    ReadDeviceMetadata(d, out fname, out kind);
                    string name = TruncName(fname, 80);
                    if (string.IsNullOrEmpty(name)) name = TruncName(id, 80);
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
        outputs.Sort((a, b) =>
        {
            int c = b.IsDefault.CompareTo(a.IsDefault);
            if (c != 0) return c;
            return string.Compare(a.Name, b.Name, StringComparison.OrdinalIgnoreCase);
        });
        int outputsTotal = outputs.Count;
        if (outputs.Count > 24) outputs = outputs.GetRange(0, 24);

        var groups = new Dictionary<string, AppGroup>(StringComparer.OrdinalIgnoreCase);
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
                            IAudioSessionControl2 s;
                            if (se.GetSession(i, out s) < 0 || s == null) continue;
                            int st;
                            if (s.GetState(out st) < 0 || st == 2) continue;

                            bool isSys = s.IsSystemSoundsSession() == 0;
                            uint pid;
                            s.GetProcessId(out pid);

                            string key, name;
                            if (isSys)
                            {
                                key = "__sys__";
                                name = "System Sounds";
                            }
                            else
                            {
                                if (!GetProcessInfo(pid, out key, out name)) continue;
                                if (key == "deskglaze") continue;
                            }

                            var sv = (ISimpleAudioVolume)s;
                            float lv;
                            bool mu;
                            if (sv.GetMasterVolume(out lv) < 0) lv = 0f;
                            if (sv.GetMute(out mu) < 0) mu = false;
                            int volPct = Math.Max(0, Math.Min(100, (int)Math.Round(lv * 100.0)));
                            bool active = (st == 1);

                            AppGroup g;
                            if (!groups.TryGetValue(key, out g))
                            {
                                g = new AppGroup
                                {
                                    Key = key,
                                    Name = TruncName(name, 80),
                                    Vol = volPct,
                                    Mute = mu,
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
        }

        var nonSysApps = new List<AppGroup>();
        AppGroup sysApp = null;
        foreach (var g in groups.Values)
        {
            if (g.Sys)
            {
                sysApp = g;
                continue;
            }
            if (activeOnly && !g.Active) continue;
            nonSysApps.Add(g);
        }
        nonSysApps.Sort((a, b) =>
        {
            int c = b.Active.CompareTo(a.Active);
            if (c != 0) return c;
            return string.Compare(a.Name, b.Name, StringComparison.OrdinalIgnoreCase);
        });
        int appsTotal = nonSysApps.Count + (sysApp != null ? 1 : 0);
        int maxNonSys = sysApp != null ? 59 : 60;
        if (nonSysApps.Count > maxNonSys) nonSysApps = nonSysApps.GetRange(0, maxNonSys);
        var apps = new List<AppGroup>(nonSysApps);
        if (sysApp != null) apps.Add(sysApp);

        // Enforce strict UTF-8 byte budget (< 64 KB DeskGlaze pipe limit) without truncating keys or device IDs
        var sb = new StringBuilder();
        string header = "{\"ok\":true,\"hasEndpoint\":" + (hasEndpoint ? "true" : "false")
            + ",\"masterAvailable\":" + (masterAvailable ? "true" : "false")
            + ",\"endpointId\":\"" + JsonEsc(defId0)
            + "\",\"master\":{\"vol\":" + masterVol + ",\"mute\":" + (masterMute ? "true" : "false")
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
        IMMDevice def = GetTargetEndpoint(en, endpointId);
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
        IMMDevice def = GetTargetEndpoint(en, endpointId);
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
        for (int i = 0; i < sc; i++)
        {
            IAudioSessionControl2 s;
            if (se.GetSession(i, out s) < 0 || s == null) continue;
            int st;
            if (s.GetState(out st) >= 0 && st == 2) continue;
            bool isSys = s.IsSystemSoundsSession() == 0;
            string key;
            if (isSys) key = "__sys__";
            else
            {
                uint pid;
                if (s.GetProcessId(out pid) < 0) continue;
                string dummy;
                if (!GetProcessInfo(pid, out key, out dummy)) continue;
            }
            if (!key.Equals(targetKey, StringComparison.OrdinalIgnoreCase)) continue;
            matched++;
            var sv = (ISimpleAudioVolume)s;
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

    public static bool SetOutput(string devId, bool syncCalls)
    {
        if (string.IsNullOrEmpty(devId)) return false;
        try
        {
            var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
            if (GetTargetEndpoint(en, devId) == null) return false;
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
}
'@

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

try {
    if (-not ('DeskGlazeVolCtl' -as [type])) {
        Add-Type -TypeDefinition $code -Language CSharp
    }

    $a1 = Decode-Arg $Arg1
    $a2 = Decode-Arg $Arg2
    $a3 = Decode-Arg $Arg3

    switch ($Cmd.ToLowerInvariant()) {
        'status' {
            $activeOnly = ($a1 -eq 'active')
            $syncCalls = ($a2 -eq '1' -or $a2 -eq 'true')
            [DeskGlazeVolCtl]::GetStatus($activeOnly, $syncCalls)
        }
        'master' {
            $v = 0
            if (-not [int]::TryParse($a1, [ref]$v)) { '{"ok":false,"error":"invalid_vol"}'; exit 0 }
            $ok = [DeskGlazeVolCtl]::SetMaster($v, $true, $false, $false, $a2)
            "{`"ok`":$($ok.ToString().ToLower())}"
        }
        'mastermute' {
            $m = ($a1 -eq '1' -or $a1 -eq 'true')
            $ok = [DeskGlazeVolCtl]::SetMaster(0, $false, $m, $true, $a2)
            "{`"ok`":$($ok.ToString().ToLower())}"
        }
        'app' {
            $v = 0
            if (-not [int]::TryParse($a2, [ref]$v)) { '{"ok":false,"error":"invalid_vol"}'; exit 0 }
            $ok = [DeskGlazeVolCtl]::SetApp($a1, $v, $true, $false, $false, $a3)
            "{`"ok`":$($ok.ToString().ToLower())}"
        }
        'appmute' {
            $m = ($a2 -eq '1' -or $a2 -eq 'true')
            $ok = [DeskGlazeVolCtl]::SetApp($a1, 0, $false, $m, $true, $a3)
            "{`"ok`":$($ok.ToString().ToLower())}"
        }
        'output' {
            $syncCalls = ($a2 -eq '1' -or $a2 -eq 'true')
            $ok = [DeskGlazeVolCtl]::SetOutput($a1, $syncCalls)
            "{`"ok`":$($ok.ToString().ToLower())}"
        }
        default {
            '{"ok":false,"error":"usage"}'
        }
    }
} catch {
    '{"ok":false,"error":"helper_unavailable"}'
}
