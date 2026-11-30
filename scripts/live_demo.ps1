# Live demo: shows CPU load per core while the blur filter runs with 1 thread, then 8 threads.
# Run from the project folder:   .\scripts\live_demo.ps1

$root = Split-Path -Parent $PSScriptRoot
$bench = Join-Path $root "bench.exe"

function Show-Run($threads) {
    $job = Start-Job -ScriptBlock {
        param($exe, $t)
        & $exe -n 3000 -f blur -k 25 -m rows -s static -t $t -r 2 --no-check
    } -ArgumentList $bench, $threads

    while ($job.State -eq 'Running') {
        $cpus = (Get-Counter '\Processor(*)\% Processor Time').CounterSamples |
            Where-Object { $_.InstanceName -ne '_total' } |
            Sort-Object { [int]$_.InstanceName }
        Clear-Host
        Write-Host "Blur 25x25 on a 3000x3000 image, running with $threads thread(s)" -ForegroundColor Cyan
        Write-Host ""
        foreach ($c in $cpus) {
            $p = [int]$c.CookedValue
            $bar = '#' * [int]($p / 2)
            $color = if ($p -gt 60) { 'Green' } else { 'DarkGray' }
            Write-Host ("CPU {0}: {1,3}%  {2}" -f $c.InstanceName, $p, $bar) -ForegroundColor $color
        }
    }
    Receive-Job $job | Out-Host
    Remove-Job $job
}

Show-Run 1
Read-Host "1 thread finished. Press Enter to run with 8 threads"
Show-Run 8
Write-Host ""
Write-Host "Done. Compare the two times above: 8 threads is faster because all cores work together." -ForegroundColor Cyan
