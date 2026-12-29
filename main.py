"""
RemoteDesk - Ponto de Entrada Principal
Inicia o Servidor de Sinalização HTTP/WebSocket (porta 8080)
e o Agente Nativo de Injeção de Teclado/Mouse (porta 9999).
"""
import asyncio
import os
import sys
import socket
import webbrowser
import subprocess

# Trata caminho quando empacotado pelo PyInstaller (sys._MEIPASS)
if getattr(sys, "frozen", False):
    current_dir = sys._MEIPASS
else:
    current_dir = os.path.dirname(os.path.abspath(__file__))

if current_dir not in sys.path:
    sys.path.insert(0, current_dir)

from server.websocket_server import HTTPServerWithWebSocket
from server.signaling import SignalingService
from host.native_agent import NativeHostAgent

def get_local_ip():
    """Tenta descobrir o endereço IP da máquina na rede local."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"

# App do cliente (SevenAcesso.exe no Windows / SevenAcesso.app no Mac): modo "cliente",
# igual ao AnyDesk — abre, mostra o ID, transmite a tela e libera mouse/teclado.
IS_FROZEN = getattr(sys, "frozen", False)
IS_MAC = sys.platform == "darwin"
IS_WIN = sys.platform.startswith("win")
IS_CLIENT_APP = IS_FROZEN and (IS_WIN or IS_MAC)
# Portas próprias do app do cliente. 8080 e 9999 são muito usadas por outros programas
# (sistemas, assinadores, servidores locais) e causavam conflito no Windows.
CLIENT_PORT = 52815
CLIENT_AGENT_PORT = 52816
CHROME_DOWNLOAD_URL = "https://www.google.com/chrome/"


def port_in_use(host, port):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind((host, port))
        return False
    except OSError:
        return True
    finally:
        s.close()


def running_instance_is_current(port):
    """Confere se quem responde na porta é esta mesma versão do Seven Acesso (modo cliente)."""
    try:
        import urllib.request
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/app.js", timeout=3) as resp:
            body = resp.read().decode("utf-8", errors="ignore")
        return "seven_id_fixo" in body
    except Exception:
        return False


def find_client_browser():
    """Windows: Edge (vem em todo Windows 10/11) ou Chrome. Mac: Google Chrome."""
    candidates = []
    if IS_WIN:
        for base in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA")):
            if base:
                candidates.append(os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"))
        for base in (os.environ.get("ProgramFiles"), os.environ.get("ProgramFiles(x86)"), os.environ.get("LOCALAPPDATA")):
            if base:
                candidates.append(os.path.join(base, "Google", "Chrome", "Application", "chrome.exe"))
    elif IS_MAC:
        for base in ("/Applications", os.path.expanduser("~/Applications")):
            candidates.append(os.path.join(base, "Google Chrome.app", "Contents", "MacOS", "Google Chrome"))
    for path in candidates:
        if os.path.exists(path):
            return path
    return None


def client_profile_dir():
    if IS_MAC:
        base = os.path.expanduser("~/Library/Application Support/SevenAcesso")
    else:
        base = os.path.join(os.environ.get("LOCALAPPDATA", os.path.expanduser("~")), "SevenAcesso")
    path = os.path.join(base, "Navegador")
    os.makedirs(path, exist_ok=True)
    return path


def close_stale_client_browsers():
    """
    Fecha janelas do navegador que ainda usam o perfil exclusivo do Seven Acesso
    (sobras de uma sessão anterior, por exemplo do .exe avulso antes de instalar).
    Uma janela antiga aberta segura o ID fixo e impede a nova de se registrar.
    """
    profile = client_profile_dir()
    try:
        if IS_WIN:
            ps = (
                "$p=[regex]::Escape('" + profile.replace("'", "''") + "');"
                "Get-CimInstance Win32_Process | "
                "Where-Object { ($_.Name -eq 'msedge.exe' -or $_.Name -eq 'chrome.exe') -and $_.CommandLine -match $p } | "
                "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
            )
            subprocess.run(
                ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=20,
            )
        elif IS_MAC:
            subprocess.run(["pkill", "-f", profile], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
    except Exception:
        pass


def launch_client_window(url):
    """
    Abre a janela do Seven Acesso num perfil de navegador exclusivo, com opções que:
    - escolhem a tela inteira automaticamente (sem a janela "escolha o que compartilhar");
    - mantêm a transmissão ativa mesmo com a janela minimizada.
    Retorna o processo do navegador (ou None se não encontrou o navegador).
    """
    browser = find_client_browser()
    if not browser:
        return None
    args = [
        browser,
        f"--app={url}",
        f"--user-data-dir={client_profile_dir()}",
        # O nome da fonte de captura depende do idioma; em inglês a tela inteira se chama "Entire screen".
        "--lang=en-US",
        "--auto-select-desktop-capture-source=Entire screen",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows",
        "--window-size=1100,760",
    ]
    if IS_MAC:
        # No Mac o Chrome ignora --lang; o idioma da interface vem do AppleLanguages.
        args += ["-AppleLanguages", "(en-US)"]
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if IS_WIN else 0
    return subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=creationflags)


def show_client_message(title, text, offer_chrome_download=False):
    if IS_WIN:
        try:
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, text, title, 0x40)
        except Exception:
            pass
    elif IS_MAC:
        safe_text = text.replace('"', "'")
        if offer_chrome_download:
            script = (
                f'set r to display dialog "{safe_text}" with title "{title}" '
                f'buttons {{"Fechar", "Baixar o Chrome"}} default button "Baixar o Chrome" with icon caution\n'
                f'if button returned of r is "Baixar o Chrome" then open location "{CHROME_DOWNLOAD_URL}"'
            )
        else:
            script = f'display dialog "{safe_text}" with title "{title}" buttons {{"OK"}} default button "OK"'
        try:
            subprocess.run(["osascript", "-e", script], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except Exception:
            pass


# Aberto pela inicialização automática do Windows (instalador): a janela começa minimizada.
START_MINIMIZED = "--inicio" in sys.argv


def minimize_client_window_later(timeout=40):
    """Windows: minimiza a janela do Seven Acesso assim que ela aparecer (sem atrapalhar o cliente)."""
    if not IS_WIN:
        return
    import threading, time, ctypes
    from ctypes import wintypes

    def worker():
        user32 = ctypes.windll.user32
        EnumProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        deadline = time.time() + timeout
        while time.time() < deadline:
            found = []

            def cb(hwnd, _):
                if user32.IsWindowVisible(hwnd):
                    n = user32.GetWindowTextLengthW(hwnd)
                    if n:
                        buf = ctypes.create_unicode_buffer(n + 1)
                        user32.GetWindowTextW(hwnd, buf, n + 1)
                        if "Seven Acesso" in buf.value:
                            found.append(hwnd)
                return True

            user32.EnumWindows(EnumProc(cb), 0)
            if found:
                time.sleep(2)  # deixa a página carregar e iniciar a transmissão
                for hwnd in found:
                    user32.ShowWindow(hwnd, 6)  # SW_MINIMIZE
                return
            time.sleep(1)

    threading.Thread(target=worker, daemon=True).start()


def open_desktop_window(url):
    """Tenta abrir a janela dedicada de aplicativo ou navegador padrão."""
    try:
        if sys.platform == "darwin":
            cmd = ["open", "-na", "Google Chrome", "--args", f"--app={url}"]
            res = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if res.returncode == 0:
                return
        elif sys.platform.startswith("win"):
            edge_cmd = ["cmd", "/c", "start", "msedge", f"--app={url}"]
            res = subprocess.run(edge_cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if res.returncode == 0:
                return
    except Exception:
        pass
    webbrowser.open(url)

async def main():
    print("=" * 65)
    print("   Seven Acesso Remoto — Seven Contabilidade (P2P)   ")
    print("=" * 65)

    local_ip = get_local_ip()
    port_web = int(os.environ.get("PORT", 8080))
    port_agent = 9999
    client_url = f"http://localhost:{CLIENT_PORT}/?modo=cliente&agente={CLIENT_AGENT_PORT}"

    if IS_CLIENT_APP:
        port_web = CLIENT_PORT
        port_agent = CLIENT_AGENT_PORT
        # Já está aberto (usuário clicou duas vezes de novo): só traz a janela e sai.
        if port_in_use("127.0.0.1", port_web) or port_in_use("127.0.0.1", port_agent):
            if not running_instance_is_current(port_web):
                # Quem ocupa a porta não é este Seven Acesso: outro programa do computador.
                show_client_message(
                    "Seven Acesso Remoto",
                    f"Outro programa deste computador está usando a porta {port_web} ou {port_agent}, "
                    "de que o Seven Acesso precisa. Reinicie o computador e abra o Seven Acesso de novo. "
                    "Se a mensagem continuar, avise a Seven Contabilidade.",
                )
                return
            if not launch_client_window(client_url):
                webbrowser.open(client_url)
            return

    # 1. Inicializar Serviço de Sinalização
    signaling = SignalingService()

    # 2. Inicializar Servidor Web & WebSocket
    static_folder = os.path.join(current_dir, "web")
    web_server = HTTPServerWithWebSocket(
        # No .exe do cliente só a própria máquina acessa (evita o alerta do Firewall do Windows);
        # a ligação com quem controla passa pela rede P2P na internet.
        host="127.0.0.1" if IS_CLIENT_APP else "0.0.0.0",
        port=port_web,
        static_dir=static_folder,
        on_message_handler=signaling.handle_message,
        on_disconnect_handler=signaling.handle_disconnect
    )
    await web_server.start()

    # 3. Inicializar Agente Nativo de Controle de Mouse e Teclado
    host_agent = NativeHostAgent(
        port=port_agent,
        extra_origins={f"http://localhost:{port_web}", f"http://127.0.0.1:{port_web}"},
    )
    await host_agent.start()

    if IS_CLIENT_APP and IS_MAC and not host_agent.injector.is_accessibility_trusted(prompt=False):
        # Mostra o aviso do próprio macOS ("Seven Acesso quer controlar este computador")
        # com o botão que abre Ajustes > Privacidade e Segurança > Acessibilidade.
        host_agent.injector.is_accessibility_trusted(prompt=True)

    if IS_CLIENT_APP:
        close_stale_client_browsers()
        browser_proc = launch_client_window(client_url)
        if browser_proc is not None and START_MINIMIZED:
            minimize_client_window_later()
        if browser_proc is None:
            if IS_MAC:
                show_client_message(
                    "Seven Acesso Remoto",
                    "Para usar o Seven Acesso no Mac é preciso ter o Google Chrome instalado. "
                    "Instale o Chrome e abra o Seven Acesso novamente.",
                    offer_chrome_download=True,
                )
            else:
                show_client_message(
                    "Seven Acesso Remoto",
                    "Não encontramos o Microsoft Edge nem o Google Chrome neste computador.\n"
                    "Instale um deles e abra o Seven Acesso novamente.",
                )
            return
        # Fechar a janela do Seven Acesso encerra o programa (como no AnyDesk).
        # A janela fica ligada ao agente local; quando ela fecha, a ligação cai.
        # (Não dá para confiar só no processo do navegador: o Edge às vezes repassa
        # a janela para outro processo e o primeiro termina na hora.)
        loop = asyncio.get_running_loop()
        started = loop.time()
        last_seen = started
        page_connected_once = False
        while True:
            await asyncio.sleep(1)
            now = loop.time()
            if host_agent.connected_clients() > 0:
                page_connected_once = True
                last_seen = now
                continue
            if page_connected_once and now - last_seen > 8:
                break  # janela fechada
            if not page_connected_once and now - started > 90 and browser_proc.poll() is not None:
                break  # a janela nunca chegou a abrir
        # Encerra o navegador do perfil exclusivo (no Mac o Chrome continua aberto sem janelas)
        if browser_proc.poll() is None:
            try:
                browser_proc.terminate()
            except Exception:
                pass
        return

    # Se for executado como aplicativo de desktop (ou sem a flag --no-browser), abre a janela
    if "--no-browser" not in sys.argv:
        open_desktop_window(f"http://localhost:{port_web}")

    print("\n[Status] Tudo pronto e em execução!")
    print(f" -> Acesso local:          http://localhost:{port_web}")
    print(f" -> Acesso na rede local:  http://{local_ip}:{port_web}")
    print("\nInstruções de Uso:")
    print(" 1. Abra o link acima no navegador do computador que deseja acessar (Host).")
    print(" 2. Clique em 'Iniciar Compartilhamento de Tela'.")
    print(" 3. Em outro computador (ou outra aba/celular na mesma rede), abra o link,")
    print("    digite o ID exibido e clique em 'Conectar'.")
    print("\n* Nota macOS: Garanta que o Terminal/Python tenha permissão em:")
    print("  'Ajustes do Sistema' > 'Privacidade e Segurança' > 'Acessibilidade'.")
    print("\nPressione Ctrl+C para encerrar o servidor a qualquer momento.")
    print("=" * 65)

    # Mantém o loop ativo
    while True:
        await asyncio.sleep(3600)

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\n[RemoteDesk] Servidor encerrado com sucesso.")
