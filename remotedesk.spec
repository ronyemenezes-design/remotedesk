# -*- mode: python ; coding: utf-8 -*-
import sys
import os

block_cipher = None

# Diretório base
BASE_DIR = os.path.abspath(SPECPATH)

# Inclui todos os arquivos estáticos da interface web
datas = [
    (os.path.join(BASE_DIR, 'web'), 'web')
]

hiddenimports = [
    'asyncio',
    'ctypes',
    'server',
    'server.websocket_server',
    'server.signaling',
    'host',
    'host.input_injector',
    'host.native_agent'
]

a = Analysis(
    [os.path.join(BASE_DIR, 'main.py')],
    pathex=[BASE_DIR],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=['tkinter', 'matplotlib', 'numpy', 'scipy', 'unittest'],
    win_no_prefer_redirects=False,
    win_private_assemblies=False,
    cipher=block_cipher,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

# Configuração de Executável (.exe para Windows / binário para macOS)
IS_WIN = sys.platform.startswith('win')
IS_MAC = sys.platform == 'darwin'

if IS_MAC and os.path.exists(os.path.join(BASE_DIR, 'assets', 'icon.icns')):
    EXE_ICON = os.path.join(BASE_DIR, 'assets', 'icon.icns')
elif IS_WIN and os.path.exists(os.path.join(BASE_DIR, 'assets', 'seven-app-icon.png')):
    # PyInstaller converte o PNG para .ico (requer o pacote Pillow no ambiente de build)
    EXE_ICON = os.path.join(BASE_DIR, 'assets', 'seven-app-icon.png')
else:
    EXE_ICON = None

if IS_MAC:
    # Mac: formato em pasta (onedir) dentro do .app — é o formato recomendado pelo
    # PyInstaller para .app e mantém a identidade do app estável para as permissões do macOS.
    exe = EXE(
        pyz,
        a.scripts,
        [],
        exclude_binaries=True,
        name='SevenAcesso',
        debug=False,
        bootloader_ignore_signals=False,
        strip=False,
        upx=False,
        console=False,
        disable_windowed_traceback=False,
        argv_emulation=False,
        target_arch=None,
        codesign_identity=None,
        entitlements_file=None,
        icon=EXE_ICON,
    )
    coll = COLLECT(
        exe,
        a.binaries,
        a.zipfiles,
        a.datas,
        strip=False,
        upx=False,
        name='SevenAcesso',
    )
    app = BUNDLE(
        coll,
        name='SevenAcesso.app',
        icon=EXE_ICON,
        bundle_identifier='br.com.contecomseven.acesso',
        info_plist={
            'CFBundleName': 'Seven Acesso',
            'CFBundleDisplayName': 'Seven Acesso Remoto',
            'CFBundleIdentifier': 'br.com.contecomseven.acesso',
            'CFBundleVersion': '1.1.0',
            'CFBundleShortVersionString': '1.1.0',
            'NSHighResolutionCapable': 'True',
            'LSMinimumSystemVersion': '11.0',
            # Sem ícone parado no Dock: a janela visível é a do Seven Acesso (Chrome em modo app)
            'LSUIElement': True,
            'NSScreenCaptureUsageDescription': 'Seven Acesso Remoto precisa de permissão para capturar a tela para suporte remoto.',
            'NSAccessibilityUsageDescription': 'Seven Acesso Remoto precisa de permissão de acessibilidade para controlar o mouse e teclado.',
            'NSAppleEventsUsageDescription': 'Seven Acesso Remoto usa avisos do sistema para orientar a instalação.',
        },
    )
else:
    # Windows: um único SevenAcesso.exe
    exe = EXE(
        pyz,
        a.scripts,
        a.binaries,
        a.zipfiles,
        a.datas,
        [],
        name='SevenAcesso' if IS_WIN else 'RemoteDesk',
        debug=False,
        bootloader_ignore_signals=False,
        strip=False,
        # UPX (compactação) é um dos principais gatilhos de falso positivo em antivírus
        upx=False,
        upx_exclude=[],
        runtime_tmpdir=None,
        console=False,  # Não abre janela de prompt/terminal preta (abre direto como app GUI)
        disable_windowed_traceback=False,
        argv_emulation=False,
        target_arch=None,
        codesign_identity=None,
        entitlements_file=None,
        icon=EXE_ICON,
        version=os.path.join(BASE_DIR, 'windows_version_info.txt') if IS_WIN else None,
    )
