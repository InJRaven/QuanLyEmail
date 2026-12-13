param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[a-zA-Z0-9_][a-zA-Z0-9_.-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*$')]
    [string]$Destination,
    [ValidateRange(1,65535)][int]$Port = 22
)
$ErrorActionPreference = 'Stop'
$ssh = (Get-Command ssh.exe -CommandType Application -ErrorAction Stop).Source
Write-Host 'After SSH sign-in, open http://127.0.0.1:47831/#family-section in this computer browser.'
Write-Host 'Keep this terminal open. Press Ctrl+C to close the tunnel.'
& $ssh -N -T -o ExitOnForwardFailure=yes -o ForwardAgent=no -o ServerAliveInterval=30 -p $Port -L '127.0.0.1:47831:127.0.0.1:47831' -L '127.0.0.1:47832:127.0.0.1:47832' $Destination
exit $LASTEXITCODE
