# Opens the browser as a person sees it and takes a picture of the screen:  picture.ps1 <folder of the browser> <folder for pictures>
# The programs in it must be those for tests.
param([Parameter(Mandatory)] $App, [Parameter(Mandatory)] $Pictures)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$env:FNQ_TEST_DIR = "$env:RUNNER_TEMP\picture-data"
New-Item $Pictures -ItemType Directory -Force | Out-Null
$browser = Start-Process "$App\FnQ.exe" -ArgumentList "--user-data-dir=$env:RUNNER_TEMP\picture", '--start-maximized' -PassThru
foreach ($name in 'window-start', 'window') {
  Start-Sleep $(if ($name -eq 'window') { 15 } else { 3 })
  $screen = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $picture = New-Object Drawing.Bitmap $screen.Width, $screen.Height
  [Drawing.Graphics]::FromImage($picture).CopyFromScreen($screen.Location, [Drawing.Point]::Empty, $screen.Size)
  $picture.Save("$(Resolve-Path $Pictures)\$name.png")
}
"$((Get-Process FnQ | Where-Object MainWindowTitle).MainWindowTitle)"
Stop-Process $browser
