# Installs the browser without a question, looks at what Windows knows of it then, removes it, and sees that the person's
# data is still there and nothing else. Meant for a computer that is thrown away afterwards:
#   try-install.ps1 <installer> [-Folder <in LocalAppData>] [-Program <name>] [-Name <name>] [-Start] [-Keep <copy of the installed browser>]
param([Parameter(Mandatory)] $Installer, $Folder = 'FnQ Browser', $Program = 'FnQ.exe', $Name = 'FnQ', [switch] $Start, $Keep)
$ErrorActionPreference = 'Stop'
$home_ = "$env:LOCALAPPDATA\$Folder"
$application = "$home_\Application"
$uninstall = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
function Check($what, $good) { if ($good) { "ok    $what" } else { throw "WRONG $what" } }

# What there is of it before and after: every key and value of the person in the registry, and the places for shortcuts.
function Registry {
  $file = "$env:RUNNER_TEMP\registry.txt"
  reg export HKCU\Software $file /y | Out-Null
  $key = ''
  $found = New-Object System.Collections.Generic.HashSet[string]
  foreach ($line in [IO.File]::ReadLines($file)) {
    if ($line.StartsWith('[')) { $key = $line; [void] $found.Add($line) }
    elseif ($line -match '^("(\\.|[^"\\])*"|@)=') { [void] $found.Add("$key $($Matches[1])") }
  }
  , $found
}
$places = "$env:APPDATA\Microsoft\Windows\Start Menu", "$env:APPDATA\Microsoft\Internet Explorer\Quick Launch", [Environment]::GetFolderPath('Desktop'), $env:LOCALAPPDATA
function Files { $found = New-Object System.Collections.Generic.HashSet[string]
  foreach ($place in $places) { $deep = if ($place -eq $env:LOCALAPPDATA) { 0 } else { 5 }
    Get-ChildItem $place -Recurse -Depth $deep -Force -ErrorAction SilentlyContinue | ForEach-Object { [void] $found.Add($_.FullName) } }
  , $found }

Check 'it was never here' (-not (Test-Path $home_))
$keysBefore = Registry; $filesBefore = Files
foreach ($time in 'first', 'second') {
  $run = Start-Process $Installer -ArgumentList '/S' -Wait -PassThru
  Get-ChildItem $env:TEMP -Filter '*_installer.log' | ForEach-Object { if ($run.ExitCode) { Get-Content $_.FullName -Tail 60 | Write-Host } }
  Check "the $time installation ends well ($($run.ExitCode))" ($run.ExitCode -eq 0)
}

Get-ChildItem $application | Format-Table Name, Length, @{n='Version';e={$_.VersionInfo.FileVersion}} | Out-String | Write-Host
$version = (Get-ChildItem $application -Directory | Where-Object Name -Match '^\d+(\.\d+){3}$').Name
Check "one version is there: $version" ($version -is [string])
foreach ($file in $Program, "$version\chrome.dll", "$version\fnq\fnq-host.exe", "$version\fnq\fnq-book.exe", "$version\fnq\browser.fnq.host.json", "$version\resources\fnq\manifest.json", "$version\Installer\setup.exe") {
  Check $file (Test-Path "$application\$file")
}
$entry = Get-ChildItem $uninstall | Get-ItemProperty | Where-Object { $_.PSObject.Properties['InstallLocation'] -and $_.InstallLocation -like "$home_*" }
$entry | Format-List DisplayName, DisplayVersion, Publisher, DisplayIcon, UninstallString | Out-String | Write-Host
Check 'the list of programs has its name' ($entry.DisplayName -eq $Name)
$shortcut = Get-ChildItem "$env:APPDATA\Microsoft\Windows\Start Menu" -Recurse -Filter "$Name.lnk"
Check 'the start menu has it' ($null -ne $shortcut)
$shell = New-Object -ComObject Shell.Application
$id = $shell.Namespace($shortcut.DirectoryName).ParseName($shortcut.Name).ExtendedProperty('System.AppUserModel.ID')
"The taskbar knows it as $id"
Check 'the id for the taskbar is its own' ($id -like "$Name*")
"What the installation has added to the registry:"
$keysNow = Registry
$keysNow | Where-Object { $_.EndsWith(']') -and $_ -notmatch 'Classes\\Local Settings|IdentityCRL' -and -not $keysBefore.Contains($_) } | Sort-Object | ForEach-Object { "  $_" }
if ($Name -eq 'FnQ') { Check 'nothing of Helium or Chromium in it' (-not ($keysNow | Where-Object { -not $keysBefore.Contains($_) -and $_ -match 'helium|chromium|imput|chrome\.exe' })) }
if ($Keep) { Copy-Item $application $Keep -Recurse }

if ($Start) {
  # As a person would, with pages shut in, and with the usual folder for the profile.
  $page = & "$application\$Program" --headless --dump-dom 'data:text/html,<p>it shows pages' | Out-String
  Check 'it shows a page' ($page -match 'it shows pages')
  Check 'the profile is in its own folder' (Test-Path "$home_\User Data\Local State")
  Check 'and not in that of Helium or Chromium' (-not (Test-Path "$env:LOCALAPPDATA\imput") -and -not (Test-Path "$env:LOCALAPPDATA\Chromium"))
}
foreach ($mine in "$home_\User Data", "$env:LOCALAPPDATA\fnq") {
  New-Item $mine -ItemType Directory -Force | Out-Null
  Set-Content "$mine\mine.txt" 'data of the person'
}

# The command that the list of programs runs. The last words only keep it from asking.
if ($entry.UninstallString -notmatch '^"([^"]+)"(.*)$') { throw "WRONG the command to remove it: $($entry.UninstallString)" }
$run = Start-Process $Matches[1] -ArgumentList "$($Matches[2]) --force-uninstall" -Wait -PassThru
"It was removed with the number $($run.ExitCode)"
# The program that removes everything is itself removed a little later.
for ($i = 0; $i -lt 60 -and (Test-Path $application); $i++) { Start-Sleep 1 }
if (Test-Path $application) { Get-ChildItem $application -Recurse -Force | Select-Object -ExpandProperty FullName | Write-Host }
Check 'the browser is gone' (-not (Test-Path $application))
foreach ($mine in "$home_\User Data", "$env:LOCALAPPDATA\fnq") { Check "$mine is still there" (Test-Path "$mine\mine.txt") }
# Windows itself writes all the time. The folders above are the person's.
$left = @(Registry | ForEach-Object { $_ } | Where-Object { -not $keysBefore.Contains($_) }) + @(Files | ForEach-Object { $_ } | Where-Object { -not $filesBefore.Contains($_) }) |
  Where-Object { $_ -notmatch 'Classes\\Local Settings|IdentityCRL' -and $_ -notin "$env:LOCALAPPDATA\fnq", $home_, (Split-Path $home_) } | Sort-Object
"What is left:"
$left | ForEach-Object { "  $_" }
if ($Name -eq 'FnQ') { Check 'nothing of it is left but that' (-not ($left | Where-Object { $_ -match 'fnq|helium|chrom|0DDADFB4|E1744609' })) }
