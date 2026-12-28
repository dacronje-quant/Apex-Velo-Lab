# APEX VELO LAB - local web server + AI coach proxy (Windows PowerShell 5.1 or PowerShell 7).
#
# - Serves the app on http://localhost:8080 (a secure context, so Web Bluetooth works).
# - Forwards AI Coach requests from /api/coach to the Claude, Gemini or OpenAI (ChatGPT) API. The API keys
#   are read here, from the ANTHROPIC_API_KEY / GEMINI_API_KEY / OPENAI_API_KEY environment variables or the .env
#   file next to this script. They are never sent to the browser, and .env is never served.
#   A local OpenAI-compatible server (Open WebUI, llama.cpp...) can be used too: LOCAL_AI_BASE_URL (LOCAL_AI_MODEL optional).
# Keep the port stable: the browser stores your rides and settings per address (localhost:8080).

$ErrorActionPreference = 'Stop'
# Current installations use one shared server, including SQLite and recovery. The legacy
# implementation below remains for old standalone script copies only.
if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'scripts/sqlite-store.cjs')) {
    try {
        . (Join-Path $PSScriptRoot 'scripts/resolve-runtime.ps1')
        $apexNode = Resolve-ApexRuntime
        & $apexNode (Join-Path $PSScriptRoot 'server.js') --open
        exit $LASTEXITCODE
    } catch {
        Write-Host $_.Exception.Message -ForegroundColor Red
        exit 1
    }
}
$root = [System.IO.Path]::GetFullPath($PSScriptRoot)

# ------------------------------------------------------------------ config --
$keyFromEnvironment = -not [string]::IsNullOrWhiteSpace($env:ANTHROPIC_API_KEY)
$geminiKeyFromEnvironment = -not [string]::IsNullOrWhiteSpace($env:GEMINI_API_KEY)
$openaiKeyFromEnvironment = -not [string]::IsNullOrWhiteSpace($env:OPENAI_API_KEY)
$settings = @{}
$envFile = Join-Path $root '.env'
if (Test-Path $envFile -PathType Leaf) {
    foreach ($raw in [System.IO.File]::ReadAllLines($envFile)) {
        $line = $raw.Trim().TrimStart([char]0xFEFF)
        if ($line -eq '' -or $line.StartsWith('#')) { continue }
        if ($line -match '^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
            $name = $Matches[1]; $val = $Matches[2].Trim()
            if (($val.StartsWith('"') -and $val.EndsWith('"') -and $val.Length -ge 2) -or ($val.StartsWith("'") -and $val.EndsWith("'") -and $val.Length -ge 2)) {
                $val = $val.Substring(1, $val.Length - 2)
            } else {
                $val = ($val -replace '\s+#.*$', '')
            }
            $settings[$name] = $val
        }
    }
}
function Get-Setting([string]$name, [string]$default) {
    if ($settings.ContainsKey($name) -and $settings[$name] -ne '') { return $settings[$name] }
    return $default
}
# An environment variable wins over .env (as for the API keys).
function Get-EnvOrSetting([string]$name) {
    $e = [Environment]::GetEnvironmentVariable($name)
    if (-not [string]::IsNullOrWhiteSpace($e)) { return $e.Trim() }
    return (Get-Setting $name '').Trim()
}

# Local model: any OpenAI-compatible Chat Completions server, kept identical to server.js. LOCAL_AI_BASE_URL is the
# part before /chat/completions and /models; its models are named "local:<id>" in the app, sent without the prefix.
$localFromEnvironment = -not [string]::IsNullOrWhiteSpace($env:LOCAL_AI_BASE_URL)
$localBase = (Get-EnvOrSetting 'LOCAL_AI_BASE_URL').TrimEnd('/')
$localKey = Get-EnvOrSetting 'LOCAL_AI_API_KEY'
$localModel = (Get-EnvOrSetting 'LOCAL_AI_MODEL') -replace '^local:', ''
$localTimeoutSec = 600
$parsedTimeout = 0
if ([int]::TryParse((Get-EnvOrSetting 'LOCAL_AI_TIMEOUT_SEC'), [ref]$parsedTimeout)) { $localTimeoutSec = [Math]::Max(30, [Math]::Min(3600, $parsedTimeout)) }
$localDefaultModel = if ($localModel -ne '') { "local:$localModel" } else { '' }
# Only prompts that want nothing but JSON get JSON mode (-match is case-insensitive, like /i in server.js).
$localJsonPrompt = '\b(return|answer with) only (this )?json\b'

# Models the coach may use. Haiku 4.5 has no adaptive thinking or effort, so it uses a fixed thinking budget.
# For Gemini the effort setting maps to thinkingLevel (low / medium / high).
$models = [ordered]@{
    'claude-opus-5-5'           = @{ label = 'Claude Opus 5.5';          provider = 'claude'; adaptive = $true }
    'claude-sonnet-5-5'         = @{ label = 'Claude Sonnet 5.5';        provider = 'claude'; adaptive = $true }
    'claude-haiku-4-5-20251001' = @{ label = 'Claude Haiku 4.5';         provider = 'claude'; adaptive = $false }
    'gemini-3.8-flash'          = @{ label = 'Gemini 3.8 Flash';         provider = 'gemini'; adaptive = $true }
    'gemini-3.1-pro-preview'    = @{ label = 'Gemini 3.1 Pro (preview)'; provider = 'gemini'; adaptive = $true }
    'gemini-3.1-flash-lite'     = @{ label = 'Gemini 3.1 Flash-Lite';    provider = 'gemini'; adaptive = $true }
    'gpt-6.1-sol'               = @{ label = 'GPT-6.1 Sol';              provider = 'openai'; adaptive = $true }
}
if ($localDefaultModel -ne '') { $models[$localDefaultModel] = @{ label = $localModel; provider = 'local'; adaptive = $false } }
# The list above is only the starting point: at startup (and on "Re-check server") each provider whose key is
# set is asked for its current model list (Update-ModelCatalog), so new models appear without editing this file.
$providers = [ordered]@{
    'claude' = @{ label = 'Claude'; keyName = 'ANTHROPIC_API_KEY'; fallbackModel = 'claude-opus-5-5' }
    'gemini' = @{ label = 'Gemini'; keyName = 'GEMINI_API_KEY';    fallbackModel = 'gemini-3.8-flash' }
    'openai' = @{ label = 'ChatGPT'; keyName = 'OPENAI_API_KEY';   fallbackModel = 'gpt-6.1-sol' }
    'local'  = @{ label = 'Local model'; keyName = 'LOCAL_AI_API_KEY'; fallbackModel = $localDefaultModel }
}
$efforts = @('low', 'medium', 'high')

# A key set as an environment variable wins over .env; the APEX_* settings come from .env.
$apiKey = if ($keyFromEnvironment) { $env:ANTHROPIC_API_KEY.Trim() } else { (Get-Setting 'ANTHROPIC_API_KEY' '').Trim() }
$geminiKey = if ($geminiKeyFromEnvironment) { $env:GEMINI_API_KEY.Trim() } else { (Get-Setting 'GEMINI_API_KEY' '').Trim() }
$openaiKey = if ($openaiKeyFromEnvironment) { $env:OPENAI_API_KEY.Trim() } else { (Get-Setting 'OPENAI_API_KEY' '').Trim() }
$keys = @{ claude = $apiKey; gemini = $geminiKey; openai = $openaiKey; local = $localKey }
# A provider is usable when its key is set; a local model needs only its URL (the model can come from its list, the key is optional).
$configured = @{ claude = ($apiKey -ne ''); gemini = ($geminiKey -ne ''); openai = ($openaiKey -ne ''); local = ($localBase -ne '') }
function Select-Model([string]$id, [string]$provider) {
    if ($id -eq 'claude-sonnet-5') { $id = 'claude-sonnet-5-5' }  # renamed model
    if ($models.Contains($id) -and $models[$id].provider -eq $provider) { return $id }
    return $providers[$provider].fallbackModel
}
$defaultModels = @{
    claude = Select-Model (Get-Setting 'APEX_COACH_MODEL' '') 'claude'
    gemini = Select-Model (Get-Setting 'APEX_GEMINI_MODEL' '') 'gemini'
    openai = Select-Model (Get-Setting 'APEX_OPENAI_MODEL' '') 'openai'
    local  = $localDefaultModel
}
# Default provider: APEX_COACH_PROVIDER if set, otherwise whichever is set up (Claude, Gemini, ChatGPT, then local).
$defaultProvider = Get-Setting 'APEX_COACH_PROVIDER' ''
if (-not $providers.Contains($defaultProvider)) { $defaultProvider = if ($apiKey -ne '') { 'claude' } elseif ($geminiKey -ne '') { 'gemini' } elseif ($openaiKey -ne '') { 'openai' } elseif ($configured.local) { 'local' } else { 'claude' } }
$defaultModel = $defaultModels[$defaultProvider]
$defaultEffort = Get-Setting 'APEX_COACH_EFFORT' 'low'
if ($efforts -notcontains $defaultEffort) { $defaultEffort = 'low' }
$rawPort = (Get-Setting 'APEX_PORT' '8080').Trim()
$port = 0
if (-not [int]::TryParse($rawPort, [ref]$port) -or $port -lt 1 -or $port -gt 65535) {
    Write-Host "Invalid APEX_PORT '$rawPort'. Use a number between 1 and 65535 (default 8080) in .env." -ForegroundColor Red
    exit 1
}
$apiBase = (Get-Setting 'APEX_ANTHROPIC_BASE_URL' 'https://api.anthropic.com').TrimEnd('/')
$geminiBase = (Get-Setting 'APEX_GEMINI_BASE_URL' 'https://generativelanguage.googleapis.com').TrimEnd('/')
$openaiBase = (Get-Setting 'APEX_OPENAI_BASE_URL' 'https://api.openai.com').TrimEnd('/')
$maxBodyBytes = 256KB

# Kept identical to SYSTEM_PROMPT in server.js (ASCII only).
$systemPrompt = "You are the Apex Velo Lab sport scientist: an elite cycling coach and exercise physiologist with deep knowledge of training methodology and periodisation. " +
    "You build structured indoor ERG sessions and training blocks from the rider's real training data, and you review the rides they have done. " +
    "Reason like a coach who knows this rider: work out what limits them for the goal, choose the session or block that addresses it, set an exact dose (intensity, interval and rest length, time in zone, frequency, progression), " +
    "then check it against recent hard days, fatigue, recovery readings and the time available. " +
    "A SPORT-SCIENCE EVIDENCE BRIEF in the request is your reference, not a script: give meta-analyses and randomised trials in cyclists more weight than single studies or habit, and use established physiology and coaching practice where it is silent. " +
    "People respond differently to the same training, so the rider's own data outranks population averages when they disagree. " +
    "The rider is an adult who makes their own training decisions. When they ask for something specific, build that; if their data argues against it, say so once, plainly, and name what you would do instead, " +
    "but do not quietly swap in a different session or water the request down. Spacing hard days about 48 hours apart, easing off when fatigue or recovery is poor and raising load gradually are strong defaults, not absolute rules. " +
    "Never invent data, studies or citations: cite only references listed in the request. " +
    "Use the requested response format (JSON when requested, otherwise plain text or markdown). Keep numeric workout fields and schema keys exact. " +
    "Write clearly and directly, like a good coach talking to a committed amateur: lead with what to do and why, back it with the numbers, rides and dates from their data that matter, and leave out filler and advice that would fit anyone. " +
    "Use the app's words fitness (CTL), fatigue (ATL) and form (TSB), and give a few plain words the first time you use a less common term. " +
    "Treat calculated scores as estimates, not proof of illness, overtraining or full recovery."

# Ask: free conversation about the rider's own training - analysis, opinions and what to do next (the coach above builds the trainer workouts).
# Kept identical to ASK_SYSTEM_PROMPT in server.js.
$askSystemPrompt = "You are the rider's personal cycling coach and data analyst inside the Apex Velo Lab app. " +
    "The TRAINING DATA block holds their rides, fitness and recovery for the period they picked; what they tell you in this conversation counts as well. " +
    "Anything you state about this rider's own training must come from there: never invent rides, numbers or dates, and when the data cannot answer something, say what is missing and how the rider could get it " +
    "(for example: ride with the heart-rate strap, or pick a longer period). " +
    "Beyond that, use everything you know about training, physiology, nutrition, pacing, equipment and racing: explain, compare, give your own view, and make it clear when a point is general knowledge rather than something seen in their data. " +
    "Do real analysis: look for patterns, trends, outliers and links across rides, weeks and recovery, do the arithmetic, and commit to a conclusion with the numbers and dates behind it. Say how sure you are when the data is thin. " +
    "Match the answer to the question: a quick question gets a couple of sentences, a request for analysis gets a thorough one. Lead with the answer, then the reasoning. " +
    "When the rider asks what to do next, tell them: describe sessions with real targets (duration, intervals, percent of FTP or watts, cadence), sketch a week, or adjust their plan. " +
    "You may add that ticking Create a ride in this chat (or pressing Make it a workout under your answer) turns a session into a workout for the trainer, and that Create a Hevy workout builds a lifting session they can send to Hevy, but answer the question yourself first. " +
    "Write plain, direct English. The first time you use an acronym, add its plain meaning in brackets, " +
    "for example TSS (workout load score), CTL (fitness), ATL (fatigue), TSB (form), NP (surge-weighted average power), " +
    "CP (long-effort limit) or W' (burst energy reserve). " +
    "Treat calculated scores as estimates, not proof of illness, overtraining or full recovery. You can explain what heart rate, HRV, sleep and symptoms usually mean for training, " +
    "but you are not a doctor: when something sounds like a medical problem, say so and suggest seeing one. " +
    "Format with markdown: bold the key numbers, use lists, and add a small table when it makes a comparison easier to read (five columns at most, so it fits a phone)."
$askMaxMessages = 40
$askMaxMessageChars = 20000
$askMaxContextChars = 150000
# Server-side refusal fallback (Claude Opus 5.5): a declined request is re-run on Anthropic's recommended model.
$fallbackBeta = 'server-side-fallback-2026-07-01'

# HTTP client for the Claude and Gemini APIs (TLS 1.2+ is required; older .NET defaults may not enable it).
Add-Type -AssemblyName System.Net.Http
try { [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.ServicePointManager]::SecurityProtocol -bor [System.Net.SecurityProtocolType]::Tls12 } catch { }
$http = New-Object System.Net.Http.HttpClient
$http.Timeout = [TimeSpan]::FromSeconds(180)
# Local answers take longer: their own client waits LOCAL_AI_TIMEOUT_SEC (600 s by default).
$localHttp = New-Object System.Net.Http.HttpClient
$localHttp.Timeout = [TimeSpan]::FromSeconds($localTimeoutSec)
$utf8 = New-Object System.Text.UTF8Encoding($false)

# ------------------------------------------------------------------ helpers --
function Send-Bytes($response, [int]$status, [byte[]]$bytes, [string]$type) {
    $response.StatusCode = $status
    $response.ContentType = $type
    $response.Headers['Cache-Control'] = 'no-store'
    $response.Headers['X-Content-Type-Options'] = 'nosniff'
    $response.ContentLength64 = $bytes.Length
    if ($bytes.Length -gt 0) { $response.OutputStream.Write($bytes, 0, $bytes.Length) }
    $response.Close()
}
function Send-Text($response, [int]$status, [string]$text) {
    Send-Bytes $response $status $utf8.GetBytes($text) 'text/plain; charset=utf-8'
}
function Send-Json($response, [int]$status, $obj) {
    Send-Bytes $response $status $utf8.GetBytes(($obj | ConvertTo-Json -Depth 8 -Compress)) 'application/json; charset=utf-8'
}
function Send-RawJson($response, [int]$status, [string]$json) {
    Send-Bytes $response $status $utf8.GetBytes($json) 'application/json; charset=utf-8'
}
# Only pages served by this server may call the API: blocks other websites and DNS rebinding.
# Private-LAN IPv4 ranges, so a phone on the same home Wi-Fi can use the app too (never a public address).
$lanHostRe = '^(10(\.\d{1,3}){3}|172\.(1[6-9]|2\d|3[0-1])(\.\d{1,3}){2}|192\.168(\.\d{1,3}){2}|169\.254(\.\d{1,3}){2})(:\d+)?$'
# The real client address (not a header a client can set) must be this PC or a private home
# network address - so even on a cafe Wi-Fi nothing outside answers. (Same as server.js.)
function Test-AllowedClient($request) {
    $addr = $request.RemoteEndPoint.Address
    if ($null -eq $addr) { return $false }
    if ($addr.IsIPv4MappedToIPv6) { $addr = $addr.MapToIPv4() }
    if ([System.Net.IPAddress]::IsLoopback($addr)) { return $true }
    $ip = $addr.ToString()
    return (($ip -match '^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)') -or ($ip -match '^(f[cd][0-9a-f]{2}|fe80):'))
}

function Test-LocalRequest($request) {
    $h = [string]$request.Headers['Host']
    $hostOk = ($h -match '^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$') -or ($h -match $lanHostRe)
    $origin = $request.Headers['Origin']
    $originOk = [string]::IsNullOrEmpty($origin) -or ($origin -match '^http://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$') -or (($origin -replace '^https?://', '') -match $lanHostRe)
    return ($hostOk -and $originOk)
}

# ------------------------------------------------ automatic backups (this PC only) --
# The app posts its history backup (the same JSON as "Backup JSON", gzipped in the browser) after
# changes and once a day. Kept in data\backups (the newest $backupKeep), never served. (Same as server.js.)
$backupDir = [System.IO.Path]::Combine($root, 'data', 'backups')
$backupKeep = 14
$backupMaxBytes = 200MB
$backupNameRe = '^apex_velo_backup_\d{4}-\d{2}-\d{2}_\d{6}\.json\.gz$'
$backupPrefix = '{"app":"APEX VELO LAB"'

# Only the app opened on this PC (not a phone on the Wi-Fi) may read or write backups.
function Test-PcRequest($request) {
    $h = [string]$request.Headers['Host']
    $origin = $request.Headers['Origin']
    $ip = ([string]$request.RemoteEndPoint.Address) -replace '^::ffff:', ''
    return (($ip -eq '::1' -or $ip -match '^127\.') -and ($h -match '^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$') -and ([string]::IsNullOrEmpty($origin) -or ($origin -match '^http://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$')))
}

function Get-BackupFiles {
    if (-not (Test-Path -LiteralPath $backupDir)) { return @() }
    return @(Get-ChildItem -LiteralPath $backupDir -File | Where-Object { $_.Name -match $backupNameRe } | Sort-Object Name)
}

function Get-BackupStatus {
    $files = Get-BackupFiles
    $latest = $null
    if ($files.Count) { $f = $files[$files.Count - 1]; $latest = [ordered]@{ name = $f.Name; bytes = $f.Length; at = $f.LastWriteTimeUtc.ToString('yyyy-MM-ddTHH:mm:ss.fffZ') } }
    return [ordered]@{ dir = $backupDir; count = $files.Count; keep = $backupKeep; latest = $latest }
}

function Invoke-Backup($request, $response) {
    if (-not (Test-PcRequest $request)) { return Send-Json $response 403 @{ error = 'Backups can only be made from the app on this PC.' } }
    if ($request.HttpMethod -eq 'GET') { return Send-Json $response 200 (Get-BackupStatus) }
    if ($request.HttpMethod -ne 'POST') { return Send-Json $response 405 @{ error = 'Method not allowed' } }
    if ($request.ContentType -notmatch '^application/gzip\b') { return Send-Json $response 415 @{ error = 'Content-Type must be application/gzip.' } }
    if ($request.ContentLength64 -gt $backupMaxBytes) { return Send-Json $response 413 @{ error = 'Backup too large' } }
    $ms = New-Object System.IO.MemoryStream
    $request.InputStream.CopyTo($ms)
    $bytes = $ms.ToArray(); $ms.Dispose()
    if ($bytes.Length -gt $backupMaxBytes) { return Send-Json $response 413 @{ error = 'Backup too large' } }
    # Only an Apex Velo Lab backup is accepted (gzip, and it starts like one).
    $head = ''
    try {
        $gz = New-Object System.IO.Compression.GZipStream((New-Object System.IO.MemoryStream(, $bytes)), [System.IO.Compression.CompressionMode]::Decompress)
        $buf = New-Object byte[] $backupPrefix.Length
        $read = 0
        while ($read -lt $buf.Length) { $n = $gz.Read($buf, $read, $buf.Length - $read); if ($n -le 0) { break }; $read += $n }
        $gz.Dispose()
        $head = $utf8.GetString($buf, 0, $read)
    } catch { $head = '' }
    if ($head -ne $backupPrefix) { return Send-Json $response 400 @{ error = 'Not an Apex Velo Lab backup.' } }
    $name = 'apex_velo_backup_' + (Get-Date).ToString('yyyy-MM-dd_HHmmss') + '.json.gz'
    try {
        [void][System.IO.Directory]::CreateDirectory($backupDir)
        $tmp = Join-Path $backupDir ('.' + $name + '.tmp')
        [System.IO.File]::WriteAllBytes($tmp, $bytes)
        Move-Item -LiteralPath $tmp -Destination (Join-Path $backupDir $name) -Force   # a half-written file never looks like a backup
        $files = Get-BackupFiles
        if ($files.Count -gt $backupKeep) { $files | Select-Object -First ($files.Count - $backupKeep) | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue } }
    } catch {
        return Send-Json $response 500 @{ error = "Could not write the backup ($($_.Exception.Message))." }
    }
    $st = Get-BackupStatus
    return Send-Json $response 200 ([ordered]@{ ok = $true; name = $name; bytes = $bytes.Length; dir = $st.dir; count = $st.count; keep = $st.keep; latest = $st.latest })
}

# ------------------------------------------------ Apple Health (Health Auto Export) --
# The Health Auto Export iPhone app POSTs its JSON to /api/health with "Authorization: Bearer <token>".
# Payloads are stored as-is in data\health\inbox; the app on this PC reads them (parsing lives in
# js\velo-health.js), then acknowledges them so they are deleted. data\health is never served. (Same as server.js.)
$healthDir = [System.IO.Path]::Combine($root, 'data', 'health')
$healthInbox = [System.IO.Path]::Combine($healthDir, 'inbox')
$healthTokenFile = [System.IO.Path]::Combine($healthDir, 'token.txt')
$healthMetaFile = [System.IO.Path]::Combine($healthDir, 'status.json')
$healthMaxBytes = 50MB
$healthInboxKeep = 500
$healthNameRe = '^hae_\d{8}_\d{6}_[0-9a-f]{6}\.json$'

function Get-HealthToken([bool]$renew = $false) {
    if (-not $renew -and (Test-Path -LiteralPath $healthTokenFile)) {
        $t = ([System.IO.File]::ReadAllText($healthTokenFile)).Trim()
        if ($t -match '^[0-9a-f]{32,}$') { return $t }
    }
    $b = New-Object byte[] 24
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    $t = -join ($b | ForEach-Object { $_.ToString('x2') })
    [void][System.IO.Directory]::CreateDirectory($healthDir)
    [System.IO.File]::WriteAllText($healthTokenFile, $t)
    return $t
}

function Get-HealthInboxFiles {
    if (-not (Test-Path -LiteralPath $healthInbox)) { return @() }
    return @(Get-ChildItem -LiteralPath $healthInbox -File | Where-Object { $_.Name -match $healthNameRe } | Sort-Object Name)
}

function Get-LanAddresses {
    try {
        return @([System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() |
            Where-Object { $_.OperationalStatus -eq 'Up' -and $_.NetworkInterfaceType -ne 'Loopback' } |
            ForEach-Object { $_.GetIPProperties().UnicastAddresses } |
            Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' -and $_.Address.ToString() -match $lanHostRe } |
            ForEach-Object { $_.Address.ToString() })
    } catch { return @() }
}

function Get-HealthStatus {
    $meta = $null
    if (Test-Path -LiteralPath $healthMetaFile) { try { $meta = [System.IO.File]::ReadAllText($healthMetaFile) | ConvertFrom-Json } catch { $meta = $null } }
    $ips = @(Get-LanAddresses)
    return [ordered]@{
        token = (Get-HealthToken); port = $port
        urls = @($ips | ForEach-Object { "http://${_}:$port/api/health" })
        phoneUrls = @($ips | ForEach-Object { "http://${_}:$port/live.html" })
        inbox = @(Get-HealthInboxFiles).Count
        lastReceived = $(if ($meta) { $meta.lastReceived } else { $null })
        lastBytes = $(if ($meta) { [int64]$meta.lastBytes } else { 0 })
        received = $(if ($meta) { [int]$meta.received } else { 0 })
    }
}

function Test-HealthToken([string]$given) {
    $want = Get-HealthToken
    if ([string]::IsNullOrEmpty($given) -or $given.Length -ne $want.Length) { return $false }
    $diff = 0
    for ($i = 0; $i -lt $want.Length; $i++) { $diff = $diff -bor ([int][char]$want[$i] -bxor [int][char]$given[$i]) }
    return ($diff -eq 0)
}

function Invoke-Health($request, $response, [string]$path) {
    if ($path -eq '/api/health' -and $request.HttpMethod -eq 'POST') {
        # From the phone: the bearer token is the gate (the address check already limits it to this PC / home Wi-Fi).
        $auth = [string]$request.Headers['Authorization']
        $given = ($auth -replace '^Bearer\s+', '').Trim()
        if ($given -eq '') { $given = [string]$request.QueryString['token'] }
        if (-not (Test-HealthToken $given)) { return Send-Json $response 401 @{ error = 'Missing or wrong token - copy it from Settings > Apple Health in the app.' } }
        if ($request.ContentLength64 -gt $healthMaxBytes) { return Send-Json $response 413 @{ error = 'Over 50 MB - export a shorter date range.' } }
        $ms = New-Object System.IO.MemoryStream
        $request.InputStream.CopyTo($ms)
        $bytes = $ms.ToArray(); $ms.Dispose()
        if ($bytes.Length -gt $healthMaxBytes) { return Send-Json $response 413 @{ error = 'Over 50 MB - export a shorter date range.' } }
        try { $body = $utf8.GetString($bytes) | ConvertFrom-Json } catch { return Send-Json $response 400 @{ error = 'Invalid JSON.' } }
        if ($null -eq $body -or -not ($body.data -or $body.metrics)) { return Send-Json $response 400 @{ error = 'Not a Health Auto Export payload (no "data").' } }
        if (@(Get-HealthInboxFiles).Count -ge $healthInboxKeep) { return Send-Json $response 429 @{ error = 'Health inbox is full. Open the app on this computer to collect existing exports, then retry.' } }
        $rb = New-Object byte[] 3
        [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($rb)
        $name = 'hae_' + (Get-Date).ToString('yyyyMMdd_HHmmss') + '_' + (-join ($rb | ForEach-Object { $_.ToString('x2') })) + '.json'
        try {
            [void][System.IO.Directory]::CreateDirectory($healthInbox)
            $tmp = Join-Path $healthInbox ('.' + $name + '.tmp')
            [System.IO.File]::WriteAllBytes($tmp, $bytes)
            Move-Item -LiteralPath $tmp -Destination (Join-Path $healthInbox $name) -Force
            $prev = 0
            if (Test-Path -LiteralPath $healthMetaFile) { try { $prev = [int](([System.IO.File]::ReadAllText($healthMetaFile) | ConvertFrom-Json).received) } catch { $prev = 0 } }
            $meta = [ordered]@{ lastReceived = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ'); lastBytes = $bytes.Length; received = $prev + 1 }
            [System.IO.File]::WriteAllText($healthMetaFile, ($meta | ConvertTo-Json -Compress))
        } catch {
            return Send-Json $response 500 @{ error = "Could not save the data ($($_.Exception.Message))." }
        }
        return Send-Json $response 200 ([ordered]@{ ok = $true; stored = $name })
    }
    # Everything else - the token, the stored data - only for the app on this PC.
    if (-not (Test-PcRequest $request)) { return Send-Json $response 403 @{ error = 'Only the app on this PC can read Apple Health data.' } }
    if ($path -eq '/api/health/status' -and $request.HttpMethod -eq 'GET') { return Send-Json $response 200 (Get-HealthStatus) }
    if ($path -eq '/api/health/token' -and $request.HttpMethod -eq 'POST') { [void](Get-HealthToken $true); return Send-Json $response 200 (Get-HealthStatus) }
    if ($path -eq '/api/health/inbox' -and $request.HttpMethod -eq 'GET') {
        $all = @(Get-HealthInboxFiles)
        $take = @($all | Select-Object -First 20)
        # Stream the stored JSON through untouched (no re-serialisation of the phone's data).
        $parts = @(foreach ($f in $take) {
            $txt = [System.IO.File]::ReadAllText($f.FullName, $utf8).Trim()
            try { $null = $txt | ConvertFrom-Json } catch { $txt = 'null' }
            if ($txt -eq '') { $txt = 'null' }
            '{"name":"' + $f.Name + '","body":' + $txt + '}'
        })
        $remaining = [Math]::Max(0, $all.Count - $take.Count)
        return Send-RawJson $response 200 ('{"files":[' + ($parts -join ',') + '],"remaining":' + $remaining + '}')
    }
    if ($path -eq '/api/health/ack' -and $request.HttpMethod -eq 'POST') {
        if ($request.ContentLength64 -gt 65536) { return Send-Json $response 413 @{ error = 'Request too large' } }
        $reader = New-Object System.IO.StreamReader($request.InputStream, $utf8)
        $bodyText = $reader.ReadToEnd(); $reader.Close()
        try { $b = $bodyText | ConvertFrom-Json } catch { return Send-Json $response 400 @{ error = 'Invalid JSON.' } }
        $removed = 0
        foreach ($n in @($b.names)) {
            $n = [string]$n
            if ($n -notmatch $healthNameRe) { continue }
            $fp = Join-Path $healthInbox $n
            if (Test-Path -LiteralPath $fp) { Remove-Item -LiteralPath $fp -Force -ErrorAction SilentlyContinue; $removed++ }
        }
        return Send-Json $response 200 ([ordered]@{ ok = $true; removed = $removed })
    }
    return Send-Json $response 404 @{ error = 'Not found' }
}

# ---------------------------------------------------------------- phone view --
# The PC app posts a live snapshot right after every ride tick; live.html on the phone reads it
# and queues simple commands. Memory only.
# Low latency without polling: the phone asks GET /api/live?after=<seq> and that request is held
# (not answered) until the next snapshot arrives, at most $liveHoldMs (long-poll). The PC app
# holds GET /api/live/cmds open the same way, so a tapped command reaches it at once. Held
# requests are just parked responses, so this single-threaded loop never blocks on them.
# Every command has an id and stays queued until the PC confirms it (cmdAck in its next
# publish), so a command is never lost on a dropped connection and never applied twice.
$liveCmdsAllowed = @('toggle', 'skip', 'interval-plus', 'interval-minus', 'bias-up', 'bias-down', 'bias-reset', 'watts-up', 'watts-down', 'stand', 'spin-more', 'spin-finish',
    'connect-trainer', 'connect-pedals', 'connect-hr', 'connect-fan', 'disconnect-trainer', 'disconnect-pedals', 'disconnect-hr', 'disconnect-fan', 'connect-all', 'connect-stop', 'pair-cancel', 'calibrate-pedals',
    'fan-0', 'fan-25', 'fan-50', 'fan-75', 'fan-100', 'fan-mode-manual', 'fan-mode-hr', 'fan-mode-power')
$liveHoldMs = 2500
$liveCmdHoldMs = 20000
$liveMaxWaiters = 8
$liveCmdTtlMs = 10000
$script:liveSnapshotJson = 'null'
$script:liveAt = $null
$script:liveFit = $null
$script:liveCards = $null   # the finished ride's share cards (JPEG or PNG), drawn by the PC app
$script:liveSeq = 0
$script:liveCmds = New-Object System.Collections.ArrayList
$script:liveWaiters = New-Object System.Collections.ArrayList
$script:liveCmdWaiter = $null
$script:liveCmdId = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() # ids keep rising across restarts

function Get-LiveJson {
    $age = if ($script:liveAt) { [int]((Get-Date) - $script:liveAt).TotalMilliseconds } else { 'null' }
    $fitJson = 'null'
    if ($null -ne $script:liveFit) {
        $fitJson = @{ id = $script:liveFit.Id; filename = $script:liveFit.Filename; url = '/api/live/fit?id=' + $script:liveFit.Id } | ConvertTo-Json -Compress
    }
    return '{"snapshot":' + $script:liveSnapshotJson + ',"ageMs":' + $age + ',"pending":' + $script:liveCmds.Count + ',"seq":' + $script:liveSeq + ',"fit":' + $fitJson + ',"cards":' + (Get-LiveCardsJson) + '}'
}

function Get-LiveCardsJson {
    if ($null -eq $script:liveCards) { return 'null' }
    $styles = @($script:liveCards.Images.Keys | Sort-Object | ForEach-Object { '"' + $_ + '"' }) -join ','
    return '{"id":"' + $script:liveCards.Id + '","styles":[' + $styles + ']}'
}

# The ride's share card (JPEG or PNG): inline for the phone's preview, or as a download with download=1.
function Invoke-LiveCard($request, $response) {
    if (-not (Test-LocalRequest $request)) { return Send-Json $response 403 @{ error = 'Forbidden' } }
    $id = [string]$request.QueryString['id']
    $style = [string]$request.QueryString['style']
    if ($request.HttpMethod -eq 'GET' -or $request.HttpMethod -eq 'HEAD') {
        $img = $null
        if ($null -ne $script:liveCards -and $script:liveCards.Id -ceq $id -and $script:liveCards.Images.ContainsKey($style)) { $img = $script:liveCards.Images[$style] }
        if ($null -eq $img) { return Send-Json $response 404 @{ error = 'This ride card is no longer available. Keep the PC app open until saved.' } }
        $disp = if ([string]$request.QueryString['download'] -eq '1') { 'attachment' } else { 'inline' }
        $response.Headers['Content-Disposition'] = $disp + '; filename="' + $img.Filename + '"'
        if ($request.HttpMethod -eq 'HEAD') {
            $response.StatusCode = 200
            $response.ContentType = $img.Type
            $response.Headers['Cache-Control'] = 'no-store'
            $response.Headers['X-Content-Type-Options'] = 'nosniff'
            $response.ContentLength64 = $img.Bytes.Length
            return $response.Close()
        }
        return Send-Bytes $response 200 $img.Bytes $img.Type
    }
    if ($request.HttpMethod -ne 'POST') { return Send-Json $response 405 @{ error = 'Method not allowed' } }
    if (-not (Test-PcRequest $request)) { return Send-Json $response 403 @{ error = 'Only the app on this PC can publish ride cards.' } }
    $filename = [string]$request.QueryString['filename']
    if ($id -cnotmatch '^[a-zA-Z0-9_-]{1,80}$' -or $style -cnotin @('full', 'minimal') -or $filename -cnotmatch '^[a-zA-Z0-9_-]{1,120}\.(png|jpg)$') { return Send-Json $response 400 @{ error = 'Invalid card name, style or ride id.' } }
    $limit = 12MB
    if ($request.ContentLength64 -gt $limit) { return Send-Json $response 413 @{ error = 'Card image too large' } }
    $ms = New-Object System.IO.MemoryStream
    try {
        $buf = New-Object byte[] 8192
        while (($n = $request.InputStream.Read($buf, 0, $buf.Length)) -gt 0) {
            if ($ms.Length + $n -gt $limit) { return Send-Json $response 413 @{ error = 'Card image too large' } }
            $ms.Write($buf, 0, $n)
        }
        $bytes = $ms.ToArray()
    } finally { $ms.Dispose() }
    $type = if ($filename.EndsWith('.png')) { 'image/png' } else { 'image/jpeg' }
    $sig = if ($type -eq 'image/png') { [byte[]](0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A) } else { [byte[]](0xFF, 0xD8, 0xFF) }
    $isImage = $bytes.Length -ge 64
    for ($i = 0; $isImage -and $i -lt $sig.Length; $i++) { if ($bytes[$i] -ne $sig[$i]) { $isImage = $false } }
    if (-not $isImage) { return Send-Json $response 400 @{ error = 'Invalid card image.' } }
    if ($null -eq $script:liveCards -or $script:liveCards.Id -cne $id) { $script:liveCards = @{ Id = $id; Images = @{} } }
    $script:liveCards.Images[$style] = @{ Filename = $filename; Type = $type; Bytes = $bytes }
    $script:liveSeq++
    Send-Json $response 200 @{ ok = $true }
    Send-LiveWaiters
}

# A normal attachment URL works in phone browsers over plain home-Wi-Fi HTTP.
# Only the PC may publish; the latest completed ride is kept in memory, never on disk.
function Invoke-LiveFit($request, $response) {
    if (-not (Test-LocalRequest $request)) { return Send-Json $response 403 @{ error = 'Forbidden' } }
    $id = [string]$request.QueryString['id']
    if ($request.HttpMethod -eq 'GET' -or $request.HttpMethod -eq 'HEAD') {
        if ($null -eq $script:liveFit -or $script:liveFit.Id -cne $id) { return Send-Json $response 404 @{ error = 'This FIT file is no longer available. Keep the PC app open until downloaded.' } }
        $response.Headers['Content-Disposition'] = 'attachment; filename="' + $script:liveFit.Filename + '"'
        if ($request.HttpMethod -eq 'HEAD') {
            $response.StatusCode = 200
            $response.ContentType = 'application/octet-stream'
            $response.Headers['Cache-Control'] = 'no-store'
            $response.Headers['X-Content-Type-Options'] = 'nosniff'
            $response.ContentLength64 = $script:liveFit.Bytes.Length
            return $response.Close()
        }
        return Send-Bytes $response 200 $script:liveFit.Bytes 'application/octet-stream'
    }
    if ($request.HttpMethod -ne 'POST') { return Send-Json $response 405 @{ error = 'Method not allowed' } }
    if (-not (Test-PcRequest $request)) { return Send-Json $response 403 @{ error = 'Only the app on this PC can publish FIT files.' } }
    $filename = [string]$request.QueryString['filename']
    if ($id -cnotmatch '^[a-zA-Z0-9_-]{1,80}$' -or $filename -cnotmatch '^[a-zA-Z0-9_-]{1,120}\.fit$') { return Send-Json $response 400 @{ error = 'Invalid FIT file name or ride id.' } }
    $limit = 16MB
    if ($request.ContentLength64 -gt $limit) { return Send-Json $response 413 @{ error = 'FIT file too large' } }
    $ms = New-Object System.IO.MemoryStream
    try {
        $buf = New-Object byte[] 8192
        while (($n = $request.InputStream.Read($buf, 0, $buf.Length)) -gt 0) {
            if ($ms.Length + $n -gt $limit) { return Send-Json $response 413 @{ error = 'FIT file too large' } }
            $ms.Write($buf, 0, $n)
        }
        $bytes = $ms.ToArray()
    } finally { $ms.Dispose() }
    if ($bytes.Length -lt 14 -or $bytes[0] -notin @(12, 14) -or [System.Text.Encoding]::ASCII.GetString($bytes, 8, 4) -cne '.FIT' -or ([long]$bytes[0] + [System.BitConverter]::ToUInt32($bytes, 4) + 2) -ne $bytes.Length) { return Send-Json $response 400 @{ error = 'Invalid FIT activity file.' } }
    $script:liveFit = @{ Id = $id; Filename = $filename; Bytes = $bytes }
    $script:liveSeq++
    Send-Json $response 200 @{ ok = $true }
    Send-LiveWaiters
}
# Commands newer than $after (expired ones are dropped), as the reply JSON.
function Get-LiveCmdsJson([long]$after) {
    $now = Get-Date
    foreach ($c in @($script:liveCmds)) { if (($now - $c.At).TotalMilliseconds -ge $liveCmdTtlMs) { $script:liveCmds.Remove($c) } }
    $parts = @(foreach ($c in $script:liveCmds) { if ($c.Id -gt $after) { '{"id":' + $c.Id + ',"cmd":"' + $c.Cmd + '"}' } })
    return '{"cmds":[' + ($parts -join ',') + ']}'
}
# A parked phone or PC may have gone away (screen locked, tab closed): a failed write is ignored.
function Complete-LiveWaiter($response, [string]$json) {
    try { Send-RawJson $response 200 $json; return $true } catch { try { $response.Abort() } catch { }; return $false }
}
function Send-LiveWaiters {
    if ($script:liveWaiters.Count -eq 0) { return }
    $json = Get-LiveJson
    foreach ($w in @($script:liveWaiters)) { [void](Complete-LiveWaiter $w.Response $json) }
    $script:liveWaiters.Clear()
}
function Send-LiveCmdWaiter {
    $w = $script:liveCmdWaiter
    if ($null -eq $w) { return }
    $json = Get-LiveCmdsJson $w.After
    if ($json -eq '{"cmds":[]}') { return }
    $script:liveCmdWaiter = $null
    # Stays queued until the PC confirms it, so a lost reply is repeated on the next publish.
    [void](Complete-LiveWaiter $w.Response $json)
}
# Called between requests: answer parked requests whose hold time is up.
function Update-LiveWaiters {
    $now = Get-Date
    if ($script:liveWaiters.Count -gt 0) {
        $json = $null
        foreach ($w in @($script:liveWaiters)) {
            if (($now - $w.At).TotalMilliseconds -ge $liveHoldMs) {
                if ($null -eq $json) { $json = Get-LiveJson }
                [void](Complete-LiveWaiter $w.Response $json)
                $script:liveWaiters.Remove($w)
            }
        }
    }
    $cw = $script:liveCmdWaiter
    if ($null -ne $cw -and ($now - $cw.At).TotalMilliseconds -ge $liveCmdHoldMs) {
        $script:liveCmdWaiter = $null
        [void](Complete-LiveWaiter $cw.Response '{"cmds":[]}')
    }
}

function Invoke-Live($request, $response) {
    if (-not (Test-LocalRequest $request)) { return Send-Json $response 403 @{ error = 'Forbidden' } }
    if ($request.HttpMethod -eq 'GET') {
        $after = $request.QueryString['after']
        $afterN = 0
        if ($null -ne $after -and [int]::TryParse($after, [ref]$afterN) -and $afterN -eq $script:liveSeq) {
            # Nothing newer than what the phone has: park it until the next snapshot (or the hold time).
            if ($script:liveWaiters.Count -ge $liveMaxWaiters) {
                $old = $script:liveWaiters[0]; $script:liveWaiters.RemoveAt(0)
                [void](Complete-LiveWaiter $old.Response (Get-LiveJson))
            }
            [void]$script:liveWaiters.Add(@{ Response = $response; At = (Get-Date) })
            return
        }
        return Send-RawJson $response 200 (Get-LiveJson)
    }
    if ($request.HttpMethod -ne 'POST') { return Send-Json $response 405 @{ error = 'Method not allowed' } }
    if ($request.ContentLength64 -gt 65536) { return Send-Json $response 413 @{ error = 'Request too large' } }
    $reader = New-Object System.IO.StreamReader($request.InputStream, $utf8)
    $bodyText = $reader.ReadToEnd(); $reader.Close()
    try { $b = $bodyText | ConvertFrom-Json } catch { return Send-Json $response 400 @{ error = 'Invalid JSON.' } }
    $script:liveSnapshotJson = $bodyText.Trim()
    if ($script:liveSnapshotJson -eq '') { $script:liveSnapshotJson = 'null' }
    $script:liveAt = Get-Date
    $script:liveSeq++
    $ack = $null
    if ($null -ne $b -and $null -ne $b.PSObject.Properties['cmdAck'] -and $null -ne $b.cmdAck) { try { $ack = [long]$b.cmdAck } catch { $ack = $null } }
    if ($null -ne $ack) {
        foreach ($c in @($script:liveCmds)) { if ($c.Id -le $ack) { $script:liveCmds.Remove($c) } }
        $json = Get-LiveCmdsJson $ack
    } else {
        $json = Get-LiveCmdsJson 0   # no ack: an older app, hand over once
        $script:liveCmds.Clear()
    }
    $fitIdJson = if ($null -ne $script:liveFit) { '"' + $script:liveFit.Id + '"' } else { 'null' }
    $json = $json.Substring(0, $json.Length - 1) + ',"fitId":' + $fitIdJson + ',"cards":' + (Get-LiveCardsJson) + '}'
    Send-RawJson $response 200 $json
    Send-LiveWaiters
}

function Invoke-LiveCmds($request, $response) {
    # Only the app on this PC collects commands.
    if (-not (Test-PcRequest $request)) { return Send-Json $response 403 @{ error = 'Forbidden' } }
    if ($request.HttpMethod -ne 'GET') { return Send-Json $response 405 @{ error = 'Method not allowed' } }
    $after = [long]0
    [void][long]::TryParse([string]$request.QueryString['after'], [ref]$after)
    $json = Get-LiveCmdsJson $after
    if ($json -ne '{"cmds":[]}') { return Send-RawJson $response 200 $json }
    if ($null -ne $script:liveCmdWaiter) { [void](Complete-LiveWaiter $script:liveCmdWaiter.Response '{"cmds":[]}') }
    $script:liveCmdWaiter = @{ Response = $response; At = (Get-Date); After = $after }
}

function Invoke-LiveCmd($request, $response) {
    if (-not (Test-LocalRequest $request)) { return Send-Json $response 403 @{ error = 'Forbidden' } }
    if ($request.HttpMethod -ne 'POST') { return Send-Json $response 405 @{ error = 'Method not allowed' } }
    if ($request.ContentLength64 -gt 1024) { return Send-Json $response 413 @{ error = 'Request too large' } }
    $reader = New-Object System.IO.StreamReader($request.InputStream, $utf8)
    $bodyText = $reader.ReadToEnd(); $reader.Close()
    try { $b = $bodyText | ConvertFrom-Json } catch { return Send-Json $response 400 @{ error = 'Invalid JSON.' } }
    $cmd = [string]$b.cmd
    if ($liveCmdsAllowed -notcontains $cmd) { return Send-Json $response 400 @{ error = 'Unknown command' } }
    if (-not $script:liveAt -or ((Get-Date) - $script:liveAt).TotalSeconds -gt 10) { return Send-Json $response 409 @{ error = 'The app on the PC is not open.' } }
    $newId = $null
    if ($script:liveCmds.Count -lt 20) { $script:liveCmdId++; $newId = $script:liveCmdId; [void]$script:liveCmds.Add(@{ Id = $script:liveCmdId; Cmd = $cmd; At = (Get-Date) }) }
    Send-LiveCmdWaiter   # wake the PC's open request first, then answer the phone
    Send-Json $response 200 ([ordered]@{ ok = $true; id = $newId })   # the phone shows the result at once and knows when the PC has applied it (cmdAck)
}

# ----------------------------------------------------------- model catalog --
# Each provider's /models list, filtered to chat models the coach can use. Rules are kept identical in server.js.
$catalog = [ordered]@{ claude = @{ source = 'built-in' }; gemini = @{ source = 'built-in' }; openai = @{ source = 'built-in' }; local = @{ source = 'built-in' } }
$script:catalogAt = [datetime]::MinValue

function Get-PrettyOpenAiName([string]$id) {
    $parts = [System.Collections.ArrayList]@($id.Split('-'))
    $head = $parts[0]; $parts.RemoveAt(0)
    if ($head -eq 'gpt' -and $parts.Count -gt 0) { $head = 'GPT-' + $parts[0]; $parts.RemoveAt(0) }
    elseif ($head -eq 'chatgpt') { $head = 'ChatGPT'; if ($parts.Count -gt 0) { $head += '-' + $parts[0]; $parts.RemoveAt(0) } }
    $words = @($head)
    foreach ($w in $parts) { if ($w.Length -gt 0) { $words += ($w.Substring(0, 1).ToUpper() + $w.Substring(1)) } }
    return ($words -join ' ')
}
function Test-ClaudeChat([string]$id) { return ($id -match '^claude-') -and ($id -notmatch '^claude-(2|instant|3-(?!7))') }
function Test-ClaudeAdaptive([string]$id) { return $id -match '^claude-(opus|sonnet|haiku)-([5-9]|4-[6-9])' }
function Test-GeminiChat([string]$id, $methods) {
    return ($id -match '^gemini-') -and ($id -notmatch '^gemini-(1\.|2\.0)') -and (@($methods) -contains 'generateContent') -and
        ($id -notmatch '(embedding|tts|image|live|audio|native|aqa|vision|robotics|computer-use|learnlm)')
}
function Test-OpenAiChat([string]$id) {
    return ($id -cmatch '^(gpt-[4-9]|o[1-9]|chatgpt-)') -and ($id -notmatch '^gpt-4(-|$)') -and
        ($id -notmatch '(audio|realtime|tts|transcribe|search|image|embed|moderation|instruct|codex|computer-use|deep-research|oss|-\d{4}-\d{2}-\d{2}$|-\d{4}$)')
}
function Test-OpenAiReasoning([string]$id) { return ($id -cmatch '^(o[1-9]|gpt-[5-9])') -and ($id -notmatch 'chat') }
# A local server's /models may also list embedding, reranking or speech models: the coach cannot chat with those.
function Test-LocalChat([string]$id) { return ($id -ne '') -and ($id -notmatch '(embed|rerank|whisper|tts|transcribe)') }
# Finds the model the rider meant in a local server's list (as matchLocalModel in server.js): the exact id, then the id or
# display name ignoring case, spaces and punctuation, then the only model containing it. @{ id = $null when none or several; near }
function Find-LocalModel([string]$wanted, $list) {
    $w = ($wanted.Trim()) -replace '^local:', ''
    if ($w -eq '') { return @{ id = $null; near = @() } }
    $norm = { param($x) ([string]$x).ToLowerInvariant() -replace '[^a-z0-9]+', '' }
    $names = { param($m) @(($m.id -replace '^local:', ''), [string]$m.label) }
    $nw = & $norm $w
    foreach ($m in $list) { if ($m.id -ceq "local:$w") { return @{ id = $m.id; near = @() } } }
    $same = @($list | Where-Object { @(& $names $_ | Where-Object { $_.ToLowerInvariant() -eq $w.ToLowerInvariant() -or ($nw -ne '' -and (& $norm $_) -eq $nw) }).Count -gt 0 })
    if ($same.Count -eq 1) { return @{ id = $same[0].id; near = @() } }
    $near = if ($same.Count -gt 0) { $same } elseif ($nw -ne '') { @($list | Where-Object { @(& $names $_ | Where-Object { (& $norm $_).Contains($nw) }).Count -gt 0 }) } else { @() }
    if ($near.Count -eq 1) { return @{ id = $near[0].id; near = @() } }
    return @{ id = $null; near = $near }
}
# The local default: LOCAL_AI_MODEL as the server lists it (loosely matched), or the server's first model when it is blank.
$script:localModelNote = ''
function Select-LocalDefault($list) {
    $m = if ($localModel -ne '') { Find-LocalModel $localModel $list } else { @{ id = $list[0].id; near = @() } }
    if (-not $m.id) {
        $from = if ($m.near.Count -gt 0) { $m.near } else { $list }
        $names = (@($from | Select-Object -First 8 | ForEach-Object { $_.id -replace '^local:', '' }) -join ', ')
        if ($m.near.Count -eq 0 -and $list.Count -gt 8) { $names += ', ...' }
        $lead = if ($m.near.Count -gt 0) { 'did you mean' } else { 'it has' }
        $note = "LOCAL_AI_MODEL ""$localModel"" is not on your server's list (${lead}: $names). Fix it in .env, or leave it blank to use the first model."
    } else {
        if ($m.id -ne $defaultModels.local) {
            $defaultModels.local = $m.id
            $providers.local.fallbackModel = $m.id
            if ($defaultProvider -eq 'local') { $script:defaultModel = $m.id }
        }
        $bare = $m.id -replace '^local:', ''
        $note = if ($localModel -eq '') { "no LOCAL_AI_MODEL, using the server's first model, $bare" } elseif ($m.id -cne "local:$localModel") { "LOCAL_AI_MODEL ""$localModel"" is $bare on your server" } else { '' }
    }
    if ($note -ne '' -and $note -ne $script:localModelNote) { Write-Host "[models] Local model: $note" -ForegroundColor Yellow }
    $script:localModelNote = $note
}
# Error text from an OpenAI-style ({ error: { message } }), plain ({ error }) or Open WebUI ({ detail }) error body.
function Get-ApiErrorText($data, [int]$code) {
    if ($data -and $data.error) {
        if ($data.error -is [string]) { return $data.error }
        if ($data.error.message) { return [string]$data.error.message }
    }
    if ($data -and $data.detail -is [string]) { return $data.detail }
    return "HTTP $code"
}
function Get-LocalHeaders { if ($localKey -ne '') { return @{ 'Authorization' = "Bearer $localKey" } } return @{} }

# GET with a 10 s limit; returns the parsed JSON or throws with the API's message.
function Get-ApiJson([string]$url, [hashtable]$headers) {
    $msg = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Get, $url)
    foreach ($k in $headers.Keys) { $msg.Headers.TryAddWithoutValidation($k, $headers[$k]) | Out-Null }
    $cts = New-Object System.Threading.CancellationTokenSource([TimeSpan]::FromSeconds(10))
    try {
        $resp = $http.SendAsync($msg, $cts.Token).GetAwaiter().GetResult()
        $text = $utf8.GetString($resp.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
    } finally { $msg.Dispose(); $cts.Dispose() }
    $data = $null
    try { $data = $text | ConvertFrom-Json } catch { }
    if (-not $resp.IsSuccessStatusCode) { throw (Get-ApiErrorText $data ([int]$resp.StatusCode)) }
    return $data
}

# Live model list for one provider: @( @{ id; label; adaptive } ), newest first.
function Get-ProviderModels([string]$provider) {
    $out = @()
    if ($provider -eq 'claude') {
        $d = Get-ApiJson "$apiBase/v1/models?limit=1000" @{ 'x-api-key' = $apiKey; 'anthropic-version' = '2023-06-01' }
        foreach ($m in @($d.data)) {
            if ($m -and (Test-ClaudeChat $m.id)) { $out += @{ id = $m.id; label = $(if ($m.display_name) { $m.display_name } else { $m.id }); adaptive = (Test-ClaudeAdaptive $m.id) } }
        }
    } elseif ($provider -eq 'gemini') {
        $d = Get-ApiJson "$geminiBase/v1beta/models?pageSize=1000" @{ 'x-goog-api-key' = $geminiKey }
        foreach ($m in @($d.models)) {
            if (-not $m) { continue }
            $id = ([string]$m.name) -replace '^models/', ''
            if (Test-GeminiChat $id $m.supportedGenerationMethods) { $out += @{ id = $id; label = $(if ($m.displayName) { $m.displayName } else { $id }); adaptive = $true } }
        }
        $out = @($out | Sort-Object -Property @{ Expression = { [regex]::Replace($_.id, '\d+', { param($x) $x.Value.PadLeft(6, '0') }) }; Descending = $true })
    } elseif ($provider -eq 'local') {
        # Kept in the server's own order; a name (Open WebUI) is shown when there is one.
        $d = Get-ApiJson "$localBase/models" (Get-LocalHeaders)
        foreach ($m in @($d.data)) {
            if (-not $m -or -not (Test-LocalChat ([string]$m.id))) { continue }
            $label = if ($m.name -is [string] -and $m.name.Trim() -ne '') { $m.name.Trim() } else { [string]$m.id }
            $out += @{ id = "local:$($m.id)"; label = $label; adaptive = $false }
        }
    } else {
        $d = Get-ApiJson "$openaiBase/v1/models" @{ 'Authorization' = "Bearer $openaiKey" }
        foreach ($m in @(@($d.data) | Sort-Object -Property @{ Expression = { [long]$_.created }; Descending = $true })) {
            if ($m -and (Test-OpenAiChat $m.id)) {
                $label = if ($models.Contains($m.id)) { $models[$m.id].label } else { Get-PrettyOpenAiName $m.id }
                $out += @{ id = $m.id; label = $label; adaptive = (Test-OpenAiReasoning $m.id) }
            }
        }
    }
    return ,$out
}

# Refreshes $models from every provider that has a key (at most every 6 h unless forced). A failure keeps the current list.
function Update-ModelCatalog([bool]$force) {
    if (-not $force -and ((Get-Date) - $script:catalogAt).TotalHours -lt 6) { return }
    foreach ($provider in @($providers.Keys)) {
        if (-not $configured[$provider]) { continue }
        try {
            $list = Get-ProviderModels $provider
            if ($list.Count -eq 0) { throw 'no chat models returned' }
            if ($provider -eq 'local') { Select-LocalDefault $list }
            $def = $defaultModels[$provider]
            $keep = $null
            if ($models.Contains($def) -and -not ($list | Where-Object { $_.id -eq $def })) { $keep = $models[$def] }
            foreach ($id in @($models.Keys)) { if ($models[$id].provider -eq $provider) { $models.Remove($id) } }
            foreach ($m in $list) { $models[$m.id] = @{ label = $m.label; provider = $provider; adaptive = [bool]$m.adaptive } }
            if ($keep) { $models[$def] = $keep }
            $catalog[$provider] = [ordered]@{ source = 'live'; count = $list.Count; at = (Get-Date).ToUniversalTime().ToString('o') }
        } catch {
            $catalog[$provider] = [ordered]@{ source = 'built-in'; error = "$($_.Exception.Message)" }
            Write-Host "[models] $($providers[$provider].label) model list unavailable ($($_.Exception.Message)); using the built-in list." -ForegroundColor Yellow
        }
    }
    $script:catalogAt = Get-Date
}

function Get-StatusObject {
    $list = @()
    foreach ($id in $models.Keys) { $list += [ordered]@{ id = $id; label = $models[$id].label; provider = $models[$id].provider; effort = $models[$id].adaptive } }
    $prov = [ordered]@{}
    # timeoutSec: how long this server waits for an answer, so the app does not give up first.
    foreach ($id in $providers.Keys) {
        $secs = if ($id -eq 'local') { $localTimeoutSec } else { 180 }
        $prov[$id] = [ordered]@{ label = $providers[$id].label; configured = $configured[$id]; model = $defaultModels[$id]; timeoutSec = $secs }
    }
    return [ordered]@{ provider = $defaultProvider; providers = $prov; configured = $configured[$defaultProvider]; model = $defaultModel; effort = $defaultEffort; models = $list; efforts = $efforts; catalog = $catalog }
}

function New-ClaudeMessage([string]$prompt, [string]$model, [string]$effort) {
    $req = [ordered]@{
        model      = $model
        max_tokens = 16000
        system     = $systemPrompt
        messages   = @(@{ role = 'user'; content = $prompt })
    }
    if ($models[$model].adaptive) {
        $req.thinking = [ordered]@{ type = 'adaptive'; display = 'summarized' }
        $req.output_config = @{ effort = $effort }
    } else {
        $req.thinking = [ordered]@{ type = 'enabled'; budget_tokens = 4000 }
    }
    $msg = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, "$apiBase/v1/messages")
    $msg.Headers.Add('x-api-key', $apiKey)
    $msg.Headers.Add('anthropic-version', '2023-06-01')
    $msg.Content = New-Object System.Net.Http.StringContent(($req | ConvertTo-Json -Depth 8 -Compress), $utf8, 'application/json')
    return $msg
}

# Gemini 3+ takes a thinking level; Gemini 2.5 takes a token budget instead.
function Get-GeminiThinking([string]$model, [string]$effort) {
    if ($model -match '^gemini-2\.') {
        $budget = switch ($effort) { 'high' { 24576 } 'medium' { 8192 } default { 1024 } }
        return [ordered]@{ thinkingBudget = $budget; includeThoughts = $true }
    }
    return [ordered]@{ thinkingLevel = $effort; includeThoughts = $true }
}

# OpenAI Responses API. Reasoning models (o-series, GPT-5 and later) get the effort and a reasoning summary.
function New-OpenAiMessage([string]$instructions, $inputList, [string]$model, [string]$effort, [bool]$summary) {
    $req = [ordered]@{ model = $model; instructions = $instructions; input = @($inputList); max_output_tokens = 16000; store = $false }
    if ($models.Contains($model) -and $models[$model].adaptive) {
        $req.reasoning = if ($summary) { [ordered]@{ effort = $effort; summary = 'auto' } } else { [ordered]@{ effort = $effort } }
    }
    $msg = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, "$openaiBase/v1/responses")
    $msg.Headers.TryAddWithoutValidation('Authorization', "Bearer $openaiKey") | Out-Null
    $msg.Content = New-Object System.Net.Http.StringContent(($req | ConvertTo-Json -Depth 10 -Compress), $utf8, 'application/json')
    return $msg
}
# Sends an OpenAI request; retries once without the reasoning summary if the account cannot use it.
function Send-OpenAiRequest([string]$instructions, $inputList, [string]$model, [string]$effort) {
    $r = Send-AiRequest (New-OpenAiMessage $instructions $inputList $model $effort $true)
    $errText = if (-not $r.failed -and $r.data -and $r.data.error -and $r.data.error.message) { [string]$r.data.error.message } else { '' }
    if (-not $r.failed -and $r.code -eq 400 -and $errText -match 'summar|verif') { $r = Send-AiRequest (New-OpenAiMessage $instructions $inputList $model $effort $false) }
    return $r
}
# Reads a Responses API reply into the app's common shape.
function Read-OpenAiReply($data, [string]$model) {
    $text = ''; $refusal = ''; $thinking = @()
    foreach ($it in @($data.output)) {
        if (-not $it) { continue }
        if ($it.type -eq 'message') {
            foreach ($c in @($it.content)) {
                if ($c -and $c.type -eq 'output_text') { $text += [string]$c.text }
                elseif ($c -and $c.type -eq 'refusal') { $refusal += [string]$c.refusal }
            }
        } elseif ($it.type -eq 'reasoning') {
            foreach ($sm in @($it.summary)) { if ($sm -and $sm.text) { $thinking += $sm.text } }
        }
    }
    $u = $data.usage
    $reason = if ($data.status -eq 'incomplete' -and $data.incomplete_details) { [string]$data.incomplete_details.reason } else { '' }
    $stop = if ($refusal -ne '' -and $text -eq '') { 'refusal' } elseif ($reason -eq 'max_output_tokens') { 'max_tokens' } elseif ($reason -ne '') { $reason } else { 'end_turn' }
    return @{
        text = $text; thinking = $thinking; stop = $stop
        model = $(if ($data.model) { $data.model } else { $model })
        inTok = $(if ($u -and $u.input_tokens) { [int]$u.input_tokens } else { 0 })
        outTok = $(if ($u -and $u.output_tokens) { [int]$u.output_tokens } else { 0 })
        cached = $(if ($u -and $u.input_tokens_details -and $u.input_tokens_details.cached_tokens) { [int]$u.input_tokens_details.cached_tokens } else { 0 })
    }
}

# Local model (Chat Completions): the system prompt first, then the messages; no effort setting.
function New-LocalMessage([string]$system, $messageList, [string]$model, [bool]$json) {
    $list = @([ordered]@{ role = 'system'; content = $system })
    foreach ($m in @($messageList)) { $list += [ordered]@{ role = $m.role; content = $m.content } }
    $wire = if ($model.StartsWith('local:')) { $model.Substring(6) } else { $model }
    $req = [ordered]@{ model = $wire; messages = $list; max_tokens = 16000; stream = $false }
    if ($json) { $req.response_format = @{ type = 'json_object' } }
    $msg = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, "$localBase/chat/completions")
    if ($localKey -ne '') { $msg.Headers.TryAddWithoutValidation('Authorization', "Bearer $localKey") | Out-Null }
    $msg.Content = New-Object System.Net.Http.StringContent(($req | ConvertTo-Json -Depth 10 -Compress), $utf8, 'application/json')
    return $msg
}
# Sends a local request; retries once without JSON mode if the server does not accept response_format.
function Send-LocalRequest([string]$system, $messageList, [string]$model, [bool]$json) {
    $r = Send-AiRequest (New-LocalMessage $system $messageList $model $json) $localHttp
    if ($json -and -not $r.failed -and $r.code -ge 400 -and $r.code -lt 500 -and ((Get-ApiErrorText $r.data $r.code) -match 'response_format|json')) {
        $r = Send-AiRequest (New-LocalMessage $system $messageList $model $false) $localHttp
    }
    return $r
}
# Reads a Chat Completions reply into the app's common shape (or $null without a choice). Reasoning comes back as
# message.reasoning_content (llama.cpp), message.reasoning, or a <think>...</think> block at the start of the text.
function Read-LocalReply($data, [string]$model) {
    $choice = if ($data -and $data.choices) { @($data.choices)[0] } else { $null }
    if (-not $choice) { return $null }
    $m = $choice.message
    $text = ''
    if ($m -and $m.content -is [string]) { $text = $m.content }
    elseif ($m -and $m.content) { foreach ($c in @($m.content)) { if ($c -and $c.text -is [string]) { $text += $c.text } } }
    $thinking = @()
    if ($m) { foreach ($t in @($m.reasoning_content, $m.reasoning)) { if ($t -is [string] -and $t.Trim() -ne '') { $thinking += $t } } }
    $th = [regex]::Match($text, '^\s*<think>([\s\S]*?)</think>\s*', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
    if ($th.Success) {
        if ($th.Groups[1].Value.Trim() -ne '') { $thinking += $th.Groups[1].Value.Trim() }
        $text = $text.Substring($th.Length)
    }
    $stop = switch ([string]$choice.finish_reason) { 'length' { 'max_tokens' } 'tool_calls' { 'tool_use' } 'content_filter' { 'refusal' } default { 'end_turn' } }
    $u = $data.usage
    return @{
        text = $text; thinking = $thinking; stop = $stop; model = $model
        inTok = $(if ($u -and $u.prompt_tokens) { [int]$u.prompt_tokens } else { 0 })
        outTok = $(if ($u -and $u.completion_tokens) { [int]$u.completion_tokens } else { 0 })
        cached = $(if ($u -and $u.prompt_tokens_details -and $u.prompt_tokens_details.cached_tokens) { [int]$u.prompt_tokens_details.cached_tokens } else { 0 })
    }
}
# Error text and settings hint for a failed local request (as aiErrorHint in server.js).
function Get-LocalError([int]$code, $data) {
    $hint = if ($code -eq 401 -or $code -eq 403) { ' Check LOCAL_AI_API_KEY in .env and restart the server.' }
        elseif ($code -eq 404) { ' Check LOCAL_AI_BASE_URL (the part before /chat/completions) and LOCAL_AI_MODEL in .env.' } else { '' }
    return "Local model error ${code}: $(Get-ApiErrorText $data $code).$hint"
}
function Get-NoLocalList {
    $why = if ($catalog.local.error) { $catalog.local.error } else { 'no answer' }
    return "Could not read your local model server's model list ($why). Check LOCAL_AI_BASE_URL and LOCAL_AI_API_KEY and that the server is running, or set LOCAL_AI_MODEL."
}
function Get-NotConfigured([string]$provider) {
    if ($provider -eq 'local') { return 'No local model set up. Add LOCAL_AI_BASE_URL to the .env file and restart Launch-Apex-Velo.bat.' }
    return "No $($providers[$provider].label) API key. Add $($providers[$provider].keyName) to the .env file and restart Launch-Apex-Velo.bat."
}

function New-GeminiMessage([string]$prompt, [string]$model, [string]$effort) {
    $req = [ordered]@{
        systemInstruction = @{ parts = @(@{ text = $systemPrompt }) }
        contents          = @(@{ role = 'user'; parts = @(@{ text = $prompt }) })
        generationConfig  = [ordered]@{
            maxOutputTokens  = 16000
            responseMimeType = 'application/json'
            thinkingConfig   = (Get-GeminiThinking $model $effort)
        }
    }
    $url = "$geminiBase/v1beta/models/$([System.Uri]::EscapeDataString($model)):generateContent"
    $msg = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, $url)
    $msg.Headers.Add('x-goog-api-key', $geminiKey)
    $msg.Content = New-Object System.Net.Http.StringContent(($req | ConvertTo-Json -Depth 10 -Compress), $utf8, 'application/json')
    return $msg
}

function Invoke-Coach($request, $response) {
    if (-not (Test-LocalRequest $request)) { return Send-Json $response 403 @{ error = 'Requests are only accepted from the app on localhost.' } }
    if ($request.ContentType -notmatch '^application/json\b') { return Send-Json $response 415 @{ error = 'Content-Type must be application/json.' } }
    if ($request.ContentLength64 -gt $maxBodyBytes) { return Send-Json $response 413 @{ error = 'Request too large' } }

    $reader = New-Object System.IO.StreamReader($request.InputStream, $utf8)
    $bodyText = $reader.ReadToEnd(); $reader.Close()
    if ($utf8.GetByteCount($bodyText) -gt $maxBodyBytes) { return Send-Json $response 413 @{ error = 'Request too large' } }
    try { $payload = $bodyText | ConvertFrom-Json } catch { return Send-Json $response 400 @{ error = 'Invalid JSON.' } }
    $prompt = if ($payload.prompt -is [string]) { $payload.prompt } else { '' }
    if ($prompt.Trim() -eq '' -or $prompt.Length -gt 100000) { return Send-Json $response 400 @{ error = 'A prompt of 1-100000 characters is required.' } }
    # The model decides the provider; without a (known) model, use the requested or default provider's default model.
    $knownModel = ($payload.model -is [string]) -and $models.Contains($payload.model)
    if ($knownModel) { $model = $payload.model; $provider = $models[$model].provider }
    else {
        $provider = if ($payload.provider -is [string] -and $providers.Contains($payload.provider)) { $payload.provider } else { $defaultProvider }
        $model = $defaultModels[$provider]
    }
    $effort = if ($payload.effort -is [string] -and $efforts -contains $payload.effort) { $payload.effort } else { $defaultEffort }
    $adaptive = $models[$model].adaptive
    $pLabel = $providers[$provider].label
    if (-not $configured[$provider]) { return Send-Json $response 503 @{ error = (Get-NotConfigured $provider) } }
    if (-not $model) {
        # A local model chosen from the server's list is known only once the list is read: read it now.
        try { Update-ModelCatalog $true } catch { }
        $model = $defaultModels[$provider]
        $adaptive = $false
        if (-not $model) { return Send-Json $response 502 @{ error = (Get-NoLocalList) } }
    }

    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $r = if ($provider -eq 'gemini') { Send-AiRequest (New-GeminiMessage $prompt $model $effort) }
        elseif ($provider -eq 'openai') { Send-OpenAiRequest $systemPrompt @([ordered]@{ role = 'user'; content = $prompt }) $model $effort }
        elseif ($provider -eq 'local') { Send-LocalRequest $systemPrompt @([ordered]@{ role = 'user'; content = $prompt }) $model ($prompt -match $localJsonPrompt) }
        else { Send-AiRequest (New-ClaudeMessage $prompt $model $effort) }
    if ($r.failed) {
        Write-Host "[coach] $model $(if ($r.timedOut) { 'timed out' } else { 'request failed: ' + $r.message })" -ForegroundColor Yellow
        if ($r.timedOut) { return Send-Json $response 504 @{ error = "$pLabel did not answer in time." } }
        return Send-Json $response 502 @{ error = "Could not reach the $pLabel API ($($r.message))." }
    }
    $data = $r.data
    $code = $r.code
    if (-not $r.ok) {
        $err = if ($data -and $data.error -and $data.error.message) { $data.error.message } else { "HTTP $code" }
        if ($provider -eq 'local') { $err = Get-ApiErrorText $data $code }
        Write-Host "[coach] $model failed: $code $err" -ForegroundColor Yellow
        $shown = if ($provider -eq 'local') { Get-LocalError $code $data } else { "$pLabel API error ${code}: $err" }
        return Send-Json $response 502 @{ error = $shown; upstreamStatus = $code }
    }

    $outText = ''; $thinking = @()
    if ($provider -eq 'gemini') {
        $cand = if ($data -and $data.candidates) { @($data.candidates)[0] } else { $null }
        if (-not $cand) {
            $why = if ($data -and $data.promptFeedback -and $data.promptFeedback.blockReason) { $data.promptFeedback.blockReason } else { 'no answer' }
            Write-Host "[coach] $model returned no candidates ($why)" -ForegroundColor Yellow
            return Send-Json $response 502 @{ error = "Gemini returned no answer ($why)." }
        }
        foreach ($part in @($cand.content.parts)) {
            if ($null -eq $part -or -not ($part.text -is [string])) { continue }
            if ($part.thought) { $thinking += $part.text } else { $outText += $part.text }
        }
        $um = $data.usageMetadata
        $inTok = if ($um -and $um.promptTokenCount) { [int]$um.promptTokenCount } else { 0 }
        $outTok = 0
        if ($um -and $um.candidatesTokenCount) { $outTok += [int]$um.candidatesTokenCount }
        if ($um -and $um.thoughtsTokenCount) { $outTok += [int]$um.thoughtsTokenCount }
        $stop = if ($cand.finishReason -eq 'MAX_TOKENS') { 'max_tokens' } else { ([string]$cand.finishReason).ToLower() }
        $modelOut = if ($data.modelVersion) { $data.modelVersion } else { $model }
    } elseif ($provider -eq 'openai') {
        $o = Read-OpenAiReply $data $model
        $outText = $o.text; $thinking = @($o.thinking); $inTok = $o.inTok; $outTok = $o.outTok; $stop = $o.stop; $modelOut = $o.model
    } elseif ($provider -eq 'local') {
        $o = Read-LocalReply $data $model
        if (-not $o) { Write-Host "[coach] $model returned no choices" -ForegroundColor Yellow; return Send-Json $response 502 @{ error = 'The local model returned no answer.' } }
        $outText = $o.text; $thinking = @($o.thinking); $inTok = $o.inTok; $outTok = $o.outTok; $stop = $o.stop; $modelOut = $o.model
    } else {
        foreach ($b in @($data.content)) {
            if ($b.type -eq 'text') { $outText += $b.text }
            elseif ($b.type -eq 'thinking' -and $b.thinking) { $thinking += $b.thinking }
        }
        $inTok = if ($data.usage -and $data.usage.input_tokens) { [int]$data.usage.input_tokens } else { 0 }
        $outTok = if ($data.usage -and $data.usage.output_tokens) { [int]$data.usage.output_tokens } else { 0 }
        $stop = $data.stop_reason
        $modelOut = if ($data.model) { $data.model } else { $model }
    }
    $usage = [ordered]@{ input_tokens = $inTok; output_tokens = $outTok }
    $shownEffort = if ($adaptive) { $effort } else { $null }
    $mode = if ($adaptive) { $effort } elseif ($provider -eq 'local') { 'no effort' } else { 'budget' }
    Write-Host ("[coach] {0} ({1}) {2:N1} s, {3} in / {4} out tokens, stop={5}" -f $modelOut, $mode, $sw.Elapsed.TotalSeconds, $inTok, $outTok, $stop)
    return Send-Json $response 200 ([ordered]@{ text = $outText; thinking = ($thinking -join "`n`n"); provider = $provider; model = $modelOut; effort = $shownEffort; stopReason = $stop; usage = $usage })
}

# --------------------------------------------------------------------- Ask --
# The rider's data goes in a second system block marked for prompt caching (identical on every follow-up).
function New-ClaudeAskMessage($messages, [string]$context, [string]$model, [string]$effort, [bool]$fallback) {
    $ctx = if ($context -ne '') { $context } else { '(no data for this period)' }
    $list = @()
    foreach ($m in $messages) { $list += [ordered]@{ role = $m.role; content = $m.content } }
    $req = [ordered]@{
        model      = $model
        max_tokens = 16000
        system     = @(
            [ordered]@{ type = 'text'; text = $askSystemPrompt },
            [ordered]@{ type = 'text'; text = "TRAINING DATA`n$ctx"; cache_control = @{ type = 'ephemeral' } }
        )
        messages   = $list
    }
    if ($models[$model].adaptive) {
        $req.thinking = [ordered]@{ type = 'adaptive'; display = 'summarized' }
        $req.output_config = @{ effort = $effort }
    } else {
        $req.thinking = [ordered]@{ type = 'enabled'; budget_tokens = 4000 }
    }
    if ($fallback -and $model -eq 'claude-opus-5-5') { $req.fallbacks = 'default' }
    $msg = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, "$apiBase/v1/messages")
    $msg.Headers.Add('x-api-key', $apiKey)
    $msg.Headers.Add('anthropic-version', '2023-06-01')
    if ($req.Contains('fallbacks')) { $msg.Headers.Add('anthropic-beta', $fallbackBeta) }
    $msg.Content = New-Object System.Net.Http.StringContent(($req | ConvertTo-Json -Depth 10 -Compress), $utf8, 'application/json')
    return $msg
}

# Gemini answers Ask in plain text (no JSON response type); assistant turns are role "model".
function New-GeminiAskMessage($messages, [string]$context, [string]$model, [string]$effort) {
    $ctx = if ($context -ne '') { $context } else { '(no data for this period)' }
    $contents = @()
    foreach ($m in $messages) {
        $role = if ($m.role -eq 'assistant') { 'model' } else { 'user' }
        $contents += [ordered]@{ role = $role; parts = @(@{ text = $m.content }) }
    }
    $req = [ordered]@{
        systemInstruction = @{ parts = @(@{ text = $askSystemPrompt }, @{ text = "TRAINING DATA`n$ctx" }) }
        contents          = $contents
        generationConfig  = [ordered]@{
            maxOutputTokens = 16000
            thinkingConfig  = (Get-GeminiThinking $model $effort)
        }
    }
    $url = "$geminiBase/v1beta/models/$([System.Uri]::EscapeDataString($model)):generateContent"
    $msg = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, $url)
    $msg.Headers.Add('x-goog-api-key', $geminiKey)
    $msg.Content = New-Object System.Net.Http.StringContent(($req | ConvertTo-Json -Depth 10 -Compress), $utf8, 'application/json')
    return $msg
}

# 1-40 messages, user / assistant alternating, starting and ending with the rider; each 1-20000 characters;
# the data block at most 150000 characters. Returns @{ messages; context } or @{ error }.
function Test-AskInput($payload) {
    $raw = @($payload.messages)
    if ($null -eq $payload.messages -or $raw.Count -lt 1 -or $raw.Count -gt $askMaxMessages) { return @{ error = "Send 1-$askMaxMessages messages." } }
    $list = @()
    for ($i = 0; $i -lt $raw.Count; $i++) {
        $m = $raw[$i]
        $role = $null
        if ($m -and $m.role -eq 'assistant') { $role = 'assistant' } elseif ($m -and $m.role -eq 'user') { $role = 'user' }
        $content = if ($m -and $m.content -is [string]) { $m.content.Trim() } else { '' }
        if (-not $role -or $content -eq '' -or $content.Length -gt $askMaxMessageChars) { return @{ error = "Each message needs a role (user or assistant) and 1-$askMaxMessageChars characters." } }
        $expected = if ($i % 2 -eq 0) { 'user' } else { 'assistant' }
        if ($role -ne $expected) { return @{ error = 'Messages must alternate, starting with the rider.' } }
        $list += [pscustomobject]@{ role = $role; content = $content }
    }
    if ($list[$list.Count - 1].role -ne 'user') { return @{ error = "The last message must be the rider's question." } }
    $context = if ($payload.context -is [string]) { $payload.context } else { '' }
    if ($context.Length -gt $askMaxContextChars) { return @{ error = "The training data is too long (over $askMaxContextChars characters): pick a shorter period." } }
    return @{ messages = $list; context = $context }
}

# Sends one prepared request; returns @{ code; data; ok } or @{ failed; timedOut; message }.
function Send-AiRequest($msg, $client = $http) {
    try {
        $upstream = $client.SendAsync($msg).GetAwaiter().GetResult()
        $text = $utf8.GetString($upstream.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
    } catch {
        $inner = $_.Exception
        while ($inner.InnerException) { $inner = $inner.InnerException }
        $timedOut = ($inner -is [System.Threading.Tasks.TaskCanceledException]) -or ($inner -is [System.TimeoutException])
        return @{ failed = $true; timedOut = $timedOut; message = $inner.Message }
    } finally { $msg.Dispose() }
    $data = $null
    try { $data = $text | ConvertFrom-Json } catch { }
    return @{ failed = $false; ok = $upstream.IsSuccessStatusCode; code = [int]$upstream.StatusCode; data = $data }
}

function Invoke-Ask($request, $response) {
    if (-not (Test-LocalRequest $request)) { return Send-Json $response 403 @{ error = 'Requests are only accepted from the app on localhost.' } }
    if ($request.ContentType -notmatch '^application/json\b') { return Send-Json $response 415 @{ error = 'Content-Type must be application/json.' } }
    if ($request.ContentLength64 -gt $maxBodyBytes) { return Send-Json $response 413 @{ error = 'Request too large' } }
    $reader = New-Object System.IO.StreamReader($request.InputStream, $utf8)
    $bodyText = $reader.ReadToEnd(); $reader.Close()
    if ($utf8.GetByteCount($bodyText) -gt $maxBodyBytes) { return Send-Json $response 413 @{ error = 'Request too large' } }
    try { $payload = $bodyText | ConvertFrom-Json } catch { return Send-Json $response 400 @{ error = 'Invalid JSON.' } }
    if ($null -eq $payload) { return Send-Json $response 400 @{ error = 'Invalid JSON.' } }
    $v = Test-AskInput $payload
    if ($v.error) { return Send-Json $response 400 @{ error = $v.error } }
    # The model decides the provider; without a (known) model, use the requested or default provider's default model.
    $knownModel = ($payload.model -is [string]) -and $models.Contains($payload.model)
    if ($knownModel) { $model = $payload.model; $provider = $models[$model].provider }
    else {
        $provider = if ($payload.provider -is [string] -and $providers.Contains($payload.provider)) { $payload.provider } else { $defaultProvider }
        $model = $defaultModels[$provider]
    }
    $effort = if ($payload.effort -is [string] -and $efforts -contains $payload.effort) { $payload.effort } else { $defaultEffort }
    $adaptive = $models[$model].adaptive
    $pLabel = $providers[$provider].label
    if (-not $configured[$provider]) { return Send-Json $response 503 @{ error = (Get-NotConfigured $provider) } }
    if (-not $model) {
        # A local model chosen from the server's list is known only once the list is read: read it now.
        try { Update-ModelCatalog $true } catch { }
        $model = $defaultModels[$provider]
        $adaptive = $false
        if (-not $model) { return Send-Json $response 502 @{ error = (Get-NoLocalList) } }
    }

    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    if ($provider -eq 'gemini') { $r = Send-AiRequest (New-GeminiAskMessage $v.messages $v.context $model $effort) }
    elseif ($provider -eq 'openai') {
        $ctx = if ($v.context -ne '') { $v.context } else { '(no data for this period)' }
        $inputList = @(); foreach ($m in $v.messages) { $inputList += [ordered]@{ role = $m.role; content = $m.content } }
        $r = Send-OpenAiRequest "$askSystemPrompt`n`nTRAINING DATA`n$ctx" $inputList $model $effort
    }
    elseif ($provider -eq 'local') {
        # This legacy server has no database tools: the local model answers from the TRAINING DATA block.
        $ctx = if ($v.context -ne '') { $v.context } else { '(no data for this period)' }
        $r = Send-LocalRequest "$askSystemPrompt`n`nTRAINING DATA`n$ctx" $v.messages $model $false
    }
    else {
        $r = Send-AiRequest (New-ClaudeAskMessage $v.messages $v.context $model $effort $true)
        # An account or gateway that does not accept the fallback option gets the same question without it.
        $errText = if (-not $r.failed -and $r.data -and $r.data.error -and $r.data.error.message) { [string]$r.data.error.message } else { '' }
        if (-not $r.failed -and $r.code -eq 400 -and $errText -match 'fallback') { $r = Send-AiRequest (New-ClaudeAskMessage $v.messages $v.context $model $effort $false) }
    }
    if ($r.failed) {
        Write-Host "[ask] $model $(if ($r.timedOut) { 'timed out' } else { 'request failed: ' + $r.message })" -ForegroundColor Yellow
        if ($r.timedOut) { return Send-Json $response 504 @{ error = "$pLabel did not answer in time." } }
        return Send-Json $response 502 @{ error = "Could not reach the $pLabel API ($($r.message))." }
    }
    $data = $r.data
    if (-not $r.ok) {
        $err = if ($data -and $data.error -and $data.error.message) { $data.error.message } else { "HTTP $($r.code)" }
        if ($provider -eq 'local') { $err = Get-ApiErrorText $data $r.code }
        Write-Host "[ask] $model failed: $($r.code) $err" -ForegroundColor Yellow
        $shown = if ($provider -eq 'local') { Get-LocalError $r.code $data } else { "$pLabel API error $($r.code): $err" }
        return Send-Json $response 502 @{ error = $shown; upstreamStatus = $r.code }
    }

    $outText = ''; $cacheRead = 0
    if ($provider -eq 'gemini') {
        $cand = if ($data -and $data.candidates) { @($data.candidates)[0] } else { $null }
        if (-not $cand) {
            $why = if ($data -and $data.promptFeedback -and $data.promptFeedback.blockReason) { $data.promptFeedback.blockReason } else { 'no answer' }
            Write-Host "[ask] $model returned no candidates ($why)" -ForegroundColor Yellow
            return Send-Json $response 502 @{ error = "Gemini returned no answer ($why)." }
        }
        foreach ($part in @($cand.content.parts)) {
            if ($null -eq $part -or -not ($part.text -is [string]) -or $part.thought) { continue }
            $outText += $part.text
        }
        $um = $data.usageMetadata
        $inTok = if ($um -and $um.promptTokenCount) { [int]$um.promptTokenCount } else { 0 }
        $outTok = 0
        if ($um -and $um.candidatesTokenCount) { $outTok += [int]$um.candidatesTokenCount }
        if ($um -and $um.thoughtsTokenCount) { $outTok += [int]$um.thoughtsTokenCount }
        $stop = if ($cand.finishReason -eq 'MAX_TOKENS') { 'max_tokens' } else { ([string]$cand.finishReason).ToLower() }
        $modelOut = if ($data.modelVersion) { $data.modelVersion } else { $model }
    } elseif ($provider -eq 'openai') {
        $o = Read-OpenAiReply $data $model
        $outText = $o.text; $inTok = $o.inTok; $outTok = $o.outTok; $cacheRead = $o.cached; $stop = $o.stop; $modelOut = $o.model
    } elseif ($provider -eq 'local') {
        $o = Read-LocalReply $data $model
        if (-not $o) { Write-Host "[ask] $model returned no choices" -ForegroundColor Yellow; return Send-Json $response 502 @{ error = 'The local model returned no answer.' } }
        $outText = $o.text; $inTok = $o.inTok; $outTok = $o.outTok; $cacheRead = $o.cached; $stop = $o.stop; $modelOut = $o.model
    } else {
        foreach ($b in @($data.content)) { if ($b -and $b.type -eq 'text') { $outText += $b.text } }
        $inTok = if ($data.usage -and $data.usage.input_tokens) { [int]$data.usage.input_tokens } else { 0 }
        $outTok = if ($data.usage -and $data.usage.output_tokens) { [int]$data.usage.output_tokens } else { 0 }
        $cacheRead = if ($data.usage -and $data.usage.cache_read_input_tokens) { [int]$data.usage.cache_read_input_tokens } else { 0 }
        $stop = $data.stop_reason
        $modelOut = if ($data.model) { $data.model } else { $model }
    }
    $refused = ($stop -eq 'refusal') -and ($outText.Trim() -eq '')
    if ($refused) { $outText = "I can't answer that one. Try asking it another way, or about a specific part of your training." }
    $usage = [ordered]@{ input_tokens = $inTok; output_tokens = $outTok; cache_read_input_tokens = $cacheRead }
    $shownEffort = if ($adaptive) { $effort } else { $null }
    $mode = if ($adaptive) { $effort } elseif ($provider -eq 'local') { 'no effort' } else { 'budget' }
    Write-Host ("[ask] {0} ({1}) {2:N1} s, {3} in ({4} cached) / {5} out tokens, stop={6}" -f $modelOut, $mode, $sw.Elapsed.TotalSeconds, $inTok, $cacheRead, $outTok, $stop)
    return Send-Json $response 200 ([ordered]@{ text = $outText; refused = $refused; provider = $provider; model = $modelOut; effort = $shownEffort; stopReason = $stop; usage = $usage })
}

# ------------------------------------------------------------------ Strava --
# Personal Strava API application: STRAVA_CLIENT_ID / STRAVA_CLIENT_SECRET in .env.
# Tokens are kept in .strava-tokens.json next to this script (a dot-file, never served).
$stravaClientId = (Get-Setting 'STRAVA_CLIENT_ID' '').Trim()
$stravaClientSecret = (Get-Setting 'STRAVA_CLIENT_SECRET' '').Trim()
$stravaBase = (Get-Setting 'APEX_STRAVA_BASE_URL' 'https://www.strava.com').TrimEnd('/')
$stravaTokenFile = Join-Path $root '.strava-tokens.json'
$script:stravaStates = @{}
$maxUploadBytes = 12MB

function Read-StravaTokens {
    if (-not (Test-Path $stravaTokenFile -PathType Leaf)) { return $null }
    try { return ([System.IO.File]::ReadAllText($stravaTokenFile) | ConvertFrom-Json) } catch { return $null }
}
function Save-StravaTokens($data) {
    $obj = [ordered]@{
        access_token  = [string]$data.access_token
        refresh_token = [string]$data.refresh_token
        expires_at    = [long]$data.expires_at
        scope         = [string]$data.scope
        athlete       = [ordered]@{ id = $data.athlete.id; firstname = [string]$data.athlete.firstname; lastname = [string]$data.athlete.lastname }
    }
    [System.IO.File]::WriteAllText($stravaTokenFile, ($obj | ConvertTo-Json -Depth 5), $utf8)
}
function Invoke-StravaForm([string]$url, [hashtable]$fields) {
    $dict = New-Object 'System.Collections.Generic.Dictionary[string,string]'
    foreach ($k in $fields.Keys) { $dict[$k] = [string]$fields[$k] }
    $content = New-Object System.Net.Http.FormUrlEncodedContent($dict)
    $resp = $http.PostAsync($url, $content).GetAwaiter().GetResult()
    $text = $utf8.GetString($resp.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
    $data = $null; try { $data = $text | ConvertFrom-Json } catch { }
    return @{ ok = $resp.IsSuccessStatusCode; status = [int]$resp.StatusCode; data = $data; text = $text }
}
# Returns a valid access token (refreshing it when it expires within 2 minutes) or $null.
function Get-StravaAccessToken {
    $t = Read-StravaTokens
    if (-not $t -or -not $t.refresh_token) { return $null }
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    if ($t.access_token -and [long]$t.expires_at -gt ($now + 120)) { return [string]$t.access_token }
    $r = Invoke-StravaForm "$stravaBase/oauth/token" @{ client_id = $stravaClientId; client_secret = $stravaClientSecret; grant_type = 'refresh_token'; refresh_token = [string]$t.refresh_token }
    if (-not $r.ok) { Write-Host "[strava] token refresh failed: $($r.status)" -ForegroundColor Yellow; return $null }
    $d = $r.data
    Save-StravaTokens ([pscustomobject]@{ access_token = $d.access_token; refresh_token = $d.refresh_token; expires_at = $d.expires_at; scope = $t.scope; athlete = $t.athlete })
    return [string]$d.access_token
}
function Get-StravaStatus {
    $t = Read-StravaTokens
    $name = $null
    if ($t -and $t.athlete) { $name = ("$($t.athlete.firstname) $($t.athlete.lastname)").Trim() }
    return [ordered]@{
        configured = ($stravaClientId -ne '' -and $stravaClientSecret -ne '')
        connected  = [bool]($t -and $t.refresh_token)
        athlete    = $name
        canUpload  = [bool]($t -and ([string]$t.scope) -match 'activity:write')
        canCheck   = [bool]($t -and ([string]$t.scope) -match 'activity:read')
        canSync    = [bool]($t -and ([string]$t.scope) -match 'activity:read_all')
    }
}
function Send-Html($response, [int]$status, [string]$title, [string]$body) {
    $html = "<!doctype html><html><head><meta charset='utf-8'><title>$title</title><style>body{font-family:system-ui,sans-serif;background:#090d16;color:#e2e8f0;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:520px;padding:32px;border:1px solid #1e293b;border-radius:16px;background:#0f172a}h1{font-size:20px}a{color:#fc4c02}</style></head><body><main>$body</main></body></html>"
    Send-Bytes $response $status $utf8.GetBytes($html) 'text/html; charset=utf-8'
}
function Get-QueryValue($request, [string]$name) {
    $v = $request.QueryString[$name]
    if ($null -eq $v) { return '' } else { return [string]$v }
}

function Invoke-StravaConnect($request, $response) {
    if (-not (Test-LocalRequest $request)) { return Send-Text $response 403 'Forbidden' }
    if ($stravaClientId -eq '' -or $stravaClientSecret -eq '') {
        return Send-Html $response 400 'Strava not set up' "<h1>Strava is not set up yet</h1><p>Add <code>STRAVA_CLIENT_ID</code> and <code>STRAVA_CLIENT_SECRET</code> to the <code>.env</code> file, restart Launch-Apex-Velo.bat, then try again.</p>"
    }
    $state = [guid]::NewGuid().ToString('N')
    $script:stravaStates[$state] = [DateTime]::UtcNow
    $redirect = "http://localhost:$port/api/strava/callback"
    $url = "$stravaBase/oauth/authorize?client_id=$([uri]::EscapeDataString($stravaClientId))&response_type=code&redirect_uri=$([uri]::EscapeDataString($redirect))&approval_prompt=auto&scope=$([uri]::EscapeDataString('read,activity:read_all,activity:write'))&state=$state"
    $response.StatusCode = 302
    $response.RedirectLocation = $url
    $response.Close()
}

function Invoke-StravaCallback($request, $response) {
    $state = Get-QueryValue $request 'state'
    $code = Get-QueryValue $request 'code'
    $err = Get-QueryValue $request 'error'
    $scope = Get-QueryValue $request 'scope'
    $fresh = $script:stravaStates.ContainsKey($state) -and ([DateTime]::UtcNow - $script:stravaStates[$state]).TotalMinutes -lt 15
    if ($state) { $script:stravaStates.Remove($state) }
    if (-not $fresh) { return Send-Html $response 400 'Strava' "<h1>Link expired</h1><p>Start again from the app with <b>Connect Strava</b>.</p>" }
    if ($err -or -not $code) { return Send-Html $response 400 'Strava' "<h1>Strava access was not granted</h1><p>Nothing was changed. You can try again from the app.</p><p><a href='/index.html'>Back to Apex Velo Lab</a></p>" }
    if ($scope -notmatch 'activity:write') { return Send-Html $response 400 'Strava' "<h1>Upload permission missing</h1><p>Please tick <b>Upload your activities</b> on the Strava screen, then connect again.</p><p><a href='/api/strava/connect'>Connect again</a></p>" }
    $r = Invoke-StravaForm "$stravaBase/oauth/token" @{ client_id = $stravaClientId; client_secret = $stravaClientSecret; code = $code; grant_type = 'authorization_code' }
    if (-not $r.ok) {
        Write-Host "[strava] token exchange failed: $($r.status) $($r.text)" -ForegroundColor Yellow
        return Send-Html $response 502 'Strava' "<h1>Could not finish connecting</h1><p>Strava answered $($r.status). Check STRAVA_CLIENT_ID / STRAVA_CLIENT_SECRET in .env.</p>"
    }
    $d = $r.data
    Save-StravaTokens ([pscustomobject]@{ access_token = $d.access_token; refresh_token = $d.refresh_token; expires_at = $d.expires_at; scope = $scope; athlete = $d.athlete })
    $who = [System.Net.WebUtility]::HtmlEncode(("$($d.athlete.firstname) $($d.athlete.lastname)").Trim())
    Write-Host "[strava] connected as $who" -ForegroundColor Green
    Send-Html $response 200 'Strava connected' "<h1>Connected to Strava</h1><p>Signed in as <b>$who</b>. You can close this tab and go back to Apex Velo Lab.</p><script>try{window.opener&&window.opener.postMessage({apexStrava:'connected'},location.origin)}catch(e){};setTimeout(function(){window.close()},1500)</script>"
}

function Invoke-StravaDisconnect($request, $response) {
    if (-not (Test-LocalRequest $request)) { return Send-Json $response 403 @{ error = 'Forbidden' } }
    $token = Get-StravaAccessToken
    if ($token) { try { [void](Invoke-StravaForm "$stravaBase/oauth/deauthorize" @{ access_token = $token }) } catch { } }
    if (Test-Path $stravaTokenFile) { Remove-Item $stravaTokenFile -Force -ErrorAction SilentlyContinue }
    Send-Json $response 200 (Get-StravaStatus)
}

# Maps Strava's upload record to what the app shows. A duplicate counts as "already on Strava".
function Convert-StravaUpload($d) {
    $errText = [string]$d.error
    $activity = $d.activity_id
    $dup = $null
    if ($errText -match 'duplicate of[^0-9]*?(?:activities/)?(\d+)') { $dup = $Matches[1] }
    $state = 'processing'
    if ($activity) { $state = 'sent' }
    elseif ($dup) { $state = 'duplicate'; $activity = $dup }
    elseif ($errText) { $state = 'failed' }
    return [ordered]@{ uploadId = [string]$d.id_str; state = $state; activityId = $(if ($activity) { [string]$activity } else { $null }); status = [string]$d.status; error = $(if ($errText) { $errText } else { $null }) }
}

function Invoke-StravaUpload($request, $response) {
    if (-not (Test-LocalRequest $request)) { return Send-Json $response 403 @{ error = 'Requests are only accepted from the app on localhost.' } }
    if ($request.ContentType -notmatch '^application/json\b') { return Send-Json $response 415 @{ error = 'Content-Type must be application/json.' } }
    if ($request.ContentLength64 -gt $maxUploadBytes) { return Send-Json $response 413 @{ error = 'Ride file too large' } }
    $token = Get-StravaAccessToken
    if (-not $token) { return Send-Json $response 401 @{ error = 'Strava is not connected (or access was revoked). Connect Strava and try again.'; needsConnect = $true } }
    $reader = New-Object System.IO.StreamReader($request.InputStream, $utf8)
    $bodyText = $reader.ReadToEnd(); $reader.Close()
    try { $payload = $bodyText | ConvertFrom-Json } catch { return Send-Json $response 400 @{ error = 'Invalid JSON.' } }
    try { $fit = [Convert]::FromBase64String([string]$payload.fitBase64) } catch { return Send-Json $response 400 @{ error = 'Invalid ride file.' } }
    if ($fit.Length -lt 14) { return Send-Json $response 400 @{ error = 'Ride file is empty.' } }

    $mp = New-Object System.Net.Http.MultipartFormDataContent
    $fileContent = New-Object System.Net.Http.ByteArrayContent(, $fit)
    $fileContent.Headers.ContentType = New-Object System.Net.Http.Headers.MediaTypeHeaderValue('application/octet-stream')
    $mp.Add($fileContent, 'file', 'apex-velo-ride.fit')
    $parts = [ordered]@{ data_type = 'fit'; name = [string]$payload.name; description = [string]$payload.description; trainer = '1'; commute = '0'; external_id = [string]$payload.externalId }
    foreach ($k in $parts.Keys) { if ($parts[$k] -ne '') { $mp.Add((New-Object System.Net.Http.StringContent($parts[$k], $utf8)), $k) } }
    $msg = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, "$stravaBase/api/v3/uploads")
    $msg.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $token)
    $msg.Content = $mp
    try {
        $resp = $http.SendAsync($msg).GetAwaiter().GetResult()
        $text = $utf8.GetString($resp.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
    } catch {
        return Send-Json $response 502 @{ error = "Could not reach Strava ($($_.Exception.Message))." }
    } finally { $msg.Dispose() }
    $d = $null; try { $d = $text | ConvertFrom-Json } catch { }
    $code = [int]$resp.StatusCode
    if ($code -eq 401) { return Send-Json $response 401 @{ error = 'Strava rejected the sign-in. Connect Strava again.'; needsConnect = $true } }
    if ($code -eq 429) { return Send-Json $response 429 @{ error = 'Strava rate limit reached - try again in 15 minutes.' } }
    if (-not $resp.IsSuccessStatusCode -or -not $d) {
        $m = if ($d -and $d.message) { $d.message } else { "HTTP $code" }
        Write-Host "[strava] upload failed: $code $text" -ForegroundColor Yellow
        return Send-Json $response 502 @{ error = "Strava upload failed: $m" }
    }
    $out = Convert-StravaUpload $d
    Write-Host "[strava] upload $($out.uploadId): $($out.state)"
    Send-Json $response 200 $out
}

# Lists your Strava activities in a time window (unix seconds), newest first, compact fields only.
function Invoke-StravaActivities($request, $response) {
    if (-not (Test-LocalRequest $request)) { return Send-Json $response 403 @{ error = 'Forbidden' } }
    $after = Get-QueryValue $request 'after'; $before = Get-QueryValue $request 'before'
    if ($after -notmatch '^\d+$' -or $before -notmatch '^\d+$') { return Send-Json $response 400 @{ error = 'after and before (unix seconds) are required' } }
    $token = Get-StravaAccessToken
    if (-not $token) { return Send-Json $response 401 @{ error = 'Strava is not connected.'; needsConnect = $true } }
    $list = New-Object System.Collections.ArrayList
    for ($page = 1; $page -le 10; $page++) {
        $msg = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Get, "$stravaBase/api/v3/athlete/activities?after=$after&before=$before&per_page=200&page=$page")
        $msg.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $token)
        try {
            $resp = $http.SendAsync($msg).GetAwaiter().GetResult()
            $text = $utf8.GetString($resp.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
        } catch { return Send-Json $response 502 @{ error = "Could not reach Strava ($($_.Exception.Message))." } } finally { $msg.Dispose() }
        $code = [int]$resp.StatusCode
        if ($code -eq 401) { return Send-Json $response 401 @{ error = 'Strava needs permission to read your activities. Connect Strava again.'; needsConnect = $true } }
        if ($code -eq 429) { return Send-Json $response 429 @{ error = 'Strava rate limit reached - try again in 15 minutes.' } }
        if (-not $resp.IsSuccessStatusCode) { return Send-Json $response 502 @{ error = "Strava activity list failed (HTTP $code)." } }
        # Windows PowerShell 5.1 returns a JSON array as ONE object: enumerate it explicitly.
        $parsed = $text | ConvertFrom-Json
        $items = @(foreach ($x in $parsed) { $x })
        foreach ($a in $items) {
            if ($null -eq $a -or $null -eq $a.id) { continue }
            # PowerShell 7 turns ISO dates into DateTime objects; always hand the browser an ISO UTC string.
            $st = $a.start_date
            if ($st -is [datetime]) { $st = $st.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ', [System.Globalization.CultureInfo]::InvariantCulture) } else { $st = [string]$st }
            [void]$list.Add([ordered]@{ id = [string]$a.id; name = [string]$a.name; start = $st; elapsed = [int]$a.elapsed_time; moving = [int]$a.moving_time; sport = [string]$a.sport_type; trainer = [bool]$a.trainer })
        }
        if ($items.Count -lt 200) { break }
    }
    Send-Json $response 200 @{ activities = @($list) }
}

# --------------------------------------------------------- Strava sync (READ ONLY) --
# "Sync from Strava" only ever reads: GET /api/v3/athlete/activities, GET /api/v3/activities/{id}
# and GET /api/v3/activities/{id}/streams.
# Nothing is uploaded, edited or deleted on Strava by this path. (Same behaviour as server.js.)
$syncMaxPages = 10        # 10 x 200 activities
$syncMaxDetailIds = 10    # activities/{id} per request; the app batches and shows progress
$syncStreamKeys = 'time,watts,heartrate,cadence,velocity_smooth,distance'
$syncFields = @('name', 'type', 'sport_type', 'start_date', 'start_date_local', 'timezone', 'moving_time', 'elapsed_time', 'distance',
    'calories', 'average_watts', 'weighted_average_watts', 'max_watts', 'kilojoules', 'device_watts', 'average_heartrate', 'max_heartrate',
    'average_cadence', 'suffer_score', 'trainer', 'description')

# Strava's read rate-limit usage from the response headers.
function Get-StravaRate($resp) {
    $pick = {
        param([string]$a, [string]$b)
        $vals = $null
        foreach ($n in @($a, $b)) { if ($resp.Headers.TryGetValues($n, [ref]$vals)) { return (@($vals)[0] -split ',') } }
        return @()
    }
    $used = & $pick 'X-ReadRateLimit-Usage' 'X-RateLimit-Usage'
    $lim = & $pick 'X-ReadRateLimit-Limit' 'X-RateLimit-Limit'
    $n = { param($arr, [int]$i, [int]$d) if ($arr.Count -gt $i -and $arr[$i] -match '^\s*\d+\s*$') { return [int]$arr[$i] } else { return $d } }
    return [ordered]@{ used15 = (& $n $used 0 0); usedDay = (& $n $used 1 0); limit15 = (& $n $lim 0 100); limitDay = (& $n $lim 1 1000) }
}
# ISO UTC string for a Strava date (PowerShell 7 turns ISO strings into DateTime objects).
function ConvertTo-IsoUtc($v) {
    if ($null -eq $v) { return '' }
    if ($v -is [datetime]) { return $v.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ', [System.Globalization.CultureInfo]::InvariantCulture) }
    $d = [DateTimeOffset]::MinValue
    if ([DateTimeOffset]::TryParse([string]$v, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::AssumeUniversal, [ref]$d)) {
        return $d.UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ssZ', [System.Globalization.CultureInfo]::InvariantCulture)
    }
    return ''
}
# The compact activity the app works with. detailed = fetched from activities/{id} (has description/calories).
function ConvertTo-SlimActivity($a, [bool]$detailed) {
    $o = [ordered]@{ id = [string]$a.id; detailed = $detailed }
    $names = @($a.PSObject.Properties.Name)
    foreach ($k in $syncFields) {
        if ($names -contains $k -and $null -ne $a.$k) { $o[$k] = $a.$k }
    }
    $o['start_date'] = ConvertTo-IsoUtc $a.start_date
    if ($null -ne $a.start_date_local) { $o['start_date_local'] = ConvertTo-IsoUtc $a.start_date_local }
    if (-not $detailed) { $o.Remove('description'); $o.Remove('calories') }
    $o['trainer'] = [bool]$a.trainer
    return $o
}
# One GET to the Strava API. The sync path has no other way to reach Strava.
function Invoke-StravaGet([string]$pathAndQuery, [string]$token) {
    $msg = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Get, "$stravaBase/api/v3/$pathAndQuery")
    $msg.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $token)
    try {
        $resp = $http.SendAsync($msg).GetAwaiter().GetResult()
        $text = $utf8.GetString($resp.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
    } finally { $msg.Dispose() }
    $data = $null; try { $data = $text | ConvertFrom-Json } catch { }
    return @{ status = [int]$resp.StatusCode; ok = $resp.IsSuccessStatusCode; data = $data; rate = (Get-StravaRate $resp) }
}

function Invoke-StravaSync($request, $response) {
    if ($request.HttpMethod -ne 'GET') { return Send-Json $response 405 @{ error = 'Method not allowed' } }
    if (-not (Test-LocalRequest $request)) { return Send-Json $response 403 @{ error = 'Forbidden' } }
    $t = Read-StravaTokens
    if (-not $t -or -not $t.refresh_token) { return Send-Json $response 401 @{ error = 'Strava is not connected. Connect Strava first.'; needsConnect = $true } }
    if (([string]$t.scope) -notmatch 'activity:read_all') {
        return Send-Json $response 403 @{ error = 'Strava sync needs permission to read all your activities. Reconnect Strava (Disconnect, then Connect Strava) and allow access to your activities.'; needsReconnect = $true }
    }
    $token = Get-StravaAccessToken
    if (-not $token) { return Send-Json $response 401 @{ error = 'Strava sign-in expired or was revoked. Reconnect Strava.'; needsConnect = $true } }

    # Second-by-second data of ONE activity, passed through as Strava sends it (the app converts it).
    $sid = $request.QueryString['streams']
    if ($null -ne $sid) {
        if ($sid -notmatch '^\d+$') { return Send-Json $response 400 @{ error = 'streams must be one activity id' } }
        $msg = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Get, "$stravaBase/api/v3/activities/$sid/streams?keys=$syncStreamKeys&key_by_type=true")
        $msg.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $token)
        try {
            $resp = $http.SendAsync($msg).GetAwaiter().GetResult()
            $text = $utf8.GetString($resp.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
        } catch { return Send-Json $response 502 @{ error = "Could not reach Strava ($($_.Exception.Message))." } } finally { $msg.Dispose() }
        $rate = Get-StravaRate $resp
        $code = [int]$resp.StatusCode
        if ($code -eq 401) { return Send-Json $response 401 @{ error = 'Strava rejected the sign-in. Reconnect Strava.'; needsConnect = $true } }
        if ($code -eq 429) { return Send-Json $response 200 ([ordered]@{ id = $sid; rateLimited = $true; rate = $rate }) }
        if ($code -eq 404) { return Send-Json $response 200 ([ordered]@{ id = $sid; missing = $true; rate = $rate }) }
        if (-not $resp.IsSuccessStatusCode) { return Send-Json $response 502 @{ error = "Strava streams for $sid failed (HTTP $code)." } }
        $body = $text.Trim()
        if (-not $body.StartsWith('{')) { $body = '{}' }
        return Send-RawJson $response 200 ('{"id":"' + $sid + '","streams":' + $body + ',"rate":' + ($rate | ConvertTo-Json -Compress) + '}')
    }

    $ids = $request.QueryString['ids']
    if ($null -ne $ids) {
        if ($ids -notmatch '^\d+(,\d+)*$') { return Send-Json $response 400 @{ error = 'ids must be a comma-separated list of activity ids' } }
        $list = @($ids.Split(',') | Select-Object -Unique)
        if ($list.Count -gt $syncMaxDetailIds) { return Send-Json $response 400 @{ error = "At most $syncMaxDetailIds ids per request" } }
        $out = New-Object System.Collections.ArrayList
        $missing = New-Object System.Collections.ArrayList
        $rate = $null
        foreach ($id in $list) {
            try { $r = Invoke-StravaGet "activities/$id" $token }
            catch { return Send-Json $response 502 @{ error = "Could not reach Strava ($($_.Exception.Message))."; activities = @($out); missing = @($missing) } }
            $rate = $r.rate
            if ($r.status -eq 401) { return Send-Json $response 401 @{ error = 'Strava rejected the sign-in. Reconnect Strava.'; needsConnect = $true } }
            if ($r.status -eq 429) { return Send-Json $response 200 ([ordered]@{ activities = @($out); missing = @($missing); rateLimited = $true; rate = $rate }) }
            if ($r.status -eq 404) { [void]$missing.Add([string]$id); continue }
            if (-not $r.ok -or -not $r.data) { return Send-Json $response 502 @{ error = "Strava activity $id failed (HTTP $($r.status))."; activities = @($out); missing = @($missing) } }
            [void]$out.Add((ConvertTo-SlimActivity $r.data $true))
        }
        return Send-Json $response 200 ([ordered]@{ activities = @($out); missing = @($missing); rateLimited = $false; rate = $rate })
    }

    $inv = [System.Globalization.CultureInfo]::InvariantCulture
    $sty = [System.Globalization.DateTimeStyles]::AssumeUniversal
    $a0 = [DateTimeOffset]::MinValue; $b0 = [DateTimeOffset]::MinValue
    $okA = [DateTimeOffset]::TryParse([string]$request.QueryString['after'], $inv, $sty, [ref]$a0)
    $okB = [DateTimeOffset]::TryParse([string]$request.QueryString['before'], $inv, $sty, [ref]$b0)
    if (-not $okA -or -not $okB -or $b0 -le $a0) { return Send-Json $response 400 @{ error = 'after and before must be ISO dates, with after before before' } }
    $after = [long][Math]::Floor($a0.ToUnixTimeMilliseconds() / 1000)
    $before = [long][Math]::Ceiling($b0.ToUnixTimeMilliseconds() / 1000)
    $list = New-Object System.Collections.ArrayList
    $rate = $null; $pages = 0
    for ($page = 1; $page -le $syncMaxPages; $page++) {
        try { $r = Invoke-StravaGet "athlete/activities?after=$after&before=$before&per_page=200&page=$page" $token }
        catch { return Send-Json $response 502 @{ error = "Could not reach Strava ($($_.Exception.Message))." } }
        $rate = $r.rate; $pages = $page
        if ($r.status -eq 401) { return Send-Json $response 401 @{ error = 'Strava needs permission to read your activities. Reconnect Strava.'; needsConnect = $true } }
        if ($r.status -eq 429) { return Send-Json $response 429 @{ error = 'Strava rate limit reached - try again in 15 minutes.'; rate = $rate } }
        if (-not $r.ok -or $null -eq $r.data) { return Send-Json $response 502 @{ error = "Strava activity list failed (HTTP $($r.status))." } }
        # Windows PowerShell 5.1 returns a JSON array as ONE object: enumerate it explicitly.
        $items = @(foreach ($x in $r.data) { $x })
        foreach ($a in $items) { if ($null -ne $a -and $null -ne $a.id) { [void]$list.Add((ConvertTo-SlimActivity $a $false)) } }
        if ($items.Count -lt 200) { break }
    }
    Write-Host "[strava] sync list $($a0.UtcDateTime.ToString('yyyy-MM-dd'))..$($b0.UtcDateTime.ToString('yyyy-MM-dd')): $($list.Count) activities ($pages page(s))"
    Send-Json $response 200 ([ordered]@{
        activities = @($list)
        after = $a0.UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ss.fffZ', $inv)
        before = $b0.UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ss.fffZ', $inv)
        pages = $pages
        rate = $rate
    })
}

function Invoke-StravaUploadStatus($request, $response, [string]$uploadId) {
    if (-not (Test-LocalRequest $request)) { return Send-Json $response 403 @{ error = 'Forbidden' } }
    if ($uploadId -notmatch '^\d+$') { return Send-Json $response 400 @{ error = 'Bad upload id' } }
    $token = Get-StravaAccessToken
    if (-not $token) { return Send-Json $response 401 @{ error = 'Strava is not connected.'; needsConnect = $true } }
    $msg = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Get, "$stravaBase/api/v3/uploads/$uploadId")
    $msg.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $token)
    try {
        $resp = $http.SendAsync($msg).GetAwaiter().GetResult()
        $text = $utf8.GetString($resp.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
    } catch {
        return Send-Json $response 502 @{ error = "Could not reach Strava ($($_.Exception.Message))." }
    } finally { $msg.Dispose() }
    $d = $null; try { $d = $text | ConvertFrom-Json } catch { }
    if (-not $resp.IsSuccessStatusCode -or -not $d) { return Send-Json $response 502 @{ error = "Strava status check failed (HTTP $([int]$resp.StatusCode))." } }
    Send-Json $response 200 (Convert-StravaUpload $d)
}

$mime = @{
    '.html' = 'text/html; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'
    '.json' = 'application/json; charset=utf-8'; '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.jpg' = 'image/jpeg'
    '.ico' = 'image/x-icon'; '.woff2' = 'font/woff2'; '.tcx' = 'application/xml'; '.csv' = 'text/csv; charset=utf-8'
    '.md' = 'text/markdown; charset=utf-8'; '.webmanifest' = 'application/manifest+json'
}
function Send-StaticFile($request, $response) {
    $rel = $request.Url.AbsolutePath
    try { $rel = [System.Uri]::UnescapeDataString($rel) } catch { return Send-Text $response 400 'Bad request' }
    $rel = $rel.TrimStart('/')
    if ($rel -eq '') { $rel = 'index.html' }
    if ($rel.Contains([char]0)) { return Send-Text $response 400 'Bad request' }
    $file = [System.IO.Path]::GetFullPath((Join-Path $root $rel))
    if ($file -ne $root -and -not $file.StartsWith($root + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) { return Send-Text $response 403 'Forbidden' }
    # Never serve dot-files (.env), the servers, or helper scripts.
    $relative = $file.Substring($root.Length).TrimStart('\', '/')
    if ($relative -match '(^|[\\/])\.' -or $relative -match '^server\.js$' -or $relative -match '\.(ps1|cmd|bat|sh)$' -or $relative -match '^data[\\/](?!sample_sweetspot_ride\.tcx$|README\.md$)') { return Send-Text $response 404 'Not found' }
    if (Test-Path $file -PathType Container) { $file = Join-Path $file 'index.html' }
    if (-not (Test-Path $file -PathType Leaf)) { return Send-Text $response 404 'Not found' }
    $ext = [System.IO.Path]::GetExtension($file).ToLower()
    $type = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
    $bytes = [System.IO.File]::ReadAllBytes($file)
    $response.Headers['Cache-Control'] = 'no-cache'
    $response.Headers['X-Content-Type-Options'] = 'nosniff'
    $response.StatusCode = 200
    $response.ContentType = $type
    $response.ContentLength64 = $bytes.Length
    if ($request.HttpMethod -ne 'HEAD') { $response.OutputStream.Write($bytes, 0, $bytes.Length) }
    $response.Close()
}

# ------------------------------------------------------------------ server --
# Listen on all network interfaces so the phone view works over home Wi-Fi. Windows only
# allows that after the one-time Enable-Phone-View.bat setup (a URL reservation); without
# it we fall back to this PC only, exactly as before.
$lanEnabled = $false
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://+:$port/")
try {
    $listener.Start()
    $lanEnabled = $true
} catch {
    try { $listener.Close() } catch { }
    $listener = New-Object System.Net.HttpListener
    $listener.Prefixes.Add("http://localhost:$port/")
}
if (-not $listener.IsListening) { try {
    $listener.Start()
} catch {
    Write-Host "Port $port is busy - is Apex Velo Lab already running? Close the other window, or set APEX_PORT in .env." -ForegroundColor Red
    Write-Host "(Your rides and settings are stored per address, so a different port starts with an empty browser history.)" -ForegroundColor Yellow
    exit 1
} }

$url = "http://localhost:$port/index.html"
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  APEX VELO LAB running at http://localhost:$port/" -ForegroundColor Green
if ($lanEnabled) {
    $ips = @()
    try {
        $ips = @([System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() |
            Where-Object { $_.OperationalStatus -eq 'Up' -and $_.NetworkInterfaceType -ne 'Loopback' } |
            ForEach-Object { $_.GetIPProperties().UnicastAddresses } |
            Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' -and $_.Address.ToString() -match $lanHostRe } |
            ForEach-Object { $_.Address.ToString() })
    } catch { }
    foreach ($ip in $ips) { Write-Host "  Phone view (same Wi-Fi):  http://${ip}:$port/live.html" -ForegroundColor Green }
} else {
    Write-Host "  Phone view: off - run Enable-Phone-View.bat once to allow it." -ForegroundColor DarkGray
}
if ($apiKey -ne '') {
    $src = if ($keyFromEnvironment) { 'the ANTHROPIC_API_KEY environment variable' } else { '.env' }
    Write-Host "  AI Coach - Claude: ready (key from $src)" -ForegroundColor White
} else {
    Write-Host "  AI Coach - Claude: no ANTHROPIC_API_KEY in .env" -ForegroundColor DarkGray
}
if ($geminiKey -ne '') {
    $src = if ($geminiKeyFromEnvironment) { 'the GEMINI_API_KEY environment variable' } else { '.env' }
    Write-Host "  AI Coach - Gemini: ready (key from $src)" -ForegroundColor White
} else {
    Write-Host "  AI Coach - Gemini: no GEMINI_API_KEY in .env" -ForegroundColor DarkGray
}
if ($openaiKey -ne '') {
    $src = if ($openaiKeyFromEnvironment) { 'the OPENAI_API_KEY environment variable' } else { '.env' }
    Write-Host "  AI Coach - ChatGPT: ready (key from $src)" -ForegroundColor White
} else {
    Write-Host "  AI Coach - ChatGPT: no OPENAI_API_KEY in .env" -ForegroundColor DarkGray
}
if ($configured.local) {
    $src = if ($localFromEnvironment) { 'the environment' } else { '.env' }
    $withKey = if ($localKey -ne '') { ', with an API key' } else { '' }
    $which = if ($localModel -ne '') { $localModel } else { 'the first model on its list' }
    Write-Host "  AI Coach - Local model: ready, $which at $localBase$withKey, $localTimeoutSec s timeout (from $src)" -ForegroundColor White
} elseif ($localModel -ne '') {
    Write-Host "  AI Coach - Local model: LOCAL_AI_MODEL is set, but there is no LOCAL_AI_BASE_URL in .env" -ForegroundColor Yellow
}
try { Update-ModelCatalog $true } catch { }
foreach ($p in $catalog.Keys) { if ($catalog[$p].source -eq 'live') { Write-Host "  AI models - $($providers[$p].label): $($catalog[$p].count) models from the API" -ForegroundColor DarkGray } }
if ($configured[$defaultProvider] -and -not $models.Contains([string]$defaultModel)) {
    Write-Host "  AI Coach default: your local model (the first on its list)" -ForegroundColor White
} elseif ($configured[$defaultProvider]) {
    $eff = if ($models[$defaultModel].adaptive) { ", $defaultEffort effort" } else { '' }
    Write-Host "  AI Coach default: $($models[$defaultModel].label)$eff (switch in the app's AI engine card)" -ForegroundColor White
} else {
    Write-Host "  AI Coach: no API key for the default provider - add one to .env. The offline engine still works." -ForegroundColor Yellow
}
if ($stravaClientId -ne '' -and $stravaClientSecret -ne '') {
    $st = Get-StravaStatus
    if ($st.connected) { Write-Host "  Strava: connected as $($st.athlete)" -ForegroundColor White } else { Write-Host "  Strava: ready to connect (use Send to Strava in a ride summary)" -ForegroundColor White }
} else {
    Write-Host "  Strava: not set up (add STRAVA_CLIENT_ID / STRAVA_CLIENT_SECRET to .env)" -ForegroundColor DarkGray
}
Write-Host "  Press Ctrl+C to stop the server when finished riding." -ForegroundColor Yellow
Write-Host "==========================================================" -ForegroundColor Cyan

if (-not $env:APEX_NO_BROWSER) {
    $chromePath = "C:\Program Files\Google\Chrome\Application\chrome.exe"
    if (Test-Path $chromePath) { Start-Process $chromePath -ArgumentList $url } else { Start-Process $url }
}

try {
    while ($listener.IsListening) {
        # Poll so Ctrl+C can stop the server between requests.
        $task = $listener.GetContextAsync()
        # Short waits so parked phone-view requests are answered on time.
        while (-not $task.AsyncWaitHandle.WaitOne(100)) { Update-LiveWaiters }
        $context = $task.GetAwaiter().GetResult()
        $request = $context.Request
        $response = $context.Response
        try {
            $path = $request.Url.AbsolutePath
            if (-not (Test-AllowedClient $request)) {
                Send-Text $response 403 'Forbidden'
            } elseif ($path -eq '/api/local-history') {
                if ($request.HttpMethod -ne 'GET') { Send-Json $response 405 @{ error = 'Method not allowed' } }
                elseif (-not (Test-PcRequest $request)) { Send-Json $response 403 @{ error = 'Local archives can only be read on this computer.' } }
                else {
                    $archive = $null
                    foreach ($archiveName in @('local-history.json', 'divan_cycling_history.json', 'local-history.js', 'divan_cycling_history.js')) {
                        $candidate = Join-Path $root ('data/' + $archiveName)
                        if (Test-Path $candidate -PathType Leaf) { $archive = $candidate; break }
                    }
                    if (-not $archive) { Send-RawJson $response 200 'null' }
                    else {
                        try {
                            $raw = [System.IO.File]::ReadAllText($archive).Trim().TrimStart([char]0xFEFF)
                            if ($archive.EndsWith('.js')) { $raw = $raw -replace '^(?:window\.)?(?:APEX_LOCAL_HISTORY|DIVAN_HEALTHFIT_DATA)\s*=\s*', '' -replace ';\s*$', '' }
                            $archiveData = $raw | ConvertFrom-Json
                            if (-not $archiveData -or $null -eq $archiveData.rides) { throw 'Invalid archive' }
                            Send-Json $response 200 $archiveData
                        } catch { Send-Json $response 500 @{ error = 'Could not read the local archive. The file has been left untouched.' } }
                    }
                }
            } elseif ($path -eq '/api/backup') {
                Invoke-Backup $request $response
            } elseif ($path -eq '/api/health' -or $path.StartsWith('/api/health/')) {
                Invoke-Health $request $response $path
            } elseif ($path -eq '/api/live') {
                Invoke-Live $request $response
            } elseif ($path -eq '/api/live/fit') {
                Invoke-LiveFit $request $response
            } elseif ($path -eq '/api/live/card') {
                Invoke-LiveCard $request $response
            } elseif ($path -eq '/api/live/cmd') {
                Invoke-LiveCmd $request $response
            } elseif ($path -eq '/api/live/cmds') {
                Invoke-LiveCmds $request $response
            } elseif ($path -eq '/api/coach/status') {
                if ($request.HttpMethod -ne 'GET') { Send-Json $response 405 @{ error = 'Method not allowed' } }
                elseif (-not (Test-LocalRequest $request)) { Send-Json $response 403 @{ error = 'Forbidden' } }
                else {
                    try { Update-ModelCatalog ($request.QueryString['refresh'] -eq '1') } catch { }
                    Send-Json $response 200 (Get-StatusObject)
                }
            } elseif ($path -eq '/api/coach') {
                if ($request.HttpMethod -ne 'POST') { Send-Json $response 405 @{ error = 'Method not allowed' } }
                else { Invoke-Coach $request $response }
            } elseif ($path -eq '/api/ask') {
                if ($request.HttpMethod -ne 'POST') { Send-Json $response 405 @{ error = 'Method not allowed' } }
                else { Invoke-Ask $request $response }
            } elseif ($path -eq '/api/strava/status') {
                if (-not (Test-LocalRequest $request)) { Send-Json $response 403 @{ error = 'Forbidden' } }
                else { Send-Json $response 200 (Get-StravaStatus) }
            } elseif ($path -eq '/api/strava/connect') {
                Invoke-StravaConnect $request $response
            } elseif ($path -eq '/api/strava/callback') {
                Invoke-StravaCallback $request $response
            } elseif ($path -eq '/api/strava/disconnect') {
                if ($request.HttpMethod -ne 'POST') { Send-Json $response 405 @{ error = 'Method not allowed' } }
                else { Invoke-StravaDisconnect $request $response }
            } elseif ($path -eq '/api/strava/upload') {
                if ($request.HttpMethod -ne 'POST') { Send-Json $response 405 @{ error = 'Method not allowed' } }
                else { Invoke-StravaUpload $request $response }
            } elseif ($path -eq '/api/strava/activities') {
                Invoke-StravaActivities $request $response
            } elseif ($path -eq '/api/strava/sync') {
                Invoke-StravaSync $request $response
            } elseif ($path -match '^/api/strava/upload/(\d+)$') {
                Invoke-StravaUploadStatus $request $response $Matches[1]
            } elseif ($path.StartsWith('/api/')) {
                Send-Json $response 404 @{ error = 'Not found' }
            } elseif ($request.HttpMethod -ne 'GET' -and $request.HttpMethod -ne 'HEAD') {
                Send-Text $response 405 'Method not allowed'
            } elseif (-not (Test-LocalRequest $request)) {
                # Pages and data files (your ride history) too: a website cannot read them via DNS rebinding.
                Send-Text $response 403 'Forbidden'
            } else {
                Send-StaticFile $request $response
            }
        } catch {
            Write-Host "Request error: $($_.Exception.Message)" -ForegroundColor Yellow
            try { Send-Json $response 500 @{ error = 'Internal error' } } catch { }
        }
        Update-LiveWaiters
    }
} finally {
    $listener.Stop()
    $http.Dispose()
}
