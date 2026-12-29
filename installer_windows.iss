; Instalador do Seven Acesso para Windows (Inno Setup 6)
; Instala o programa, cria atalhos e deixa o Seven Acesso iniciando sozinho quando
; o cliente entra no Windows (minimizado), como o AnyDesk instalado.
; Compilado pelo GitHub Actions: .github/workflows/build-windows.yml

#define MyAppName "Seven Acesso"
#ifndef MyAppVersion
  #define MyAppVersion "1.0.0"
#endif
#define MyAppPublisher "Seven Contabilidade"
#define MyAppURL "https://contecomseven.com.br/suporte/"
#define MyAppExeName "SevenAcesso.exe"
#define MyTaskName "Seven Acesso - Inicialização"

[Setup]
AppId={{6B1F4C2E-7A57-4E7B-9C1D-5E7A0C5E7A11}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
DefaultDirName={autopf}\Seven Acesso
DefaultGroupName=Seven Acesso
DisableProgramGroupPage=yes
DisableDirPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=dist
OutputBaseFilename=SevenAcesso-Instalador
SetupIconFile=assets\seven-app-icon.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=force
RestartApplications=no
VersionInfoCompany={#MyAppPublisher}
VersionInfoDescription=Instalador do Seven Acesso Remoto
VersionInfoProductName={#MyAppName}

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "desktopicon"; Description: "Criar atalho na Área de Trabalho"; GroupDescription: "Atalhos:"
Name: "autostart"; Description: "Iniciar o Seven Acesso junto com o Windows (recomendado)"; GroupDescription: "Inicialização:"

[Files]
Source: "dist\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Seven Acesso"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\Desinstalar o Seven Acesso"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Seven Acesso"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
; Tarefa agendada: abre o Seven Acesso no login de qualquer usuário, com o nível mais alto
; disponível (sem pedir confirmação a cada login). Assim o mouse também funciona em
; programas abertos como administrador.
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; \
  Parameters: "-NoProfile -ExecutionPolicy Bypass -Command ""$a=New-ScheduledTaskAction -Execute '{app}\{#MyAppExeName}' -Argument '--inicio'; $t=New-ScheduledTaskTrigger -AtLogOn; $p=New-ScheduledTaskPrincipal -GroupId 'S-1-5-32-545' -RunLevel Highest; $s=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew; Register-ScheduledTask -TaskName '{#MyTaskName}' -Action $a -Trigger $t -Principal $p -Settings $s -Force | Out-Null"""; \
  Flags: runhidden waituntilterminated; Tasks: autostart; StatusMsg: "Configurando a inicialização automática..."
; Abre agora, já pela tarefa (elevado). Sem a tarefa, abre direto.
Filename: "{sys}\schtasks.exe"; Parameters: "/Run /TN ""{#MyTaskName}"""; Flags: runhidden nowait; Tasks: autostart; Check: not WizardSilent
Filename: "{app}\{#MyAppExeName}"; Description: "Abrir o Seven Acesso agora"; Flags: nowait postinstall skipifsilent; Tasks: not autostart

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM {#MyAppExeName}"; Flags: runhidden; RunOnceId: "FecharSevenAcesso"
Filename: "{sys}\schtasks.exe"; Parameters: "/Delete /TN ""{#MyTaskName}"" /F"; Flags: runhidden; RunOnceId: "RemoverTarefaSevenAcesso"

[Code]
// Fecha uma versão em execução antes de atualizar o programa.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM {#MyAppExeName}', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Result := '';
end;
