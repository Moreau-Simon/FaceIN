const API_BASE_URL = "http://localhost:8000";

const FALLBACK_DATA = {
  users: [
    {
      user_id: "alice.martin",
      commitment: "0x8f4e91c2b04d66e1a9f3c7d28410be557a1b",
      created_at: "2026-11-15 10:12",
      statut: "actif"
    },
    {
      user_id: "romain.parent",
      commitment: "0x3c19d4a07e5129f8b302a6c4d819ef409e22",
      created_at: "2026-11-16 14:40",
      statut: "actif"
    },
    {
      user_id: "simon.moreau",
      commitment: "0x5a71e09c3b82d41f6e90a1c7b538d204f618",
      created_at: "2026-11-16 17:05",
      statut: "actif"
    },
    {
      user_id: "talia.bonanno",
      commitment: "0x1d94c7a8e203f5b6184c90d2a7e3f184c209",
      created_at: "2026-11-17 09:30",
      statut: "actif"
    },
    {
      user_id: "nathan.dev",
      commitment: "0x7b02f8e1c49a30d7e512b8f0a634c91211c4",
      created_at: "2026-11-14 09:05",
      statut: "revoque"
    }
  ],
  audits: [
    {
      timestamp: "2026-11-17 16:35",
      user_id: "talia.bonanno",
      node: "node-a",
      result: "accepte",
      reason: "valid",
      detail: "Preuve ZKP Poseidon valide (quorum 3/3)"
    },
    {
      timestamp: "2026-11-17 15:42",
      user_id: "alice.martin",
      node: "node-b",
      result: "accepte",
      reason: "valid",
      detail: "Preuve ZKP Poseidon valide (quorum 3/3)"
    },
    {
      timestamp: "2026-11-17 15:18",
      user_id: "nathan.dev",
      node: "node-b",
      result: "refuse",
      reason: "revoked",
      detail: "Engagement cryptographique révoqué"
    },
    {
      timestamp: "2026-11-17 14:55",
      user_id: "romain.parent",
      node: "node-a",
      result: "accepte",
      reason: "valid",
      detail: "Preuve ZKP Poseidon valide (quorum 3/3)"
    },
    {
      timestamp: "2026-11-17 14:21",
      user_id: "inconnu.04",
      node: "node-c",
      result: "refuse",
      reason: "nonce_expired",
      detail: "Nonce anti-rejeu expiré (> 60s)"
    },
    {
      timestamp: "2026-11-17 14:10",
      user_id: "simon.moreau",
      node: "node-c",
      result: "accepte",
      reason: "valid",
      detail: "Preuve ZKP Poseidon valide (quorum 3/3)"
    }
  ],
  weeklyStats: [
    { day: "Mer", accepted: 18, refused: 1 },
    { day: "Jeu", accepted: 24, refused: 2 },
    { day: "Ven", accepted: 21, refused: 1 },
    { day: "Sam", accepted: 15, refused: 0 },
    { day: "Dim", accepted: 19, refused: 1 },
    { day: "Lun", accepted: 29, refused: 2 },
    { day: "Auj.", accepted: 34, refused: 2 }
  ],
  nodes: [
    { name: "node-a", address: "node-a:50051", latencyMs: 11, handledCount: 62, online: true },
    { name: "node-b", address: "node-b:50052", latencyMs: 14, handledCount: 54, online: true },
    { name: "node-c", address: "node-c:50053", latencyMs: 13, handledCount: 53, online: true }
  ],
  nonces: {
    active: 14,
    expired: 6
  }
};

const state = {
  users: structuredClone(FALLBACK_DATA.users),
  audits: structuredClone(FALLBACK_DATA.audits),
  weeklyStats: structuredClone(FALLBACK_DATA.weeklyStats),
  nodes: structuredClone(FALLBACK_DATA.nodes),
  nonces: structuredClone(FALLBACK_DATA.nonces),
  searchQuery: "",
  statusFilter: "all",
  apiConnected: false
};

function formatHash(hash) {
  if (!hash || hash.length <= 18) return hash;
  return `${hash.slice(0, 10)}...${hash.slice(-6)}`;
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

function updateConnectionBadge(connected) {
  state.apiConnected = connected;
  const pill = document.getElementById("api-status-pill");
  const text = document.getElementById("api-status-text");

  if (connected) {
    pill.className = "status-pill status-pill--success";
    text.textContent = "API connectée";
  } else {
    pill.className = "status-pill status-pill--warning";
    text.textContent = "Mode démo local";
  }
}

async function syncFromApi() {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/admin/overview`);
    if (!res.ok) throw new Error("API indisponible");
    const data = await res.json();

    if (Array.isArray(data.users)) state.users = data.users;
    if (Array.isArray(data.audits)) state.audits = data.audits;
    if (Array.isArray(data.weeklyStats)) state.weeklyStats = data.weeklyStats;
    if (Array.isArray(data.nodes)) state.nodes = data.nodes;
    if (data.nonces) state.nonces = data.nonces;
    updateConnectionBadge(true);
  } catch (_) {
    updateConnectionBadge(false);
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

  // Taux de succès ZKP calculé sur le journal d'audit
  const totalAudits = state.audits.length;
  const acceptedAudits = state.audits.filter((a) => a.result === "accepte").length;
  const successRate = totalAudits > 0 ? ((acceptedAudits / totalAudits) * 100).toFixed(1) : "100.0";

  document.getElementById("kpi-success-rate").textContent = `${successRate} %`;
  document.getElementById("kpi-success-bar").style.width = `${successRate}%`;
  document.getElementById("kpi-auth-summary").textContent =
    `${acceptedAudits} acceptée(s) sur ${totalAudits} tentative(s)`;

  // Latence moyenne et nœuds
  const onlineNodes = state.nodes.filter((n) => n.online);
  const avgLatency =
    onlineNodes.length > 0
      ? Math.round(onlineNodes.reduce((sum, n) => sum + n.latencyMs, 0) / onlineNodes.length)
      : 0;

  document.getElementById("kpi-avg-latency").textContent = `${avgLatency} ms`;
  document.getElementById("kpi-nodes-badge").textContent =
    `${onlineNodes.length} / ${state.nodes.length} nœuds`;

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
  document.getElementById("weekly-total").textContent = `${weeklyTotal} preuves`;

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
      label: "Preuve Poseidon invalide",
      count: refusedAudits.filter((a) => a.reason === "invalid_proof").length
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
            <span class="node-dot" title="En ligne"></span>
          </div>
          <span class="node-mini-card__stat">${share} %</span>
          <small>${node.handledCount} preuves · ${node.latencyMs} ms</small>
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
          <td>${escapeHtml(item.timestamp)}</td>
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
        return `
          <tr>
            <td class="user-cell">${escapeHtml(user.user_id)}</td>
            <td>
              <span class="hash-cell">
                <code title="${escapeHtml(user.commitment)}">${escapeHtml(formatHash(user.commitment))}</code>
                <button
                  type="button"
                  class="copy-mini"
                  data-copy-hash="${escapeHtml(user.commitment)}"
                >
                  Copier
                </button>
              </span>
            </td>
            <td>${escapeHtml(user.created_at)}</td>
            <td>
              <span class="badge ${isActive ? "badge--success" : "badge--danger"}">
                ${isActive ? "Actif" : "Révoqué"}
              </span>
            </td>
            <td class="col-actions">
              <button
                type="button"
                class="button-danger-outline"
                data-revoke-user="${escapeHtml(user.user_id)}"
                ${isActive ? "" : "disabled"}
              >
                ${isActive ? "Révoquer" : "Révoqué"}
              </button>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  document.getElementById("audit-table-body").innerHTML = renderAuditRows(filteredAudits);

  document.getElementById("nodes-table-body").innerHTML = state.nodes
    .map(
      (node) => `
        <tr>
          <td class="user-cell">${escapeHtml(node.name)}</td>
          <td><code>${escapeHtml(node.address)}</code></td>
          <td>${node.latencyMs} ms</td>
          <td>${node.handledCount} preuves</td>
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

function activateTab(tabName) {
  document.querySelectorAll(".nav-tab").forEach((tab) => {
    const active = tab.dataset.tab === tabName;
    tab.classList.toggle("is-active", active);
    if (active) {
      document.getElementById("page-title").textContent = tab.textContent.trim();
    }
  });

  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("is-active", panel.id === `tab-${tabName}`);
  });
}

async function revokeUser(userId) {
  const user = state.users.find((u) => u.user_id === userId);
  if (!user || user.statut === "revoque") return;

  try {
    const res = await fetchWithTimeout(
      `${API_BASE_URL}/admin/engagements/${encodeURIComponent(userId)}/revoke`,
      { method: "POST" }
    );
    if (res.ok) updateConnectionBadge(true);
  } catch (_) {
    // Fallback local
  }

  user.statut = "revoque";
  const now = new Date().toISOString().slice(0, 16).replace("T", " ");
  state.audits.unshift({
    timestamp: now,
    user_id: userId,
    node: "admin-console",
    result: "refuse",
    reason: "revoked",
    detail: "Engagement révoqué manuellement par l’administrateur"
  });

  const today = state.weeklyStats[state.weeklyStats.length - 1];
  if (today) today.refused += 1;

  renderAll();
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
    const res = await fetchWithTimeout(`${API_BASE_URL}/admin/nonces/purge`, {
      method: "POST"
    });
    if (!res.ok) throw new Error("Erreur API");
    const data = await res.json();
    updateConnectionBadge(true);
    state.nonces.expired = 0;
    feedback.textContent = `Maintenance effectuée : ${data.purged ?? 0} nonce(s) expiré(s) supprimé(s) de PostgreSQL.`;
  } catch (_) {
    const purgedLocal = state.nonces.expired;
    state.nonces.expired = 0;
    feedback.textContent = `Purge exécutée en mode local : ${purgedLocal} nonce(s) expiré(s) nettoyé(s).`;
  }

  renderAll();
});

renderAll();
syncFromApi();