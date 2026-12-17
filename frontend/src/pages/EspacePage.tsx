import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { pageFiles, pageUrl } from "../app/navigation";
import {
  clearLegacyHistory,
  getStatus,
  isPartner,
  toMs,
  type AccountConnection,
  type AccountSite,
  type ConnectionStatus,
} from "../lib/facein/connections";
import {
  deleteAccount,
  endAccountConnection,
  getAccount,
  listAccountConnections,
  listAccountSites,
} from "../lib/facein/api";
import { clearSession, endCurrentSession, getSession, type ClientSession } from "../lib/facein/session";
import { deleteRecord, getRecord } from "../lib/facein/storage";
import { forgetPasskey } from "../lib/facein/passkey";
import { friendlyError } from "../lib/facein/errors";

type Filter = "all" | "ended" | "refused";

const STATUS_LABELS: Record<ConnectionStatus, string> = {
  active: "En cours",
  ended: "Terminée",
  expired: "Expirée",
  refused: "Refusée",
};

const dateFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" });

/** Hôte d'une origine déclarée (« https://exemple.fr » donne « exemple.fr »). */
function originHost(origine: string | null) {
  if (!origine) return "";
  try {
    return new URL(origine).host;
  } catch {
    return origine;
  }
}

function formatRemaining(ms: number) {
  if (ms <= 0) return "expirée";
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.floor((ms % 60_000) / 1000);
  if (minutes >= 60) return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
  return `${minutes} min ${String(seconds).padStart(2, "0")} s`;
}

function formatAgo(ms: number) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "à l’instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  return `il y a ${Math.round(hours / 24)} j`;
}

/** Hôte affiché sous le nom du site : l'origine du partenaire, ou celle de FaceIN. */
function hostLabel(connection: AccountConnection) {
  if (!isPartner(connection)) return connection.site ? window.location.host : "";
  return originHost(connection.origine);
}

/** Durée en minutes jusqu'à la fin ou l'expiration ; null si inconnue ou refusée. */
function durationMinutes(connection: AccountConnection, status: ConnectionStatus): number | null {
  if (status === "refused") return null;
  const start = toMs(connection.date);
  const end = toMs(connection.fin_le) ?? toMs(connection.expire_le);
  if (start === null || end === null) return null;
  return Math.max(1, Math.round((end - start) / 60_000));
}

function PartnerAvatar({ name }: { name: string }) {
  const hue = [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360;
  return (
    <span className="partner-avatar" style={{ background: `linear-gradient(140deg, hsl(${hue} 85% 62%), hsl(${(hue + 40) % 360} 80% 52%))` }} aria-hidden="true">
      {name.replace(/[^A-Za-zÀ-ÿ]/g, "").slice(0, 2).toUpperCase()}
    </span>
  );
}

export function EspacePage() {
  const reduce = useReducedMotion();
  const [session] = useState<ClientSession | null>(() => getSession());
  const [now, setNow] = useState(() => Date.now());
  const [connections, setConnections] = useState<AccountConnection[] | null>(null);
  const [sites, setSites] = useState<AccountSite[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [enrolledAt, setEnrolledAt] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ level: "error" | "warn" | "info"; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleted, setDeleted] = useState<"ok" | "local-error" | null>(null);
  // Passkey du compte supprimé que le gestionnaire n'a pas pu retirer lui-même.
  const [passkeyLeft, setPasskeyLeft] = useState(false);

  useEffect(() => {
    if (!session && !deleted) window.location.replace(pageUrl(pageFiles.connection));
  }, [session, deleted]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!session) return;
    getRecord(session.userId).then((record) => setEnrolledAt(record?.dateEnregistrement ?? null)).catch(() => setEnrolledAt(null));
  }, [session]);

  useEffect(() => {
    if (session && session.expiresAt <= now) {
      clearSession();
      window.location.replace(pageUrl(pageFiles.connection));
    }
  }, [session, now]);

  // Adresse e-mail du compte : connue du serveur seul, quel que soit l'appareil.
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    getAccount(session.token, controller.signal)
      .then((account) => setEmail(account.email))
      .catch(() => setEmail(null));
    return () => controller.abort();
  }, [session]);

  /** Connexions et sites liés, lus depuis l'API : mêmes données sur tous les appareils. */
  const loadConnections = useCallback(async (signal?: AbortSignal) => {
    if (!session) return;
    try {
      const [{ connexions }, { sites: linked }] = await Promise.all([
        listAccountConnections(session.token, signal),
        listAccountSites(session.token, signal),
      ]);
      setConnections(connexions);
      setSites(linked);
      setLoadError(null);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setLoadError(friendlyError(error, "Impossible de charger vos connexions. Réessayez dans un instant."));
    }
  }, [session]);

  useEffect(() => {
    clearLegacyHistory();
    const controller = new AbortController();
    void loadConnections(controller.signal);
    return () => controller.abort();
  }, [loadConnections]);

  if (deleted) {
    return (
      <div className="espace-page">
        <section className="container espace-body">
          <div className="espace-section" role="status">
            <h1>Compte supprimé.</h1>
            <p>Votre identité a été révoquée sur le réseau FaceIN et vos données ont été effacées du serveur.</p>
            {deleted === "ok" ? (
              <p>Le modèle facial chiffré a aussi été effacé de cet appareil.</p>
            ) : (
              <p className="callout callout--warn">
                Le modèle facial chiffré n’a pas pu être effacé de cet appareil : supprimez les données du site
                dans les réglages de votre navigateur.
              </p>
            )}
            {passkeyLeft && (
              <p className="callout callout--info">
                Votre navigateur n’a pas pu retirer la passkey FaceIN de cet appareil : supprimez-la dans les réglages
                de votre appareil ou de votre gestionnaire de mots de passe.
              </p>
            )}
            <a className="button button-primary" href={pageUrl(pageFiles.home)}>Retour à l’accueil</a>
          </div>
        </section>
      </div>
    );
  }

  if (!session) return null;

  const records = connections ?? [];
  const active = records.filter((record) => getStatus(record, now) === "active");
  const history = records.filter((record) => getStatus(record, now) !== "active");
  const filtered = history.filter((record) => {
    const status = getStatus(record, now);
    if (filter === "refused") return status === "refused";
    if (filter === "ended") return status === "ended" || status === "expired";
    return true;
  });
  const authorized = records.filter((record) => record.statut !== "refused");
  const linkedSites = sites ?? [];
  const partners = linkedSites.filter((site) => site.statut === "actif").length;
  const renewal = enrolledAt ? new Date(new Date(enrolledAt).getTime() + 365 * 24 * 3_600_000) : null;

  /**
   * La connexion de cet onglet se termine par une déconnexion complète. Une autre
   * connexion (autre appareil, site partenaire) voit son jeton révoqué côté serveur.
   */
  async function end(record: AccountConnection) {
    if (busy) return;
    if (record.courante) {
      await logout();
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await endAccountConnection(session!.token, record.id);
      if (isPartner(record)) {
        setNotice({
          level: "info",
          text: `Le jeton FaceIN de ${record.nom} est révoqué. Si vous y êtes encore connecté, déconnectez-vous aussi depuis ${record.nom}.`,
        });
      }
    } catch (error) {
      setNotice({ level: "error", text: friendlyError(error, "Impossible de mettre fin à cette connexion.") });
    }
    await loadConnections();
    setBusy(false);
  }

  async function logout() {
    if (busy) return;
    setBusy(true);
    const revoked = await endCurrentSession();
    if (!revoked) {
      setNotice({
        level: "warn",
        text: "Déconnecté de cet appareil, mais le serveur n’a pas pu être joint : la session expirera d’elle-même dans moins d’une heure.",
      });
      window.setTimeout(() => window.location.assign(pageUrl(pageFiles.home)), 4000);
      return;
    }
    window.location.assign(pageUrl(pageFiles.home));
  }

  /** Droit à l'effacement : révocation sur le réseau, données serveur, puis coffre local. */
  async function removeAccount() {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await deleteAccount(session!.token);
    } catch (error) {
      setNotice({
        level: "error",
        text: friendlyError(error, "La suppression du compte a échoué. Aucune donnée n’a été effacée."),
      });
      setBusy(false);
      return;
    }
    // Le compte n'existe plus côté serveur : effacer le visage chiffré, la passkey
    // (signalée au gestionnaire de passkeys) et la session.
    let localError = false;
    let credentialId: string | null = null;
    try {
      credentialId = (await getRecord(session!.userId))?.credentialId ?? null;
      await deleteRecord(session!.userId);
    } catch {
      localError = true;
    }
    // Retire aussi le repère « passkey associée » posé par la pop-up (client_api/js/passkey.js).
    const passkeyForgotten = await forgetPasskey(session!.userId, credentialId);
    clearSession();
    setPasskeyLeft(Boolean(credentialId) && !passkeyForgotten);
    setDeleted(localError ? "local-error" : "ok");
    setBusy(false);
    window.scrollTo({ top: 0 });
  }

  const loading = connections === null && !loadError;

  return (
    <div className="espace-page">
      <section className="espace-hero">
        <div className="container espace-hero__inner">
          <div>
                        <h1>Bonjour, {session.userId}.</h1>
            {email && (
              <p className="espace-hero__email">
                <span>Adresse e-mail</span> <strong>{email}</strong>
              </p>
            )}
            <p className="espace-hero__lead">Retrouvez ici les sites partenaires auxquels votre identité FaceIN est connectée.</p>
          </div>
          <div className="session-card">
            <span className="status-dot status-dot--live" aria-hidden="true" />
            <div>
              <strong>Session active</strong>
              <span>Expire dans {formatRemaining(session.expiresAt - now)}</span>
            </div>
            <button className="button button-outline button-small" type="button" disabled={busy} onClick={() => void logout()}>Se déconnecter</button>
          </div>
        </div>
      </section>

      <div className="container espace-body">
        {notice && !confirmDelete && (
          <p className={`callout callout--${notice.level}`} role={notice.level === "info" ? "status" : "alert"}>{notice.text}</p>
        )}
        {loadError && (
          <div className="callout callout--error" role="alert">
            <p>{loadError}</p>
            <button className="button button-outline button-small" type="button" onClick={() => void loadConnections()}>Réessayer</button>
          </div>
        )}

        <div className="kpi-row">
          <div className="kpi"><span>Connexions en cours</span><strong>{loading ? "…" : active.length}</strong></div>
          <div className="kpi"><span>Connexions établies</span><strong>{loading ? "…" : authorized.length}</strong></div>
          <div className="kpi"><span>Sites partenaires</span><strong>{loading ? "…" : partners}</strong></div>
          <div className="kpi">
            <span>Photo de référence</span>
            <strong className="kpi__text">{renewal ? `À renouveler avant le ${renewal.toLocaleDateString("fr-FR")}` : "Enregistrée sur un autre appareil"}</strong>
          </div>
        </div>

        <section className="espace-section" aria-labelledby="active-title" aria-busy={loading}>
          <div className="espace-section__head">
            <h2 id="active-title">Connexions en cours</h2>
            <p>Chaque connexion reste valable une heure, puis expire d’elle-même.</p>
          </div>
          {active.length === 0 ? (
            <div className="empty-state">
              <p>{loading ? "Chargement de vos connexions…" : "Aucune connexion en cours. Utilisez le bouton « Se connecter avec FaceIN » sur un site partenaire pour en ouvrir une."}</p>
            </div>
          ) : (
            <ul className="live-list">
              <AnimatePresence initial={false}>
                {active.map((record) => {
                  const startedAt = toMs(record.date) ?? now;
                  const expiresAt = toMs(record.expire_le) ?? now;
                  const total = expiresAt - startedAt;
                  const left = Math.max(0, expiresAt - now);
                  const partner = isPartner(record);
                  return (
                    <motion.li
                      key={record.id}
                      className="live-item"
                      layout={!reduce}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, x: reduce ? 0 : 24 }}
                      transition={{ duration: 0.25 }}
                    >
                      <PartnerAvatar name={record.nom} />
                      <div className="live-item__main">
                        <strong>{record.nom} {record.courante && <em className="tag">Cet appareil</em>}</strong>
                        <span>{hostLabel(record)} · ouverte {formatAgo(now - startedAt)}</span>
                        <div className="live-item__bar" aria-hidden="true"><i style={{ transform: `scaleX(${total > 0 ? left / total : 0})` }} /></div>
                      </div>
                      <div className="live-item__time">
                        <span className="status-pill status-pill--active"><span className="status-dot status-dot--live" aria-hidden="true" />En cours</span>
                        <small>expire dans {formatRemaining(left)}</small>
                      </div>
                      <button
                        className="button button-secondary button-small"
                        type="button"
                        disabled={busy}
                        title={partner ? `Révoque le jeton FaceIN reçu par ${record.nom}. Votre session sur ${record.nom} n’est pas fermée pour autant.` : undefined}
                        onClick={() => void end(record)}
                      >
                        {partner ? "Révoquer le jeton" : "Se déconnecter"}
                      </button>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
            </ul>
          )}
        </section>

        <section className="espace-section" aria-labelledby="sites-title" aria-busy={loading}>
          <div className="espace-section__head">
            <h2 id="sites-title">Sites autorisés</h2>
            <p>Les sites partenaires auxquels vous vous êtes déjà connecté avec FaceIN. Ils ne reçoivent que votre identifiant et votre adresse e-mail.</p>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th scope="col">Site</th><th scope="col">Autorisé depuis le</th><th scope="col">Dernière connexion</th><th scope="col">Accès</th></tr>
              </thead>
              <tbody>
                {linkedSites.length === 0 && (
                  <tr><td colSpan={4} className="data-table__empty">{loading ? "Chargement…" : "Aucun site partenaire pour l’instant."}</td></tr>
                )}
                {linkedSites.map((site) => {
                  const since = toMs(site.autorise_le);
                  const last = toMs(site.derniere_connexion);
                  return (
                    <tr key={site.site}>
                      <td>
                        <div className="cell-partner">
                          <PartnerAvatar name={site.nom} />
                          <div><strong>{site.nom}</strong><span>{originHost(site.origine)}</span></div>
                        </div>
                      </td>
                      <td>{since === null ? "-" : dayFormat.format(since)}</td>
                      <td>{last === null ? "-" : dateFormat.format(last)}</td>
                      <td>
                        <span className={`status-pill status-pill--${site.statut === "actif" ? "active" : "refused"}`}>
                          {site.statut === "actif" ? "Autorisé" : "Accès retiré"}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="espace-section" aria-labelledby="history-title" aria-busy={loading}>
          <div className="espace-section__head espace-section__head--row">
            <div>
              <h2 id="history-title">Historique</h2>
              <p>Les connexions terminées, expirées ou refusées.</p>
            </div>
            <div className="filter-tabs" role="group" aria-label="Filtrer l’historique">
              {([["all", "Toutes"], ["ended", "Terminées"], ["refused", "Refusées"]] as [Filter, string][]).map(([value, label]) => (
                <button key={value} type="button" aria-pressed={filter === value} className={filter === value ? "is-active" : ""} onClick={() => setFilter(value)}>
                  {filter === value && <motion.span layoutId="filter-pill" className="filter-tabs__pill" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th scope="col">Site</th><th scope="col">Date</th><th scope="col">Durée</th><th scope="col">Statut</th></tr>
              </thead>
              <tbody>
                {filtered.length === 0 && (
                  <tr><td colSpan={4} className="data-table__empty">{loading ? "Chargement…" : "Aucune connexion dans cette catégorie."}</td></tr>
                )}
                {filtered.map((record) => {
                  const status = getStatus(record, now);
                  const startedAt = toMs(record.date);
                  const minutes = durationMinutes(record, status);
                  return (
                    <tr key={record.id}>
                      <td>
                        <div className="cell-partner">
                          <PartnerAvatar name={record.nom} />
                          <div><strong>{record.nom}</strong><span>{hostLabel(record)}</span></div>
                        </div>
                      </td>
                      <td>{startedAt === null ? "-" : dateFormat.format(startedAt)}</td>
                      <td>{minutes === null ? "-" : `${minutes} min`}</td>
                      <td>
                        <span className={`status-pill status-pill--${status}`}>{STATUS_LABELS[status]}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="espace-section espace-danger" aria-labelledby="delete-title">
          <div className="espace-section__head">
            <h2 id="delete-title">Supprimer mon compte</h2>
            <p>
              Votre identité est révoquée sur le réseau FaceIN, vos données sont effacées du serveur, et le
              modèle facial chiffré est supprimé de cet appareil. Cette action est définitive.
            </p>
          </div>
          {!confirmDelete ? (
            <button className="button button-danger" type="button" disabled={busy} onClick={() => setConfirmDelete(true)}>
              Supprimer mon compte
            </button>
          ) : (
            <div className="callout callout--error espace-danger__confirm" role="alertdialog" aria-labelledby="delete-confirm-title">
              <strong id="delete-confirm-title">Supprimer définitivement le compte « {session.userId} » ?</strong>
              <p>Vous ne pourrez plus vous connecter avec ce pseudo, ni sur FaceIN, ni sur les sites partenaires.</p>
              {notice && <p role="alert"><b>Échec :</b> {notice.text}</p>}
              <div className="button-row">
                <button className="button button-danger" type="button" disabled={busy} onClick={() => void removeAccount()}>
                  {busy ? "Suppression…" : "Oui, supprimer définitivement"}
                </button>
                <button className="button button-outline" type="button" disabled={busy} onClick={() => { setConfirmDelete(false); setNotice(null); }}>
                  Annuler
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
