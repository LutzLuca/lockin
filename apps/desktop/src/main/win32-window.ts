import { spawn } from "node:child_process";
import { Effect } from "effect";

function runPowerShell(script: string, timeoutMs = 4000): Effect.Effect<string> {
  if (process.platform !== "win32") {
    return Effect.succeed("");
  }
  return Effect.tryPromise({
    try: () =>
      new Promise<string>((resolvePromise, rejectPromise) => {
        const child = spawn(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script],
          { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
        );
        let out = "";
        child.stdout.on("data", (chunk: Buffer) => {
          out += chunk.toString("utf8");
        });
        const timer = setTimeout(() => {
          child.kill();
          resolvePromise(out);
        }, timeoutMs);
        child.once("error", (err) => {
          clearTimeout(timer);
          rejectPromise(err);
        });
        child.once("close", () => {
          clearTimeout(timer);
          resolvePromise(out.trim());
        });
      }),
    catch: () => "",
  }).pipe(Effect.catch(() => Effect.succeed("")));
}

export function hideOwnedWindowByTitle(pid: number, title: string): Effect.Effect<boolean> {
  if (process.platform !== "win32" || !Number.isInteger(pid) || pid <= 0) {
    return Effect.succeed(false);
  }
  const escapedTitle = title.replaceAll("'", "''");
  const ps = [
    "$sig = @'",
    "using System;",
    "using System.Runtime.InteropServices;",
    "using System.Text;",
    "public static class LockinWin32 {",
    "  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);",
    '  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);',
    '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);',
    '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);',
    '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);',
    "  public static bool HideByPidAndTitle(uint targetPid, string targetTitle) {",
    "    bool hidden = false;",
    "    EnumWindows((hWnd, _) => {",
    "      uint winPid;",
    "      GetWindowThreadProcessId(hWnd, out winPid);",
    "      if (winPid == targetPid) {",
    "        var sb = new StringBuilder(256);",
    "        GetWindowText(hWnd, sb, sb.Capacity);",
    "        if (sb.ToString() == targetTitle) {",
    "          ShowWindow(hWnd, 0);",
    "          hidden = true;",
    "        }",
    "      }",
    "      return true;",
    "    }, IntPtr.Zero);",
    "    return hidden;",
    "  }",
    "}",
    "'@",
    "Add-Type -TypeDefinition $sig -ErrorAction SilentlyContinue",
    `if ([LockinWin32]::HideByPidAndTitle([uint32]${pid}, '${escapedTitle}')) { Write-Output 'HIDDEN' }`,
  ].join("\n");

  return runPowerShell(ps).pipe(Effect.map((out) => out.includes("HIDDEN")));
}

export function closeMainWindowGracefully(pid: number): Effect.Effect<boolean> {
  if (process.platform !== "win32" || !Number.isInteger(pid) || pid <= 0) {
    return Effect.succeed(false);
  }
  const ps = `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p -and $p.CloseMainWindow()) { Write-Output 'SENT' }`;
  return runPowerShell(ps).pipe(Effect.map((out) => out.includes("SENT")));
}
