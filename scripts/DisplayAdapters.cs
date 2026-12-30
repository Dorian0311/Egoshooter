// Read-only DXGI enumeration for the Windows UHD launcher. LUIDs change on
// reboot, so never save one in the player's preferences.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class DisplayAdapters {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Desc {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Name;
        public uint VendorId, DeviceId, SubSysId, Revision;
        public UIntPtr DedicatedVideo, DedicatedSystem, SharedSystem;
        public uint Low;
        public int High;
        public uint Flags;
    }

    [DllImport("dxgi.dll", ExactSpelling = true)]
    private static extern int CreateDXGIFactory1(ref Guid iid, out IntPtr factory);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int EnumAdapters1(IntPtr factory, uint index, out IntPtr adapter);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int GetDesc1(IntPtr adapter, out Desc desc);

    private static T Method<T>(IntPtr obj, int slot) where T : class {
        IntPtr fn = Marshal.ReadIntPtr(Marshal.ReadIntPtr(obj), slot * IntPtr.Size);
        return (T)(object)Marshal.GetDelegateForFunctionPointer(fn, typeof(T));
    }

    public static IEnumerable<object> Hardware() {
        Guid iid = new Guid("770aae78-f26f-4dba-a829-253c83d1b387");
        IntPtr factory;
        Marshal.ThrowExceptionForHR(CreateDXGIFactory1(ref iid, out factory));
        try {
            // IDXGIFactory1 extends the 12 methods of IDXGIFactory.
            var next = Method<EnumAdapters1>(factory, 12);
            for (uint index = 0; ; ++index) {
                IntPtr adapter;
                int hr = next(factory, index, out adapter);
                if (hr == unchecked((int)0x887A0002)) yield break;
                Marshal.ThrowExceptionForHR(hr);
                try {
                    // IDXGIAdapter1 extends the 10 methods of IDXGIAdapter.
                    Desc d;
                    Marshal.ThrowExceptionForHR(Method<GetDesc1>(adapter, 10)(adapter, out d));
                    if ((d.Flags & 3) == 0) yield return new {
                        name = d.Name.Trim(), high = d.High, low = d.Low,
                        videoMiB = d.DedicatedVideo.ToUInt64() >> 20
                    };
                } finally { Marshal.Release(adapter); }
            }
        } finally { Marshal.Release(factory); }
    }
}
