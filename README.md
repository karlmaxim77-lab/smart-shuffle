# Spotify Playlist Builder

Eine kleine Web-App, die aus deinen Spotify-Daten eine Playlist mit Titeln zusammenstellt, die du vermutlich noch nicht oft gehört hast.

## Lokal starten

1. Node.js 20 oder neuer installieren und im Projekt `npm install` ausfuehren.
2. Eine App im [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) anlegen.
3. In den App-Einstellungen die Redirect-URI `http://127.0.0.1:5173` eintragen.
4. `.env.example` nach `.env.local` kopieren und `VITE_SPOTIFY_CLIENT_ID` mit der Client-ID deiner Spotify-App befuellen. **Kein Client-Secret eintragen.**
5. `npm run dev` ausfuehren und die angezeigte Adresse oeffnen.

Die App verwendet Spotify Authorization Code mit PKCE und benoetigt `user-top-read`, `user-read-recently-played`, `user-library-read`, `playlist-read-private`, `playlist-read-collaborative` und `playlist-modify-public`. Im Development-Modus kann Spotify verlangen, dass dein Konto in der Developer-App als Nutzer eingetragen ist.

## Auswahl und Datenlimits

Die App lädt gespeicherte Titel, zugängliche Playlists, die Top-50-Tracks, die Top-10-Künstler und bis zu 50 zuletzt gehörte Titel. Du kannst Lieblingssongs, Playlists (alle oder einzeln) und neue Titel der Top-Künstler als Quellen auswählen; im Wunschfeld erkennt ein lokaler Intent-Parser auch lockere deutsche und englische Sätze sowie häufige Tippfehler, etwa „mach mir nen Mix aus allen Playlists“ oder „etwas fürs Gym“. Bei teilweise verstandenen Wünschen zeigt die App an, welche Teile angewendet werden und welche nicht. Der Parser ist über eine typisierte Schnittstelle gekapselt und verwendet keinen externen KI-Dienst oder API-Key.

Ein Genre- oder Sprachwunsch kann automatisch eine gleichnamige, von dir gepflegte Playlist als Quelle auswählen (zum Beispiel „Deutscher Rap“). Gibt es keine passende Playlist, erweitert die App den Suchpool auf alle geladenen Playlists, Lieblingssongs und Top-Tracks. Sie ordnet mögliche Treffer näherungsweise anhand verfügbarer Künstler-Genres, Titel-, Album- und Playlist-Namen sowie einfacher Sprachsignale; Spotify liefert kein exaktes Sprach-Feld und keine verlässlichen Genreangaben. Die Vorschau weist ausdrücklich auf diese Näherung hin und zeigt auch dann die besten verfügbaren Kandidaten, wenn keine eindeutigen Metadaten-Treffer vorhanden sind. Bei einem Künstlerwunsch wie „nur Jazeek Lieder“ durchsucht die App alle geladenen Quellen und zeigt ausschließlich Titel, bei denen der Künstler in den Track-Daten aufgeführt ist (Groß-/Kleinschreibung wird ignoriert). Gleiche Titel desselben Hauptinterpreten werden auch bei unterschiedlichen Spotify-IDs zusammengeführt. Der kostenlose lokale Wunschfilter erkennt außerdem kyrillisch geschriebene Titel (nicht ausschließlich russische, und russische Titel in lateinischer Schrift können fehlen) sowie Künstler- und Titel-Suchwörter. Die Vorschau startet mit 30 Titeln; die erstellte Playlist ist öffentlich.

Die Analyse lädt zunächst nur Playlist-Metadaten und Top-Tracks; Lieblingssongs und Künstler-Empfehlungen werden erst geladen, wenn du diese Quellen aktivierst. Playlist-Titel werden erst nach Auswahl bzw. bei einem passenden Suchwunsch nachgeladen; parallele Spotify-Anfragen sind auf zwei begrenzt. Spotify-Antworten werden zeitgestempelt im lokalen Browser-Cache abgelegt: Listen, Favoriten und Top-Daten werden innerhalb von 15 Minuten wiederverwendet, Playlist-Titel anhand ihrer `snapshot_id` validiert. Der Cache enthält keine Zugangstokens und kann über die Website-Daten des Browsers gelöscht werden. Normale HTTP-429-Rate-Limits pausieren alle Spotify-Anfragen gemäß `Retry-After` und versuchen es höchstens dreimal; bei `QUOTA_EXCEEDED` stoppt die App sofort alle laufenden und wartenden Anfragen. Ohne gültigen `Retry-After` wird ein 429 nicht automatisch wiederholt.

Vor dem Speichern zeigt die App eine bearbeitbare Vorschau mit kurzen Gründen zur Songauswahl; entfernte Titel werden durch die nächsten passenden Vorschläge ersetzt. Schnellvorlagen helfen bei häufigen Wünschen. Der Regler zwischen „Mehr Bekanntes“ und „Mehr Neues“ gewichtet gespeicherte Songs und Top-Tracks gegenüber neuen Vorschlägen aus dem Künstlerkatalog. Er misst keine tatsächlichen Wiedergabezahlen. „Vergessene Favoriten“ bedeutet daher gespeicherte Titel außerhalb der begrenzten Liste zuletzt gehörter Songs, nicht einen belegten langen Zeitraum ohne Wiedergabe.

Spotify stellt der App weder eine vollständige lebenslange Hörhistorie noch Wiedergabezahlen pro Titel bereit. Der zuletzt gehörte Verlauf ist auf die zuletzt gehörten Titel begrenzt und Top-Tracks sind nur ein Hinweis auf Vertrautheit. Daher kann die App nicht sicher feststellen, ob ein Titel ungehört ist oder wie oft du ihn gehört hast.

OAuth-Tokens verbleiben im Arbeitsspeicher und werden beim Trennen geloescht. Nur PKCE-Verifier und `state` werden waehrend des Anmeldevorgangs temporaer in `sessionStorage` gehalten. Es werden weder Client-Secret noch Token dauerhaft gespeichert.

## GitHub Pages

Die oeffentliche Website wird nach dem Merge auf `main` unter `https://karlmaxim77-lab.github.io/smart-shuffle/` bereitgestellt. Damit Spotify-Login funktioniert, muss in den Repository-Einstellungen unter **Settings > Secrets and variables > Actions > Variables** die Variable `VITE_SPOTIFY_CLIENT_ID` mit der Client-ID der Spotify-App gesetzt und die Website-Adresse als Redirect-URI in der Spotify Developer App registriert sein. Die Client-ID ist kein Geheimnis und wird in das oeffentliche JavaScript-Bundle eingebaut; niemals ein Client-Secret hinterlegen.

Im Spotify-Development-Modus koennen nur eingetragene Nutzer die App verwenden. Oeffentlicher Website-Zugriff allein erteilt keine Spotify-API-Freigabe fuer beliebige Konten.

## Google-Suche

Die Website enthaelt eine oeffentlich lesbare Beschreibung und FAQ, einen Canonical-Link, strukturierte Web-App-Metadaten sowie `robots.txt` und `sitemap.xml`. Nach dem Deployment in Google Search Console die URL-Prefix-Property `https://karlmaxim77-lab.github.io/smart-shuffle/` verwenden, unter **Sitemaps** `https://karlmaxim77-lab.github.io/smart-shuffle/sitemap.xml` einreichen und unter **URL-Pruefung** die Startseite pruefen und **Indexierung beantragen** waehlen. Die Inhaberschaft ist bereits per HTML-Meta-Tag verifiziert. Google entscheidet selbst ueber Aufnahme und Zeitpunkt; eine Indexierung oder ein bestimmter Rang kann nicht garantiert werden.
