param([string]$Match = '抖音', [int]$X = -21000, [int]$Y = -21000)
# 把标题含 $Match 的最大那个窗口挪回屏幕外（默认隐藏状态，2026-12-11）
$sig = @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class H {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rc);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
'@
Add-Type -TypeDefinition $sig

$script:best = [IntPtr]::Zero
$script:bestArea = 0
$script:bestW = 0
$script:bestH = 0
$cb = [H+EnumProc]{
  param($hWnd, $lParam)
  if (-not [H]::IsWindowVisible($hWnd)) { return $true }
  $sb = New-Object System.Text.StringBuilder 512
  [void][H]::GetWindowText($hWnd, $sb, 512)
  $t = $sb.ToString()
  if (-not $t -or -not $t.Contains($Match)) { return $true }
  $rc = New-Object H+RECT
  [void][H]::GetWindowRect($hWnd, [ref]$rc)
  $w = $rc.Right - $rc.Left; $h = $rc.Bottom - $rc.Top
  $area = $w * $h
  if ($area -gt $script:bestArea) {
    $script:best = $hWnd; $script:bestArea = $area; $script:bestW = $w; $script:bestH = $h
  }
  return $true
}
[void][H]::EnumWindows($cb, [IntPtr]::Zero)
if ($script:best -eq [IntPtr]::Zero) { '{"ok":false,"why":"no window"}'; exit 0 }

$h = $script:best
# SWP_NOZORDER(0x4) | SWP_NOACTIVATE(0x10)
[void][H]::SetWindowPos($h, [IntPtr]::Zero, $X, $Y, $script:bestW, $script:bestH, 0x14)
$rc2 = New-Object H+RECT
[void][H]::GetWindowRect($h, [ref]$rc2)
'{"ok":true,"x":' + $rc2.Left + ',"y":' + $rc2.Top + ',"w":' + ($rc2.Right - $rc2.Left) + ',"h":' + ($rc2.Bottom - $rc2.Top) + '}'
