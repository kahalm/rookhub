# Startet den Engine-Provider dauerhaft - eine LIVE-Engine und mehrere HINTERGRUND-Engines aus
# EINEM Skript - und startet jeden Prozess einzeln neu, wenn er (oder die Engine darunter)
# abstuerzt. Vorgabe ist der direkte Weg zu RookHub; ueber Lichess geht es weiter, siehe
# $rookhubUrl. Hintergrund: engine-provider/README.md, Abschnitte "Auf Windows" und
# "Robuster Dauerbetrieb (Auto-Restart + Aufraeumen)".
#
# Macht DIESEN Prozess immun gegen Strg+C-artige Konsolen-Signale. Ohne das kann der Wrapper mit
# STATUS_CONTROL_C_EXIT (0xC000013A) sterben, obwohl niemand Strg+C gedrueckt hat - ein
# GenerateConsoleCtrlEvent-Broadcast erreicht offenbar auch versteckte (-WindowStyle Hidden)
# Konsolen, wenn mehrere solche Prozesse dieselbe Konsolensitzung teilen. Per AttachConsole +
# GenerateConsoleCtrlEvent reproduzierbar, per SetConsoleCtrlHandler(NULL, true) zuverlaessig
# behoben - das ist die dokumentierte Win32-Standardtechnik dafuer.
# -At "Mo 09:00" rechnet nur nach, was der Zeitplan zu diesem Zeitpunkt vorsieht, und startet
# nichts. Gedacht zum Pruefen einer frisch geschriebenen Regel:
#     powershell -NoProfile -ExecutionPolicy Bypass -File run_provider.ps1 -At "Mo 09:00"
param([string]$At)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class CtrlCImmune {
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool SetConsoleCtrlHandler(IntPtr HandlerRoutine, bool Add);
    public static void Ignore() { SetConsoleCtrlHandler(IntPtr.Zero, true); }
}
"@ -ErrorAction SilentlyContinue
try { [CtrlCImmune]::Ignore() } catch {}

# ===========================================================================
#  EINSTELLUNGEN
# ===========================================================================

# DIREKT MIT ROOKHUB (empfohlen): Adresse von RookHub - fuer Anmeldung UND Arbeit. Leer = ueber
# Lichess. Der Token kommt in beiden Faellen aus der Umgebungsvariable LICHESS_API_TOKEN (der
# Provider kennt nur diesen Namen): direkt = der RookHub-API-Token (rkh_..., Profil -> API-Tokens
# -> Bereich "Engine"), ueber Lichess = ein Lichess-Token mit engine:read + engine:write.
# Einmalig setzen:
#   [Environment]::SetEnvironmentVariable("LICHESS_API_TOKEN", "rkh_...", "User")
# BEIDES (RookHub direkt UND lichess.org): ein Prozess = ein Ziel. Fuer das zweite Ziel eine Kopie
# dieses Skripts anlegen ($rookhubUrl leer, eigener $logDir, eigene Namen) und den Lichess-Token
# nur in dieser Kopie setzen, vor dem Start:  $env:LICHESS_API_TOKEN = "lip_..."
$rookhubUrl = "https://rookhub.org"

$pythonExe = "python.exe"                                       # ggf. Vollpfad, falls nicht auf PATH
$script    = "C:\stockfish\example-provider.py"
$engine    = "C:\stockfish\stockfish-windows-x86-64-bmi2.exe"   # passende Variante siehe README-Tabelle;
                                                                #   in einer VM zuerst pruefen, siehe README!
$logDir    = "C:\stockfish\logs"

# --- Die LIVE-Engine (genau eine) -----------------------------------------
# Hier wartet ein Mensch auf EINE Stellung, also zaehlt die Zeit bis zum Ergebnis und nicht der
# Durchsatz: sie bekommt die meisten Kerne. RookHub pausiert die Hintergrund-Engines, sobald sie
# rechnet, die beiden Zahlen duerfen sich also ueberlappen.
$liveName    = "RookHub PC"
$liveThreads = 24
$liveHash    = 4096      # MiB

# --- Die HINTERGRUND-Engines (alle gleich eingestellt) --------------------
# Fuer Analyse-Auftraege zaehlt der DURCHSATZ, und der zerfaellt in unabhaengige Stellungen:
# VIELE Engines mit WENIGEN Threads schlagen eine mit vielen. Gemessen auf 8 Kernen (Tiefe 20,
# 5 Linien): eine Suche wird von 1 auf 8 Threads nur um den Faktor 1,13 schneller, vier Suchen
# nebeneinander um fast das Dreifache.
#
# 16 x 4 Threads fuellen 64 Kerne. Die Hintergrund-Liste in RookHub fasst hoechstens 64 Engines
# je Konto (seit 0.952.0, vorher 32/16) - fuer ALLE Rechner zusammen. Auf einem Rechner mit weniger Kernen: $bgCount = Kerne / 4.
# ARBEITSSPEICHER: $bgCount * $bgHash + $liveHash, hier 16 * 1024 + 4096 = rund 20 GiB. Unter
# 32 GiB RAM $bgHash auf 512 setzen - eine zu grosse Hashtabelle laesst Windows auslagern, und
# dann rechnet die Engine langsamer als mit einer kleinen.
$bgName    = "RookHub PC Hintergrund"
$bgCount   = 16
$bgThreads = 4
$bgHash    = 1024        # MiB je Engine

# Der Wachhund des Providers vergleicht laufend gegen den "zuletzt benutzt"-Zeitstempel, den er
# ERST am Stream-Ende setzt: eine Suche, die laenger dauert, wird mitten im Rechnen beendet
# ("Terminating idle engine"). Fuer Hintergrund-Auftraege ist das fatal (ab Tiefe 29 mit 5 Linien
# dauert EINE Iteration laenger als die Vorgabe 300 s), deshalb 24 Stunden. Nebeneffekt: der
# Zombie-Leak unten wird seltener ausgeloest.
$keepAlive = 86400
$logLevel  = "info"

# Sekunden zwischen zwei Anmeldungen beim Start. Gegen Lichess ist das Pflicht (13 Registrierungen
# im selben Augenblick = 429 und zeitweise IP-Sperre); direkt mit RookHub nur Hoeflichkeit.
$startDelay = 2

# --- ZEITPLAN: wann wie viel gerechnet wird --------------------------------
# Leer = immer alles. Sonst Regeln, mit ";" getrennt, je Regel "<Tage> <von>-<bis> <Prozent>":
#
#   $schedule = "Mo-Do 08:00-17:00 0%; Fr 08:00-14:00 25%; Sa,So 100%"
#
# Tage als mo di mi do fr sa so (oder mon tue wed thu fri sat sun), als Bereich (mo-do), als Liste
# (sa,so) oder "*" fuer jeden Tag. Zeiten HH:MM, die Spanne darf ueber Mitternacht gehen
# (22:00-06:00) und gehoert dann zu dem Tag, an dem sie beginnt ("Fr 22:00-06:00" = Fr 22:00 bis
# Sa 06:00); ohne Uhrzeit meint eine Regel den ganzen Tag ("Sa,So 100%"). Die ERSTE passende
# Regel gilt, passt keine, wird mit 100 % gerechnet.
#
# Was der Prozentsatz bedeutet: 0 = alle Provider aus. Die Engines verschwinden dann aus RookHub
# wie bei einem ausgeschalteten Rechner, laufende Auftraege brechen ab und werden neu vergeben.
# 100 = alle an. Dazwischen bleibt die LIVE-Engine an, und der Anteil gilt den Hintergrund-Engines:
# dort wartet kein Mensch auf das Ergebnis, und dort liegt die Dauerlast.
$schedule = ""
$scheduleTick = 20     # Sekunden zwischen zwei Blicken auf die Uhr

# Worauf sich der Prozentsatz bezieht:
#   "background" (Vorgabe) - die LIVE-Engine bleibt an, solange ueberhaupt gerechnet wird, und der
#                            Anteil gilt nur den Hintergrund-Engines. Dort wartet ein Mensch auf
#                            eine Stellung, dafuer soll der Rechner jederzeit ansprechbar sein.
#   "all"                  - der Anteil gilt ALLEN Engines zusammen, die Live-Engine eingeschlossen.
#                            Bei 50 % von 17 laufen also 9 Prozesse statt 1 + 8. Gedacht fuer einen
#                            Rechner, auf dem auch die Live-Engine zurueckstecken soll.
# 0 % haelt in beiden Faellen alles an.
$scheduleScope = "background"

# --- CPU-DRUCK: bei Ueberlast selbst weniger Hintergrund-Engines -----------
# "auto" misst im Takt $scheduleTick die mittlere Prozessorauslastung (\Processor(_Total)\% Processor Time,
# auf deutschem Windows ueber WMI) und beendet bei ANHALTENDER Last die Hintergrund-Engine mit der
# hoechsten Nummer; ist es lange ruhig, startet sie wieder. Die Live-Engine bleibt immer, mehr als der
# Zeitplan erlaubt laeuft nie. Siehe README, Abschnitt "CPU-Druck".
#
# VORGABE "off" — mit Absicht: die Auslastung in Prozent kann VOLLE Kerne nicht von UEBERLAST
# unterscheiden. Ist der Rechner wie oben empfohlen mit Hintergrund-Engines gefuellt ($bgCount *
# $bgThreads = Kerne), steht sie bei jeder Analyse nahe 100 %, und "auto" schaltete Engine um Engine ab,
# obwohl niemand anderes auf die CPU wartet. Sinnvoll ist "auto" auf einem Rechner, auf dem die Engines
# nur einen Teil der Kerne belegen und der nebenbei fuer anderes gebraucht wird.
$cpuPressure      = "off"   # "auto" oder "off"
$cpuHighPercent   = 85      # ab hier Druck (Mittel ueber einen Takt)
$cpuLowPercent    = 60      # darunter ruhig
$cpuHighCount     = 2       # so viele Druck-Messungen in Folge -> eine Engine weniger
$cpuLowCount      = 15      # so viele ruhige Messungen in Folge -> eine mehr (15 x 20 s = 5 min)
$cpuCooldown      = 60      # Sekunden: frueheste naechste Senkung
$cpuMinBackground = 0       # so viele Hintergrund-Engines bleiben mindestens (0 = nur die Live-Engine)

# ===========================================================================

$wrapperLog = Join-Path $logDir "wrapper.log"
New-Item -ItemType Directory -Path $logDir -Force -ErrorAction SilentlyContinue | Out-Null

function Get-DayNumber([string]$name) {
    switch -Regex ($name.ToLower()) {
        '^(mo|mon|montag|monday)$'            { return 1 }
        '^(di|die|tue|tuesday|dienstag)$'     { return 2 }
        '^(mi|mit|wed|wednesday|mittwoch)$'   { return 3 }
        '^(do|don|thu|thursday|donnerstag)$'  { return 4 }
        '^(fr|fre|fri|friday|freitag)$'       { return 5 }
        '^(sa|sam|sat|saturday|samstag)$'     { return 6 }
        '^(so|son|sun|sunday|sonntag)$'       { return 7 }
        default                               { return 0 }
    }
}

# "08:00" -> Minuten seit Mitternacht, -1 bei Unsinn. 24:00 ist als ENDE erlaubt.
function Get-Minutes([string]$t) {
    if ($t -notmatch '^(\d{1,2}):(\d{2})$') { return -1 }
    $h = [int]$Matches[1]; $m = [int]$Matches[2]
    if ($h -gt 24 -or $m -gt 59 -or ($h -eq 24 -and $m -ne 0)) { return -1 }
    return $h * 60 + $m
}

# Passt der Wochentag auf die Tage-Angabe? $null = die Angabe ist kaputt.
function Test-DayMatch([string]$spec, [int]$day) {
    if ($spec -match '^\*$|^(daily|all|taeglich|täglich|immer)$') { return $true }
    foreach ($part in $spec.Split(',')) {
        if (-not $part) { continue }
        if ($part.Contains('-')) {
            $a = Get-DayNumber $part.Split('-')[0]
            $b = Get-DayNumber $part.Split('-')[1]
            if ($a -eq 0 -or $b -eq 0) { return $null }
            if ($a -le $b) { if ($day -ge $a -and $day -le $b) { return $true } }
            # Bereich ueber das Wochenende, z. B. fr-mo
            elseif ($day -ge $a -or $day -le $b) { return $true }
        } else {
            $a = Get-DayNumber $part
            if ($a -eq 0) { return $null }
            if ($day -eq $a) { return $true }
        }
    }
    return $false
}

# Jede Regel einmal zerlegen. Gibt die Fehlermeldung zurueck oder $null, wenn alles passt —
# geprueft wird BEIM START, nicht erst nachts, wenn die Regel zum ersten Mal greifen wuerde.
function Test-Schedule([string]$plan) {
    if (-not $plan) { return $null }
    $seen = 0
    foreach ($rule in $plan.Split(';')) {
        $r = $rule.Trim()
        if (-not $r) { continue }
        $f = $r -split '\s+'
        # Kurzform ohne Uhrzeit: "Sa,So 100%" meint den ganzen Tag.
        if ($f.Count -eq 2 -and $f[1] -match '^\d+%?$') { $f = @($f[0], '00:00-24:00', $f[1]) }
        if ($f.Count -ne 3) { return "Regel '$r' muss '<Tage> <von>-<bis> <Prozent>' sein, z. B. 'Mo-Do 08:00-17:00 0%'." }
        if ($null -eq (Test-DayMatch $f[0] 1)) { return "'$($f[0])' ist keine Tagesangabe (mo di mi do fr sa so, Bereiche mo-do, Listen sa,so, * fuer jeden Tag)." }
        $span = $f[1].Split('-')
        if ($span.Count -ne 2 -or (Get-Minutes $span[0]) -lt 0 -or (Get-Minutes $span[1]) -lt 0) { return "'$($f[1])' ist keine Zeitspanne HH:MM-HH:MM." }
        $pct = $f[2].TrimEnd('%')
        if ($pct -notmatch '^\d+$' -or [int]$pct -gt 100) { return "'$($f[2])' ist kein Prozentwert von 0 bis 100." }
        $seen++
    }
    if ($seen -eq 0) { return "Der Zeitplan enthaelt keine Regel." }
    return $null
}

# Prozentsatz zu einem Zeitpunkt — die erste passende Regel gewinnt, sonst 100.
function Get-SchedulePercent([int]$day, [int]$minute) {
    if (-not $schedule) { return 100 }
    foreach ($rule in $schedule.Split(';')) {
        $r = $rule.Trim()
        if (-not $r) { continue }
        $f = $r -split '\s+'
        if ($f.Count -eq 2 -and $f[1] -match '^\d+%?$') { $f = @($f[0], '00:00-24:00', $f[1]) }
        if ($f.Count -ne 3) { continue }
        $span = $f[1].Split('-')
        $from = Get-Minutes $span[0]; $to = Get-Minutes $span[1]
        $hit = if ($from -eq $to) { $true }                                  # ganzer Tag
               elseif ($from -lt $to) { $minute -ge $from -and $minute -lt $to }
               else { $minute -ge $from -or $minute -lt $to }                # ueber Mitternacht
        # Eine Spanne ueber Mitternacht gehoert zu dem Tag, an dem sie BEGINNT: "Fr 22:00-06:00"
        # gilt Fr 22:00 bis Sa 06:00 - der Teil nach Mitternacht fragt nach dem Vortag.
        $ruleDay = if ($from -gt $to -and $minute -lt $to) { if ($day -eq 1) { 7 } else { $day - 1 } } else { $day }
        if ((Test-DayMatch $f[0] $ruleDay) -ne $true) { continue }
        if ($hit) { return [int]($f[2].TrimEnd('%')) }
    }
    return 100
}

# Wie viele Engines laufen bei diesem Prozentsatz? 0 = keine. Sonst entscheidet $scheduleScope, ob
# der Anteil nur den Hintergrund-Engines gilt (Vorgabe: die Live-Engine bleibt an) oder allen
# zusammen. Kaufmaennisch gerundet, und solange ueberhaupt gerechnet wird, laeuft mindestens eine.
function Get-TargetCount([int]$pct, [int]$total) {
    if ($pct -le 0) { return 0 }
    if ($pct -ge 100) { return $total }
    if ($scheduleScope -eq 'all') {
        $n = [math]::Floor(($total * $pct + 50) / 100)
        if ($n -lt 1) { $n = 1 }
        return $n
    }
    $bg = $total - 1
    $n = [math]::Floor(($bg * $pct + 50) / 100)
    if ($n -lt 1 -and $bg -gt 0) { $n = 1 }
    return 1 + $n
}

# Mittlere Prozessorauslastung ueber $seconds Sekunden (ersetzt zugleich den Schlaf der Schleife).
# Get-Counter kennt die Zaehler nur unter ihren LOKALISIERTEN Namen ("\Prozessor(_Total)\Prozessorzeit (%)"
# auf deutschem Windows) und wirft sonst sofort; dann gilt WMI, das ueberall gleich heisst. $null = nicht messbar.
$script:counterWorks = $true
function Measure-CpuPercent([int]$seconds) {
    if ($seconds -lt 1) { $seconds = 1 }
    if ($script:counterWorks) {
        try {
            $c = Get-Counter '\Processor(_Total)\% Processor Time' -SampleInterval 1 -MaxSamples $seconds -ErrorAction Stop
            return ($c.CounterSamples | Measure-Object -Property CookedValue -Average).Average
        } catch { $script:counterWorks = $false }
    }
    $vals = @()
    for ($k = 0; $k -lt $seconds; $k++) {
        try { $vals += [double](Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'" -ErrorAction Stop).PercentProcessorTime } catch { }
        Start-Sleep -Seconds 1
    }
    if ($vals.Count -gt 0) { return ($vals | Measure-Object -Average).Average }
    return $null
}

# Einordnung einer Messung: "high" / "low" / "mid" / "unknown".
function Get-CpuLevel($percent) {
    if ($null -eq $percent) { return "unknown" }
    if ($percent -ge $cpuHighPercent) { return "high" }
    if ($percent -lt $cpuLowPercent) { return "low" }
    return "mid"
}

# Wie viele gleiche Eintraege stehen am ENDE der Liste?
function Get-TrailingCount($levels, [string]$what) {
    $n = 0
    for ($k = $levels.Count - 1; $k -ge 0; $k--) { if ($levels[$k] -ne $what) { break }; $n++ }
    return $n
}

# Neue Hoechstzahl laufender Engines (Live eingeschlossen) - dieselben Regeln wie cpu_pressure.py `decide`
# im Docker-Image (dort mit Tabellen-Tests): $levels = Messungen SEIT der letzten Aenderung, $limit = bisherige
# Hoechstzahl, $cap = Zeitplan, $total = alle Engines, $lastDown = Zeitpunkt der letzten Senkung oder $null.
function Get-PressureLimit($levels, [int]$limit, [int]$cap, [int]$total, [datetime]$now, $lastDown) {
    if ($cpuPressure -ne 'auto' -or $total -le 1) { return $total }
    $limit = [math]::Max(1, [math]::Min($limit, $total))
    if ($cap -le 0) { return $limit }
    $floor = [math]::Min($total, 1 + $cpuMinBackground)
    $effective = [math]::Min($limit, $cap)
    $cooled = ($null -eq $lastDown) -or (($now - $lastDown).TotalSeconds -ge $cpuCooldown)
    if ((Get-TrailingCount $levels 'high') -ge $cpuHighCount -and $effective -gt $floor -and $cooled) { return $effective - 1 }
    if ((Get-TrailingCount $levels 'low') -ge $cpuLowCount -and $limit -lt [math]::Min($cap, $total)) { return $limit + 1 }
    return $limit
}

function Write-WrapperLog([string]$message) {
    # Ohne Rotation waechst die Datei bei 17 Prozessen und jahrelangem Lauf endlos.
    if ((Test-Path $wrapperLog) -and ((Get-Item $wrapperLog).Length -gt 2MB)) {
        Move-Item -Path $wrapperLog -Destination "$wrapperLog.1" -Force -ErrorAction SilentlyContinue
    }
    "$(Get-Date -Format o) [wrapper] $message" | Out-File -FilePath $wrapperLog -Append -Encoding utf8
}

# Frische Verbindung je Upload - derselbe Eingriff wie im Docker-Image (README, "Ein Eingriff
# bleibt"): ungepatcht stirbt ein Teil der Uploads im ersten Byte, und RookHub bekommt nach 15 s
# einen 503. patch_force_close.py liegt nach README-Schritt 3 neben dem Provider-Skript; der
# Aufruf ist idempotent und bricht ab (ohne etwas zu aendern), wenn die Textstelle nicht passt.
# Nur der gepinnte Patch laeuft (R1-014): er schreibt das Provider-Skript um, das den Token sieht. Pruefsumme wie in
# README Schritt 3; bei Abweichung bleibt das Skript ungepatcht (Warnzeile unten).
$patchSha256 = "F6E589E3B2FA12FC0E2141698E92FE72DCA18CC31862DA4B435F6DFAAEFA33F5"
$patch = Join-Path (Split-Path -Parent $script) "patch_force_close.py"
if (-not (Select-String -Path $script -SimpleMatch "force_close=True" -Quiet -ErrorAction SilentlyContinue)) {
    if ((Test-Path $patch) -and (Get-FileHash $patch -Algorithm SHA256).Hash -ne $patchSha256) {
        Write-WrapperLog "WARNUNG: $patch hat nicht die gepinnte Pruefsumme - nicht ausgefuehrt"
    } elseif (Test-Path $patch) {
        $patchOut = & $pythonExe $patch $script 2>&1 | Out-String
        Write-WrapperLog "patch_force_close: $($patchOut.Trim())"
    }
    if (-not (Select-String -Path $script -SimpleMatch "force_close=True" -Quiet -ErrorAction SilentlyContinue)) {
        Write-WrapperLog "WARNUNG: $script ist NICHT gepatcht (force_close) - einzelne Suchen enden mit 503, siehe README Schritt 3"
    }
}

# Zweiter Eingriff (README, "Abgerissener Upload"): die Engine weiss selbst, ob eine Suche aussteht und wem
# sie gehoert. Ohne ihn liefert ein Provider nach einem abgerissenen Upload (API-Neustart) bis zu seinem Ende
# bei JEDEM Auftrag die Zeilen der vorigen Stellung. Gleiche Regeln wie oben: nur der gepinnte Patch, er liegt
# nach README-Schritt 3 neben dem Provider-Skript, Aufruf idempotent, Abbruch ohne Aenderung bei fremdem Stand.
$ownerSha256 = "A71632D9682AFDDACF59C7E677EB5105E6BA8C8E56624CFB1C9AF09926D6FA85"
$ownerPatch = Join-Path (Split-Path -Parent $script) "patch_search_owner.py"
if (-not (Select-String -Path $script -SimpleMatch "# patch_search_owner:" -Quiet -ErrorAction SilentlyContinue)) {
    if ((Test-Path $ownerPatch) -and (Get-FileHash $ownerPatch -Algorithm SHA256).Hash -ne $ownerSha256) {
        Write-WrapperLog "WARNUNG: $ownerPatch hat nicht die gepinnte Pruefsumme - nicht ausgefuehrt"
    } elseif (Test-Path $ownerPatch) {
        $patchOut = & $pythonExe $ownerPatch $script 2>&1 | Out-String
        Write-WrapperLog "patch_search_owner: $($patchOut.Trim())"
    }
    if (-not (Select-String -Path $script -SimpleMatch "# patch_search_owner:" -Quiet -ErrorAction SilentlyContinue)) {
        Write-WrapperLog "WARNUNG: $script ist NICHT gepatcht (search_owner) - nach einem abgerissenen Upload liefert jeder Auftrag die vorige Stellung, siehe README Schritt 3"
    }
}

# Dritter Eingriff (README, "Token widerrufen"), freiwillig: liegt der gepinnte Patch neben dem Provider-Skript, meldet der
# Provider einen widerrufenen Engine-Token klar und fragt nur noch alle fuenf Minuten nach.
$revokedSha256 = "01CEDA8D231B56366063233BA9E90CDC71C77F9596457830D3F7FEDB2E636FD0"
$revokedPatch = Join-Path (Split-Path -Parent $script) "patch_token_revoked.py"
if ((Test-Path $revokedPatch) -and -not (Select-String -Path $script -SimpleMatch "# patch_token_revoked:" -Quiet -ErrorAction SilentlyContinue)) {
    if ((Get-FileHash $revokedPatch -Algorithm SHA256).Hash -ne $revokedSha256) {
        Write-WrapperLog "WARNUNG: $revokedPatch hat nicht die gepinnte Pruefsumme - nicht ausgefuehrt"
    } else {
        $patchOut = & $pythonExe $revokedPatch $script 2>&1 | Out-String
        Write-WrapperLog "patch_token_revoked: $($patchOut.Trim())"
    }
}

# Die Engines dieses Rechners. NAMENSREGEL: Der Name IST die Registrierung - die erste
# Hintergrund-Engine heisst genau $bgName, die zweite "$bgName 2", die dritte "$bgName 3" (so wie
# im Docker-Image). Wird ein Name geaendert, entsteht eine NEUE Engine mit neuer Kennung, und die
# Hintergrund-Auswahl im RookHub-Profil zeigt ins Leere. Bleibt er gleich, behaelt die Engine ueber
# jeden Neustart hinweg ihre Kennung - angehakt bleibt angehakt.
$engines = @()
$engines += [pscustomobject]@{ Slot = 1; Name = $liveName; Threads = $liveThreads; Hash = $liveHash }
for ($i = 1; $i -le $bgCount; $i++) {
    $name = if ($i -eq 1) { $bgName } else { "$bgName $i" }
    $engines += [pscustomobject]@{ Slot = $i + 1; Name = $name; Threads = $bgThreads; Hash = $bgHash }
}

if ($cpuPressure -ne 'auto' -and $cpuPressure -ne 'off') {
    Write-Host "FEHLER: `$cpuPressure muss 'auto' oder 'off' sein (ist '$cpuPressure')."
    exit 1
}
if ($cpuLowPercent -gt $cpuHighPercent -or $cpuHighCount -lt 1 -or $cpuLowCount -lt 1 -or $cpuMinBackground -lt 0) {
    Write-Host "FEHLER: CPU-Druck-Einstellungen widersprechen sich (untere Schwelle ueber der oberen, Zaehler < 1 oder Mindestzahl < 0)."
    exit 1
}

# Kaputter Zeitplan: lieber hier stehenbleiben als stillschweigend immer 100 % fahren.
if ($scheduleScope -ne 'background' -and $scheduleScope -ne 'all') {
    Write-Host "FEHLER: `$scheduleScope muss 'background' oder 'all' sein (ist '$scheduleScope')."
    exit 1
}
$scheduleError = Test-Schedule $schedule
if ($scheduleError) {
    Write-WrapperLog "FEHLER im Zeitplan: $scheduleError"
    Write-Host "FEHLER im Zeitplan (`$schedule): $scheduleError"
    exit 1
}

# Nur nachrechnen, nichts starten.
if ($At) {
    $f = $At.Trim() -split '\s+'
    $day = if ($f.Count -ge 1) { Get-DayNumber $f[0] } else { 0 }
    $min = if ($f.Count -ge 2) { Get-Minutes $f[1] } else { -1 }
    if ($day -eq 0 -or $min -lt 0) {
        Write-Host "FEHLER: -At erwartet '<Tag> <HH:MM>', z. B. 'Mo 09:00' (ist '$At')."
        exit 1
    }
    $pct = Get-SchedulePercent $day $min
    Write-Host "ZEITPLAN $At`: $pct% - $(Get-TargetCount $pct $engines.Count) von $($engines.Count) Engine(s)"
    exit 0
}

Write-WrapperLog "Start: $($engines.Count) Engine(s) - live $liveThreads Threads, $bgCount x $bgThreads Threads im Hintergrund; Ziel $(if ($rookhubUrl) { $rookhubUrl } else { 'lichess.org' })$(if ($schedule) { "; Zeitplan: $schedule" } else { '' })"

function Start-Provider($engineDef) {
    $argList = @(
        "`"$script`"",
        "--engine", "`"$engine`"",
        "--name", "`"$($engineDef.Name)`"",
        "--max-threads", "$($engineDef.Threads)",
        "--max-hash", "$($engineDef.Hash)",
        "--keep-alive", "$keepAlive",
        "--log-level", "$logLevel"
    )
    if ($rookhubUrl) {
        # Anmeldung (--lichess) UND Arbeit (--broker) gehen an RookHub; es spricht an dieser Stelle
        # dasselbe Protokoll wie Lichess, der Provider bleibt unveraendert.
        $argList += @("--lichess", $rookhubUrl.TrimEnd("/"), "--broker", $rookhubUrl.TrimEnd("/"))
    }

    # Je Prozess EIGENE Log-Dateien: zwei Prozesse koennen nicht in dieselbe Datei umleiten
    # (Windows haelt sie zum Schreiben gesperrt, der zweite Start scheitert dann still).
    # Direktes Redirect auf OS-Ebene (Start-Process), kein PowerShell-Textstream dazwischen -
    # sonst entweder ErrorRecord-Rauschen (2>&1 | Out-File) oder falsches Encoding (native *>>).
    $slot = "{0:00}" -f $engineDef.Slot
    return Start-Process -FilePath $pythonExe -ArgumentList $argList `
        -RedirectStandardOutput (Join-Path $logDir "provider_$slot.out.log") `
        -RedirectStandardError  (Join-Path $logDir "provider_$slot.err.log") `
        -NoNewWindow -PassThru
}

# Der Provider startet Stockfish ueber eine Shell; ein blosses Kill des Python-Prozesses liesse
# die Engine als Waise mit belegtem Arbeitsspeicher zurueck (siehe reap_orphans.ps1). taskkill /T
# nimmt den ganzen Baum mit; faellt es aus, bleibt der Reaper die zweite Verteidigungslinie.
function Stop-Provider($proc) {
    if ($null -eq $proc) { return }
    try { & taskkill.exe /PID $proc.Id /T /F 2>&1 | Out-Null } catch { }
    try { if (-not $proc.HasExited) { $proc.Kill() } } catch { }
}

# ZEITPLAN AN ROOKHUB MELDEN (nur direkt): „wenn der client betriebszeiten meldet halte ich mich an die,
# wenn nicht nehm ich die voreingestellten von rookhub". RookHub rechnet damit fuer jede Engine nach, ob
# sie gerade laeuft, und schickt einer abgeschalteten keine Arbeit mehr. Ohne Zeitplan geht eine LEERE
# Regel raus: eine fruehere Meldung faellt weg, und RookHub rechnet wieder nach seinen Sperrzeiten.
# Liefert $true, wenn nichts mehr zu tun ist (gemeldet, abgelehnt oder vom Server nicht gekannt).
function Send-ScheduleReport {
    if (-not $rookhubUrl -or -not $env:LICHESS_API_TOKEN) { return $true }
    $body = @{
        # Windows-Kennung („W. Europe Standard Time") — RookHub uebersetzt sie selbst in die IANA-Zone.
        timeZone = [TimeZoneInfo]::Local.Id
        scope    = $scheduleScope
        rule     = $schedule
        engines  = @($engines | ForEach-Object { @{ name = $_.Name; slot = $_.Slot } })
    } | ConvertTo-Json -Depth 4
    try {
        Invoke-RestMethod -Method Put -Uri "$($rookhubUrl.TrimEnd('/'))/api/external-engine/schedule" `
            -Headers @{ Authorization = "Bearer $($env:LICHESS_API_TOKEN)" } -ContentType 'application/json; charset=utf-8' `
            -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 20 | Out-Null
        if ($schedule) { Write-WrapperLog "Zeitplan an RookHub gemeldet ($($engines.Count) Engine(s), $scheduleScope, $([TimeZoneInfo]::Local.Id))" }
        return $true
    } catch {
        $status = 0
        try { $status = [int]$_.Exception.Response.StatusCode } catch { }
        if ($status -eq 400) {
            Write-WrapperLog "WARNUNG: RookHub lehnt die Zeitplan-Meldung ab: $($_.ErrorDetails.Message)"
            return $true
        }
        if ($status -eq 404) {
            if ($schedule) { Write-WrapperLog "Hinweis: dieses RookHub kennt die Zeitplan-Meldung noch nicht (aelter als 0.679.0) - es rechnet nach seinen eigenen Sperrzeiten" }
            return $true
        }
        Write-WrapperLog "WARNUNG: Zeitplan-Meldung fehlgeschlagen ($($_.Exception.Message)) - neuer Versuch in einer Minute"
        return $false
    }
}

# Windows PowerShell 5.1 spricht ab Werk nicht zwingend TLS 1.2 — ohne das scheitert die Meldung an jedem
# aktuellen Server mit „Die zugrunde liegende Verbindung wurde geschlossen".
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

# Ein Prozess je Engine, einzeln ueberwacht, und im Takt der Uhr so viele, wie der Zeitplan
# vorsieht. Ein gemeinsamer Loop mit -Wait wie im Einzel-Engine-Skript geht hier nicht: stirbt
# eine von siebzehn Engines, soll genau die neu starten und nicht der ganze Verband.
$running = @{}
$lastTarget = -1
$cpuLimit = $engines.Count
$cpuLevels = New-Object System.Collections.Generic.List[string]
$cpuLastDown = $null
$cpuWarned = $false
$cpuActive = ($cpuPressure -eq 'auto' -and $engines.Count -gt 1)
if ($cpuActive) { Write-WrapperLog "CPU-Druck aktiv: weniger Hintergrund-Engines ab $cpuHighPercent % Auslastung ($cpuHighCount Messungen in Folge), mehr unter $cpuLowPercent % ($cpuLowCount Messungen), mindestens $cpuMinBackground Hintergrund-Engine(s)" }
$cpuPercent = $null
$nextReport = Get-Date          # sofort beim Start melden, danach alle sechs Stunden
while ($true) {
    if ((Get-Date) -ge $nextReport) {
        $nextReport = if (Send-ScheduleReport) { (Get-Date).AddHours(6) } else { (Get-Date).AddMinutes(1) }
    }

    $now = Get-Date
    $day = [int]$now.DayOfWeek; if ($day -eq 0) { $day = 7 }   # .NET zaehlt Sonntag als 0
    $pct = Get-SchedulePercent $day ($now.Hour * 60 + $now.Minute)
    $sched = Get-TargetCount $pct $engines.Count
    if ($sched -ne $lastTarget) {
        Write-WrapperLog "Zeitplan: $pct % - $sched von $($engines.Count) Engine(s)"
        $lastTarget = $sched
    }

    # CPU-Druck: die Messung des letzten Taktes (gemessen waehrend des Schlafs unten) einordnen und entscheiden.
    if ($cpuActive -and $null -ne $script:cpuMeasured) {
        $level = Get-CpuLevel $cpuPercent
        if ($level -eq 'unknown' -and -not $cpuWarned) {
            Write-WrapperLog "CPU-Druck: keine Messung moeglich (weder Get-Counter noch WMI) - die Zahl der Engines bleibt"
            $cpuWarned = $true
        }
        $cpuLevels.Add($level)
        while ($cpuLevels.Count -gt [math]::Max($cpuHighCount, $cpuLowCount)) { $cpuLevels.RemoveAt(0) }
        $newLimit = Get-PressureLimit $cpuLevels $cpuLimit $sched $engines.Count (Get-Date) $cpuLastDown
        if ($newLimit -ne $cpuLimit) {
            $verb = if ($newLimit -lt $cpuLimit) { "senke" } else { "hebe" }
            if ($newLimit -lt $cpuLimit) { $cpuLastDown = Get-Date }
            Write-WrapperLog ("CPU-Druck: Auslastung {0:N1} % im Mittel ueber {1} s - {2} auf {3} von {4} Engine(s) (vorher {5})" -f `
                $cpuPercent, $scheduleTick, $verb, [math]::Min($newLimit, $sched), $engines.Count, [math]::Min($cpuLimit, $sched))
            $cpuLimit = $newLimit
            $cpuLevels.Clear()
        }
    }
    $target = [math]::Min($sched, $cpuLimit)

    # Zu viele: von hinten abschalten, die Live-Engine (Platz 1) geht als letzte. Von hinten heisst auch: die
    # Namen bleiben stabil, "Hintergrund 16" kommt mit derselben Kennung zurueck.
    foreach ($e in ($engines | Sort-Object Slot -Descending)) {
        if ($e.Slot -le $target) { continue }
        if ($running.ContainsKey($e.Slot) -and $null -ne $running[$e.Slot]) {
            $why = if ($e.Slot -gt $sched) { "Zeitplan" } else { "CPU-Druck" }
            Write-WrapperLog "$($why): beende '$($e.Name)'"
            Stop-Provider $running[$e.Slot]
            $running.Remove($e.Slot)
        }
    }

    # Zu wenige: starten. Gestorbene, die laufen sollen, kommen hier ebenfalls wieder hoch.
    $startedNow = 0
    foreach ($e in $engines) {
        if ($e.Slot -gt $target) { continue }
        $proc = if ($running.ContainsKey($e.Slot)) { $running[$e.Slot] } else { $null }
        if ($null -ne $proc -and -not $proc.HasExited) { continue }
        if ($null -ne $proc) { Write-WrapperLog "'$($e.Name)' beendet (Exit $($proc.ExitCode)) - Neustart" }
        if ($startedNow -gt 0 -and $startDelay -gt 0) { Start-Sleep -Seconds $startDelay }
        $running[$e.Slot] = Start-Provider $e
        $startedNow++
        Write-WrapperLog "gestartet: '$($e.Name)' ($($e.Threads) Threads, $($e.Hash) MiB) PID $($running[$e.Slot].Id)"
    }

    # Mit CPU-Druck IST der Schlaf die Messung: Get-Counter nimmt $scheduleTick Proben im Sekundentakt.
    if ($cpuActive) {
        $cpuPercent = Measure-CpuPercent $scheduleTick
        $script:cpuMeasured = $true
    } else {
        Start-Sleep -Seconds $scheduleTick
    }
}
