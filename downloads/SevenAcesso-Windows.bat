@echo off & setlocal
title Seven Acesso Remoto - Seven Contabilidade (Agente Windows)
echo ====================================================================
echo    Seven Acesso Remoto - Seven Contabilidade (Agente Windows)
echo ====================================================================
echo.
echo Iniciando agente de controle remoto (mouse e teclado)...
echo Nao feche esta janela enquanto estiver em atendimento remoto.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$parts = (Get-Content -Raw -LiteralPath '%~f0') -split '#POWERSHELL_START#', 2; Invoke-Expression $parts[1]"
pause
exit /b
#POWERSHELL_START#
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Web.Extensions

$csCode = @'
using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Collections.Generic;
using System.Web.Script.Serialization;

public class SevenAgent {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int nIndex);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [StructLayout(LayoutKind.Sequential)]
    struct INPUT {
        public uint type;
        public INPUTUNION U;
    }
    // A union precisa conter MOUSEINPUT (o maior membro): sem ele, Marshal.SizeOf(INPUT)
    // fica menor que o sizeof(INPUT) real do Windows e o SendInput rejeita TODA a digitação
    // (ERROR_INVALID_PARAMETER) — letras e números não chegavam ao computador controlado.
    [StructLayout(LayoutKind.Explicit)]
    struct INPUTUNION {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    static int ScreenW = 1920;
    static int ScreenH = 1080;
    static JavaScriptSerializer Json = new JavaScriptSerializer();
    static Dictionary<string, byte> VkMap = new Dictionary<string, byte>(StringComparer.OrdinalIgnoreCase) {
        {"backspace", 0x08}, {"tab", 0x09}, {"enter", 0x0D}, {"return", 0x0D},
        {"shift", 0x10}, {"control", 0x11}, {"alt", 0x12}, {"altgraph", 0x12},
        {"capslock", 0x14}, {"escape", 0x1B}, {"space", 0x20}, {" ", 0x20},
        {"pageup", 0x21}, {"pagedown", 0x22}, {"end", 0x23}, {"home", 0x24},
        {"arrowleft", 0x25}, {"arrowup", 0x26}, {"arrowright", 0x27}, {"arrowdown", 0x28},
        {"delete", 0x2E}, {"meta", 0x5B}, {"command", 0x5B},
        {"0", 0x30}, {"1", 0x31}, {"2", 0x32}, {"3", 0x33}, {"4", 0x34},
        {"5", 0x35}, {"6", 0x36}, {"7", 0x37}, {"8", 0x38}, {"9", 0x39},
        {"a", 0x41}, {"b", 0x42}, {"c", 0x43}, {"d", 0x44}, {"e", 0x45}, {"f", 0x46},
        {"g", 0x47}, {"h", 0x48}, {"i", 0x49}, {"j", 0x4A}, {"k", 0x4B}, {"l", 0x4C},
        {"m", 0x4D}, {"n", 0x4E}, {"o", 0x4F}, {"p", 0x50}, {"q", 0x51}, {"r", 0x52},
        {"s", 0x53}, {"t", 0x54}, {"u", 0x55}, {"v", 0x56}, {"w", 0x57}, {"x", 0x58},
        {"y", 0x59}, {"z", 0x5A},
        {"f1", 0x70}, {"f2", 0x71}, {"f3", 0x72}, {"f4", 0x73}, {"f5", 0x74}, {"f6", 0x75},
        {"f7", 0x76}, {"f8", 0x77}, {"f9", 0x78}, {"f10", 0x79}, {"f11", 0x7A}, {"f12", 0x7B},
        {";", 0xBA}, {"=", 0xBB}, {",", 0xBC}, {"-", 0xBD}, {".", 0xBE}, {"/", 0xBF},
        {"`", 0xC0}, {"[", 0xDB}, {"\\", 0xDC}, {"]", 0xDD}, {"'", 0xDE}
    };

    public static void Run() {
        try { SetProcessDPIAware(); } catch {}
        ScreenW = GetSystemMetrics(0);
        ScreenH = GetSystemMetrics(1);
        TcpListener listener = new TcpListener(IPAddress.Loopback, 9999);
        listener.Start();
        Console.WriteLine("[SevenAcesso] Agente ativo em ws://127.0.0.1:9999 - Resolucao: " + ScreenW + "x" + ScreenH);
        while (true) {
            TcpClient client = listener.AcceptTcpClient();
            Thread t = new Thread(() => HandleClient(client));
            t.IsBackground = true;
            t.Start();
        }
    }

    static void SendText(NetworkStream stream, string msg) {
        byte[] data = Encoding.UTF8.GetBytes(msg);
        List<byte> frame = new List<byte>();
        frame.Add(0x81);
        if (data.Length <= 125) {
            frame.Add((byte)data.Length);
        } else {
            frame.Add(126);
            frame.Add((byte)(data.Length >> 8));
            frame.Add((byte)(data.Length & 0xFF));
        }
        frame.AddRange(data);
        byte[] outBytes = frame.ToArray();
        stream.Write(outBytes, 0, outBytes.Length);
    }

    static void HandleClient(TcpClient client) {
        try {
            NetworkStream stream = client.GetStream();
            byte[] buf = new byte[4096];
            int n = stream.Read(buf, 0, buf.Length);
            string req = Encoding.UTF8.GetString(buf, 0, n);
            Match m = Regex.Match(req, "Sec-WebSocket-Key: (.*)", RegexOptions.IgnoreCase);
            if (!m.Success) { client.Close(); return; }
            string key = m.Groups[1].Value.Trim() + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
            string accept = Convert.ToBase64String(SHA1.Create().ComputeHash(Encoding.UTF8.GetBytes(key)));
            string resp = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n";
            byte[] respBytes = Encoding.UTF8.GetBytes(resp);
            stream.Write(respBytes, 0, respBytes.Length);
            SendText(stream, "{\"type\":\"agent_status\",\"ready\":true,\"platform\":\"win32\",\"accessibility\":true,\"screen\":{\"width\":" + ScreenW + ",\"height\":" + ScreenH + "}}");

            while (client.Connected) {
                int b0 = stream.ReadByte();
                int b1 = stream.ReadByte();
                if (b0 < 0 || b1 < 0) break;
                int opcode = b0 & 0x0F;
                if (opcode == 0x8) break;
                bool masked = (b1 & 0x80) != 0;
                int len = b1 & 0x7F;
                if (len == 126) {
                    len = (stream.ReadByte() << 8) | stream.ReadByte();
                } else if (len == 127) {
                    byte[] ext = new byte[8];
                    ReadExact(stream, ext, 8);
                    len = (int)BitConverter.ToUInt64(new byte[]{ext[7],ext[6],ext[5],ext[4],ext[3],ext[2],ext[1],ext[0]}, 0);
                }
                byte[] mask = new byte[4];
                if (masked) ReadExact(stream, mask, 4);
                byte[] payload = new byte[len];
                if (len > 0) ReadExact(stream, payload, len);
                if (masked) { for (int i = 0; i < len; i++) payload[i] ^= mask[i % 4]; }
                if (opcode == 0x9) { stream.WriteByte(0x8A); stream.WriteByte(0); continue; }
                if (opcode == 0x1) {
                    string jsonStr = Encoding.UTF8.GetString(payload);
                    ProcessCommand(stream, jsonStr);
                }
            }
        } catch {}
        try { client.Close(); } catch {}
    }

    static void ReadExact(NetworkStream s, byte[] buf, int count) {
        int offset = 0;
        while (offset < count) {
            int r = s.Read(buf, offset, count - offset);
            if (r <= 0) throw new EndOfStreamException();
            offset += r;
        }
    }

    static void ProcessCommand(NetworkStream stream, string jsonStr) {
        try {
            var d = Json.Deserialize<Dictionary<string, object>>(jsonStr);
            if (d == null || !d.ContainsKey("action")) return;
            string action = Convert.ToString(d["action"]);
            if (action == "mouse_move" || action == "mouse_down" || action == "mouse_up" || action == "mouse_click") {
                double nx = d.ContainsKey("x") ? Convert.ToDouble(d["x"], System.Globalization.CultureInfo.InvariantCulture) : 0;
                double ny = d.ContainsKey("y") ? Convert.ToDouble(d["y"], System.Globalization.CultureInfo.InvariantCulture) : 0;
                int rx = Math.Max(0, Math.Min(ScreenW - 1, (int)(nx * ScreenW)));
                int ry = Math.Max(0, Math.Min(ScreenH - 1, (int)(ny * ScreenH)));
                SetCursorPos(rx, ry);
                string btn = d.ContainsKey("button") ? Convert.ToString(d["button"]) : "left";
                if (action == "mouse_down" || action == "mouse_click") {
                    uint f = btn == "left" ? 0x0002u : (btn == "right" ? 0x0008u : 0x0020u);
                    mouse_event(f, 0, 0, 0, UIntPtr.Zero);
                }
                if (action == "mouse_click") Thread.Sleep(10);
                if (action == "mouse_up" || action == "mouse_click") {
                    uint f = btn == "left" ? 0x0004u : (btn == "right" ? 0x0010u : 0x0040u);
                    mouse_event(f, 0, 0, 0, UIntPtr.Zero);
                }
            } else if (action == "mouse_scroll") {
                int dy = d.ContainsKey("dy") ? Convert.ToInt32(d["dy"]) : 0;
                if (dy != 0) mouse_event(0x0800, 0, 0, dy * 40, UIntPtr.Zero);
            } else if (action == "type_text") {
                string text = d.ContainsKey("text") ? Convert.ToString(d["text"]) : "";
                foreach (char c in text) {
                    INPUT[] inp = new INPUT[2];
                    inp[0].type = 1; inp[0].U.ki.wScan = (ushort)c; inp[0].U.ki.dwFlags = 0x0004;
                    inp[1].type = 1; inp[1].U.ki.wScan = (ushort)c; inp[1].U.ki.dwFlags = 0x0004 | 0x0002;
                    SendInput(2, inp, Marshal.SizeOf(typeof(INPUT)));
                }
            } else if (action == "key_down" || action == "key_up") {
                string key = d.ContainsKey("key") ? Convert.ToString(d["key"]) : "";
                if (VkMap.ContainsKey(key)) {
                    keybd_event(VkMap[key], 0, action == "key_down" ? 0u : 0x0002u, UIntPtr.Zero);
                }
            } else if (action == "get_status" || action == "get_screen_info") {
                SendText(stream, "{\"type\":\"agent_status\",\"ready\":true,\"platform\":\"win32\",\"accessibility\":true,\"screen\":{\"width\":" + ScreenW + ",\"height\":" + ScreenH + "}}");
            }
        } catch {}
    }
}
'@

Add-Type -TypeDefinition $csCode -ReferencedAssemblies System.Web.Extensions
try {
    Start-Process msedge "--app=https://ronyemenezes-design.github.io/remotedesk/"
} catch {
    Start-Process "https://ronyemenezes-design.github.io/remotedesk/"
}
[SevenAgent]::Run()
