# Makes one of GitHub's computers ready for a build of Chromium: memory, and the SDK that Chromium wants. There is room on D:.
$ErrorActionPreference = 'Stop'
function Show { Get-PSDrive -PSProvider FileSystem | Format-Table Name, @{n='UsedGB';e={[int]($_.Used/1GB)}}, @{n='FreeGB';e={[int]($_.Free/1GB)}} | Out-String | Write-Host }
"Image $env:ImageVersion, $env:NUMBER_OF_PROCESSORS processors, $([int]((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1GB)) GB of memory"

# The last step puts a very large program together and may need more memory than there is. Windows takes another file for it
# without a restart only through this call, which has no command of its own.
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class PageFile {
  [StructLayout(LayoutKind.Sequential, Pack = 4)] struct Privilege { public int Count; public long Id; public int Attributes; }
  [StructLayout(LayoutKind.Sequential)] struct Text { public ushort Length, Most; public IntPtr Buffer; }
  [DllImport("kernel32")] static extern IntPtr GetCurrentProcess();
  [DllImport("advapi32")] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("advapi32", CharSet = CharSet.Unicode)] static extern bool LookupPrivilegeValueW(string system, string name, out long id);
  [DllImport("advapi32")] static extern bool AdjustTokenPrivileges(IntPtr token, bool none, ref Privilege to, int size, IntPtr was, IntPtr length);
  [DllImport("ntdll")] static extern uint NtCreatePagingFile(ref Text name, ref long least, ref long most, uint priority);
  public static uint Create(string path, long size) {
    IntPtr token; OpenProcessToken(GetCurrentProcess(), 0x28, out token);
    var privilege = new Privilege { Count = 1, Attributes = 2 };
    LookupPrivilegeValueW(null, "SeCreatePagefilePrivilege", out privilege.Id);
    AdjustTokenPrivileges(token, false, ref privilege, 0, IntPtr.Zero, IntPtr.Zero);
    path = @"\??\" + path;
    var name = new Text { Length = (ushort) (path.Length * 2), Most = (ushort) (path.Length * 2 + 2), Buffer = Marshal.StringToHGlobalUni(path) };
    return NtCreatePagingFile(ref name, ref size, ref size, 0);
  }
}
'@
"More memory on the disk: {0:x}" -f [PageFile]::Create('D:\fnq-pagefile.sys', 16GB)
Get-CimInstance Win32_PageFileUsage | Format-Table Name, AllocatedBaseSize, CurrentUsage | Out-String | Write-Host

$include = "${env:ProgramFiles(x86)}\Windows Kits\10\Include\10.0.28000.0\um\Windows.h"
if (-not (Test-Path $include)) {
  $start = Get-Date
  $setup = "$env:RUNNER_TEMP\winsdksetup.exe"
  # What Helium's linkid=2370315 leads to. It gets the parts from Microsoft by itself and checks their signatures.
  Invoke-WebRequest 'https://download.microsoft.com/download/78b533c3-6724-4e28-a984-b9fa93265781/KIT_BUNDLE_WINDOWSSDK_MEDIACREATION/winsdksetup.exe' -OutFile $setup
  if ((Get-FileHash $setup -Algorithm SHA256).Hash -ne 'e9f1bde566381355e594e2f90daf4f714eb5c7ef2c45c501ce236afe2abea300') { throw 'another file than expected' }
  $done = Start-Process $setup -ArgumentList '/quiet', '/norestart', '/features', '+' -Wait -PassThru
  if ($done.ExitCode -notin 0, 3010) { throw "the SDK was not installed: $($done.ExitCode)" }
  if (-not (Test-Path $include)) { throw 'the SDK is not there' }
  "The SDK took $([int]((Get-Date) - $start).TotalSeconds) seconds"
}
Get-ChildItem 'C:\Program Files\Microsoft Visual Studio\*\*\VC\Tools\MSVC' | Select-Object -ExpandProperty Name
Show
