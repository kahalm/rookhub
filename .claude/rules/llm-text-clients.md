---
paths:
  - "**/Services/*JsonClient*.cs"
  - "**/Services/*Translation*.cs"
  - "**/Services/Hint*.cs"
  - "**/Services/*VisionClient*.cs"
  - "**/Services/OpenAiChat*.cs"
  - "**/tools/LibraryImport/**"
---

# LLM-Aufrufe: Schlüssel, eigene Hardware, Tipp-Queue

> Lädt automatisch, sobald eine passende Datei gelesen/bearbeitet wird. Ausgelagert aus `CLAUDE.md` „Wichtige Konventionen“ (2026-10-11).

- **Zwei Anthropic-Schluessel, und der Konto-Schluessel gehoert allein dem Formular-Einlesen** (seit 2026-09-25,
  Nutzer: „ausser Scoresheet soll nichts ueber den Key laufen"). `Anthropic:ApiKey` (Compose `ANTHROPIC_API_KEY`) liest
  NUR `ClaudeScoresheetVisionClient` (Foto → Partie, Kostenbremse `ScoresheetBudget`). Puzzle-Tipps (`HintGenerationService`)
  und Kommentar-Uebersetzung (`CommentTranslationService`, `CourseTranslationService`, `tools/LibraryImport translate`) gehen ueber den
  `ClaudeJsonClient`, und der liest AUSSCHLIESSLICH `Anthropic:TextApiKey` (`ANTHROPIC_TEXT_API_KEY`) — ungesetzt sind
  beide aus, auch wenn der Konto-Schluessel da ist. Wer einen neuen Claude-Aufruf einbaut, entscheidet sich fuer einen
  der beiden und schreibt es hier dazu; `ClaudeJsonClientTests` haelt fest, dass der Konto-Schluessel den Text-Client NICHT
  einschaltet. Der Discord-Bot (`CLAUDE_API_KEY` im Bot-Stack) und der log-watcher (eigener Schluessel) haengen nicht an
  RookHub — der Bot-Chat wurde am 2026-09-25 durch Entfernen des Schluessels abgeschaltet.
  **Ausweich-Schlüssel seit 1.067.0** (Konto-Schlüssel ohne Guthaben, 30.11.2026): je Zweck ein zweiter —
  `Anthropic:ApiKey2` (`ANTHROPIC_API_KEY_2`) für Formular-Einlesen und Fable-Begründungen, `Anthropic:TextApiKey2`
  (`ANTHROPIC_TEXT_API_KEY_2`) für den `ClaudeJsonClient`. EINE Stelle: `AnthropicKeyRing` — Schlüssel 1 zuerst, bei
  Guthaben-/Abrechnungsfehler (400 „credit balance", 401, 403) derselbe Aufruf mit Schlüssel 2, der leere ruht 10 min;
  allein gesetzt ist Schlüssel 2 der einzige. `ApiKey2` schaltet den Text-Client NICHT ein (`AnthropicKeyRingTests`).
  Neuer Claude-Aufruf → über `AnthropicKeyRing.RunAsync`, nicht `new AnthropicClient`.
  **Ausnahme seit 0.911.0 (Nutzer 2026-11-08, ausdrücklich):** die Begründungen der Fehler-Vergleiche der Vereinspartien ab
  dem Stichtag (`ClubFableExplanations`, Claude Fable über `AnthropicJsonClient`) dürfen den Konto-Schlüssel nutzen —
  `ClubMistakeComparisons:AnthropicApiKey`, sonst `Anthropic:ApiKey`; an nur mit `ClubMistakeComparisons:ExplainWithAnthropic`
  (Code-Vorgabe aus, Prod-Compose an), Tagesdeckel `:AnthropicDailyCap`. Doku `docs/api/zuege-vergleichen.md`.
  **Seit 1.052.0 ohne Schlüssel:** `ClubMistakeComparisons:FableVia=external` (Code-Vorgabe) — die API legt Aufträge an
  (`ClubFableRequests`), der Formular-Watcher beantwortet sie über das Abo (Schiene `explain`); `api` = der alte Weg über
  den Konto-Schlüssel.
  **Ausnahme seit 1.152.0 (Nutzer 2026-12-13, ausdrücklich):** „Stellung aus Bild“ am Analysebrett
  (`ClaudeBoardPhotoVisionClient`) nutzt den Konto-Schlüssel — NUR dieser eine Aufruf, NUR Brettausschnitte, nur für
  Angemeldete, mit EIGENER Kostenbremse (`BoardPhotoBudget`: ein Monatslimit über alle Konten, Vorgabe 50 $, und 20 Bilder je
  Konto und Tag; vom `ScoresheetBudget` völlig getrennt) und Schalter `BoardPhoto:Enabled`. Kein Präzedenzfall für weitere
  Aufrufe. Doku `docs/api/stellung-aus-bild.md`.
  **Seit 0.533.3 gibt es fuer Tipps und Uebersetzung einen dritten Weg: eigene Hardware.** `TextLlm:BaseUrl`
  (Compose `TEXT_LLM_BASE_URL`, OpenAI-kompatibel bis `/v1`, z. B. vLLM auf dem DGX Spark) + `TextLlm:ApiKey`
  (`TEXT_LLM_API_KEY`) + `TextLlm:Model` (`TEXT_LLM_MODEL`, leer = erstes Modell unter `/models` — auf dem Spark
  wechselt das Modell) → `OpenAiJsonClient`, kostenlos je Aufruf. Die EINE Auswahlregel ist `TextJsonClients.Create`
  (API und `tools/LibraryImport`): eigene Hardware VOR `Anthropic:TextApiKey`, ohne beides aus. Nachdenken ist dort aus
  (`chat_template_kwargs.enable_thinking=false` UND `reasoning_effort: low`, `TextLlm:Thinking=true` schaltet beides
  ab) — Qwen3.5 hört auf den Vorlagen-Schalter und braucht auf dem Spark sonst Minuten je Tipp; gpt-oss ignoriert ihn
  und hört auf `reasoning_effort` (0.597.2: mit seiner Vorgabe 73 s/696 Tokens je Drei-Satz-Absatz, mit `low`
  12,7 s/116 Tokens bei gleicher Übersetzung; der jeweils fremde Schalter wird vom Server ignoriert) —, gestreamt wegen
  des 90-s-Proxys vor dem Spark (`OpenAiChat.SendAsync`), dasselbe
  JSON-Schema wie der Claude-Weg (vLLM erzwingt es per Grammatik; lehnt ein Server es ab, einmal ohne und dann dabei
  bleiben). **Höchstens `TextLlm:MaxConcurrent` Anfragen gleichzeitig** (Vorgabe 8, 1..64; Codereview A6-005):
  ein Semaphor im `OpenAiJsonClient` (Singleton) für ALLE Zwecke zusammen — Erklärungen, Nacherzählung, Roast, Tipps,
  Übersetzung, Zugvergleich; Wartende reihen sich ein. Gilt auch für `tools/LibraryImport` (`--parallel` über 8 nur
  mit `TextLlm__MaxConcurrent`). Jede Antwort verliert vor dem Zerlegen die unsichtbare Typografie von gpt-oss
  (`OpenAiJsonClient.PlainTypography`, 0.597.3: U+2010/2011/2012/2212 → „-", U+00AD weg, U+00A0/2009/202F → Leerzeichen;
  Gedankenstriche bleiben) — keine Quelle enthält sie, Suche und Kopieren stolpern darüber. Den Bestand (alle
  Maschinentexte in CommentTexts, GameRecaps, GameRoasts, GameMoveExplanations) hat die SQL-Migration
  `NormalizeLlmTypography` einmal bereinigt (von Hand geschrieben, Designer = Kopie des vorigen, Modell unverändert).
  **Ausfälle der Spark (0.624.1):** (1) *Verstummter Strom* — der HttpClient-Timeout deckt bei `ResponseHeadersRead` nur
  die Kopfzeilen; `OpenAiChat.ReadStreamAsync` gibt deshalb auf, wenn `TextLlm:StreamIdleSeconds` (Vorgabe 120, über der
  90-s-Kappung des Proxys) lang KEINE Zeile kommt (01.10.2026: sieben Stunden Stillstand ohne Fehlerzeile). (2) *Modell
  weg* — `OpenAiChat.IsTransportFailure` (keine Antwort, Strom abgerissen/verstummt, 502/503/504) zählt der
  `OpenAiJsonClient`; ab drei in Folge ist `IClaudeJsonClient.IsUnreachable` wahr, 60 s nach dem letzten Fehler verfällt
  es wieder (wer anhält, fragt nicht mehr — sonst käme es nie zurück), jede Antwort des Servers setzt es zurück. Ein
  500 oder ein unbrauchbarer Text ist KEIN Ausfall. Seit 0.761.1 zählt auch die Modellabfrage (`/models`, nur ohne `TextLlm:Model`) mit: keine Verbindung,
  Zeitüberschreitung oder 502/503/504 dort ist ein Ausfall, jede andere Antwort setzt zurück. Serien-Arbeit hält dann an, statt Arbeit als gescheitert zu
  verbuchen: Kurs-Auftrag siehe „Hintergrunddienst", `tools/LibraryImport translate` legt die Partie zurück in die
  Reihe und wartet 75 s.
- **Kurs-Übersetzung: zwei Einstellungen, Automatik nur auf Prod** (0.548.0) – `CourseTranslation:Parallel` (Vorgabe 4,
  Linien je Lauf gleichzeitig) und `CourseTranslation:AutoLanguages` (Compose `COURSE_TRANSLATION_AUTO_LANGUAGES`,
  Komma-Liste, nur die 25 Oberflächensprachen, Vorgabe LEER = aus). Prod bekommt `de,en` erst auf Zuruf in der `.env`;
  Dev bleibt aus — beide teilen sich die Spark, und denselben Bestand zweimal zu übersetzen kostete Wochen Nachtarbeit.
  Die Sperrzeiten (`TextLlm:QuietHours`) gelten für JEDEN Auftrag, auch angeforderte; das Werkzeug
  (`tools/LibraryImport translate --course`) kennt sie nicht, dort hält die Schaltuhr sie ein.
- **Puzzle-Tipps laufen auf der EIGENEN Tipp-Queue** (`HintTaskQueue` + `HintTaskWorker`, Codereview 2026-09-29, A4-002) –
  nie auf der allgemeinen `IBackgroundTaskQueue`: dort hielt ein grosser persoenlicher Kurs (je Linie Stockfish bis 30 s +
  drei LLM-Aufrufe) den einzigen Consumer stundenlang fest. Der Import reiht je Buch EINEN Lauf ein
  (`TryEnqueueBook(bookId, owner)`, hoechstens einer wartend, volle Queue verwirft statt zu warten), der Lauf
  (`HintGenerationService.GenerateForBookAsync`) holt die Linien ohne aktuelle Tipps selbst (ohne Info-Linien).
  Persoenliche Kurse: 100 Puzzles je Lauf, 300 je Besitzer und UTC-Tag (Arbeitsspeicher); Admin-/Pool-Buecher ungedeckelt.
  Ein NEUES Buch traegt seinen Besitzer erst nach dem Import — Aufrufer eines persoenlichen Imports reichen deshalb
  `ownerUserId` an `ImportFileAsync`, sonst gaelte der Kurs als Admin-Buch.
- **Buch-Übersetzung nur über die Spark** (0.876.0, `EbookTranslationService`): läuft über `TextJsonClients` wie die
  Kurs-Übersetzung, aber NUR, wenn der Client eigene Hardware ist (`IsLocal`) — mit nur `Anthropic:TextApiKey` ruht sie
  (ein Buch sind Hunderttausende Tokens). Schalter `EbookTranslation:Languages` (leer = aus, Prod auf Zuruf `en`),
  Sperrzeiten wie oben, Doku `docs/api/ebooks.md` „Bücher auf Englisch übersetzen“.
