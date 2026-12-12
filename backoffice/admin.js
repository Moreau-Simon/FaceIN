const API_BASE_URL = `${window.location.origin}/api`;
// La révocation contacte les nœuds un par un (jusqu'à 3 s chacun côté API) :
// 6 s ne suffisent pas toujours.
const REVOKE_TIMEOUT_MS = 20000;
let adminToken = "";

const HEURE_MS = 60 * 60 * 1000;
const JOUR_MS = 24 * HEURE_MS;
// Tentatives demandées à /api/admin/overview (paramètre audit_limit, 5 000 au
// plus côté API) : assez pour que le graphique remonte sur plusieurs semaines.
const LIMITE_JOURNAL = 5000;
// Un compte est signalé à partir de ce nombre de refus en une heure.
const SEUIL_REFUS_REPETES = 3;
// Part de refus sur 24 h qui déclenche une alerte...
const SEUIL_TAUX_REFUS = 0.5;
// ... à partir de ce nombre de tentatives (un refus sur une tentative n'alerte pas).
const MIN_TENTATIVES_TAUX = 5;
// Votes positifs requis sur les 3 nœuds pour valider une authentification.
const QUORUM_NOEUDS = 2;
// Actualisation automatique : 3 requêtes toutes les 30 s par onglet ouvert,
// loin de la limite de l'API (RATE_LIMIT_ADMIN, 120 requêtes par minute).
const INTERVALLE_ACTUALISATION_MS = 30 * 1000;
// Lignes du journal affichées d'un coup (« Afficher plus » ajoute la suite).
const PAS_JOURNAL = 200;
const FILTRES_JOURNAL_DEFAUT = { periode: "all", resultat: "all", motif: "all", noeud: "all", site: "all" };

// Périodes proposées par les cartes Activité (avec sa bande de chiffres),
// Motifs de refus et Comptes les plus refusés : chacune a son propre choix.
const PERIODES = {
  "24h": {
    titre: "Activité sur 24 heures",
    texte: "des dernières 24 heures",
    sur: "Sur 24 heures",
    vide: "les dernières 24 heures"
  },
  "7j": {
    titre: "Activité sur 7 jours",
    texte: "des 7 derniers jours",
    sur: "Sur 7 jours",
    vide: "les 7 derniers jours"
  },
  "30j": {
    titre: "Activité sur 30 jours",
    texte: "des 30 derniers jours",
    sur: "Sur 30 jours",
    vide: "les 30 derniers jours"
  },
  "3m": {
    titre: "Activité sur 3 mois",
    texte: "des 3 derniers mois",
    sur: "Sur 3 mois",
    vide: "les 3 derniers mois"
  }
};

// Catégories de refus, testées dans l'ordre sur audit.detail : la première qui
// correspond l'emporte. Les textes viennent de api/routes/authenticate.py, de
// api/services/zkp_verifier.py, de api/services/grpc_bridge.py et des nœuds.
const MOTIFS_REFUS = [
  { libelle: "Requête invalide ou trop fréquente", expression: /requête invalide|trop de requêtes|malformé/i },
  { libelle: "Vérification de présence (vivacité, passkey)", expression: /présence|passkey/i },
  { libelle: "Compte inconnu ou révoqué", expression: /introuvable|inexistant|non enregistré|révoqu/i },
  { libelle: "Preuve ZKP invalide", expression: /preuve|zkp|signa/i },
  { libelle: "Défi expiré ou déjà utilisé", expression: /nonce|défi/i },
  { libelle: "Réseau de nœuds (quorum)", expression: /consensus|quorum|grpc|réseau/i },
  { libelle: "Site ou service partenaire refusé", expression: /partenaire|service/i }
];
const MOTIF_COMPTE = "Compte inconnu ou révoqué";
const AUTRE_MOTIF = "Autre motif";
// L'API écrit « Compte révoqué » ou « Compte inexistant » (avant : « Engagement
// introuvable » pour les deux) : le statut actuel du compte, lu dans la liste des
// utilisateurs, précise le libellé, y compris pour les anciens refus.
const COMPTE_REVOQUE = "Compte révoqué";
// Nom absent de la base : compte supprimé (backoffice, Mon espace) ou jamais inscrit.
const COMPTE_INCONNU = "Compte supprimé ou inexistant";
const COMPTE_SANS_ENGAGEMENT = "Aucun engagement actif";
// Identifiant que l'API donne aux tentatives d'un compte supprimé de la base.
const COMPTE_SUPPRIME = "Compte supprimé";

// Libellés de gravité lus par les lecteurs d'écran (la couleur seule ne suffit pas).
const GRAVITES = {
  danger: "Critique",
  warning: "À surveiller",
  info: "Information",
  success: "Tout va bien"
};

const state = {
  users: [],
  audits: [],
  weeklyStats: [],
  nodes: [],
  nonces: { active: 0, expired: 0 },
  // Messages du formulaire de contact (null : liste non chargée)
  messages: null,
  searchQuery: "",
  // Actualisation automatique : numéro de la dernière synchronisation lancée,
  // synchronisation en cours, dernière réussite et dernière tentative
  // (horodatages en ms), échec de la dernière
  numeroSynchro: 0,
  synchroEnCours: false,
  derniereSynchro: null,
  derniereTentative: null,
  echecSynchro: false,
  // Filtres de l'onglet Journal et nombre de lignes affichées
  filtresJournal: { ...FILTRES_JOURNAL_DEFAUT },
  limiteJournal: PAS_JOURNAL,
  // Période du graphique d'activité (clé de PERIODES) et dernier calcul affiché
  periode: "7j",
  periodeMotifs: "7j",
  periodeComptes: "7j",
  periodeAffichee: null,
  // Historique ouvert : { userId, filtre } (null : fenêtre fermée)
  historique: null,
  // Sites partenaires (null : liste non chargée), site en cours de modification
  // et formulaire ouvert : { identifiant (null pour un ajout), identifiantSaisi }
  partenaires: null,
  partenaireEnCours: null,
  formulairePartenaire: null,
  statusFilter: "all",
  apiConnected: false,
  // Utilisateur en cours de révocation : tous les boutons « Révoquer » sont désactivés
  revokingUser: null,
  // Utilisateur en cours de suppression : les boutons « Révoquer » et « Supprimer »
  // sont désactivés jusqu'à la réponse de l'API
  deletingUser: null,
  // Dernière authentification acceptée de chaque utilisateur (horodatage en ms),
  // d'après les tentatives du journal
  derniereReussite: new Map(),
  // Statut actuel de chaque compte (actif, revoque, inconnu), indexé par identifiant
  statutParCompte: new Map()
};

function indexerComptes() {
  state.statutParCompte = new Map(state.users.map((u) => [u.user_id, u.statut]));
}

function formatHash(hash) {
  if (!hash || hash.length <= 18) return hash;
  return `${hash.slice(0, 10)}...${hash.slice(-6)}`;
}

function formatDateTime(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "short",
    timeStyle: "short"
  }).format(date);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// Horodatage en millisecondes, ou null si la valeur est absente ou illisible.
function horodatage(value) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

// Catégorie lisible d'un refus (voir MOTIFS_REFUS).
function motifRefus(audit) {
  if (audit.reason === "revoked") return COMPTE_REVOQUE;
  const detail = audit.detail || "";
  const motif = MOTIFS_REFUS.find((m) => m.expression.test(detail));
  if (!motif) return AUTRE_MOTIF;
  return motif.libelle === MOTIF_COMPTE ? motifCompte(audit.user_id) : motif.libelle;
}

// Précise « Compte inconnu ou révoqué » d'après le statut ACTUEL du compte.
// Un compte redevenu actif depuis le refus garde le libellé générique.
function motifCompte(userId) {
  const statut = state.statutParCompte.get(userId);
  if (statut === undefined) return COMPTE_INCONNU;
  if (statut === "revoque") return COMPTE_REVOQUE;
  if (statut !== "actif") return COMPTE_SANS_ENGAGEMENT;
  return MOTIF_COMPTE;
}

// « il y a 5 min » jusqu'à 7 jours, puis la date complète.
function depuis(value, maintenant = Date.now()) {
  const ms = horodatage(value);
  if (ms === null) return "-";
  const ecart = maintenant - ms;
  if (ecart < 60 * 1000) return "à l’instant";
  if (ecart < HEURE_MS) return `il y a ${Math.floor(ecart / (60 * 1000))} min`;
  if (ecart < JOUR_MS) return `il y a ${Math.floor(ecart / HEURE_MS)} h`;
  if (ecart < 7 * JOUR_MS) return `il y a ${Math.floor(ecart / JOUR_MS)} j`;
  return formatDateTime(value);
}

// « 1 refus », « 3 comptes » : le singulier vaut aussi pour 0, comme en français.
function pluriel(nombre, singulier, formePlurielle = `${singulier}s`) {
  return `${nombre.toLocaleString("fr-FR")} ${nombre > 1 ? formePlurielle : singulier}`;
}

// « 42 % » (« 93,5 % » avec decimales = 1), ou « - » sans total.
function pourcent(part, total, decimales = 0) {
  if (!total) return "-";
  const valeur = (part / total) * 100;
  return `${valeur.toLocaleString("fr-FR", { maximumFractionDigits: decimales })} %`;
}

// Couleur d'un taux de réussite (entre 0 et 1) ; null sans tentative.
function niveauTaux(taux) {
  if (taux === null) return null;
  if (taux >= 0.8) return "success";
  if (taux >= 0.5) return "warning";
  return "danger";
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 1500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function adminFetch(path, options = {}, timeoutMs = 6000) {
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${adminToken}`);
  return fetchWithTimeout(`${API_BASE_URL}${path}`, { ...options, headers }, timeoutMs);
}

async function responseError(response) {
  try {
    const body = await response.json();
    // Erreur de validation (api/main.py) : message lisible dans « message »,
    // « detail » ne contient que la liste brute des erreurs.
    if (body.code === "VALIDATION_ERROR" && body.message) {
      return String(body.message).replace(/^Value error, /, "");
    }
    return body.detail || body.message || `Erreur API (${response.status})`;
  } catch {
    return `Erreur API (${response.status})`;
  }
}

function updateConnectionBadge(connected, message) {
  state.apiConnected = connected;
  const pill = document.getElementById("api-status-pill");
  const text = document.getElementById("api-status-text");

  if (connected) {
    pill.className = "status-pill status-pill--success";
    text.textContent = "API connectée";
  } else {
    pill.className = "status-pill status-pill--warning";
    text.textContent = message || "Connexion administrateur requise";
  }
}

function clearDashboardData() {
  state.users = [];
  state.audits = [];
  state.weeklyStats = [];
  state.nodes = [];
  state.nonces = { active: 0, expired: 0 };
  state.messages = null;
  state.partenaires = null;
}

// Liste chargée à part : une erreur ici ne vide pas le tableau de bord.
async function syncMessages() {
  try {
    const res = await adminFetch("/admin/contact");
    if (!res.ok) throw new Error(await responseError(res));
    const data = await res.json();
    if (!Array.isArray(data.messages)) throw new Error("Réponse des messages incomplète.");
    state.messages = data.messages;
    document.getElementById("messages-feedback").textContent = "";
  } catch (error) {
    state.messages = null;
    document.getElementById("messages-feedback").textContent =
      error instanceof Error ? `Messages indisponibles : ${error.message}` : "Messages indisponibles.";
  }
}

// auto : actualisation automatique. Un échec passager garde alors les données
// affichées (l'écran ne se vide pas) ; un jeton refusé déconnecte toujours.
async function syncFromApi({ auto = false } = {}) {
  if (!adminToken) {
    clearDashboardData();
    updateConnectionBadge(false, "Connexion administrateur requise");
    renderAll();
    return;
  }

  // La réponse est ignorée si une autre synchronisation a été lancée entre-temps
  // (bouton « Actualiser » pendant une actualisation automatique) ou si la
  // session a été fermée pendant l'appel.
  const jeton = adminToken;
  const numero = ++state.numeroSynchro;
  const perimee = () => numero !== state.numeroSynchro || adminToken !== jeton;
  state.synchroEnCours = true;
  state.derniereTentative = Date.now();
  renderEtatSynchro();
  let jetonRefuse = false;
  try {
    const res = await adminFetch(`/admin/overview?audit_limit=${LIMITE_JOURNAL}`);
    if (!res.ok) {
      const message = await responseError(res);
      if (res.status === 401) {
        jetonRefuse = true;
        adminToken = "";
        document.getElementById("admin-token").value = "";
      }
      throw new Error(message);
    }
    const data = await res.json();

    if (
      !Array.isArray(data.users) ||
      !Array.isArray(data.audits) ||
      !Array.isArray(data.weeklyStats) ||
      !Array.isArray(data.nodes) ||
      !data.nonces
    ) {
      throw new Error("Réponse du tableau de bord incomplète.");
    }
    if (perimee()) return;
    state.users = data.users;
    state.audits = data.audits;
    state.weeklyStats = data.weeklyStats;
    state.nodes = data.nodes;
    state.nonces = data.nonces;
    updateConnectionBadge(true);
    // Une actualisation automatique garde le message de la dernière action
    // (révocation, site ajouté…) et n'efface que ses propres erreurs.
    if (!auto || state.echecSynchro) document.getElementById("admin-feedback").textContent = "";
    await syncMessages();
    if (perimee()) return;
    if (!auto || state.partenaires === null) document.getElementById("partners-feedback").textContent = "";
    await syncPartenaires();
    if (perimee()) return;
    state.derniereSynchro = Date.now();
    state.echecSynchro = false;
  } catch (error) {
    if (perimee() && !jetonRefuse) return;
    const message = error instanceof Error ? error.message : "Connexion à l’API impossible.";
    state.echecSynchro = true;
    if (auto && !jetonRefuse && state.derniereSynchro !== null) {
      updateConnectionBadge(false, "API indisponible");
      document.getElementById("admin-feedback").textContent =
        `Actualisation automatique impossible : ${message} Les données affichées datent de ` +
        `${formatDateTime(state.derniereSynchro)} ; nouvel essai dans 30 secondes.`;
    } else {
      clearDashboardData();
      state.derniereSynchro = null;
      updateConnectionBadge(false, "API indisponible");
      document.getElementById("admin-feedback").textContent = message;
    }
  } finally {
    if (numero === state.numeroSynchro) state.synchroEnCours = false;
  }
  renderAll();
}

// Actualisation automatique : seulement si elle ne gêne pas l'administrateur.
function actualisationPossible() {
  if (!adminToken || state.synchroEnCours) return false;
  if (document.visibilityState === "hidden") return false;
  // Fenêtre ouverte (formulaire, confirmation, historique) ou action en cours
  if (document.querySelector("dialog[open]")) return false;
  if (state.revokingUser !== null || state.deletingUser !== null || state.partenaireEnCours !== null) return false;
  // Liste déroulante en cours d'utilisation : la reconstruire la fermerait.
  if (document.activeElement?.tagName === "SELECT") return false;
  // Texte sélectionné (identifiant à copier) : le rendu perdrait la sélection.
  if (window.getSelection()?.toString()) return false;
  return true;
}

function actualiserSiNecessaire() {
  const depuisTentative = Date.now() - (state.derniereTentative ?? 0);
  if (depuisTentative >= INTERVALLE_ACTUALISATION_MS && actualisationPossible()) {
    syncFromApi({ auto: true });
  }
}

// « Mis à jour il y a 12 s » à côté du bouton « Actualiser ».
function renderEtatSynchro() {
  const etat = document.getElementById("sync-status");
  if (!adminToken || state.derniereSynchro === null) {
    etat.hidden = true;
    return;
  }
  etat.hidden = false;
  const secondes = Math.max(0, Math.round((Date.now() - state.derniereSynchro) / 1000));
  const age = secondes < 5 ? "à l’instant"
    : secondes < 60 ? `il y a ${secondes} s`
      : `il y a ${Math.floor(secondes / 60)} min`;
  if (state.synchroEnCours) etat.textContent = "Mise à jour…";
  else if (state.echecSynchro) etat.textContent = `Échec de l’actualisation (dernière réussite ${age})`;
  else etat.textContent = `Mis à jour ${age}`;
  etat.classList.toggle("sync-status--error", state.echecSynchro);
}

// Statistiques de la vue d'ensemble, calculées côté page à partir de
// /api/admin/overview (aucune route supplémentaire).
function calculerStatistiques(maintenant = Date.now()) {
  const audits = state.audits;
  const debutHeure = maintenant - HEURE_MS;
  const debut24h = maintenant - JOUR_MS;

  // Le journal est tronqué à LIMITE_JOURNAL tentatives : plein, il ne remonte
  // que jusqu'à sa plus ancienne entrée.
  const journalComplet = audits.length < LIMITE_JOURNAL;
  const plusAncienne = audits.reduce((min, audit) => {
    const ms = horodatage(audit.timestamp);
    return ms !== null && (min === null || ms < min) ? ms : min;
  }, null);
  const couvre24h = journalComplet || (plusAncienne !== null && plusAncienne <= debut24h);

  const derniereReussite = new Map();
  const refusHeure = new Map();
  const motifs24h = new Map();
  const utilisateurs24h = new Set();
  let tentatives24h = 0;
  let reussites24h = 0;

  for (const audit of audits) {
    const ms = horodatage(audit.timestamp);
    if (ms === null) continue;
    const accepte = audit.result === "accepte";

    if (accepte && !(derniereReussite.get(audit.user_id) >= ms)) {
      derniereReussite.set(audit.user_id, ms);
    }

    if (ms >= debut24h) {
      tentatives24h += 1;
      utilisateurs24h.add(audit.user_id);
      if (accepte) {
        reussites24h += 1;
      } else {
        const motif = motifRefus(audit);
        motifs24h.set(motif, (motifs24h.get(motif) || 0) + 1);
      }
    }

    if (!accepte && ms >= debutHeure) {
      refusHeure.set(audit.user_id, (refusHeure.get(audit.user_id) || 0) + 1);
    }
  }

  const trierParNombre = (a, b) => b.nombre - a.nombre;
  const motifPrincipal24h = [...motifs24h]
    .map(([libelle, nombre]) => ({ libelle, nombre }))
    .sort(trierParNombre)[0] || null;

  const onlineNodes = state.nodes.filter((n) => n.online);
  const latences = onlineNodes.map((n) => n.latencyMs).filter((l) => typeof l === "number");

  return {
    journalComplet,
    couvre24h,
    plusAncienne,
    derniereReussite,
    derniereReussiteGlobale: derniereReussite.size > 0 ? Math.max(...derniereReussite.values()) : null,
    // revoque : un compte révoqué qui insiste n'est pas forcément une usurpation.
    suspects: [...refusHeure]
      .filter(([, nombre]) => nombre >= SEUIL_REFUS_REPETES)
      .map(([user_id, nombre]) => ({
        user_id,
        nombre,
        revoque: state.statutParCompte.get(user_id) === "revoque"
      }))
      .sort(trierParNombre),
    tentatives24h,
    reussites24h,
    utilisateurs24h: utilisateurs24h.size,
    motifPrincipal24h,
    totalComptes: state.users.length,
    comptesActifs: state.users.filter((u) => u.statut === "actif").length,
    comptesRevoques: state.users.filter((u) => u.statut === "revoque").length,
    acceptees7j: state.weeklyStats.reduce((sum, day) => sum + day.accepted, 0),
    refusees7j: state.weeklyStats.reduce((sum, day) => sum + day.refused, 0),
    noeudsEnLigne: onlineNodes.length,
    noeudsHorsLigne: state.nodes.filter((n) => !n.online),
    noeudsTotal: state.nodes.length,
    latenceMoyenne: latences.length > 0
      ? Math.round(latences.reduce((sum, l) => sum + l, 0) / latences.length)
      : null
  };
}

// Colonnes d'une période, toutes de même largeur : la dernière contient l'instant présent.
function decouperPeriode(cle, maintenant) {
  if (cle === "24h") {
    // Heures pleines, en heure locale
    const heure = new Date(maintenant);
    heure.setMinutes(0, 0, 0);
    return { largeur: HEURE_MS, nombre: 24, fin: heure.getTime() + HEURE_MS };
  }

  // Jours UTC, comme weeklyStats : la période finit avec le dernier jour du serveur.
  const dernierJour = state.weeklyStats.length > 0
    ? horodatage(`${state.weeklyStats[state.weeklyStats.length - 1].day}T00:00:00Z`)
    : null;
  const fin = (dernierJour ?? Math.floor(maintenant / JOUR_MS) * JOUR_MS) + JOUR_MS;
  if (cle === "3m") return { largeur: 7 * JOUR_MS, nombre: 13, fin };
  return { largeur: JOUR_MS, nombre: cle === "30j" ? 30 : 7, fin };
}

// Statistiques de la période choisie : graphique, bande de chiffres, motifs de
// refus et comptes les plus refusés.
function calculerPeriode(cle, stats, maintenant = Date.now()) {
  const { largeur, nombre, fin } = decouperPeriode(cle, maintenant);
  const colonnes = Array.from({ length: nombre }, (_, index) => {
    const debut = fin - (nombre - index) * largeur;
    return { debut, fin: debut + largeur, accepted: 0, refused: 0, exact: false };
  });
  const debut = colonnes[0].debut;

  // Les jours de weeklyStats sont comptés exactement par le serveur : une
  // colonne faite uniquement de ces jours n'a pas besoin du journal.
  const joursExacts = new Map(
    state.weeklyStats.map((jour) => [horodatage(`${jour.day}T00:00:00Z`), jour])
  );
  if (largeur % JOUR_MS === 0) {
    for (const colonne of colonnes) {
      const jours = [];
      for (let jour = colonne.debut; jour < colonne.fin; jour += JOUR_MS) jours.push(joursExacts.get(jour));
      if (jours.every(Boolean)) {
        colonne.accepted = jours.reduce((sum, jour) => sum + jour.accepted, 0);
        colonne.refused = jours.reduce((sum, jour) => sum + jour.refused, 0);
        colonne.exact = true;
      }
    }
  }

  const authentifies = new Set();
  const motifs = new Map();
  const refusParCompte = new Map();

  for (const audit of state.audits) {
    const ms = horodatage(audit.timestamp);
    if (ms === null || ms < debut || ms >= fin) continue;
    const accepte = audit.result === "accepte";
    const colonne = colonnes[Math.floor((ms - debut) / largeur)];
    if (!colonne.exact) colonne[accepte ? "accepted" : "refused"] += 1;

    if (accepte) {
      authentifies.add(audit.user_id);
      continue;
    }
    const motif = motifRefus(audit);
    motifs.set(motif, (motifs.get(motif) || 0) + 1);
    const compte = refusParCompte.get(audit.user_id) || { user_id: audit.user_id, nombre: 0, dernierRefus: 0 };
    compte.nombre += 1;
    if (ms > compte.dernierRefus) {
      compte.dernierRefus = ms;
      compte.dernierMotif = motif;
    }
    refusParCompte.set(audit.user_id, compte);
  }

  // Une colonne non exacte n'est complète que si le journal remonte jusqu'à son début.
  const journalCouvre = (instant) =>
    stats.journalComplet || (stats.plusAncienne !== null && stats.plusAncienne <= instant);
  for (const colonne of colonnes) {
    colonne.couvert = colonne.exact || journalCouvre(colonne.debut);
  }

  const motifsTries = [...motifs]
    .map(([libelle, nombre]) => ({ libelle, nombre }))
    .sort((a, b) => b.nombre - a.nombre);
  const idsActifs = new Set(state.users.filter((u) => u.statut === "actif").map((u) => u.user_id));

  return {
    cle,
    largeur,
    debut,
    colonnes,
    // Bande de chiffres, motifs et comptes : toujours d'après le journal.
    couvre: journalCouvre(debut),
    acceptees: colonnes.reduce((sum, c) => sum + c.accepted, 0),
    refusees: colonnes.reduce((sum, c) => sum + c.refused, 0),
    authentifies: authentifies.size,
    actifsUtilises: [...authentifies].filter((id) => idsActifs.has(id)).length,
    nouveauxEngagements: state.users.filter((u) => {
      const ms = horodatage(u.created_at);
      return u.commitment && ms !== null && ms >= debut;
    }).length,
    motifs: motifsTries,
    totalRefus: motifsTries.reduce((sum, m) => sum + m.nombre, 0),
    topRefus: [...refusParCompte.values()]
      .sort((a, b) => b.nombre - a.nombre || b.dernierRefus - a.dernierRefus)
      .slice(0, 5)
      .map((compte) => ({ ...compte, revoque: state.statutParCompte.get(compte.user_id) === "revoque" }))
  };
}

// Points d'attention de la carte « État du service », du plus grave au moins grave.
function calculerAlertes(stats) {
  const alertes = [];

  if (stats.noeudsTotal > 0 && stats.noeudsEnLigne < QUORUM_NOEUDS) {
    alertes.push({
      gravite: "danger",
      titre: "Quorum indisponible",
      detail: `${stats.noeudsEnLigne} nœud en ligne sur ${stats.noeudsTotal} : aucune authentification ne peut aboutir (${QUORUM_NOEUDS} votes requis).`,
      onglet: "nodes"
    });
  } else if (stats.noeudsHorsLigne.length > 0) {
    const noms = stats.noeudsHorsLigne.map((n) => n.name).join(", ");
    alertes.push({
      gravite: "warning",
      titre: `${pluriel(stats.noeudsHorsLigne.length, "nœud hors ligne", "nœuds hors ligne")}`,
      detail: `${noms} : le quorum tient encore, mais une panne de plus bloquerait les connexions.`,
      onglet: "nodes"
    });
  }

  const refus24h = stats.tentatives24h - stats.reussites24h;
  if (stats.tentatives24h > 0 && stats.reussites24h === 0) {
    alertes.push({
      gravite: "danger",
      titre: "Aucune authentification réussie sur 24 heures",
      detail: `${pluriel(stats.tentatives24h, "tentative refusée", "tentatives refusées")}` +
        (stats.motifPrincipal24h ? `, surtout : ${stats.motifPrincipal24h.libelle}.` : "."),
      onglet: "audit",
      filtres: { periode: "24h", resultat: "refuse" }
    });
  } else if (
    stats.tentatives24h >= MIN_TENTATIVES_TAUX &&
    refus24h / stats.tentatives24h >= SEUIL_TAUX_REFUS
  ) {
    alertes.push({
      gravite: "warning",
      titre: `${pourcent(refus24h, stats.tentatives24h)} de refus sur 24 heures`,
      detail: `${refus24h} sur ${stats.tentatives24h} tentatives` +
        (stats.motifPrincipal24h ? `, surtout : ${stats.motifPrincipal24h.libelle}.` : "."),
      onglet: "audit",
      filtres: { periode: "24h", resultat: "refuse" }
    });
  }

  if (stats.suspects.length > 0) {
    const comptes = stats.suspects
      .map((s) => `${s.user_id} (${s.nombre}${s.revoque ? ", révoqué" : ""})`)
      .join(", ");
    const revoques = stats.suspects.filter((s) => s.revoque).length;
    // Un compte révoqué qui insiste : prévenir l'utilisateur plutôt que soupçonner une usurpation.
    const explication = revoques === stats.suspects.length
      ? "compte révoqué qui tente encore de se connecter : prévenir l’utilisateur ou vérifier la révocation."
      : revoques > 0
        ? "utilisateur bloqué, tentative d’usurpation ou compte révoqué qui insiste."
        : "utilisateur bloqué ou tentative d’usurpation.";
    alertes.push({
      gravite: "warning",
      titre: `${pluriel(stats.suspects.length, "compte refusé", "comptes refusés")} au moins ${SEUIL_REFUS_REPETES} fois en une heure`,
      detail: `${comptes} : ${explication}`,
      onglet: "audit",
      // Un seul compte : son historique ; sinon les refus de la dernière heure.
      historique: stats.suspects.length === 1 ? stats.suspects[0].user_id : null,
      filtres: { periode: "1h", resultat: "refuse" }
    });
  }

  const nonLus = (state.messages || []).filter((m) => !m.lu).length;
  if (nonLus > 0) {
    alertes.push({
      gravite: "info",
      titre: pluriel(nonLus, "message non lu", "messages non lus"),
      detail: "Formulaire de contact du site.",
      onglet: "messages"
    });
  }

  return alertes;
}

// Libellé d'un onglet, pour le nom accessible des boutons « Voir → ».
function nomOnglet(tabName) {
  const tab = document.querySelector(`.nav-tab[data-tab="${tabName}"]`);
  return tab ? tab.dataset.title || tab.textContent.trim() : tabName;
}

function renderEtatService(stats) {
  const pastille = document.getElementById("health-status");
  const liste = document.getElementById("health-list");

  if (!state.apiConnected) {
    pastille.className = "mini-pill";
    pastille.textContent = "En attente";
    liste.innerHTML = `<li class="empty-note">Connectez-vous avec le jeton d’administration pour afficher l’état du service.</li>`;
    return;
  }

  const alertes = calculerAlertes(stats);
  const danger = alertes.some((a) => a.gravite === "danger");
  const warning = alertes.some((a) => a.gravite === "warning");
  pastille.className = `mini-pill ${danger ? "mini-pill--danger" : warning ? "mini-pill--warning" : "mini-pill--success"}`;
  pastille.textContent = danger ? "Action requise" : warning ? "À surveiller" : "Tout va bien";

  const elements = alertes.length > 0 ? alertes : [{
    gravite: "success",
    titre: "Aucun point d’attention",
    detail: `${stats.noeudsEnLigne}/${stats.noeudsTotal} nœuds en ligne et aucun refus anormal sur 24 heures.`,
    onglet: null
  }];

  liste.innerHTML = elements
    .map((alerte) => `
      <li class="health-item health-item--${alerte.gravite}">
        <span class="health-item__dot" aria-hidden="true"></span>
        <div class="health-item__text">
          <strong><span class="sr-only">${GRAVITES[alerte.gravite]} : </span>${escapeHtml(alerte.titre)}</strong>
          <span>${escapeHtml(alerte.detail)}</span>
        </div>
        ${alerte.historique ? `
          <button type="button" class="text-link-xs" data-user-history="${escapeHtml(alerte.historique)}"
            aria-label="Historique des connexions de ${escapeHtml(alerte.historique)}">Historique &rarr;</button>
        ` : alerte.filtres ? `
          <button type="button" class="text-link-xs" data-journal-filtres="${escapeHtml(JSON.stringify(alerte.filtres))}"
            aria-label="Voir les tentatives concernées dans le journal">Voir &rarr;</button>
        ` : alerte.onglet ? `
          <button type="button" class="text-link-xs" data-tab-link="${alerte.onglet}"
            aria-label="Voir l’onglet ${escapeHtml(nomOnglet(alerte.onglet))}">Voir &rarr;</button>
        ` : ""}
      </li>
    `)
    .join("");
}

// Pastille de quorum ; neutre tant que l'état des nœuds n'est pas chargé.
function renderPastilleQuorum(pastille, stats) {
  if (stats.noeudsTotal === 0) {
    pastille.className = "mini-pill";
    pastille.textContent = "Quorum inconnu";
    return;
  }
  const quorum = stats.noeudsEnLigne >= QUORUM_NOEUDS;
  pastille.className = `mini-pill ${quorum ? "mini-pill--success" : "mini-pill--danger"}`;
  pastille.textContent = quorum ? "Quorum disponible" : "Quorum indisponible";
}

// Classe de couleur d'une valeur d'indicateur selon son niveau (success, warning, danger).
function classeValeur(niveau) {
  return `kpi-card__value${niveau ? ` kpi-card__value--${niveau}` : ""}`;
}

function renderIndicateurs(stats) {
  // Comptes actifs
  document.getElementById("kpi-active-users").textContent = stats.comptesActifs;
  document.getElementById("kpi-active-ratio").textContent =
    `${pourcent(stats.comptesActifs, stats.totalComptes)} du total`;
  document.getElementById("kpi-revoked-hint").textContent =
    `${pluriel(stats.comptesRevoques, "révoqué")} sur ${pluriel(stats.totalComptes, "compte")}`;

  // Réussite sur 7 jours (comptes exacts du serveur)
  const total7j = stats.acceptees7j + stats.refusees7j;
  const taux7j = total7j > 0 ? stats.acceptees7j / total7j : null;
  const niveau7j = niveauTaux(taux7j);
  const valeur7j = document.getElementById("kpi-success-rate");
  valeur7j.textContent = pourcent(stats.acceptees7j, total7j, 1);
  valeur7j.className = classeValeur(niveau7j);
  document.getElementById("kpi-success-track").className =
    `meter-track${niveau7j && niveau7j !== "success" ? ` meter-track--${niveau7j}` : ""}`;
  document.getElementById("kpi-success-bar").style.width = `${taux7j === null ? 0 : taux7j * 100}%`;
  document.getElementById("kpi-auth-summary").textContent = total7j > 0
    ? `${pluriel(stats.acceptees7j, "acceptée")} / ${pluriel(stats.refusees7j, "refusée")}`
    : "Aucune tentative sur 7 jours";

  // Tentatives sur 24 heures (calculées sur le journal)
  const taux24h = stats.tentatives24h > 0 ? stats.reussites24h / stats.tentatives24h : null;
  const niveau24h = niveauTaux(taux24h);
  document.getElementById("kpi-24h-total").textContent =
    `${stats.couvre24h ? "" : "≥ "}${stats.tentatives24h}`;
  const pastille24h = document.getElementById("kpi-24h-rate");
  pastille24h.className = `mini-pill${niveau24h ? ` mini-pill--${niveau24h}` : ""}`;
  pastille24h.textContent = taux24h === null
    ? "Aucune tentative"
    : `${pourcent(stats.reussites24h, stats.tentatives24h)} de réussite`;
  document.getElementById("kpi-24h-hint").textContent =
    `${pluriel(stats.utilisateurs24h, "utilisateur distinct", "utilisateurs distincts")} · ` +
    (stats.derniereReussiteGlobale === null
      ? "aucune réussite récente"
      : `dernière réussite ${depuis(stats.derniereReussiteGlobale)}`);

  // Nœuds en ligne
  const quorum = stats.noeudsEnLigne >= QUORUM_NOEUDS;
  const valeurNoeuds = document.getElementById("kpi-nodes-online");
  valeurNoeuds.textContent = `${stats.noeudsEnLigne}/${stats.noeudsTotal}`;
  valeurNoeuds.className = classeValeur(
    stats.noeudsTotal === 0
      ? null
      : !quorum ? "danger" : stats.noeudsHorsLigne.length > 0 ? "warning" : "success"
  );
  renderPastilleQuorum(document.getElementById("kpi-quorum-pill"), stats);
  document.getElementById("kpi-avg-latency").textContent =
    `Latence moyenne ${stats.latenceMoyenne === null ? "-" : `${stats.latenceMoyenne} ms`}`;
}

const formatJourMois = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
const formatJourComplet = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const formatJourLocal = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" });

function majuscule(texte) {
  return `${texte.charAt(0).toUpperCase()}${texte.slice(1)}`;
}

// « Lun. 7 », ou « Aujourd'hui » pour le jour UTC courant.
function libelleJour(debut, estCourant) {
  if (estCourant) return "Aujourd’hui";
  const date = new Date(debut);
  const jour = new Intl.DateTimeFormat("fr-FR", { weekday: "short", timeZone: "UTC" }).format(date);
  return `${majuscule(jour)} ${date.getUTCDate()}`;
}

// Libellés d'une colonne : court sous l'axe (vide si on n'en affiche qu'une
// sur plusieurs) et complet pour l'info-bulle et le tableau.
function libellesColonne(periode, colonne, index) {
  const nombre = periode.colonnes.length;
  const depuisLaFin = nombre - 1 - index;
  const estCourant = depuisLaFin === 0;

  if (periode.cle === "24h") {
    const heure = new Date(colonne.debut).getHours();
    return {
      court: depuisLaFin % 3 === 0 ? `${heure} h` : "",
      complet: `${majuscule(formatJourLocal.format(colonne.debut))}, de ${heure} h à ${(heure + 1) % 24} h`,
      estCourant
    };
  }
  if (periode.cle === "3m") {
    const dernierJour = colonne.fin - JOUR_MS;
    return {
      court: depuisLaFin % 2 === 0 ? formatJourMois.format(colonne.debut) : "",
      complet: `Du ${formatJourMois.format(colonne.debut)} au ${formatJourMois.format(dernierJour)}` +
        (estCourant ? " (7 derniers jours)" : ""),
      estCourant
    };
  }
  return {
    court: periode.cle === "30j"
      ? (depuisLaFin % 5 === 0 ? (estCourant ? "Aujourd’hui" : formatJourMois.format(colonne.debut)) : "")
      : libelleJour(colonne.debut, estCourant),
    complet: `${majuscule(formatJourComplet.format(colonne.debut))}${estCourant ? " (aujourd’hui)" : ""}`,
    estCourant
  };
}

// Graduations de l'axe vertical : un pas « rond » (1, 2 ou 5 × 10^n), 4 intervalles au plus.
function graduations(maximum) {
  if (maximum <= 0) return { haut: 4, pas: 1 };
  const brut = maximum / 4;
  const puissance = 10 ** Math.floor(Math.log10(brut));
  const pas = Math.max(1, [1, 2, 5, 10].map((f) => f * puissance).find((p) => p >= brut));
  return { haut: Math.ceil(maximum / pas) * pas, pas };
}

// Résumé d'une colonne, pour son nom accessible et le tableau.
function resumeColonne(colonne) {
  const total = colonne.accepted + colonne.refused;
  if (total === 0) return "aucune tentative";
  return `${pluriel(colonne.accepted, "acceptée")}, ${pluriel(colonne.refused, "refusée")}, ` +
    `${pourcent(colonne.accepted, total)} de réussite`;
}

function renderGraphique(periode, stats) {
  const infos = PERIODES[periode.cle];
  const total = periode.acceptees + periode.refusees;

  document.getElementById("activity-title").textContent = infos.titre;
  // Journal trop court pour une colonne : le total est un minimum.
  const incomplet = periode.colonnes.some((c) => !c.couvert);
  document.getElementById("weekly-total").textContent =
    `${incomplet ? "Au moins " : ""}${pluriel(total, "tentative")}`;
  document.getElementById("activity-rate").textContent = total > 0
    ? `, ${pourcent(periode.acceptees, total)} de réussite`
    : "";

  // Axe vertical et quadrillage
  const maximum = Math.max(0, ...periode.colonnes.map((c) => c.accepted + c.refused));
  const { haut, pas } = graduations(maximum);
  const niveaux = [];
  for (let valeur = 0; valeur <= haut; valeur += pas) niveaux.push(valeur);
  const position = (valeur) => `${(valeur / haut) * 100}%`;
  document.getElementById("activity-axis").innerHTML = niveaux
    .map((valeur) => `<span style="bottom: ${position(valeur)}">${valeur.toLocaleString("fr-FR")}</span>`)
    .join("");
  document.getElementById("activity-grid").innerHTML = niveaux
    .map((valeur) => `<i class="${valeur === 0 ? "is-baseline" : ""}" style="bottom: ${position(valeur)}"></i>`)
    .join("");

  // Nombre au-dessus des barres seulement quand elles sont assez larges pour le porter.
  const afficherValeurs = periode.colonnes.length <= 14;
  const nombreColonnes = periode.colonnes.length;
  const libelles = periode.colonnes.map((colonne, index) => libellesColonne(periode, colonne, index));

  const colonnes = document.getElementById("weekly-bar-chart");
  colonnes.style.gridTemplateColumns = `repeat(${nombreColonnes}, minmax(0, 1fr))`;
  colonnes.setAttribute(
    "aria-label",
    `${infos.titre} : ${pluriel(periode.acceptees, "acceptée")}, ${pluriel(periode.refusees, "refusée")}` +
      (total > 0 ? `, ${pourcent(periode.acceptees, total)} de réussite.` : ".") +
      " Flèches gauche et droite pour parcourir les colonnes."
  );
  colonnes.innerHTML = periode.colonnes
    .map((colonne, index) => {
      const totalColonne = colonne.accepted + colonne.refused;
      const libelle = libelles[index];
      const classes = [
        "chart-col",
        libelle.estCourant ? "chart-col--current" : "",
        colonne.couvert ? "" : "chart-col--partial"
      ].filter(Boolean).join(" ");
      const nomAccessible = `${libelle.complet} : ${resumeColonne(colonne)}` +
        (colonne.couvert ? "" : " (journal incomplet pour cette période)");

      return `
        <div class="${classes}" role="listitem" data-col-index="${index}"
          tabindex="${index === nombreColonnes - 1 ? 0 : -1}" aria-label="${escapeHtml(nomAccessible)}">
          ${totalColonne > 0 ? `
            <div class="chart-col__bars" style="height: ${position(totalColonne)}">
              ${afficherValeurs ? `<span class="chart-col__value">${totalColonne}</span>` : ""}
              ${colonne.refused > 0 ? `<i class="bar-segment bar-segment--refused" style="flex-grow: ${colonne.refused}"></i>` : ""}
              ${colonne.accepted > 0 ? `<i class="bar-segment bar-segment--accepted" style="flex-grow: ${colonne.accepted}"></i>` : ""}
            </div>` : ""}
        </div>
      `;
    })
    .join("");

  const axeX = document.getElementById("activity-labels");
  axeX.style.gridTemplateColumns = colonnes.style.gridTemplateColumns;
  axeX.innerHTML = libelles
    .map((libelle) => `<span class="${libelle.estCourant ? "is-current" : ""}">${escapeHtml(libelle.court)}</span>`)
    .join("");

  const vide = document.getElementById("activity-empty");
  vide.hidden = total > 0;
  vide.textContent = state.apiConnected
    ? `Aucune tentative sur ${infos.vide}.`
    : "Connectez-vous pour afficher l’activité.";
  masquerInfoBulle();

  // Détail chiffré, du plus récent au plus ancien
  document.getElementById("activity-table-body").innerHTML = periode.colonnes
    .map((colonne, index) => ({ colonne, libelle: libelles[index] }))
    .reverse()
    .map(({ colonne, libelle }) => {
      const totalColonne = colonne.accepted + colonne.refused;
      const prefixe = colonne.couvert ? "" : "≥ ";
      return `
        <tr class="${totalColonne === 0 ? "is-empty" : ""}">
          <td>${escapeHtml(libelle.complet)}</td>
          <td class="cell-number">${prefixe}${colonne.accepted}</td>
          <td class="cell-number">${prefixe}${colonne.refused}</td>
          <td class="cell-number">${pourcent(colonne.accepted, totalColonne)}</td>
        </tr>
      `;
    })
    .join("");

  // Bande de chiffres sous le graphique
  document.getElementById("stat-authenticated").textContent = periode.authentifies;
  document.getElementById("stat-active-used").textContent =
    pourcent(periode.actifsUtilises, stats.comptesActifs);
  document.getElementById("stat-new-commitments").textContent = periode.nouveauxEngagements;

  const note = document.getElementById("weekly-coverage-note");
  note.hidden = periode.couvre;
  if (!periode.couvre) {
    const debutJournal = `Les ${LIMITE_JOURNAL.toLocaleString("fr-FR")} tentatives les plus récentes ne remontent qu’au ` +
      `${formatDateTime(stats.plusAncienne)} : `;
    note.textContent = periode.colonnes.every((c) => c.couvert)
      ? `${debutJournal}utilisateurs authentifiés, motifs de refus et comptes les plus refusés portent ` +
        "sur cette période. Le graphique reste exact."
      : `${debutJournal}les colonnes hachurées sont incomplètes, comme les utilisateurs authentifiés, ` +
        "les motifs de refus et les comptes les plus refusés." +
        (periode.colonnes.some((c) => c.exact) ? " Les 7 derniers jours restent exacts." : "");
  }
}

// Info-bulle du graphique : au survol ou au focus clavier d'une colonne,
// placée à côté de la colonne pour ne pas cacher la barre.
function afficherInfoBulle(colonneElement) {
  const periode = state.periodeAffichee;
  if (!periode) return;
  const index = Number(colonneElement.dataset.colIndex);
  const colonne = periode.colonnes[index];
  const libelle = libellesColonne(periode, colonne, index);
  const total = colonne.accepted + colonne.refused;
  const prefixe = colonne.couvert ? "" : "≥ ";

  const bulle = document.getElementById("activity-tooltip");
  const lignes = [
    { classe: "accepted", valeur: `${prefixe}${colonne.accepted}`, texte: colonne.accepted > 1 ? "acceptées" : "acceptée" },
    { classe: "refused", valeur: `${prefixe}${colonne.refused}`, texte: colonne.refused > 1 ? "refusées" : "refusée" }
  ];
  bulle.replaceChildren();
  const titre = document.createElement("strong");
  titre.className = "chart-tooltip__title";
  titre.textContent = libelle.complet;
  bulle.append(titre);
  for (const ligne of lignes) {
    const element = document.createElement("span");
    element.className = `chart-tooltip__row chart-tooltip__row--${ligne.classe}`;
    const valeur = document.createElement("b");
    valeur.textContent = ligne.valeur;
    element.append(valeur, ` ${ligne.texte}`);
    bulle.append(element);
  }
  const pied = document.createElement("span");
  pied.className = "chart-tooltip__foot";
  pied.textContent = total > 0 ? `${pourcent(colonne.accepted, total)} de réussite` : "Aucune tentative";
  if (!colonne.couvert) pied.textContent += " · journal incomplet";
  bulle.append(pied);

  document.querySelectorAll(".chart-col.is-active").forEach((el) => el.classList.remove("is-active"));
  colonneElement.classList.add("is-active");
  bulle.hidden = false;

  const conteneur = document.getElementById("activity-chart").getBoundingClientRect();
  const rect = colonneElement.getBoundingClientRect();
  const aDroite = index < periode.colonnes.length / 2;
  const gauche = aDroite
    ? rect.right - conteneur.left + 6
    : rect.left - conteneur.left - bulle.offsetWidth - 6;
  bulle.style.left = `${Math.max(0, gauche)}px`;
  bulle.style.top = `${rect.top - conteneur.top}px`;
}

function masquerInfoBulle() {
  document.getElementById("activity-tooltip").hidden = true;
  document.querySelectorAll(".chart-col.is-active").forEach((el) => el.classList.remove("is-active"));
}

function renderMotifs(periode) {
  const infos = PERIODES[periode.cle];
  document.getElementById("refusal-subtitle").textContent =
    `${pluriel(periode.totalRefus, "refus", "refus")} ${infos.texte}, classés par motif.`;
  const liste = document.getElementById("refusal-breakdown-list");
  if (periode.motifs.length === 0) {
    liste.innerHTML = `<p class="empty-note">Aucun refus sur ${escapeHtml(infos.vide)}.</p>`;
    return;
  }

  const maxMotif = periode.motifs[0].nombre;
  liste.innerHTML = periode.motifs
    .map((motif) => `
      <div class="breakdown-item">
        <div class="breakdown-item__head">
          <button type="button" class="breakdown-link"
            data-journal-filtres="${escapeHtml(JSON.stringify({ periode: periode.cle, resultat: "refuse", motif: motif.libelle }))}"
            aria-label="Voir dans le journal les refus « ${escapeHtml(motif.libelle)} »">${escapeHtml(motif.libelle)}</button>
          <strong>${motif.nombre} <small>· ${pourcent(motif.nombre, periode.totalRefus)}</small></strong>
        </div>
        <div class="breakdown-track">
          <i style="width: ${Math.round((motif.nombre / maxMotif) * 100)}%"></i>
        </div>
      </div>
    `)
    .join("");
}

function renderComptesRefuses(periode) {
  const infos = PERIODES[periode.cle];
  document.getElementById("top-refused-subtitle").textContent =
    `${infos.sur} : utilisateur à aider ou compte visé.`;
  const liste = document.getElementById("top-refused-list");
  if (periode.topRefus.length === 0) {
    liste.innerHTML = `<li class="empty-note">Aucun compte refusé sur ${escapeHtml(infos.vide)}.</li>`;
    return;
  }

  liste.innerHTML = periode.topRefus
    .map((compte, index) => `
      <li class="rank-item">
        <span class="rank-item__rank" aria-hidden="true">${index + 1}</span>
        <div class="rank-item__body">
          <div class="rank-item__head">
            <span class="rank-item__name">
              <span class="user-cell">${lienHistorique(compte.user_id)}</span>
              ${compte.revoque ? `<span class="badge badge--danger">Révoqué</span>` : ""}
            </span>
            <strong>${pluriel(compte.nombre, "refus", "refus")}</strong>
          </div>
          <span class="cell-muted">
            ${escapeHtml(compte.dernierMotif)} ·
            <time datetime="${new Date(compte.dernierRefus).toISOString()}" title="${escapeHtml(formatDateTime(compte.dernierRefus))}">${escapeHtml(depuis(compte.dernierRefus))}</time>
          </span>
        </div>
      </li>
    `)
    .join("");
}

// Votes recueillis par nœud (onglet Nœuds & Maintenance)
function renderRepartitionVotes(stats) {
  renderPastilleQuorum(document.getElementById("nodes-quorum-status"), stats);

  const totalHandled = Math.max(
    1,
    state.nodes.reduce((sum, n) => sum + n.handledCount, 0)
  );
  document.getElementById("nodes-load-list").innerHTML = state.nodes
    .map((node) => {
      const share = Math.round((node.handledCount / totalHandled) * 100);
      return `
        <div class="node-mini-card">
          <div class="node-mini-card__top">
            <strong>${escapeHtml(node.name)}</strong>
            <span class="node-dot ${node.online ? "" : "node-dot--offline"}" title="${node.online ? "En ligne" : "Hors ligne"}"></span>
          </div>
          <span class="node-mini-card__stat">${share} %</span>
          <small>${pluriel(node.handledCount, "vote")} · ${node.latencyMs === null ? "-" : `${node.latencyMs} ms`}</small>
        </div>
      `;
    })
    .join("");

  // Résumé des nonces, avant la zone de retour de la maintenance
  document.getElementById("nonces-note").textContent =
    `Nonces anti-rejeu : ${pluriel(state.nonces.active, "actif")}, ${pluriel(state.nonces.expired, "expiré")}. ` +
    "Les métadonnées expirées sont purgées automatiquement par l’API (toutes les heures par défaut) ; " +
    "le bouton ci-dessus les supprime immédiatement.";
}

// Carte (data-periode-cible) -> clé de state qui garde sa période.
const CIBLES_PERIODE = { graphique: "periode", motifs: "periodeMotifs", comptes: "periodeComptes" };

function renderSelecteurPeriode() {
  document.querySelectorAll("[data-periode-cible]").forEach((groupe) => {
    const choisie = state[CIBLES_PERIODE[groupe.dataset.periodeCible]];
    groupe.querySelectorAll("[data-periode]").forEach((bouton) => {
      bouton.setAttribute("aria-pressed", String(bouton.dataset.periode === choisie));
    });
  });
}

function renderStatsAndCharts() {
  // Avant tout calcul : motifRefus s'appuie sur le statut des comptes.
  indexerComptes();
  const stats = calculerStatistiques();
  // Une même période n'est calculée qu'une fois, même si plusieurs cartes la choisissent.
  const calculs = new Map();
  const periodeDe = (cle) => {
    if (!calculs.has(cle)) calculs.set(cle, calculerPeriode(cle, stats));
    return calculs.get(cle);
  };
  const periode = periodeDe(state.periode);
  state.derniereReussite = stats.derniereReussite;
  state.periodeAffichee = periode;
  renderEtatService(stats);
  renderIndicateurs(stats);
  renderSelecteurPeriode();
  renderGraphique(periode, stats);
  renderMotifs(periodeDe(state.periodeMotifs));
  renderComptesRefuses(periodeDe(state.periodeComptes));
  renderRepartitionVotes(stats);
}

// Site de la tentative : nom du partenaire, « FaceIN », ou « - » (avant
// l'enregistrement du site, ou site inconnu).
function siteAudit(audit) {
  return typeof audit.site === "string" && audit.site ? audit.site : "-";
}

function renderAuditRows(audits) {
  if (audits.length === 0) {
    return `<tr class="empty-row"><td colspan="6">Aucune entrée d’audit ne correspond au filtre actuel.</td></tr>`;
  }

  const maintenant = Date.now();
  return audits
    .map((item) => {
      const accepted = item.result === "accepte";
      const ms = horodatage(item.timestamp);
      // Motif : catégorie lisible, puis le texte brut de l'API en plus discret.
      const motif = accepted
        ? `<span class="cell-muted">-</span>`
        : `<span class="cell-reason">${escapeHtml(motifRefus(item))}</span>
           <span class="cell-muted">${escapeHtml(item.detail)}</span>`;
      return `
        <tr>
          <td>
            ${ms === null
              ? escapeHtml(formatDateTime(item.timestamp))
              : `<time datetime="${new Date(ms).toISOString()}" title="${escapeHtml(formatDateTime(item.timestamp))}">${escapeHtml(depuis(ms, maintenant))}</time>`}
          </td>
          <td class="user-cell">${lienHistorique(item.user_id)}</td>
          <td>${escapeHtml(siteAudit(item))}</td>
          <td>
            <span class="badge ${accepted ? "badge--success" : "badge--danger"}">
              ${accepted ? "Acceptée" : "Refusée"}
            </span>
          </td>
          <td class="cell-motif">${motif}</td>
          <td><code>${escapeHtml(item.node)}</code></td>
        </tr>
      `;
    })
    .join("");
}

// Nom d'utilisateur cliquable : ouvre son historique des connexions. Les
// tentatives d'un compte supprimé partagent un même libellé : pas de lien.
function lienHistorique(userId) {
  if (userId === COMPTE_SUPPRIME) return escapeHtml(userId);
  return `<button type="button" class="user-link" data-user-history="${escapeHtml(userId)}"
    aria-label="Historique des connexions de ${escapeHtml(userId)}">${escapeHtml(userId)}</button>`;
}

const formatJourHistorique = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric"
});
const formatHeure = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function ouvrirHistorique(userId) {
  state.historique = { userId, filtre: "all" };
  renderHistorique();
  const dialog = document.getElementById("history-dialog");
  if (dialog.open) return;
  if (typeof dialog.showModal === "function") {
    dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
}

// Fenêtre « Historique des connexions » : toutes les tentatives du compte
// présentes dans le journal, groupées par jour (heure locale).
function renderHistorique() {
  if (!state.historique) return;
  const { userId, filtre } = state.historique;
  const tentatives = state.audits.filter((audit) => audit.user_id === userId);
  const acceptees = tentatives.filter((audit) => audit.result === "accepte");
  const refusees = tentatives.filter((audit) => audit.result !== "accepte");
  const compte = state.users.find((user) => user.user_id === userId);

  document.getElementById("history-title").textContent = userId;
  const statut = document.getElementById("history-status");
  statut.className = `badge${compte?.statut === "actif" ? " badge--success" : compte?.statut === "revoque" ? " badge--danger" : ""}`;
  statut.textContent = !compte
    ? COMPTE_INCONNU
    : compte.statut === "actif" ? "Actif" : compte.statut === "revoque" ? "Révoqué" : "Sans engagement";
  document.getElementById("history-account").textContent = compte
    ? `Engagement créé le ${formatDateTime(compte.created_at)}.`
    : "Aucun engagement enregistré sous ce nom : tentatives d’un nom jamais inscrit, ou d’un compte effacé.";

  // Chiffres clés
  const taux = tentatives.length > 0 ? acceptees.length / tentatives.length : null;
  const derniere = (liste) => (liste.length > 0 ? horodatage(liste[0].timestamp) : null);
  const derniereReussite = derniere(acceptees);
  const dernierRefus = derniere(refusees);
  const quand = (ms) => ms === null
    ? "-"
    : `<time datetime="${new Date(ms).toISOString()}" title="${escapeHtml(formatDateTime(ms))}">${escapeHtml(depuis(ms))}</time>`;
  document.getElementById("history-facts").innerHTML = `
    <div class="stat-strip__item">
      <dt>Tentatives</dt>
      <dd>${tentatives.length.toLocaleString("fr-FR")}</dd>
    </div>
    <div class="stat-strip__item">
      <dt>Réussite</dt>
      <dd class="${niveauTaux(taux) ? `stat-strip__value--${niveauTaux(taux)}` : ""}">${pourcent(acceptees.length, tentatives.length)}</dd>
    </div>
    <div class="stat-strip__item">
      <dt>Dernière réussite</dt>
      <dd>${quand(derniereReussite)}</dd>
    </div>
    <div class="stat-strip__item">
      <dt>Dernier refus</dt>
      <dd>${quand(dernierRefus)}</dd>
    </div>
  `;

  // Motifs de refus du compte
  const motifs = new Map();
  for (const audit of refusees) {
    const motif = motifRefus(audit);
    motifs.set(motif, (motifs.get(motif) || 0) + 1);
  }
  const blocMotifs = document.getElementById("history-motifs");
  blocMotifs.hidden = motifs.size === 0;
  blocMotifs.innerHTML = `<span class="history-motifs__label">Motifs de refus</span>` +
    [...motifs]
      .sort((a, b) => b[1] - a[1])
      .map(([libelle, nombre]) => `<span class="badge">${escapeHtml(libelle)} <strong>${nombre}</strong></span>`)
      .join("");

  // Filtre Toutes / Acceptées / Refusées, avec le nombre de chaque
  const nombres = { all: tentatives.length, accepte: acceptees.length, refuse: refusees.length };
  document.querySelectorAll("#history-filter [data-history-filter]").forEach((bouton) => {
    const cle = bouton.dataset.historyFilter;
    bouton.setAttribute("aria-pressed", String(cle === filtre));
    bouton.querySelector("span").textContent = nombres[cle].toLocaleString("fr-FR");
  });

  const affichees = filtre === "all" ? tentatives : filtre === "accepte" ? acceptees : refusees;
  const corps = document.getElementById("history-body");
  if (affichees.length === 0) {
    corps.innerHTML = `<tr class="empty-row"><td colspan="5">${
      tentatives.length === 0
        ? "Aucune tentative de connexion de ce compte dans le journal."
        : filtre === "accepte" ? "Aucune connexion acceptée." : "Aucune connexion refusée."
    }</td></tr>`;
  } else {
    // Une ligne d'en-tête par jour, avec le bilan du jour
    const jours = [];
    for (const audit of affichees) {
      const ms = horodatage(audit.timestamp);
      const cle = ms === null ? "?" : new Date(ms).toDateString();
      if (jours.length === 0 || jours[jours.length - 1].cle !== cle) {
        jours.push({ cle, ms, tentatives: [] });
      }
      jours[jours.length - 1].tentatives.push({ audit, ms });
    }
    corps.innerHTML = jours
      .map((jour) => {
        const refusJour = jour.tentatives.filter(({ audit }) => audit.result !== "accepte").length;
        const titre = jour.ms === null ? "Date inconnue" : majuscule(formatJourHistorique.format(jour.ms));
        return `
          <tr class="history-day">
            <th colspan="5" scope="colgroup">
              ${escapeHtml(titre)}
              <span>${pluriel(jour.tentatives.length, "tentative")}${refusJour > 0 ? ` · ${pluriel(refusJour, "refus", "refus")}` : ""}</span>
            </th>
          </tr>
          ${jour.tentatives.map(({ audit, ms }) => {
            const accepte = audit.result === "accepte";
            return `
              <tr>
                <td>${ms === null
                  ? escapeHtml(formatDateTime(audit.timestamp))
                  : `<time datetime="${new Date(ms).toISOString()}" title="${escapeHtml(depuis(ms))}">${escapeHtml(formatHeure.format(ms))}</time>`}</td>
                <td>${escapeHtml(siteAudit(audit))}</td>
                <td>
                  <span class="badge ${accepte ? "badge--success" : "badge--danger"}">${accepte ? "Acceptée" : "Refusée"}</span>
                </td>
                <td class="cell-motif">${accepte
                  ? `<span class="cell-muted">-</span>`
                  : `<span class="cell-reason">${escapeHtml(motifRefus(audit))}</span>
                     <span class="cell-muted">${escapeHtml(audit.detail)}</span>`}</td>
                <td><code>${escapeHtml(audit.node)}</code></td>
              </tr>
            `;
          }).join("")}
        `;
      })
      .join("");
  }

  // Limites de l'historique
  const plusAncienne = state.audits.length > 0 ? horodatage(state.audits[state.audits.length - 1].timestamp) : null;
  const note = state.audits.length >= LIMITE_JOURNAL && plusAncienne !== null
    ? `Historique tiré des ${LIMITE_JOURNAL.toLocaleString("fr-FR")} tentatives les plus récentes du site, ` +
      `qui remontent au ${formatDateTime(plusAncienne)} : les tentatives plus anciennes n’apparaissent pas. `
    : "L’API conserve les tentatives 90 jours par défaut. ";
  document.getElementById("history-note").textContent = note +
    "Un échec détecté dans le navigateur (aucun visage détecté, défis de vie non réussis) n’est jamais envoyé à l’API et n’apparaît pas ici.";
}

function renderAll() {
  renderSession();
  renderEtatSynchro();
  renderStatsAndCharts();

  const query = state.searchQuery.trim().toLowerCase();

  const filteredUsers = state.users.filter((user) => {
    const matchesQuery =
      !query ||
      user.user_id.toLowerCase().includes(query) ||
      user.commitment.toLowerCase().includes(query);
    const matchesStatus =
      state.statusFilter === "all" || user.statut === state.statusFilter;
    return matchesQuery && matchesStatus;
  });

  const filteredAudits = state.audits.filter((audit) => {
    return (
      !query ||
      audit.user_id.toLowerCase().includes(query) ||
      audit.node.toLowerCase().includes(query) ||
      siteAudit(audit).toLowerCase().includes(query) ||
      audit.detail.toLowerCase().includes(query) ||
      (audit.result !== "accepte" && motifRefus(audit).toLowerCase().includes(query))
    );
  });

  document.getElementById("overview-audit-body").innerHTML = renderAuditRows(
    filteredAudits.slice(0, 5)
  );

  document.getElementById("users-count-label").textContent =
    `${filteredUsers.length} ${filteredUsers.length > 1 ? "résultats" : "résultat"}`;

  const usersBody = document.getElementById("users-table-body");
  if (filteredUsers.length === 0) {
    usersBody.innerHTML = `<tr class="empty-row"><td colspan="6">Aucun utilisateur trouvé.</td></tr>`;
  } else {
    usersBody.innerHTML = filteredUsers
      .map((user) => {
        const isActive = user.statut === "actif";
        const isRevoked = user.statut === "revoque";
        const isRevoking = state.revokingUser === user.user_id;
        const isDeleting = state.deletingUser === user.user_id;
        const actionEnCours = state.revokingUser !== null || state.deletingUser !== null;
        const statusLabel = isActive ? "Actif" : isRevoked ? "Révoqué" : "Sans engagement";
        const actionLabel = isRevoking
          ? "Révocation…"
          : isActive ? "Révoquer" : isRevoked ? "Révoqué" : "Indisponible";
        const derniereReussite = state.derniereReussite.get(user.user_id);
        return `
          <tr>
            <td class="user-cell">${lienHistorique(user.user_id)}</td>
            <td>
              <span class="hash-cell">
                <code title="${escapeHtml(user.commitment || "")}">${escapeHtml(formatHash(user.commitment) || "-")}</code>
                ${user.commitment ? `<button type="button" class="copy-mini" data-copy-hash="${escapeHtml(user.commitment)}">Copier</button>` : ""}
              </span>
            </td>
            <td>${escapeHtml(formatDateTime(user.created_at))}</td>
            <td>
              ${derniereReussite === undefined
                ? `<span class="cell-muted" title="Aucune connexion réussie parmi les ${LIMITE_JOURNAL.toLocaleString("fr-FR")} tentatives les plus récentes">-</span>`
                : `<time datetime="${new Date(derniereReussite).toISOString()}" title="${escapeHtml(formatDateTime(derniereReussite))}">${escapeHtml(depuis(derniereReussite))}</time>`}
            </td>
            <td>
              <span class="badge ${isActive ? "badge--success" : isRevoked ? "badge--danger" : ""}">
                ${statusLabel}
              </span>
            </td>
            <td class="col-actions">
              <button type="button" class="button-secondary-outline" data-user-history="${escapeHtml(user.user_id)}"
                aria-label="Historique des connexions de ${escapeHtml(user.user_id)}">
                Historique
              </button>
              <button
                type="button"
                class="button-danger-outline"
                data-revoke-user="${escapeHtml(user.user_id)}"
                ${isActive && !actionEnCours ? "" : "disabled"}
              >
                ${actionLabel}
              </button>
              <button
                type="button"
                class="button-danger-outline"
                data-delete-user="${escapeHtml(user.user_id)}"
                aria-label="Supprimer le compte de ${escapeHtml(user.user_id)}"
                ${actionEnCours ? "disabled" : ""}
              >
                ${isDeleting ? "Suppression…" : "Supprimer"}
              </button>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  renderJournal(filteredAudits, query);
  renderMessages();
  renderPartenaires();
  renderHistorique();

  document.getElementById("nodes-table-body").innerHTML = state.nodes
    .map(
      (node) => `
        <tr>
          <td class="user-cell">${escapeHtml(node.name)}</td>
          <td><code>${escapeHtml(node.address)}</code></td>
          <td>${node.latencyMs === null ? "-" : `${node.latencyMs} ms`}</td>
          <td>${node.handledCount} votes</td>
          <td>
            <span class="badge ${node.online ? "badge--success" : "badge--danger"}">
              ${node.online ? "En ligne" : "Hors ligne"}
            </span>
          </td>
        </tr>
      `
    )
    .join("");
}

function renderMessages() {
  const body = document.getElementById("messages-table-body");
  const badge = document.getElementById("messages-unread-badge");
  const messages = state.messages || [];
  const unread = messages.filter((m) => !m.lu).length;
  badge.hidden = unread === 0;
  badge.textContent = String(unread);
  document.getElementById("messages-count-label").textContent =
    `${messages.length} message${messages.length > 1 ? "s" : ""}` + (unread ? ` · ${unread} non lu${unread > 1 ? "s" : ""}` : "");

  if (state.messages === null) {
    body.innerHTML = `<tr class="empty-row"><td colspan="4">Messages non chargés.</td></tr>`;
    return;
  }
  if (messages.length === 0) {
    body.innerHTML = `<tr class="empty-row"><td colspan="4">Aucun message.</td></tr>`;
    return;
  }
  // Contenu saisi par des visiteurs : tout est échappé avant insertion.
  body.innerHTML = messages
    .map((m) => `
      <tr class="${m.lu ? "" : "message-unread"}">
        <td>${escapeHtml(formatDateTime(m.recu_le))}</td>
        <td class="user-cell">
          ${escapeHtml(m.nom)}<br />
          <a class="message-mail" href="mailto:${escapeHtml(m.email)}">${escapeHtml(m.email)}</a>
        </td>
        <td class="message-text">${escapeHtml(m.message)}</td>
        <td class="col-actions message-actions">
          <button type="button" class="copy-mini" data-message-read="${m.id}" data-read-value="${m.lu ? "false" : "true"}">
            ${m.lu ? "Marquer non lu" : "Marquer lu"}
          </button>
          <button type="button" class="button-danger-outline" data-message-delete="${m.id}">Supprimer</button>
        </td>
      </tr>
    `)
    .join("");
}

// ---------------------------------------------------------------------------
// Sites partenaires (routes /api/admin/partners)
// ---------------------------------------------------------------------------

// Même règle que l'API (PARTENAIRE_ID_REGEX dans api/models.py).
const PARTENAIRE_ID_REGEX = /^[a-z0-9][a-z0-9-]{1,62}$/;

// Liste chargée à part : une erreur ici ne vide pas le tableau de bord.
async function syncPartenaires() {
  try {
    const res = await adminFetch("/admin/partners");
    if (!res.ok) throw new Error(await responseError(res));
    const data = await res.json();
    if (!Array.isArray(data.partenaires)) throw new Error("Réponse des sites partenaires incomplète.");
    state.partenaires = data.partenaires;
  } catch (error) {
    state.partenaires = null;
    document.getElementById("partners-feedback").textContent =
      error instanceof Error ? `Sites partenaires indisponibles : ${error.message}` : "Sites partenaires indisponibles.";
  }
}

// Origine en http hors de la machine locale : le jeton circulerait en clair.
function origineNonChiffree(origine) {
  try {
    const url = new URL(origine);
    return url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

// Vérifie les origines saisies comme l'API (normaliser_origine dans
// api/services/partenaires.py) et les écrit comme le navigateur les compare
// (url.origin) : « https://site.example:443 » devient « https://site.example ».
function lireOrigines(texte) {
  const origines = [];
  const erreurs = [];
  for (const brute of texte.split(/[\s,]+/).filter(Boolean)) {
    let url;
    try {
      url = new URL(brute);
    } catch {
      erreurs.push(`« ${brute} » n’est pas une adresse valide (exemple : https://boutique.example).`);
      continue;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      erreurs.push(`« ${brute} » doit commencer par https:// ou http://.`);
    } else if (url.username || url.password) {
      erreurs.push(`« ${brute} » ne doit pas contenir d’identifiants.`);
    } else if (url.pathname !== "/" || url.search || url.hash) {
      erreurs.push(`« ${brute} » contient un chemin : n’indiquez que ${url.origin}.`);
    } else if (!origines.includes(url.origin)) {
      origines.push(url.origin);
    }
  }
  return { origines, erreurs };
}

// Identifiant proposé à partir du nom : « Boutique Été » donne « boutique-ete ».
function identifiantDepuisNom(nom) {
  return nom
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");
}

function renderPartenaires() {
  const body = document.getElementById("partners-table-body");
  const partenaires = state.partenaires || [];
  const actifs = partenaires.filter((p) => p.actif).length;
  document.getElementById("partners-count-label").textContent =
    pluriel(partenaires.length, "site") + (partenaires.length > 0 ? ` · ${pluriel(actifs, "actif")}` : "");
  document.getElementById("partner-add-btn").disabled = !state.apiConnected || state.partenaires === null;

  if (state.partenaires === null) {
    body.innerHTML = `<tr class="empty-row"><td colspan="5">Sites partenaires non chargés.</td></tr>`;
    return;
  }

  const query = state.searchQuery.trim().toLowerCase();
  const affiches = partenaires.filter((p) =>
    !query ||
    p.nom.toLowerCase().includes(query) ||
    p.identifiant.includes(query) ||
    p.origines.some((o) => o.toLowerCase().includes(query))
  );
  if (affiches.length === 0) {
    body.innerHTML = `<tr class="empty-row"><td colspan="5">${
      partenaires.length === 0
        ? "Aucun site partenaire déclaré : un site doit être ajouté ici avant de pouvoir ouvrir la pop-up FaceIN."
        : "Aucun site partenaire ne correspond à la recherche."
    }</td></tr>`;
    return;
  }

  const occupe = state.partenaireEnCours !== null;
  // Noms et origines saisis par un administrateur : tout est échappé.
  body.innerHTML = affiches
    .map((p) => {
      const id = escapeHtml(p.identifiant);
      const origines = p.origines.length === 0
        ? `<span class="badge badge--warning" title="La pop-up ne peut transmettre le jeton à aucun site.">Aucune origine</span>`
        : p.origines
          .map((origine) => `
            <span class="origin-item">
              <code>${escapeHtml(origine)}</code>
              ${origineNonChiffree(origine) ? `<span class="badge badge--warning" title="Le jeton circulerait sans chiffrement.">http</span>` : ""}
            </span>
          `)
          .join("");
      return `
        <tr class="${p.actif ? "" : "row-muted"}">
          <td>
            <span class="user-cell">${escapeHtml(p.nom)}</span>
            <code class="cell-muted partner-id">${id}</code>
          </td>
          <td><div class="origin-list">${origines}</div></td>
          <td>${escapeHtml(p.date_creation ? formatDateTime(p.date_creation) : "-")}</td>
          <td>
            <span class="badge ${p.actif ? "badge--success" : ""}">${p.actif ? "Actif" : "Désactivé"}</span>
          </td>
          <td class="col-actions partner-actions">
            <button type="button" class="button-secondary-outline" data-partner-edit="${id}" ${occupe ? "disabled" : ""}
              aria-label="Modifier ${escapeHtml(p.nom)}">Modifier</button>
            <button type="button" class="button-secondary-outline" data-partner-toggle="${id}" ${occupe ? "disabled" : ""}
              aria-label="${p.actif ? "Désactiver" : "Réactiver"} ${escapeHtml(p.nom)}">
              ${state.partenaireEnCours === p.identifiant ? "En cours…" : p.actif ? "Désactiver" : "Réactiver"}
            </button>
            <button type="button" class="button-danger-outline" data-partner-delete="${id}" ${occupe ? "disabled" : ""}
              aria-label="Supprimer ${escapeHtml(p.nom)}">Supprimer</button>
          </td>
        </tr>
      `;
    })
    .join("");
}

// Formulaire d'ajout (identifiant null) ou de modification.
function ouvrirFormulairePartenaire(identifiant = null) {
  const partenaire = identifiant ? state.partenaires?.find((p) => p.identifiant === identifiant) : null;
  if (identifiant && !partenaire) return;
  state.formulairePartenaire = { identifiant, identifiantSaisi: Boolean(partenaire) };

  document.getElementById("partner-dialog-title").textContent =
    partenaire ? `Modifier ${partenaire.nom}` : "Ajouter un site partenaire";
  document.getElementById("partner-name").value = partenaire?.nom || "";
  const champId = document.getElementById("partner-id");
  champId.value = partenaire?.identifiant || "";
  champId.readOnly = Boolean(partenaire);
  document.getElementById("partner-origins").value = (partenaire?.origines || []).join("\n");
  document.getElementById("partner-active").checked = partenaire ? partenaire.actif : true;
  document.getElementById("partner-form-error").hidden = true;
  document.getElementById("partner-submit").disabled = false;
  majApercuPartenaire();

  const dialog = document.getElementById("partner-dialog");
  if (typeof dialog.showModal === "function") {
    dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
  document.getElementById("partner-name").focus();
}

function fermerFormulairePartenaire() {
  const dialog = document.getElementById("partner-dialog");
  if (typeof dialog.close === "function") dialog.close();
  dialog.removeAttribute("open");
  state.formulairePartenaire = null;
}

// Aperçu du nom dans la pop-up et avertissement pour les origines en http.
function majApercuPartenaire() {
  const nom = document.getElementById("partner-name").value.trim();
  document.getElementById("partner-name-preview").textContent = nom || "Nom du site";
  const { origines } = lireOrigines(document.getElementById("partner-origins").value);
  const nonChiffrees = origines.filter(origineNonChiffree);
  const avertissement = document.getElementById("partner-form-warning");
  avertissement.hidden = nonChiffrees.length === 0;
  avertissement.textContent = nonChiffrees.length === 0
    ? ""
    : `${nonChiffrees.join(", ")} : le jeton de connexion circulerait sans chiffrement. ` +
      "Réservez http aux essais en local et utilisez https en production.";
}

async function enregistrerPartenaire(event) {
  event.preventDefault();
  const formulaire = state.formulairePartenaire;
  if (!formulaire) return;
  const erreur = document.getElementById("partner-form-error");
  const afficherErreur = (message, champ) => {
    erreur.textContent = message;
    erreur.hidden = false;
    if (champ) document.getElementById(champ).focus();
  };

  const nom = document.getElementById("partner-name").value.trim();
  const identifiant = document.getElementById("partner-id").value.trim();
  const { origines, erreurs } = lireOrigines(document.getElementById("partner-origins").value);

  if (!nom) return afficherErreur("Indiquez le nom affiché du site.", "partner-name");
  if (!PARTENAIRE_ID_REGEX.test(identifiant)) {
    return afficherErreur(
      "L’identifiant doit contenir de 2 à 63 caractères : minuscules, chiffres ou tirets, sans tiret au début.",
      "partner-id"
    );
  }
  // L'API remplace un site existant de même identifiant : on l'interdit à l'ajout.
  if (!formulaire.identifiant && (state.partenaires || []).some((p) => p.identifiant === identifiant)) {
    return afficherErreur(
      `L’identifiant « ${identifiant} » est déjà utilisé. Modifiez ce site depuis la liste, ou choisissez un autre identifiant.`,
      "partner-id"
    );
  }
  if (erreurs.length > 0) return afficherErreur(erreurs.join(" "), "partner-origins");
  if (origines.length === 0) {
    return afficherErreur(
      "Indiquez au moins une origine : sans elle, la pop-up ne peut transmettre le jeton à aucun site.",
      "partner-origins"
    );
  }

  const bouton = document.getElementById("partner-submit");
  bouton.disabled = true;
  erreur.hidden = true;
  try {
    const res = await adminFetch("/admin/partners", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifiant, nom, origines, actif: document.getElementById("partner-active").checked })
    });
    if (!res.ok) throw new Error(await responseError(res));
    fermerFormulairePartenaire();
    document.getElementById("partners-feedback").textContent =
      `${nom} ${formulaire.identifiant ? "mis à jour" : "ajouté"}.`;
    await syncPartenaires();
    renderAll();
  } catch (error) {
    bouton.disabled = false;
    afficherErreur(error instanceof Error ? error.message : "Enregistrement impossible.");
  }
}

// Résout true seulement si l'administrateur confirme (Échap ou « Annuler » : false).
function confirmerActionPartenaire({ titre, texte, bouton }) {
  const dialog = document.getElementById("partner-confirm-dialog");
  if (typeof dialog.showModal !== "function") {
    return Promise.resolve(window.confirm(`${titre}\n\n${texte}`));
  }
  document.getElementById("partner-confirm-title").textContent = titre;
  document.getElementById("partner-confirm-text").textContent = texte;
  document.getElementById("partner-confirm-btn").textContent = bouton;
  dialog.returnValue = "";
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirmer"), { once: true });
    dialog.showModal();
  });
}

// Désactiver (réversible), réactiver ou supprimer définitivement un site.
async function actionPartenaire(identifiant, action) {
  const partenaire = state.partenaires?.find((p) => p.identifiant === identifiant);
  if (!partenaire || state.partenaireEnCours !== null) return;

  if (action === "desactiver" && !(await confirmerActionPartenaire({
    titre: `Désactiver ${partenaire.nom} ?`,
    texte: "Le site ne pourra plus ouvrir la pop-up FaceIN ni faire vérifier de jeton, y compris ceux déjà émis. " +
      "Son identifiant et ses origines sont conservés : vous pourrez le réactiver.",
    bouton: "Désactiver"
  }))) return;
  if (action === "supprimer" && !(await confirmerActionPartenaire({
    titre: `Supprimer ${partenaire.nom} ?`,
    texte: "Le site est effacé du registre : il ne peut plus utiliser FaceIN et devra être déclaré à nouveau. " +
      "Pour une coupure temporaire, préférez « Désactiver ».",
    bouton: "Supprimer"
  }))) return;

  const feedback = document.getElementById("partners-feedback");
  state.partenaireEnCours = identifiant;
  renderPartenaires();
  try {
    const chemin = `/admin/partners/${encodeURIComponent(identifiant)}`;
    const res = action === "reactiver"
      ? await adminFetch("/admin/partners", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...partenaire, actif: true, date_creation: undefined })
      })
      : await adminFetch(action === "supprimer" ? `${chemin}?hard=true` : chemin, { method: "DELETE" });
    if (!res.ok) throw new Error(await responseError(res));
    feedback.textContent = `${partenaire.nom} ${
      action === "reactiver" ? "réactivé" : action === "supprimer" ? "supprimé" : "désactivé"
    }.`;
    await syncPartenaires();
  } catch (error) {
    feedback.textContent = error instanceof Error ? error.message : "Action impossible.";
  } finally {
    state.partenaireEnCours = null;
    renderAll();
  }
}

// ---------------------------------------------------------------------------
// Filtres du journal d'audit et ouverture du journal déjà filtré
// ---------------------------------------------------------------------------

// Début d'une période du filtre « Période » : mêmes bornes que le graphique
// et les cartes de refus, pour que les nombres concordent.
function debutFiltrePeriode(periode, maintenant = Date.now()) {
  if (periode === "1h") return maintenant - HEURE_MS;
  if (!PERIODES[periode]) return null;
  const { largeur, nombre, fin } = decouperPeriode(periode, maintenant);
  return fin - nombre * largeur;
}

function filtresJournalActifs() {
  return Object.keys(FILTRES_JOURNAL_DEFAUT)
    .some((cle) => state.filtresJournal[cle] !== FILTRES_JOURNAL_DEFAUT[cle]);
}

function filtrerJournal(audits) {
  const filtres = state.filtresJournal;
  const debut = debutFiltrePeriode(filtres.periode);
  return audits.filter((audit) => {
    if (filtres.resultat !== "all" && audit.result !== filtres.resultat) return false;
    if (filtres.motif !== "all" && (audit.result === "accepte" || motifRefus(audit) !== filtres.motif)) return false;
    if (filtres.noeud !== "all" && audit.node !== filtres.noeud) return false;
    if (filtres.site !== "all" && siteAudit(audit) !== filtres.site) return false;
    if (debut !== null) {
      const ms = horodatage(audit.timestamp);
      if (ms === null || ms < debut) return false;
    }
    return true;
  });
}

// Options des listes « Motif » et « Nœud » d'après le journal chargé. Une
// valeur choisie absente du journal reste proposée pour rester visible.
function renderFiltresJournal() {
  const filtres = state.filtresJournal;
  const options = (valeurs, choisie, libelleTous) => {
    const liste = [...valeurs];
    if (choisie !== "all" && !liste.includes(choisie)) liste.push(choisie);
    return `<option value="all">${escapeHtml(libelleTous)}</option>` +
      liste.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");
  };

  const motifs = new Map();
  const noeuds = new Set();
  const sites = new Set();
  for (const audit of state.audits) {
    noeuds.add(audit.node);
    sites.add(siteAudit(audit));
    if (audit.result !== "accepte") {
      const motif = motifRefus(audit);
      motifs.set(motif, (motifs.get(motif) || 0) + 1);
    }
  }
  const motifsTries = [...motifs].sort((a, b) => b[1] - a[1]).map(([motif]) => motif);

  const selectMotif = document.getElementById("journal-motif");
  selectMotif.innerHTML = options(motifsTries, filtres.motif, "Tous les motifs");
  const selectNoeud = document.getElementById("journal-node");
  selectNoeud.innerHTML = options([...noeuds].sort(), filtres.noeud, "Tous les nœuds");
  const selectSite = document.getElementById("journal-site");
  selectSite.innerHTML = options([...sites].sort((a, b) => a.localeCompare(b, "fr")), filtres.site, "Tous les sites");

  document.getElementById("journal-period").value = filtres.periode;
  document.getElementById("journal-result").value = filtres.resultat;
  selectMotif.value = filtres.motif;
  selectNoeud.value = filtres.noeud;
  selectSite.value = filtres.site;
  document.getElementById("journal-reset").hidden = !filtresJournalActifs();
}

// Tableau du journal : les PAS_JOURNAL premières lignes, puis « Afficher plus ».
function renderJournal(auditsRecherches, query) {
  renderFiltresJournal();
  const journal = filtrerJournal(auditsRecherches);
  const affichees = journal.slice(0, state.limiteJournal);
  document.getElementById("audit-table-body").innerHTML = renderAuditRows(affichees);

  const filtre = filtresJournalActifs() || query;
  const total = state.audits.length;
  document.getElementById("journal-count").textContent =
    `${filtre ? `${pluriel(journal.length, "tentative")} sur ${total.toLocaleString("fr-FR")}` : pluriel(total, "tentative")}` +
    (query ? ` · recherche « ${state.searchQuery.trim()} »` : "") +
    (affichees.length < journal.length ? ` · ${affichees.length.toLocaleString("fr-FR")} premières affichées` : "");

  const plus = document.getElementById("journal-more-btn");
  const reste = journal.length - affichees.length;
  plus.hidden = reste <= 0;
  plus.textContent = `Afficher ${Math.min(reste, PAS_JOURNAL).toLocaleString("fr-FR")} de plus`;
}

// Ouvre l'onglet Journal avec ces filtres ({} : tout le journal).
function ouvrirJournal(filtres = {}) {
  state.filtresJournal = { ...FILTRES_JOURNAL_DEFAUT, ...filtres };
  state.limiteJournal = PAS_JOURNAL;
  activateTab("audit");
  renderAll();
  document.getElementById("tab-audit").scrollIntoView?.({ block: "start" });
}

// ---------------------------------------------------------------------------
// Session administrateur
// ---------------------------------------------------------------------------

// Formulaire du jeton, ou « Session ouverte » tant qu'un jeton est en mémoire.
function renderSession() {
  const ouverte = adminToken !== "";
  document.getElementById("admin-auth-form").hidden = ouverte;
  document.getElementById("session-open").hidden = !ouverte;
  document.getElementById("session-open-text").textContent = state.apiConnected
    ? "Jeton gardé en mémoire de cet onglet uniquement."
    : "Jeton en mémoire, mais l’API ne répond pas : réessayez avec « Actualiser ».";
}

// Efface le jeton et toutes les données affichées. Le jeton est fixe côté
// API : il n'y a pas de session serveur à fermer.
function seDeconnecter() {
  adminToken = "";
  state.derniereSynchro = null;
  state.derniereTentative = null;
  state.echecSynchro = false;
  for (const id of ["history-dialog", "partner-dialog", "partner-confirm-dialog", "revoke-dialog", "delete-dialog"]) {
    const fenetre = document.getElementById(id);
    if (fenetre.open && typeof fenetre.close === "function") fenetre.close();
    fenetre.removeAttribute("open");
  }
  state.historique = null;
  state.formulairePartenaire = null;
  state.searchQuery = "";
  document.getElementById("search-input").value = "";
  state.filtresJournal = { ...FILTRES_JOURNAL_DEFAUT };
  state.limiteJournal = PAS_JOURNAL;
  clearDashboardData();
  for (const id of ["messages-feedback", "partners-feedback", "maintenance-feedback"]) {
    document.getElementById(id).textContent = "";
  }
  document.getElementById("maintenance-feedback").hidden = true;
  updateConnectionBadge(false, "Connexion administrateur requise");
  activateTab("overview");
  renderAll();
  document.getElementById("admin-feedback").textContent = "Session fermée : le jeton a été effacé de cette page.";
  document.getElementById("admin-token").focus();
}

function activateTab(tabName) {
  document.querySelectorAll(".nav-tab").forEach((tab) => {
    const active = tab.dataset.tab === tabName;
    tab.classList.toggle("is-active", active);
    if (active) {
      // data-title : libellé sans le compteur affiché dans l'onglet
      document.getElementById("page-title").textContent = tab.dataset.title || tab.textContent.trim();
    }
  });

  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("is-active", panel.id === `tab-${tabName}`);
  });
}

// Résout true seulement si l'administrateur clique sur « Révoquer »
// (« Annuler » et la touche Échap renvoient false).
function confirmRevocation(userId) {
  const dialog = document.getElementById("revoke-dialog");
  if (typeof dialog.showModal !== "function") {
    return Promise.resolve(window.confirm(`Révoquer l’engagement de ${userId} ?`));
  }
  document.getElementById("revoke-dialog-user").textContent = userId;
  dialog.returnValue = "";
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirmer"), {
      once: true
    });
    dialog.showModal();
  });
}

async function revokeUser(userId) {
  const user = state.users.find((u) => u.user_id === userId);
  if (!user || user.statut !== "actif" || state.revokingUser !== null || state.deletingUser !== null) return;
  if (!(await confirmRevocation(userId))) return;

  const feedback = document.getElementById("admin-feedback");
  state.revokingUser = userId;
  renderAll();
  feedback.textContent = `Révocation de ${userId} en cours…`;

  let message;
  try {
    const res = await adminFetch(
      `/admin/engagements/${encodeURIComponent(userId)}/revoke`,
      { method: "POST" },
      REVOKE_TIMEOUT_MS
    );
    if (!res.ok) throw new Error(await responseError(res));
    message = `L’engagement de ${userId} a été révoqué.`;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      message =
        `Pas de réponse de l’API après ${REVOKE_TIMEOUT_MS / 1000} s : la révocation de ${userId} ` +
        "peut encore aboutir ou être annulée. Actualisez dans quelques instants pour vérifier son statut.";
    } else {
      message = error instanceof Error ? error.message : "La révocation a échoué.";
    }
  } finally {
    state.revokingUser = null;
  }

  // L'actualisation efface le message : il est affiché après elle.
  await syncFromApi();
  feedback.textContent = message;
}

// Résout true seulement si l'administrateur clique sur « Supprimer »
// (« Annuler » et la touche Échap renvoient false).
function confirmDeletion(userId) {
  const dialog = document.getElementById("delete-dialog");
  if (typeof dialog.showModal !== "function") {
    return Promise.resolve(window.confirm(`Supprimer définitivement le compte ${userId} ?`));
  }
  document.getElementById("delete-dialog-user").textContent = userId;
  dialog.returnValue = "";
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirmer"), {
      once: true
    });
    dialog.showModal();
  });
}

async function deleteUser(userId) {
  const user = state.users.find((u) => u.user_id === userId);
  if (!user || state.revokingUser !== null || state.deletingUser !== null) return;
  if (!(await confirmDeletion(userId))) return;

  const feedback = document.getElementById("admin-feedback");
  state.deletingUser = userId;
  renderAll();
  feedback.textContent = `Suppression du compte ${userId} en cours…`;

  let message;
  try {
    const res = await adminFetch(
      `/admin/users/${encodeURIComponent(userId)}`,
      { method: "DELETE" },
      REVOKE_TIMEOUT_MS
    );
    if (!res.ok) throw new Error(await responseError(res));
    message = `Le compte ${userId} a été supprimé. Son pseudo et son adresse e-mail sont de nouveau libres.`;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      message =
        `Pas de réponse de l’API après ${REVOKE_TIMEOUT_MS / 1000} s : la suppression de ${userId} ` +
        "peut encore aboutir. Actualisez dans quelques instants pour vérifier.";
    } else {
      message = error instanceof Error ? error.message : "La suppression a échoué.";
    }
  } finally {
    state.deletingUser = null;
  }

  // L'actualisation efface le message : il est affiché après elle.
  await syncFromApi();
  feedback.textContent = message;
}

document.querySelectorAll(".nav-tab").forEach((btn) => {
  btn.addEventListener("click", () => activateTab(btn.dataset.tab));
});

// Délégation : les boutons « Voir → » de l'état du service sont recréés à chaque rendu.
document.addEventListener("click", (event) => {
  const link = event.target.closest("[data-tab-link]");
  if (!link) return;
  event.preventDefault();
  activateTab(link.dataset.tabLink);
});

document.getElementById("search-input").addEventListener("input", (event) => {
  state.searchQuery = event.target.value;
  state.limiteJournal = PAS_JOURNAL;
  renderAll();
});

document.getElementById("status-filter").addEventListener("change", (event) => {
  state.statusFilter = event.target.value;
  renderAll();
});

document.getElementById("refresh-btn").addEventListener("click", () => syncFromApi());

// Actualisation automatique : vérifiée chaque seconde (et l'indicateur « il y
// a … » avance), relancée dès que l'onglet du navigateur redevient visible.
setInterval(() => {
  renderEtatSynchro();
  actualiserSiNecessaire();
}, 1000);
document.addEventListener("visibilitychange", actualiserSiNecessaire);

// Journal déjà filtré : alertes, motifs de refus, « Voir tout le journal »
document.addEventListener("click", (event) => {
  const lien = event.target.closest("[data-journal-filtres]");
  if (!lien) return;
  event.preventDefault();
  let filtres = {};
  try {
    filtres = JSON.parse(lien.dataset.journalFiltres);
  } catch {
    filtres = {};
  }
  ouvrirJournal(filtres);
});

document.querySelectorAll("[data-journal-filter]").forEach((liste) => {
  liste.addEventListener("change", () => {
    const filtres = state.filtresJournal;
    filtres[liste.dataset.journalFilter] = liste.value;
    // Un motif ne concerne que des refus.
    if (liste.dataset.journalFilter === "motif" && liste.value !== "all" && filtres.resultat === "accepte") {
      filtres.resultat = "refuse";
    }
    if (liste.dataset.journalFilter === "resultat" && liste.value === "accepte") filtres.motif = "all";
    state.limiteJournal = PAS_JOURNAL;
    renderAll();
  });
});

document.getElementById("journal-reset").addEventListener("click", () => {
  state.filtresJournal = { ...FILTRES_JOURNAL_DEFAUT };
  state.limiteJournal = PAS_JOURNAL;
  renderAll();
  document.getElementById("journal-period").focus();
});

document.getElementById("journal-more-btn").addEventListener("click", () => {
  state.limiteJournal += PAS_JOURNAL;
  renderAll();
});

document.getElementById("logout-btn").addEventListener("click", seDeconnecter);

// Historique d'un utilisateur : depuis tout nom cliquable ou bouton « Historique »
document.addEventListener("click", (event) => {
  const lien = event.target.closest("[data-user-history]");
  if (lien) ouvrirHistorique(lien.dataset.userHistory);
});

document.getElementById("history-filter").addEventListener("click", (event) => {
  const bouton = event.target.closest("[data-history-filter]");
  if (!bouton || !state.historique) return;
  state.historique.filtre = bouton.dataset.historyFilter;
  renderHistorique();
});

const fenetreHistorique = document.getElementById("history-dialog");
fenetreHistorique.addEventListener("close", () => {
  state.historique = null;
});
// Un clic sur le fond assombri ferme la fenêtre.
fenetreHistorique.addEventListener("click", (event) => {
  if (event.target === fenetreHistorique) fenetreHistorique.close();
});

// Sites partenaires
document.getElementById("partner-add-btn").addEventListener("click", () => ouvrirFormulairePartenaire());

document.getElementById("partners-table-body").addEventListener("click", (event) => {
  const edit = event.target.closest("[data-partner-edit]");
  const bascule = event.target.closest("[data-partner-toggle]");
  const suppression = event.target.closest("[data-partner-delete]");
  if (edit) {
    ouvrirFormulairePartenaire(edit.dataset.partnerEdit);
  } else if (bascule) {
    const partenaire = state.partenaires?.find((p) => p.identifiant === bascule.dataset.partnerToggle);
    if (partenaire) actionPartenaire(partenaire.identifiant, partenaire.actif ? "desactiver" : "reactiver");
  } else if (suppression) {
    actionPartenaire(suppression.dataset.partnerDelete, "supprimer");
  }
});

document.getElementById("partner-form").addEventListener("submit", enregistrerPartenaire);

// À l'ajout, l'identifiant suit le nom tant que l'administrateur ne l'a pas saisi lui-même.
document.getElementById("partner-name").addEventListener("input", (event) => {
  const formulaire = state.formulairePartenaire;
  if (formulaire && !formulaire.identifiant && !formulaire.identifiantSaisi) {
    document.getElementById("partner-id").value = identifiantDepuisNom(event.target.value);
  }
  majApercuPartenaire();
});
document.getElementById("partner-id").addEventListener("input", (event) => {
  if (state.formulairePartenaire) state.formulairePartenaire.identifiantSaisi = event.target.value !== "";
});
document.getElementById("partner-origins").addEventListener("input", majApercuPartenaire);

const fenetrePartenaire = document.getElementById("partner-dialog");
fenetrePartenaire.querySelectorAll("[data-partner-cancel]").forEach((bouton) => {
  bouton.addEventListener("click", fermerFormulairePartenaire);
});
fenetrePartenaire.addEventListener("close", () => {
  state.formulairePartenaire = null;
});
fenetrePartenaire.addEventListener("click", (event) => {
  if (event.target === fenetrePartenaire) fermerFormulairePartenaire();
});

// Période d'une carte : recalcul local, sans nouvel appel à l'API.
document.querySelectorAll("[data-periode-cible]").forEach((groupe) => {
  groupe.addEventListener("click", (event) => {
    const bouton = event.target.closest("[data-periode]");
    const cle = CIBLES_PERIODE[groupe.dataset.periodeCible];
    if (!bouton || bouton.dataset.periode === state[cle]) return;
    state[cle] = bouton.dataset.periode;
    renderStatsAndCharts();
  });
});

const colonnesGraphique = document.getElementById("weekly-bar-chart");
const colonneVisee = (event) => event.target.closest(".chart-col");
colonnesGraphique.addEventListener("pointerover", (event) => {
  if (colonneVisee(event)) afficherInfoBulle(colonneVisee(event));
});
colonnesGraphique.addEventListener("pointerleave", masquerInfoBulle);
colonnesGraphique.addEventListener("focusin", (event) => {
  if (colonneVisee(event)) afficherInfoBulle(colonneVisee(event));
});
colonnesGraphique.addEventListener("focusout", masquerInfoBulle);
// Un seul arrêt de tabulation : les flèches passent d'une colonne à l'autre.
colonnesGraphique.addEventListener("keydown", (event) => {
  const colonne = colonneVisee(event);
  if (!colonne) return;
  if (event.key === "Escape") {
    masquerInfoBulle();
    return;
  }
  const toutes = [...colonnesGraphique.querySelectorAll(".chart-col")];
  const index = toutes.indexOf(colonne);
  const cible = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: toutes.length - 1 }[event.key];
  if (cible === undefined || !toutes[cible]) return;
  event.preventDefault();
  colonne.tabIndex = -1;
  toutes[cible].tabIndex = 0;
  toutes[cible].focus();
});

document.getElementById("admin-auth-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  adminToken = document.getElementById("admin-token").value.trim();
  await syncFromApi();
  if (state.apiConnected) document.getElementById("admin-token").value = "";
});

document.getElementById("users-table-body").addEventListener("click", async (event) => {
  const copyBtn = event.target.closest("[data-copy-hash]");
  if (copyBtn) {
    const hash = copyBtn.dataset.copyHash;
    await navigator.clipboard?.writeText(hash);
    const original = copyBtn.textContent;
    copyBtn.textContent = "Copié";
    setTimeout(() => {
      copyBtn.textContent = original;
    }, 1200);
    return;
  }

  const revokeBtn = event.target.closest("[data-revoke-user]");
  if (revokeBtn) {
    await revokeUser(revokeBtn.dataset.revokeUser);
    return;
  }

  const deleteBtn = event.target.closest("[data-delete-user]");
  if (deleteBtn) {
    await deleteUser(deleteBtn.dataset.deleteUser);
  }
});

document.getElementById("purge-nonces-btn").addEventListener("click", async () => {
  const feedback = document.getElementById("maintenance-feedback");
  feedback.hidden = false;

  try {
    const res = await adminFetch("/admin/nonces/purge", {
      method: "POST"
    });
    if (!res.ok) throw new Error(await responseError(res));
    const data = await res.json();
    updateConnectionBadge(true);
    feedback.textContent =
      `${data.purged} métadonnée(s) expirée(s) supprimée(s). Les nonces bruts restent gérés par les nœuds.`;
    await syncFromApi();
  } catch (error) {
    feedback.textContent =
      error instanceof Error ? error.message : "Le nettoyage a échoué.";
  }
});

renderAll();
updateConnectionBadge(false, "Connexion administrateur requise");

document.getElementById("messages-table-body").addEventListener("click", async (event) => {
  const feedback = document.getElementById("messages-feedback");
  const readBtn = event.target.closest("[data-message-read]");
  const deleteBtn = event.target.closest("[data-message-delete]");
  if (!readBtn && !deleteBtn) return;

  try {
    if (readBtn) {
      const id = Number(readBtn.dataset.messageRead);
      const res = await adminFetch(`/admin/contact/${id}/lu?lu=${readBtn.dataset.readValue}`, { method: "POST" });
      if (!res.ok) throw new Error(await responseError(res));
    } else {
      const id = Number(deleteBtn.dataset.messageDelete);
      if (!window.confirm("Supprimer définitivement ce message ?")) return;
      const res = await adminFetch(`/admin/contact/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(await responseError(res));
    }
    await syncMessages();
    renderAll();
  } catch (error) {
    feedback.textContent = error instanceof Error ? error.message : "Action impossible.";
  }
});
