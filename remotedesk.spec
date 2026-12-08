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
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,  # Não abre janela de prompt/terminal preta (abre direto como app GUI)
    disable_windowed_traceback=False,
    argv_emulation=IS_MAC,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=EXE_ICON,
    version=None,
)

# Configuração do Pacote .app para macOS
if sys.platform == 'darwin':
    app = BUNDLE(
        exe,
        name='SevenAcesso.app',
        icon=os.path.join(BASE_DIR, 'assets', 'icon.icns') if os.path.exists(os.path.join(BASE_DIR, 'assets', 'icon.icns')) else None,
        bundle_identifier='br.com.contecomseven.acesso',
        info_plist={
            'CFBundleName': 'Seven Acesso',
            'CFBundleDisplayName': 'Seven Acesso Remoto',
            'CFBundleIdentifier': 'br.com.contecomseven.acesso',
            'CFBundleVersion': '1.0.0',
            'CFBundleShortVersionString': '1.0.0',
            'NSHighResolutionCapable': 'True',
            'LSMinimumSystemVersion': '11.0',
            'NSScreenCaptureUsageDescription': 'Seven Acesso Remoto precisa de permissão para capturar a tela para suporte remoto.',
            'NSAccessibilityUsageDescription': 'Seven Acesso Remoto precisa de permissão de acessibilidade para controlar o mouse e teclado.',
        }
    )
