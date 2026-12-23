# Spotify Playlist Builder

Eine kleine Web-App, die aus deinen Spotify-Daten eine Playlist mit Titeln zusammenstellt, die du vermutlich noch nicht oft gehört hast.

## Lokal starten

1. Node.js 20 oder neuer installieren und im Projekt `npm install` ausfuehren.
2. Eine App im [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) anlegen.
3. In den App-Einstellungen die Redirect-URI `http://127.0.0.1:5173` eintragen.
4. `.env.example` nach `.env.local` kopieren und `VITE_SPOTIFY_CLIENT_ID` mit der Client-ID deiner Spotify-App befuellen. **Kein Client-Secret eintragen.**
5. `npm run dev` ausfuehren und die angezeigte Adresse oeffnen.

Die App verwendet Spotify Authorization Code mit PKCE und benoetigt `user-top-read`, `user-read-recently-played`, `user-library-read` und `playlist-modify-public`. Im Development-Modus kann Spotify verlangen, dass dein Konto in der Developer-App als Nutzer eingetragen ist.

## Auswahl und Datenlimits

Die App kombiniert gespeicherte Titel mit Titeln aus den jeweils neuesten drei Alben oder Singles deiner acht höchstplatzierten Künstler, entfernt Duplikate und Titel aus dem zuletzt gehörten Verlauf und sortiert Titel außerhalb deiner Top-Tracks nach oben. Die Vorschau startet mit 30 Titeln; die erstellte Playlist ist öffentlich.

Spotify stellt der App weder eine vollständige lebenslange Hörhistorie noch Wiedergabezahlen pro Titel bereit. Der zuletzt gehörte Verlauf ist begrenzt und Top-Tracks sind nur ein Hinweis auf Vertrautheit. Daher kann die App nicht sicher feststellen, ob ein Titel ungehört ist oder wie oft du ihn gehört hast.

OAuth-Tokens verbleiben im Arbeitsspeicher und werden beim Trennen geloescht. Nur PKCE-Verifier und `state` werden waehrend des Anmeldevorgangs temporaer in `sessionStorage` gehalten. Es werden weder Client-Secret noch Token dauerhaft gespeichert.

## GitHub Pages

Die oeffentliche Website wird nach dem Merge auf `main` unter `https://karlmaxim77-lab.github.io/spotify-playlist-builder/` bereitgestellt. Damit Spotify-Login funktioniert, muss in den Repository-Einstellungen unter **Settings > Secrets and variables > Actions > Variables** die Variable `VITE_SPOTIFY_CLIENT_ID` mit der Client-ID der Spotify-App gesetzt und die Website-Adresse als Redirect-URI in der Spotify Developer App registriert sein. Die Client-ID ist kein Geheimnis und wird in das oeffentliche JavaScript-Bundle eingebaut; niemals ein Client-Secret hinterlegen.

Im Spotify-Development-Modus koennen nur eingetragene Nutzer die App verwenden. Oeffentlicher Website-Zugriff allein erteilt keine Spotify-API-Freigabe fuer beliebige Konten.
