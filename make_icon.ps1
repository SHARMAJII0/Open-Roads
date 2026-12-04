Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$build = Join-Path $root 'build'
New-Item -ItemType Directory -Force -Path $build | Out-Null

$size = 256
$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

# Rounded dark background
$radius = 46
$bgPath = New-Object System.Drawing.Drawing2D.GraphicsPath
$bgPath.AddArc(0, 0, $radius, $radius, 180, 90)
$bgPath.AddArc($size - $radius, 0, $radius, $radius, 270, 90)
$bgPath.AddArc($size - $radius, $size - $radius, $radius, $radius, 0, 90)
$bgPath.AddArc(0, $size - $radius, $radius, $radius, 90, 90)
$bgPath.CloseFigure()

$rect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
$bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  $rect,
  [System.Drawing.Color]::FromArgb(255, 9, 16, 24),
  [System.Drawing.Color]::FromArgb(255, 27, 45, 60),
  60
)
$g.FillPath($bgBrush, $bgPath)

# Amber horizon arc
$arcPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(220, 240, 170, 55), 9)
$g.DrawArc($arcPen, 34, 42, 188, 188, 205, 130)

# Road sweeping up the icon
$road = New-Object System.Drawing.Drawing2D.GraphicsPath
$road.AddBezier(52, 232, 108, 196, 150, 148, 208, 54)
$roadPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 34, 39, 45), 58)
$roadPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
$roadPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
$g.DrawPath($roadPen, $road)

$dashPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 244, 187, 70), 8)
$dashPen.DashStyle = [System.Drawing.Drawing2D.DashStyle]::Dash
$dashPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
$dashPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
$g.DrawPath($dashPen, $road)

# OR monogram
$font = New-Object System.Drawing.Font('Segoe UI', 92, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$text = 'OR'
$fmt = New-Object System.Drawing.StringFormat
$fmt.Alignment = [System.Drawing.StringAlignment]::Center
$fmt.LineAlignment = [System.Drawing.StringAlignment]::Center
$textBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 245, 246, 248))
$textRect = New-Object System.Drawing.RectangleF(0, 52, $size, 120)
$g.DrawString($text, $font, $textBrush, $textRect, $fmt)

$pngPath = Join-Path $build 'icon.png'
$bmp.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()

# Wrap the PNG in a 256x256 ICO container (PNG-compressed ICO entries are supported on Vista+).
$png = [System.IO.File]::ReadAllBytes($pngPath)
$ico = New-Object System.Collections.Generic.List[byte]
$ico.AddRange([byte[]](0, 0, 1, 0, 1, 0))
$ico.AddRange([byte[]](0, 0, 0, 0, 1, 0, 32, 0))
$ico.AddRange([BitConverter]::GetBytes([uint32]$png.Length))
$ico.AddRange([BitConverter]::GetBytes([uint32]22))
$ico.AddRange($png)

$icoPath = Join-Path $build 'icon.ico'
[System.IO.File]::WriteAllBytes($icoPath, $ico.ToArray())
Write-Output "wrote $icoPath"
