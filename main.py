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

# Executável do Windows (SevenAcesso.exe): modo "cliente", igual ao AnyDesk — dois cliques,
# mostra o ID, transmite a tela e libera mouse/teclado sem nenhum outro passo.
IS_WINDOWS_CLIENT_EXE = getattr(sys, "frozen", False) and sys.platform.startswith("win")
CLIENT_PORT = 8080


def port_in_use(host, port):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind((host, port))
        return False
    except OSError:
        return True
    finally:
        s.close()


def find_windows_browser():
    """Localiza o Edge (vem em todo Windows 10/11) ou, na falta dele, o Chrome."""
    candidates = []
    for base in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA")):
        if not base:
            continue
        candidates.append(os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"))
    for base in (os.environ.get("ProgramFiles"), os.environ.get("ProgramFiles(x86)"), os.environ.get("LOCALAPPDATA")):
        if not base:
            continue
        candidates.append(os.path.join(base, "Google", "Chrome", "Application", "chrome.exe"))
    for path in candidates:
        if os.path.exists(path):
            return path
    return None


def launch_client_window(url):
    """
    Abre a janela do Seven Acesso num perfil de navegador exclusivo, com opções que:
    - escolhem a tela inteira automaticamente (sem a janela "escolha o que compartilhar");
    - mantêm a transmissão ativa mesmo com a janela minimizada.
    Retorna o processo do navegador (ou None se não encontrou Edge/Chrome).
    """
    browser = find_windows_browser()
    if not browser:
        return None
    profile_dir = os.path.join(os.environ.get("LOCALAPPDATA", os.path.expanduser("~")), "SevenAcesso", "Navegador")
    os.makedirs(profile_dir, exist_ok=True)
    args = [
        browser,
        f"--app={url}",
        f"--user-data-dir={profile_dir}",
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
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    return subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=creationflags)


def show_windows_message(title, text):
    try:
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, text, title, 0x40)
    except Exception:
        pass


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
    client_url = f"http://localhost:{CLIENT_PORT}/?modo=cliente"

    if IS_WINDOWS_CLIENT_EXE:
        port_web = CLIENT_PORT
        # Já está aberto (usuário clicou duas vezes de novo): só traz a janela e sai.
        if port_in_use("127.0.0.1", port_web) or port_in_use("127.0.0.1", port_agent):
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
        host="127.0.0.1" if IS_WINDOWS_CLIENT_EXE else "0.0.0.0",
        port=port_web,
        static_dir=static_folder,
        on_message_handler=signaling.handle_message,
        on_disconnect_handler=signaling.handle_disconnect
    )
    await web_server.start()

    # 3. Inicializar Agente Nativo de Controle de Mouse e Teclado
    host_agent = NativeHostAgent(port=port_agent)
    await host_agent.start()

    if IS_WINDOWS_CLIENT_EXE:
        browser_proc = launch_client_window(client_url)
        if browser_proc is None:
            show_windows_message(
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
                return  # janela fechada
            if not page_connected_once and now - started > 90 and browser_proc.poll() is not None:
                return  # a janela nunca chegou a abrir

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
