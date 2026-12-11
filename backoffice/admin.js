const API_BASE_URL = `${window.location.origin}/api`;
// La révocation contacte les nœuds un par un (jusqu'à 3 s chacun côté API) :
// 6 s ne suffisent pas toujours.
const REVOKE_TIMEOUT_MS = 20000;
let adminToken = "";

const state = {
  users: [],
  audits: [],
  weeklyStats: [],
  nodes: [],
  nonces: { active: 0, expired: 0 },
  // Messages du formulaire de contact (null : liste non chargée)
  messages: null,
  searchQuery: "",
  statusFilter: "all",
  apiConnected: false,
  // Utilisateur en cours de révocation : tous les boutons « Révoquer » sont désactivés
  revokingUser: null
};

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

async function syncFromApi() {
  if (!adminToken) {
    clearDashboardData();
    updateConnectionBadge(false, "Connexion administrateur requise");
    renderAll();
    return;
  }

  try {
    const res = await adminFetch("/admin/overview");
    if (!res.ok) {
      const message = await responseError(res);
      if (res.status === 401) {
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
    state.users = data.users;
    state.audits = data.audits;
    state.weeklyStats = data.weeklyStats;
    state.nodes = data.nodes;
    state.nonces = data.nonces;
    updateConnectionBadge(true);
    document.getElementById("admin-feedback").textContent = "";
    await syncMessages();
  } catch (error) {
    clearDashboardData();
    updateConnectionBadge(false, "API indisponible");
    document.getElementById("admin-feedback").textContent =
      error instanceof Error ? error.message : "Connexion à l’API impossible.";
  }
  renderAll();
}

function renderStatsAndCharts() {
  const totalUsers = state.users.length;
  const activeCount = state.users.filter((u) => u.statut === "actif").length;
  const revokedCount = state.users.filter((u) => u.statut === "revoque").length;
  const activeRatio = totalUsers > 0 ? Math.round((activeCount / totalUsers) * 100) : 0;

  document.getElementById("kpi-active-users").textContent = activeCount;
  document.getElementById("kpi-active-ratio").textContent = `${activeRatio} %`;
  document.getElementById("kpi-revoked-hint").textContent =
    `${revokedCount} ${revokedCount > 1 ? "engagements révoqués" : "engagement révoqué"}`;

  const totalAccepted = state.weeklyStats.reduce((sum, day) => sum + day.accepted, 0);
  const totalRefused = state.weeklyStats.reduce((sum, day) => sum + day.refused, 0);
  const totalAudits = totalAccepted + totalRefused;
  const successRate = totalAudits > 0
    ? ((totalAccepted / totalAudits) * 100).toFixed(1)
    : null;

  document.getElementById("kpi-success-rate").textContent =
    successRate === null ? "-" : `${successRate} %`;
  document.getElementById("kpi-success-bar").style.width = `${successRate || 0}%`;
  document.getElementById("kpi-auth-summary").textContent =
    totalAudits > 0
      ? `${totalAccepted} acceptée(s) sur ${totalAudits} tentative(s)`
      : "Aucune tentative sur les 7 derniers jours";

  // Latence moyenne et nœuds
  const onlineNodes = state.nodes.filter((n) => n.online);
  const avgLatency = onlineNodes.length > 0
    ? `${Math.round(onlineNodes.reduce((sum, n) => sum + n.latencyMs, 0) / onlineNodes.length)} ms`
    : "-";

  document.getElementById("kpi-avg-latency").textContent = avgLatency;
  document.getElementById("kpi-nodes-badge").textContent =
    `${onlineNodes.length} / ${state.nodes.length} nœuds`;
  const quorumStatus = document.getElementById("nodes-quorum-status");
  const quorumAvailable = onlineNodes.length >= 2;
  quorumStatus.className = `mini-pill ${
    quorumAvailable ? "mini-pill--success" : "mini-pill--warning"
  }`;
  quorumStatus.textContent = quorumAvailable ? "Quorum disponible" : "Quorum indisponible";

  // Nonces anti-rejeu
  const expiredEl = document.getElementById("kpi-nonces-expired");
  expiredEl.textContent = state.nonces.expired;
  expiredEl.className = `kpi-card__value ${
    state.nonces.expired > 0 ? "kpi-card__value--warning" : "kpi-card__value--success"
  }`;
  document.getElementById("kpi-nonces-detail").textContent =
    `${state.nonces.expired} expiré(s) · ${state.nonces.active} actif(s) en session`;

  // Histogramme 7 jours
  const weeklyTotal = state.weeklyStats.reduce((sum, d) => sum + d.accepted + d.refused, 0);
  const maxDayTotal = Math.max(
    1,
    ...state.weeklyStats.map((d) => d.accepted + d.refused)
  );
  document.getElementById("weekly-total").textContent = `${weeklyTotal} tentatives`;

  document.getElementById("weekly-bar-chart").innerHTML = state.weeklyStats
    .map((item) => {
      const total = item.accepted + item.refused;
      const acceptedPct = Math.round((item.accepted / maxDayTotal) * 82);
      const refusedPct = item.refused > 0 ? Math.max(6, Math.round((item.refused / maxDayTotal) * 82)) : 0;

      return `
        <div class="chart-col" title="${escapeHtml(item.day)} : ${item.accepted} acceptée(s), ${item.refused} refusée(s)">
          <span class="chart-col__value">${total}</span>
          <div class="chart-col__bars">
            ${refusedPct > 0 ? `<div class="bar-segment bar-segment--refused" style="height: ${refusedPct}%"></div>` : ""}
            <div class="bar-segment bar-segment--accepted" style="height: ${acceptedPct}%"></div>
          </div>
          <span class="chart-col__day">${escapeHtml(item.day)}</span>
        </div>
      `;
    })
    .join("");

  // Répartition des motifs de refus
  const refusedAudits = state.audits.filter((a) => a.result === "refuse");
  document.getElementById("refusal-total-badge").textContent =
    `${refusedAudits.length} ${refusedAudits.length > 1 ? "rejets" : "rejet"}`;

  const categories = [
    {
      label: "Engagement révoqué",
      count: refusedAudits.filter((a) => a.reason === "revoked").length
    },
    {
      label: "Nonce expiré (anti-rejeu)",
      count: refusedAudits.filter((a) => a.reason === "nonce_expired").length
    },
    {
      label: "Nonce invalide",
      count: refusedAudits.filter((a) => a.reason === "nonce_invalid").length
    },
    {
      label: "Preuve Poseidon invalide",
      count: refusedAudits.filter((a) => a.reason === "invalid_proof").length
    },
    {
      label: "Autres motifs",
      count: refusedAudits.filter((a) => a.reason === "other").length
    }
  ];

  const maxCategory = Math.max(1, ...categories.map((c) => c.count));
  document.getElementById("refusal-breakdown-list").innerHTML = categories
    .map((cat) => {
      const widthPct = Math.round((cat.count / maxCategory) * 100);
      return `
        <div class="breakdown-item">
          <div class="breakdown-item__head">
            <span>${escapeHtml(cat.label)}</span>
            <strong>${cat.count}</strong>
          </div>
          <div class="breakdown-track">
            <i style="width: ${widthPct}%"></i>
          </div>
        </div>
      `;
    })
    .join("");

  // Charge par nœud gRPC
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
          <small>${node.handledCount} votes · ${node.latencyMs === null ? "-" : `${node.latencyMs} ms`}</small>
        </div>
      `;
    })
    .join("");
}

function renderAuditRows(audits) {
  if (audits.length === 0) {
    return `<tr class="empty-row"><td colspan="5">Aucune entrée d’audit ne correspond au filtre actuel.</td></tr>`;
  }

  return audits
    .map((item) => {
      const accepted = item.result === "accepte";
      return `
        <tr>
          <td>${escapeHtml(formatDateTime(item.timestamp))}</td>
          <td class="user-cell">${escapeHtml(item.user_id)}</td>
          <td><code>${escapeHtml(item.node)}</code></td>
          <td>
            <span class="badge ${accepted ? "badge--success" : "badge--danger"}">
              ${accepted ? "Acceptée" : "Refusée"}
            </span>
          </td>
          <td>${escapeHtml(item.detail)}</td>
        </tr>
      `;
    })
    .join("");
}

function renderAll() {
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
      audit.detail.toLowerCase().includes(query)
    );
  });

  document.getElementById("overview-audit-body").innerHTML = renderAuditRows(
    filteredAudits.slice(0, 5)
  );

  document.getElementById("users-count-label").textContent =
    `${filteredUsers.length} ${filteredUsers.length > 1 ? "résultats" : "résultat"}`;

  const usersBody = document.getElementById("users-table-body");
  if (filteredUsers.length === 0) {
    usersBody.innerHTML = `<tr class="empty-row"><td colspan="5">Aucun utilisateur trouvé.</td></tr>`;
  } else {
    usersBody.innerHTML = filteredUsers
      .map((user) => {
        const isActive = user.statut === "actif";
        const isRevoked = user.statut === "revoque";
        const isRevoking = state.revokingUser === user.user_id;
        const statusLabel = isActive ? "Actif" : isRevoked ? "Révoqué" : "Sans engagement";
        const actionLabel = isRevoking
          ? "Révocation…"
          : isActive ? "Révoquer" : isRevoked ? "Révoqué" : "Indisponible";
        return `
          <tr>
            <td class="user-cell">${escapeHtml(user.user_id)}</td>
            <td>
              <span class="hash-cell">
                <code title="${escapeHtml(user.commitment || "")}">${escapeHtml(formatHash(user.commitment) || "-")}</code>
                ${user.commitment ? `<button type="button" class="copy-mini" data-copy-hash="${escapeHtml(user.commitment)}">Copier</button>` : ""}
              </span>
            </td>
            <td>${escapeHtml(formatDateTime(user.created_at))}</td>
            <td>
              <span class="badge ${isActive ? "badge--success" : isRevoked ? "badge--danger" : ""}">
                ${statusLabel}
              </span>
            </td>
            <td class="col-actions">
              <button
                type="button"
                class="button-danger-outline"
                data-revoke-user="${escapeHtml(user.user_id)}"
                ${isActive && state.revokingUser === null ? "" : "disabled"}
              >
                ${actionLabel}
              </button>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  document.getElementById("audit-table-body").innerHTML = renderAuditRows(filteredAudits);
  renderMessages();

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
  if (!user || user.statut !== "actif" || state.revokingUser !== null) return;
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

document.querySelectorAll(".nav-tab").forEach((btn) => {
  btn.addEventListener("click", () => activateTab(btn.dataset.tab));
});

document.querySelectorAll("[data-tab-link]").forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    activateTab(link.dataset.tabLink);
  });
});

document.getElementById("search-input").addEventListener("input", (event) => {
  state.searchQuery = event.target.value;
  renderAll();
});

document.getElementById("status-filter").addEventListener("change", (event) => {
  state.statusFilter = event.target.value;
  renderAll();
});

document.getElementById("refresh-btn").addEventListener("click", syncFromApi);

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
    renderMessages();
  } catch (error) {
    feedback.textContent = error instanceof Error ? error.message : "Action impossible.";
  }
});
