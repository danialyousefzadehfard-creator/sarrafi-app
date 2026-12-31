# Runs every test in a throwaway headless browser profile. Needs only Windows and Chrome or Edge.
param([switch]$Live, [string]$Page = "index", [int]$Port = 8766) # -Live: against the real server, with a throwaway account. -Page more: the second half
$app = Split-Path $PSScriptRoot
$browser = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe" | Where-Object { Test-Path $_ } | Select-Object -First 1
$mime = @{ '.html' = 'text/html'; '.js' = 'text/javascript'; '.css' = 'text/css'; '.png' = 'image/png'; '.woff2' = 'font/woff2'; '.webmanifest' = 'application/manifest+json' }
$prof = Join-Path $env:TEMP "sarrafi-test-$PID-$Port"
$server = New-Object Net.HttpListener
$server.Prefixes.Add("http://localhost:$Port/")
$server.Start()
$chrome = Start-Process $browser -PassThru -ArgumentList "--headless=new --disable-gpu --no-first-run --remote-debugging-port=0 --user-data-dir=`"$prof`" http://localhost:$Port/tests/$(if ($Live) { "live" } else { $Page }).html"
$result = $null
$until = (Get-Date).AddSeconds($(if ($Live) { 100 } else { 100 }))
try {
  while (-not $result -and (Get-Date) -lt $until) {
    $wait = $server.GetContextAsync()
    while (-not $wait.Wait(200) -and (Get-Date) -lt $until) { }
    if (-not $wait.IsCompleted) { break }
    $c = $wait.Result
    try {
      $path = $c.Request.Url.AbsolutePath.TrimStart('/')
      if ($c.Request.HttpMethod -eq 'POST') {
        $result = (New-Object IO.StreamReader($c.Request.InputStream, [Text.Encoding]::UTF8)).ReadToEnd()
      } else {
        if (-not $path) { $path = 'index.html' }
        $file = Join-Path $app $path
        if (Test-Path $file -PathType Leaf) {
          $b = [IO.File]::ReadAllBytes($file)
          if ($c.Request.Url.AbsolutePath -eq '/' -and -not $Live) { $b = [Text.Encoding]::UTF8.GetBytes([Text.Encoding]::UTF8.GetString($b).Replace('<script src="core.js">', '<script src="tests/fake.js"></script><script src="core.js">')) }
          $c.Response.ContentType = $mime[[IO.Path]::GetExtension($file)]
          $c.Response.OutputStream.Write($b, 0, $b.Length)
        } else { $c.Response.StatusCode = 404 }
      }
    } catch { }
    try { $c.Response.Close() } catch { }
  }
} finally {
  $server.Stop()
  taskkill /PID $chrome.Id /T /F | Out-Null
  Start-Sleep -Milliseconds 500
  Remove-Item $prof -Recurse -Force -ErrorAction SilentlyContinue
}
if (-not $result) { 'NO RESULT in time'; exit 1 }
$result -split "`n" | Where-Object { $_ -notmatch '^ok' }
if ($result -match '^ALL PASSED') { exit 0 } else { exit 1 }
