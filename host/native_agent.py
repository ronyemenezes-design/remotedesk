"""
Agente local para o Host.
Recebe comandos de mouse e teclado via WebSocket local (ws://127.0.0.1:9999)
e injeta no Sistema Operacional (macOS ou Windows).
"""
import sys
from host.input_injector import InputInjector


# Só as páginas do próprio Seven Acesso podem mandar comandos de mouse/teclado.
# Sem esta lista, qualquer site aberto no computador do cliente conseguiria
# conectar em ws://127.0.0.1:9999 e controlar o mouse e o teclado.
AGENT_ALLOWED_ORIGINS = {
    "http://localhost:8080",
    "http://127.0.0.1:8080",
    "https://ronyemenezes-design.github.io",
    "https://remoto.contecomseven.com.br",
    "http://remoto.contecomseven.com.br",
}


class NativeHostAgent:
    def __init__(self, port=9999, extra_origins=None):
        self.port = port
        self.allowed_origins = set(AGENT_ALLOWED_ORIGINS) | set(extra_origins or ())
        self.injector = InputInjector()
        self.server = None

    def connected_clients(self):
        inst = getattr(self, "server_instance", None)
        return len(inst.clients) if inst else 0

    def get_status_payload(self):
        return {
            "type": "agent_status",
            "ready": True,
            "platform": sys.platform,
            "accessibility": self.injector.is_accessibility_trusted(prompt=False),
            "screen": self.injector.get_screen_resolution(),
        }

    async def start(self):
        from server.websocket_server import HTTPServerWithWebSocket
        server_instance = HTTPServerWithWebSocket(
            host="127.0.0.1",
            port=self.port,
            on_connect_handler=self.handle_connect,
            on_message_handler=self.handle_input_event,
            allowed_origins=self.allowed_origins,
        )
        self.server_instance = server_instance
        self.server = await server_instance.start()
        print(f"[HostAgent] Agente nativo ativo em ws://127.0.0.1:{self.port} (pronto para controlar mouse/teclado)")
        return self.server

    async def handle_connect(self, client):
        await client.send_json(self.get_status_payload())

    async def handle_input_event(self, client, data):
        action = data.get("action")

        if action == "mouse_move":
            self.injector.mouse_move(data.get("x", 0), data.get("y", 0))

        elif action == "mouse_down":
            self.injector.mouse_down(data.get("x", 0), data.get("y", 0), data.get("button", "left"))

        elif action == "mouse_up":
            self.injector.mouse_up(data.get("x", 0), data.get("y", 0), data.get("button", "left"))

        elif action == "mouse_click":
            self.injector.mouse_click(data.get("x", 0), data.get("y", 0), data.get("button", "left"))

        elif action == "mouse_scroll":
            self.injector.mouse_scroll(
                data.get("dy", 0),
                data.get("dx", 0),
                wheel_y=data.get("wy"),
                wheel_x=data.get("wx"),
            )

        elif action == "key_down":
            self.injector.key_press(
                data.get("key", ""),
                down=True,
                modifiers=data.get("modifiers"),
            )

        elif action == "key_up":
            self.injector.key_press(
                data.get("key", ""),
                down=False,
                modifiers=data.get("modifiers"),
            )

        elif action == "type_text":
            self.injector.type_unicode(data.get("text", ""))

        elif action == "get_status" or action == "get_screen_info":
            await client.send_json(self.get_status_payload())

        elif action == "open_screen_recording_settings":
            # Ajustes do Sistema > Privacidade e Segurança > Gravação de Tela (macOS)
            if sys.platform == "darwin":
                import subprocess
                subprocess.Popen(
                    ["open", "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )

        elif action == "request_accessibility_prompt":
            trusted = self.injector.is_accessibility_trusted(prompt=True)
            if sys.platform == "darwin" and not trusted:
                import subprocess
                subprocess.Popen(
                    ["open", "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            payload = self.get_status_payload()
            payload["accessibility"] = trusted
            await client.send_json(payload)
