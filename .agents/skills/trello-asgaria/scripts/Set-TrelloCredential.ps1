param([string]$Login)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
    throw 'LOCALAPPDATA est absent. Exécutez ce script sous votre compte Windows habituel.'
}
if ([string]::IsNullOrWhiteSpace($Login)) {
    $Login = Read-Host 'Identifiant du compte Trello Asgaria'
}
if ([string]::IsNullOrWhiteSpace($Login)) { throw 'Un identifiant est obligatoire.' }
$taskPassword = Read-Host 'Mot de passe Trello (saisie masquée)' -AsSecureString
try {
    if ($taskPassword.Length -eq 0) { throw 'Le mot de passe est obligatoire.' }
    $taskDirectory = Join-Path $env:LOCALAPPDATA 'Asgaria\credentials\trello'
    $taskPath = Join-Path $taskDirectory 'credential.dpapi'
    $taskRecord = [ordered]@{
        login = $Login.Trim()
        encrypted = ConvertFrom-SecureString -SecureString $taskPassword
    }
    New-Item -ItemType Directory -Path $taskDirectory -Force | Out-Null
    $taskRecord | ConvertTo-Json | Set-Content -LiteralPath $taskPath -Encoding UTF8
    Write-Output "Accès chiffrés enregistrés dans $taskPath"
} finally {
    $taskPassword.Dispose()
}
