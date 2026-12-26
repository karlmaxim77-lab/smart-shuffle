import { useEffect, useRef } from "react";

export type LegalPage = "impressum" | "datenschutz";

interface LegalDialogProps {
  page: LegalPage | null;
  onClose: () => void;
}

function LegalDialog({ page, onClose }: LegalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (page && !dialog.open) {
      dialog.showModal();
    } else if (!page && dialog.open) {
      dialog.close();
    }
  }, [page]);

  return (
    <dialog
      ref={dialogRef}
      className="legal-dialog"
      aria-labelledby="legal-dialog-title"
      onClose={onClose}
    >
      {page ? (
        <>
          <header className="legal-dialog-header">
            <div>
              <p className="eyebrow">SMART SHUFFLE / RECHTLICHES</p>
              <h2 id="legal-dialog-title">
                {page === "impressum" ? "Impressum" : "Datenschutzerklärung"}
              </h2>
            </div>
            <button
              className="legal-close"
              type="button"
              aria-label="Dialog schließen"
              autoFocus
              onClick={onClose}
            >
              Schließen
            </button>
          </header>
          <div className="legal-dialog-content">
            <p className="legal-placeholder">
              <strong>Vorlage mit Platzhaltern:</strong> Ersetze alle Angaben in
              eckigen Klammern durch deine echten Daten und lasse die Texte vor
              dem öffentlichen oder kommerziellen Betrieb rechtlich prüfen.
            </p>
            {page === "impressum" ? <Impressum /> : <PrivacyNotice />}
          </div>
        </>
      ) : null}
    </dialog>
  );
}

function Impressum() {
  return (
    <>
      <section className="legal-section">
        <h3>Angaben gemäß § 5 DDG</h3>
        <dl className="legal-details">
          <dt>Anbieter</dt>
          <dd>[VOLLSTÄNDIGEN VOR- UND NACHNAMEN ODER FIRMENNAMEN EINFÜGEN]</dd>
          <dt>Rechtsform und Vertretung (falls zutreffend)</dt>
          <dd>[RECHTSFORM UND VERTRETUNGSBERECHTIGTE PERSON EINFÜGEN]</dd>
          <dt>Anschrift</dt>
          <dd>[STRASSE, HAUSNUMMER, POSTLEITZAHL UND ORT EINFÜGEN]</dd>
          <dt>Kontakt</dt>
          <dd>
            E-Mail: [KONTAKT-E-MAIL EINFÜGEN]
            <br />
            Telefon: [TELEFONNUMMER EINFÜGEN, FALLS ERFORDERLICH]
          </dd>
          <dt>Umsatzsteuer-Identifikationsnummer (falls vorhanden)</dt>
          <dd>[UST-ID EINFÜGEN ODER ABSCHNITT ENTFERNEN]</dd>
        </dl>
      </section>
      <section className="legal-section">
        <h3>Verantwortlich für Inhalte</h3>
        <p>
          [NAME UND ANSCHRIFT DER INHALTSVERANTWORTLICHEN PERSON EINFÜGEN,
          FALLS GESETZLICH ERFORDERLICH]
        </p>
      </section>
      <section className="legal-section">
        <h3>Hosting</h3>
        <p>
          Diese Website wird über GitHub Pages bereitgestellt. Ergänze hier die
          vollständigen Angaben zum Hosting-Anbieter und prüfe die dafür
          geltenden rechtlichen Informationspflichten.
        </p>
      </section>
    </>
  );
}

function PrivacyNotice() {
  return (
    <>
      <section className="legal-section">
        <h3>1. Verantwortliche Stelle</h3>
        <p>
          [VOLLSTÄNDIGEN NAMEN/FIRMENNAMEN, POSTANSCHRIFT UND
          KONTAKT-E-MAIL DER VERANTWORTLICHEN STELLE EINFÜGEN]
        </p>
      </section>
      <section className="legal-section">
        <h3>2. Hosting und technische Zugriffsdaten</h3>
        <p>
          Diese statische Website wird über GitHub Pages bereitgestellt. Beim
          Aufruf können technische Zugriffsdaten durch den Hosting-Anbieter
          verarbeitet werden. Ergänze die aktuellen Angaben zu Anbieter,
          Zweck, Rechtsgrundlage, Speicherdauer und möglichen Drittlandtransfers
          anhand der tatsächlich geltenden Hosting-Bedingungen.
        </p>
      </section>
      <section className="legal-section">
        <h3>3. Spotify-Anmeldung und Kontodaten</h3>
        <p>
          Die Anmeldung erfolgt direkt bei Spotify über OAuth mit PKCE. Die App
          erhält niemals dein Spotify-Passwort und speichert keine Passwörter.
          Für die Anmeldung werden der kurzlebige PKCE-Prüfwert und
          Sicherheitsstatus vorübergehend in der Sitzung des Browsers gehalten;
          Spotify-Zugriffstokens verbleiben im Arbeitsspeicher der App und
          werden beim Trennen des Kontos gelöscht.
        </p>
        <p>
          Wenn du die Analyse startest, fragt die App bei der Spotify-API die
          durch deine Freigabe erlaubten Daten ab, darunter gespeicherte Titel,
          zugängliche Playlists, Top-Titel, Top-Künstler und zuletzt gehörte
          Titel. Diese Daten werden zur Berechnung der Vorschau im Browser
          verarbeitet; ein eigener App-Server speichert sie nicht. Zur
          Verringerung erneuter Spotify-Anfragen legt die App ausgewählte
          Analyse-Daten in einem zeitgestempelten Cache im lokalen Speicher
          dieses Browsers ab. Playlist-Titel werden nur bei Bedarf geladen und
          anhand der Spotify-Änderungskennung (snapshot_id) wiederverwendet;
          Playlists mit geänderter Kennung werden neu geladen. Der Cache kann
          bis zum Löschen der Browserdaten bestehen bleiben. Du kannst ihn über
          die Website-Daten deines Browsers löschen.
        </p>
      </section>
      <section className="legal-section">
        <h3>4. Playlist-Erstellung</h3>
        <p>
          Nur wenn du eine Playlist erstellst, übermittelt die App den
          Playlist-Namen und die ausgewählten Spotify-Titel an Spotify. Die
          Playlist wird öffentlich erstellt und kann für andere Spotify-Nutzer
          sichtbar sein. Spotify verarbeitet diese Daten nach den eigenen
          Datenschutzbestimmungen.
        </p>
      </section>
      <section className="legal-section">
        <h3>5. Empfänger, Speicherdauer und Rechtsgrundlage</h3>
        <p>
          Empfänger der Anmeldungs-, Analyse- und Playlist-Anfragen ist Spotify.
          Ergänze hier die konkreten Rechtsgrundlagen, Speicherdauern sowie
          Informationen zu Übermittlungen in Drittländer und zu den
          Datenschutzbestimmungen von Spotify und GitHub.
        </p>
      </section>
      <section className="legal-section">
        <h3>6. Deine Rechte und Kontakt</h3>
        <p>
          Informationen zur verantwortlichen Stelle, zu deinen
          Datenschutzrechten und zur zuständigen Aufsichtsbehörde müssen hier
          ergänzt werden. Kontakt: [DATENSCHUTZ-KONTAKT EINFÜGEN].
        </p>
      </section>
      <p className="legal-updated">Stand: [DATUM EINFÜGEN]</p>
    </>
  );
}

export default LegalDialog;
