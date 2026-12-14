"""
Injetor de eventos de teclado e mouse multiplataforma (macOS e Windows)
usando apenas a biblioteca padrão (ctypes).
Suporta arrastar (drag), scroll, atalhos com modificadores (Ctrl/Cmd/Alt/Shift),
Unicode (acentos/ç), alta densidade (DPI) e verificação de Acessibilidade no macOS.
"""
import sys
import time
import ctypes
from ctypes import (
    Structure, c_double, c_uint32, c_uint64, c_int32, c_void_p,
    c_bool, c_ulong, c_char_p, create_unicode_buffer, byref
)


class CGPoint(Structure):
    _fields_ = [("x", c_double), ("y", c_double)]


# Estruturas do SendInput (Windows). A union precisa ter MOUSEINPUT (o maior membro)
# para que ctypes.sizeof(INPUT) bata com o sizeof(INPUT) do Windows; caso contrário o
# SendInput recusa a chamada.
class _MOUSEINPUT(Structure):
    _fields_ = [("dx", ctypes.c_int32), ("dy", ctypes.c_int32), ("mouseData", ctypes.c_uint32),
                ("dwFlags", ctypes.c_uint32), ("time", ctypes.c_uint32), ("dwExtraInfo", ctypes.c_size_t)]


class _KEYBDINPUT(Structure):
    _fields_ = [("wVk", ctypes.c_uint16), ("wScan", ctypes.c_uint16), ("dwFlags", ctypes.c_uint32),
                ("time", ctypes.c_uint32), ("dwExtraInfo", ctypes.c_size_t)]


class _INPUTUNION(ctypes.Union):
    _fields_ = [("mi", _MOUSEINPUT), ("ki", _KEYBDINPUT)]


class _INPUT(Structure):
    _fields_ = [("type", ctypes.c_uint32), ("u", _INPUTUNION)]


WIN_INPUT_MOUSE = 0
WIN_INPUT_KEYBOARD = 1
WIN_MOUSEEVENTF_MOVE = 0x0001
WIN_MOUSEEVENTF_LEFTDOWN = 0x0002
WIN_MOUSEEVENTF_LEFTUP = 0x0004
WIN_MOUSEEVENTF_RIGHTDOWN = 0x0008
WIN_MOUSEEVENTF_RIGHTUP = 0x0010
WIN_MOUSEEVENTF_MIDDLEDOWN = 0x0020
WIN_MOUSEEVENTF_MIDDLEUP = 0x0040
WIN_MOUSEEVENTF_WHEEL = 0x0800
WIN_MOUSEEVENTF_HWHEEL = 0x1000
WIN_MOUSEEVENTF_VIRTUALDESK = 0x4000
WIN_MOUSEEVENTF_ABSOLUTE = 0x8000
WIN_BUTTON_FLAGS = {
    "left": (WIN_MOUSEEVENTF_LEFTDOWN, WIN_MOUSEEVENTF_LEFTUP),
    "right": (WIN_MOUSEEVENTF_RIGHTDOWN, WIN_MOUSEEVENTF_RIGHTUP),
    "middle": (WIN_MOUSEEVENTF_MIDDLEDOWN, WIN_MOUSEEVENTF_MIDDLEUP),
}
WIN_KEYEVENTF_KEYUP = 0x0002
WIN_KEYEVENTF_UNICODE = 0x0004


# Bitmasks de modificadores no macOS (CGEventFlags)
MAC_FLAG_SHIFT = 0x00020000
MAC_FLAG_CONTROL = 0x00040000
MAC_FLAG_ALT = 0x00080000
MAC_FLAG_COMMAND = 0x00100000

MAC_KEYCODES = {
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7,
    "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15,
    "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22,
    "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29,
    "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35,
    "enter": 36, "return": 36, "l": 37, "j": 38, "'": 39, "k": 40,
    ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47,
    "tab": 48, "space": 49, " ": 49, "`": 50, "backspace": 51,
    "escape": 53, "command": 55, "meta": 55, "shift": 56,
    "capslock": 57, "alt": 58, "altgraph": 58, "control": 59,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97,
    "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
    "home": 115, "pageup": 116, "delete": 117, "end": 119, "pagedown": 121,
    "arrowleft": 123, "arrowright": 124, "arrowdown": 125, "arrowup": 126,
}

WIN_VKCODES = {
    "backspace": 0x08, "tab": 0x09, "enter": 0x0D, "return": 0x0D,
    "shift": 0x10, "control": 0x11, "alt": 0x12, "altgraph": 0x12,
    "capslock": 0x14, "escape": 0x1B, "space": 0x20, " ": 0x20,
    "pageup": 0x21, "pagedown": 0x22, "end": 0x23, "home": 0x24,
    "arrowleft": 0x25, "arrowup": 0x26, "arrowright": 0x27, "arrowdown": 0x28,
    "delete": 0x2E, "meta": 0x5B, "command": 0x5B,
    "0": 0x30, "1": 0x31, "2": 0x32, "3": 0x33, "4": 0x34,
    "5": 0x35, "6": 0x36, "7": 0x37, "8": 0x38, "9": 0x39,
    "a": 0x41, "b": 0x42, "c": 0x43, "d": 0x44, "e": 0x45, "f": 0x46,
    "g": 0x47, "h": 0x48, "i": 0x49, "j": 0x4A, "k": 0x4B, "l": 0x4C,
    "m": 0x4D, "n": 0x4E, "o": 0x4F, "p": 0x50, "q": 0x51, "r": 0x52,
    "s": 0x53, "t": 0x54, "u": 0x55, "v": 0x56, "w": 0x57, "x": 0x58,
    "y": 0x59, "z": 0x5A,
    "f1": 0x70, "f2": 0x71, "f3": 0x72, "f4": 0x73, "f5": 0x74, "f6": 0x75,
    "f7": 0x76, "f8": 0x77, "f9": 0x78, "f10": 0x79, "f11": 0x7A, "f12": 0x7B,
    ";": 0xBA, "=": 0xBB, ",": 0xBC, "-": 0xBD, ".": 0xBE, "/": 0xBF,
    "`": 0xC0, "[": 0xDB, "\\": 0xDC, "]": 0xDD, "'": 0xDE,
}


class InputInjector:
    def __init__(self):
        self.platform = sys.platform
        self.screen_width = 1920
        self.screen_height = 1080
        self._pressed_buttons = set()
        self._init_platform()

    def _init_platform(self):
        if self.platform == "darwin":
            try:
                self.app = ctypes.cdll.LoadLibrary("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices")
                self.cf = ctypes.cdll.LoadLibrary("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")

                # Liberação de objetos CoreFoundation
                self.cf.CFRelease.argtypes = [c_void_p]
                self.cf.CFRelease.restype = None
                self.cf.CFStringCreateWithCString.argtypes = [c_void_p, c_char_p, c_uint32]
                self.cf.CFStringCreateWithCString.restype = c_void_p
                self.cf.CFDictionaryCreate.argtypes = [
                    c_void_p, ctypes.POINTER(c_void_p), ctypes.POINTER(c_void_p),
                    ctypes.c_long, c_void_p, c_void_p
                ]
                self.cf.CFDictionaryCreate.restype = c_void_p
                self.kCFBooleanTrue = c_void_p.in_dll(self.cf, "kCFBooleanTrue")
                self.kKeyCB = ctypes.addressof(ctypes.c_byte.in_dll(self.cf, "kCFTypeDictionaryKeyCallBacks"))
                self.kValCB = ctypes.addressof(ctypes.c_byte.in_dll(self.cf, "kCFTypeDictionaryValueCallBacks"))
                self.kAXPromptKey = c_void_p.in_dll(self.app, "kAXTrustedCheckOptionPrompt")

                # Verificação de permissão de Acessibilidade (AXIsProcessTrusted)
                self.app.AXIsProcessTrusted.restype = c_bool
                self.app.AXIsProcessTrustedWithOptions.argtypes = [c_void_p]
                self.app.AXIsProcessTrustedWithOptions.restype = c_bool

                main_display = self.app.CGMainDisplayID()
                self.screen_width = self.app.CGDisplayPixelsWide(main_display)
                self.screen_height = self.app.CGDisplayPixelsHigh(main_display)

                self.app.CGEventCreateMouseEvent.restype = c_void_p
                self.app.CGEventCreateMouseEvent.argtypes = [c_void_p, c_uint32, CGPoint, c_uint32]

                self.app.CGEventPost.argtypes = [c_uint32, c_void_p]

                self.app.CGEventCreateKeyboardEvent.restype = c_void_p
                self.app.CGEventCreateKeyboardEvent.argtypes = [c_void_p, c_uint32, c_bool]

                self.app.CGEventSetFlags.restype = None
                self.app.CGEventSetFlags.argtypes = [c_void_p, c_uint64]

                self.app.CGEventKeyboardSetUnicodeString.restype = None
                self.app.CGEventKeyboardSetUnicodeString.argtypes = [c_void_p, c_ulong, ctypes.c_wchar_p]

                self.app.CGEventCreateScrollWheelEvent2.restype = c_void_p
                self.app.CGEventCreateScrollWheelEvent2.argtypes = [
                    c_void_p, c_uint32, c_uint32, c_int32, c_int32, c_int32
                ]

                trusted = self.is_accessibility_trusted(prompt=False)
                print(f"[InputInjector] macOS inicializado. Resolução: {self.screen_width}x{self.screen_height} | Acessibilidade: {trusted}")
            except Exception as e:
                print(f"[InputInjector] Erro ao carregar ApplicationServices no macOS: {e}")

        elif self.platform.startswith("win"):
            try:
                # Garante coordenadas físicas corretas em telas Windows com escala 125%/150%/200%
                try:
                    shcore = ctypes.windll.shcore
                    shcore.SetProcessDpiAwareness(2)
                except Exception:
                    try:
                        ctypes.windll.user32.SetProcessDPIAware()
                    except Exception:
                        pass

                self.user32 = ctypes.windll.user32
                self.screen_width = self.user32.GetSystemMetrics(0)
                self.screen_height = self.user32.GetSystemMetrics(1)
                print(f"[InputInjector] Windows inicializado. Resolução: {self.screen_width}x{self.screen_height}")
            except Exception as e:
                print(f"[InputInjector] Erro ao carregar user32 no Windows: {e}")
        else:
            print(f"[InputInjector] Aviso: Plataforma {self.platform} não suporta injeção nativa direta.")

    def is_accessibility_trusted(self, prompt=False):
        """Verifica se o processo tem permissão de Acessibilidade (sempre True no Windows)."""
        if self.platform != "darwin":
            return True
        try:
            if not prompt:
                return bool(self.app.AXIsProcessTrusted())
            keys = (c_void_p * 1)(self.kAXPromptKey)
            vals = (c_void_p * 1)(self.kCFBooleanTrue)
            options = self.cf.CFDictionaryCreate(None, keys, vals, 1, self.kKeyCB, self.kValCB)
            trusted = bool(self.app.AXIsProcessTrustedWithOptions(options))
            self.cf.CFRelease(options)
            return trusted
        except Exception:
            return False

    def get_screen_resolution(self):
        return {"width": self.screen_width, "height": self.screen_height}

    def _refresh_screen_size(self):
        try:
            if self.platform == "darwin":
                main_display = self.app.CGMainDisplayID()
                self.screen_width = self.app.CGDisplayPixelsWide(main_display) or self.screen_width
                self.screen_height = self.app.CGDisplayPixelsHigh(main_display) or self.screen_height
            elif self.platform.startswith("win"):
                self.screen_width = self.user32.GetSystemMetrics(0) or self.screen_width
                self.screen_height = self.user32.GetSystemMetrics(1) or self.screen_height
        except Exception:
            pass

    # ---------- Windows: eventos reais de mouse via SendInput ----------
    # SetCursorPos + mouse_event não geram movimento "de verdade" na fila de entrada:
    # arrastar janelas, selecionar texto e passar o mouse sobre menus falhavam em vários apps.
    def _win_send_mouse(self, flags, dx=0, dy=0, data=0):
        inp = _INPUT()
        inp.type = WIN_INPUT_MOUSE
        inp.u.mi = _MOUSEINPUT(int(dx), int(dy), int(data) & 0xFFFFFFFF, flags, 0, 0)
        self.user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(_INPUT))

    def _win_absolute(self, px, py):
        """Converte um pixel da tela principal para a escala 0..65535 da área de trabalho virtual."""
        vx = self.user32.GetSystemMetrics(76)   # SM_XVIRTUALSCREEN
        vy = self.user32.GetSystemMetrics(77)   # SM_YVIRTUALSCREEN
        vw = self.user32.GetSystemMetrics(78) or self.screen_width   # SM_CXVIRTUALSCREEN
        vh = self.user32.GetSystemMetrics(79) or self.screen_height  # SM_CYVIRTUALSCREEN
        ax = int(round((px - vx) * 65535 / max(1, vw - 1)))
        ay = int(round((py - vy) * 65535 / max(1, vh - 1)))
        return ax, ay

    def _win_mouse_at(self, px, py, extra_flags=0):
        ax, ay = self._win_absolute(px, py)
        self._win_send_mouse(
            WIN_MOUSEEVENTF_MOVE | WIN_MOUSEEVENTF_ABSOLUTE | WIN_MOUSEEVENTF_VIRTUALDESK | extra_flags,
            ax, ay,
        )

    def _normalize_coords(self, norm_x, norm_y):
        self._refresh_screen_size()
        real_x = max(0, min(self.screen_width - 1, int(norm_x * self.screen_width)))
        real_y = max(0, min(self.screen_height - 1, int(norm_y * self.screen_height)))
        return real_x, real_y

    def _post_and_release(self, evt):
        if evt:
            self.app.CGEventPost(0, evt)
            self.cf.CFRelease(evt)

    def mouse_move(self, norm_x, norm_y):
        real_x, real_y = self._normalize_coords(norm_x, norm_y)
        if self.platform == "darwin":
            pt = CGPoint(float(real_x), float(real_y))
            # Se algum botão estiver pressionado, envia evento de Drag para permitir arrastar janelas/seleções
            if "left" in self._pressed_buttons:
                evt_type, btn_type = 6, 0  # kCGEventLeftMouseDragged
            elif "right" in self._pressed_buttons:
                evt_type, btn_type = 7, 1  # kCGEventRightMouseDragged
            elif "middle" in self._pressed_buttons:
                evt_type, btn_type = 27, 2  # kCGEventOtherMouseDragged
            else:
                evt_type, btn_type = 5, 0  # kCGEventMouseMoved
            evt = self.app.CGEventCreateMouseEvent(None, evt_type, pt, btn_type)
            self._post_and_release(evt)
        elif self.platform.startswith("win"):
            self._win_mouse_at(real_x, real_y)

    def mouse_down(self, norm_x, norm_y, button="left"):
        self._pressed_buttons.add(button)
        real_x, real_y = self._normalize_coords(norm_x, norm_y)
        if self.platform == "darwin":
            pt = CGPoint(float(real_x), float(real_y))
            evt_type = 1 if button == "left" else (3 if button == "right" else 25)
            btn_type = 0 if button == "left" else (1 if button == "right" else 2)
            evt = self.app.CGEventCreateMouseEvent(None, evt_type, pt, btn_type)
            self._post_and_release(evt)
        elif self.platform.startswith("win"):
            down_flag = WIN_BUTTON_FLAGS.get(button, WIN_BUTTON_FLAGS["left"])[0]
            self._win_mouse_at(real_x, real_y, down_flag)

    def mouse_up(self, norm_x, norm_y, button="left"):
        self._pressed_buttons.discard(button)
        real_x, real_y = self._normalize_coords(norm_x, norm_y)
        if self.platform == "darwin":
            pt = CGPoint(float(real_x), float(real_y))
            evt_type = 2 if button == "left" else (4 if button == "right" else 26)
            btn_type = 0 if button == "left" else (1 if button == "right" else 2)
            evt = self.app.CGEventCreateMouseEvent(None, evt_type, pt, btn_type)
            self._post_and_release(evt)
        elif self.platform.startswith("win"):
            up_flag = WIN_BUTTON_FLAGS.get(button, WIN_BUTTON_FLAGS["left"])[1]
            self._win_mouse_at(real_x, real_y, up_flag)

    def mouse_click(self, norm_x, norm_y, button="left"):
        self.mouse_move(norm_x, norm_y)
        self.mouse_down(norm_x, norm_y, button)
        time.sleep(0.01)
        self.mouse_up(norm_x, norm_y, button)

    def mouse_scroll(self, dy, dx=0, wheel_y=None, wheel_x=None):
        """
        Rolagem. wheel_y/wheel_x vêm em unidades do Windows (120 = um "clique" da roda;
        positivo = para cima / para a direita) e permitem rolagem suave e proporcional,
        inclusive a partir do trackpad do Mac. dy/dx (linhas) ficam por compatibilidade.
        """
        if wheel_y is None and wheel_x is None:
            wheel_y = int(dy) * 40
            wheel_x = int(dx) * 40
        wheel_y = int(wheel_y or 0)
        wheel_x = int(wheel_x or 0)
        if not wheel_y and not wheel_x:
            return
        if self.platform == "darwin":
            # kCGScrollEventUnitPixel = 0; 120 unidades ≈ 100 px (mesma escala usada pelo navegador)
            evt = self.app.CGEventCreateScrollWheelEvent2(
                None, 0, 2, int(round(wheel_y / 1.2)), int(round(wheel_x / 1.2)), 0
            )
            self._post_and_release(evt)
        elif self.platform.startswith("win"):
            if wheel_y:
                self._win_send_mouse(WIN_MOUSEEVENTF_WHEEL, data=wheel_y)
            if wheel_x:
                self._win_send_mouse(WIN_MOUSEEVENTF_HWHEEL, data=wheel_x)

    def type_unicode(self, text):
        """Digita texto diretamente com suporte completo a caracteres especiais e acentos."""
        if not text:
            return
        if self.platform == "darwin":
            for char in text:
                buf = create_unicode_buffer(char)
                evt_down = self.app.CGEventCreateKeyboardEvent(None, 0, True)
                if evt_down:
                    self.app.CGEventKeyboardSetUnicodeString(evt_down, len(char), buf)
                    self._post_and_release(evt_down)
                evt_up = self.app.CGEventCreateKeyboardEvent(None, 0, False)
                if evt_up:
                    self.app.CGEventKeyboardSetUnicodeString(evt_up, len(char), buf)
                    self._post_and_release(evt_up)
        elif self.platform.startswith("win"):
            # keybd_event não suporta KEYEVENTF_UNICODE (o scan code é de 1 byte e trunca
            # caracteres fora do Latin-1); SendInput é a API correta para texto Unicode.
            data = text.encode("utf-16-le")
            units = [int.from_bytes(data[i:i + 2], "little") for i in range(0, len(data), 2)]
            for unit in units:
                inputs = (_INPUT * 2)()
                for idx, flags in enumerate((WIN_KEYEVENTF_UNICODE, WIN_KEYEVENTF_UNICODE | WIN_KEYEVENTF_KEYUP)):
                    inputs[idx].type = WIN_INPUT_KEYBOARD
                    inputs[idx].u.ki = _KEYBDINPUT(0, unit, flags, 0, 0)
                sent = self.user32.SendInput(2, inputs, ctypes.sizeof(_INPUT))
                if sent != 2:
                    print(f"[InputInjector] SendInput falhou ao digitar {chr(unit)!r} (erro {ctypes.GetLastError()})")

    def _mac_flags_from_modifiers(self, modifiers):
        if not modifiers:
            return 0
        flags = 0
        if modifiers.get("shift"):
            flags |= MAC_FLAG_SHIFT
        if modifiers.get("ctrl"):
            flags |= MAC_FLAG_CONTROL
        if modifiers.get("alt"):
            flags |= MAC_FLAG_ALT
        if modifiers.get("meta"):
            flags |= MAC_FLAG_COMMAND
        return flags

    def key_press(self, key_name, down=True, modifiers=None):
        """Trata teclas especiais, letras em atalhos (Ctrl+C, Cmd+V) e modificadores."""
        k = (key_name or "").lower()
        if self.platform == "darwin":
            keycode = MAC_KEYCODES.get(k)
            if keycode is not None:
                evt = self.app.CGEventCreateKeyboardEvent(None, keycode, down)
                if evt:
                    flags = self._mac_flags_from_modifiers(modifiers)
                    if flags:
                        self.app.CGEventSetFlags(evt, flags)
                    self._post_and_release(evt)
        elif self.platform.startswith("win"):
            vk_code = WIN_VKCODES.get(k)
            if vk_code is not None:
                flag = 0 if down else 0x0002
                self.user32.keybd_event(vk_code, 0, flag, 0)
