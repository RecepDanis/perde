# Perde web sitesinin giriş şifresini belirler (veya -Kapat ile kaldırır) ve GitHub'a gönderir.
# Şifrenin kendisi hiçbir dosyaya yazılmaz; yalnızca PBKDF2-SHA256 özeti js/kilit.js içine konur.
# Kullanım:  .\sifre-belirle.ps1        (şifre sorar)
#            .\sifre-belirle.ps1 -Kapat (kilidi kaldırır)
param([switch]$Kapat, [switch]$GonderMe)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$file = Join-Path $here 'js\kilit.js'
$iter = 150000

if ($Kapat) {
    $line = "window.PERDE_KILIT = { salt: '', hash: '', iter: $iter };"
    $mesaj = 'Giriş şifresi kaldırıldı'
} else {
    $p1 = Read-Host 'Yeni şifre' -AsSecureString
    $p2 = Read-Host 'Şifre (tekrar)' -AsSecureString
    $plain = { param($s) [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)) }
    $a = & $plain $p1; $b = & $plain $p2
    if (-not $a) { Write-Host 'Şifre boş olamaz.' -ForegroundColor Red; exit 1 }
    if ($a -cne $b) { Write-Host 'Şifreler aynı değil.' -ForegroundColor Red; exit 1 }
    $salt = New-Object byte[] 16
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($salt)
    $kdf = New-Object Security.Cryptography.Rfc2898DeriveBytes ([Text.Encoding]::UTF8.GetBytes($a)), $salt, $iter, ([Security.Cryptography.HashAlgorithmName]::SHA256)
    $hash = -join ($kdf.GetBytes(32) | ForEach-Object { $_.ToString('x2') })
    $saltHex = -join ($salt | ForEach-Object { $_.ToString('x2') })
    $a = $null; $b = $null
    $line = "window.PERDE_KILIT = { salt: '$saltHex', hash: '$hash', iter: $iter };"
    $mesaj = 'Giriş şifresi güncellendi'
}

$text = [IO.File]::ReadAllText($file, [Text.Encoding]::UTF8)
$text = [Regex]::Replace($text, "window\.PERDE_KILIT = \{[^\n]*\};", $line.Replace('$', '$$'))
[IO.File]::WriteAllText($file, $text, (New-Object Text.UTF8Encoding $false))
Write-Host "[OK] $mesaj (js\kilit.js)" -ForegroundColor Green

if (-not $GonderMe) {
    Push-Location $here
    try {
        git add js/kilit.js
        git commit -q -m $mesaj
        git push -q
        Write-Host '[OK] GitHub''a gönderildi. Site 1-2 dakika içinde güncellenir.' -ForegroundColor Green
    } finally { Pop-Location }
}
