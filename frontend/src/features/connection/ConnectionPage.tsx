import { useEffect, useRef, useState } from "react";
import { pageFiles, pageUrl } from "../../app/navigation";
import { RibbonArtwork } from "../../components/visuals/Artwork";
import { recordConnection } from "../../lib/facein/connections";
import { mountFaceinClient, showClientTab } from "../../lib/facein/embed";
import { createSession, getSession } from "../../lib/facein/session";
import { friendlyError } from "../../lib/facein/errors";

/*
 * Page de connexion du site FaceIN.
 * Elle affiche directement le client biométrique FaceIN (client_api/, le contenu de la pop-up) :
 * inscription et connexion s'y font sans fenêtre séparée.
 * À la connexion, le client émet « facein:authentifie » : le site ouvre sa session puis Mon espace,
 * seul endroit où le compte peut être supprimé.
 */

type ClientState = { kind: "loading" } | { kind: "ready" } | { kind: "error"; message: string };

const SCOPE_CLASS = "facein-embed";

type Tab = "register" | "auth";

/** /inscription ouvre l'onglet Inscription, /connexion l'onglet Connexion (#register : anciens liens). */
function readTab(): Tab {
  const onSignup = /\/inscription(?:\.html)?\/?$/.test(window.location.pathname);
  return onSignup || window.location.hash === "#register" ? "register" : "auth";
}

/** Garde l'adresse en accord avec l'onglet choisi, sans recharger ni perdre les paramètres partenaire. */
function syncAddress(tab: Tab) {
  const target = new URL(pageUrl(tab === "register" ? pageFiles.signup : pageFiles.connection), window.location.href);
  target.search = window.location.search;
  if (target.pathname === window.location.pathname && !window.location.hash) return;
  window.history.replaceState(null, "", target);
  document.title = tab === "register" ? "FaceIN - Inscription" : "FaceIN - Connexion";
}

function signedInUser(): string | null {
  try {
    return getSession()?.userId ?? null;
  } catch {
    return null;
  }
}

export function ConnectionPage() {
  // Anciens liens : /connexion#demo mène à la page Démo.
  if (window.location.hash === "#demo") window.location.replace(pageUrl(pageFiles.demo, "utilisateur"));
  const containerRef = useRef<HTMLDivElement>(null);
  const [client, setClient] = useState<ClientState>({ kind: "loading" });
  const [user] = useState(signedInUser);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    mountFaceinClient(container, SCOPE_CLASS, readTab())
      .then(() => setClient({ kind: "ready" }))
      .catch((cause: unknown) =>
        setClient({ kind: "error", message: friendlyError(cause, "Le client FaceIN n’a pas pu être chargé.") }),
      );
  }, []);

  useEffect(() => {
    const onHash = () => showClientTab(readTab());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Onglets de la carte FaceIN : l'adresse suit (/inscription ou /connexion).
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onClick = (event: MouseEvent) => {
      const button = (event.target as Element).closest<HTMLElement>(".tab-button[data-tab]");
      const tab = button?.dataset.tab;
      if (tab === "register" || tab === "auth") syncAddress(tab);
    };
    container.addEventListener("click", onClick);
    return () => container.removeEventListener("click", onClick);
  }, []);

  useEffect(() => {
    function onAuthenticated(event: Event) {
      const { userId, token } = (event as CustomEvent<{ userId: string; token: string }>).detail;
      try {
        const session = createSession(userId, token);
        try {
          recordConnection({ userId, partnerName: "FaceIN", partnerOrigin: window.location.origin, startedAt: Date.now(), expiresAt: session.expiresAt });
        } catch {
          /* L'historique local est facultatif. */
        }
        // Connecté : direction Mon espace.
        window.location.assign(pageUrl(pageFiles.espace));
      } catch {
        /* Jeton illisible : le client affiche déjà le résultat, le site reste déconnecté. */
      }
    }
    window.addEventListener("facein:authentifie", onAuthenticated);
    return () => window.removeEventListener("facein:authentifie", onAuthenticated);
  }, []);

  return (
    <div className="auth-page connection-page">
      <RibbonArtwork className="auth-page__ribbons" decorative length="long" />
      <div className="connection-page__inner">
        {user && (
          <p className="connection-page__session" role="status">
            Vous êtes connecté en tant que <b>{user}</b>.{" "}
            <a className="text-link" href={pageUrl(pageFiles.espace)}>Accéder à Mon espace</a>
          </p>
        )}
        {client.kind === "loading" && <p className="connection-page__loading" role="status">Chargement de FaceIN…</p>}
        {client.kind === "error" && (
          <div className="callout callout--error" role="alert">
            <strong>FaceIN est indisponible</strong>
            <p>{client.message} Réessayez dans quelques instants.</p>
          </div>
        )}
        <div ref={containerRef} className={SCOPE_CLASS} />
        <p className="connection-page__back"><a className="text-link" href={pageUrl(pageFiles.home)}>Retour à l’accueil</a></p>
      </div>
    </div>
  );
}
