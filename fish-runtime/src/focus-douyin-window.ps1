param([string]$Match = '抖音')
# 把标题含 $Match 的可见窗口（小鱼的抖音 Edge）提到前台并抢焦点（2026-12-11）
$sig = @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class W {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool f);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
}
'@
Add-Type -TypeDefinition $sig

$script:found = [IntPtr]::Zero
$cb = [W+EnumProc]{
  param($hWnd, $lParam)
  if (-not [W]::IsWindowVisible($hWnd)) { return $true }
  $sb = New-Object System.Text.StringBuilder 512
  [void][W]::GetWindowText($hWnd, $sb, 512)
  $t = $sb.ToString()
  if ($t -and $t.Contains($Match)) { $script:found = $hWnd; return $false }
  return $true
}
[void][W]::EnumWindows($cb, [IntPtr]::Zero)

if ($script:found -eq [IntPtr]::Zero) {
  '{"ok":false,"why":"no window"}'
  exit 0
}

$h = $script:found
[void][W]::ShowWindow($h, 9)   # SW_RESTORE
$fgPid = 0; $tPid = 0
$fgTid = [W]::GetWindowThreadProcessId([W]::GetForegroundWindow(), [ref]$fgPid)
$tTid = [W]::GetWindowThreadProcessId($h, [ref]$tPid)
[void][W]::AttachThreadInput($fgTid, $tTid, $true)
[void][W]::SetForegroundWindow($h)
[void][W]::AttachThreadInput($fgTid, $tTid, $false)
$ok = ([W]::GetForegroundWindow() -eq $h)
'{"ok":' + ($ok.ToString().ToLower()) + '}'
