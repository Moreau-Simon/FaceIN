import { motion, useReducedMotion } from "motion/react";
import { useLoopStep } from "./useLoopStep";

const nodeRows = [
  { id: "A", y: 46, status: "Désactivé", tone: "ok" },
  { id: "B", y: 120, status: "Désactivé", tone: "ok" },
  { id: "C", y: 194, status: "Mis à jour", tone: "warn" },
] as const;

/**
 * Révocation d'un appareil perdu : la demande part de l'espace de la personne
 * puis se propage aux nœuds. Animation sobre, en boucle lente, statique en mouvement réduit.
 * La révocation est validée dès que la majorité des nœuds (2 sur 3) l'a confirmée.
 */
export function RevocationPropagation() {
  const { ref, step } = useLoopStep<HTMLDivElement>(4, 1300, 4200);
  const reduce = useReducedMotion();
  const revoked = step >= 1;
  const sent = step >= 2;
  const reached = (index: number) => step >= 3 && (index < 2 || step >= 4);

  return (
    <figure className="revocation" ref={ref}>
      <svg className="revocation__svg" viewBox="0 0 720 240" role="img" aria-labelledby="revocation-title revocation-desc">
        <title id="revocation-title">Désactivation d’un appareil perdu chez les vérificateurs</title>
        <desc id="revocation-desc">Vous signalez la perte de votre appareil ; l’information part vers les vérificateurs A et B, qui bloquent le compte. Le serveur C, en retard, le bloque à sa prochaine mise à jour. Deux vérificateurs sur trois suffisent pour que plus personne ne puisse se connecter avec l’ancien appareil.</desc>

        {/* Appareil perdu */}
        <g className={`revocation__device${revoked ? " is-revoked" : ""}`}>
          <rect x="24" y="64" width="78" height="120" rx="14" />
          <rect x="52" y="74" width="22" height="4" rx="2" className="revocation__notch" />
          <path d="M48 112h30M48 126h20" className="revocation__lines" />
          {revoked && (
            <motion.path d="M48 146l30 24M78 146l-30 24" className="revocation__cross" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.4 }} />
          )}
        </g>
        <text x="63" y="210" textAnchor="middle" className="revocation__label">Appareil perdu</text>

        {/* Espace de la personne */}
        <path d="M110 124H250" className={`revocation__wire${sent ? " is-on" : ""}`} />
        <g className={`revocation__hub${sent ? " is-on" : ""}`}>
          <rect x="258" y="92" width="150" height="64" rx="14" />
          <text x="333" y="120" textAnchor="middle" className="revocation__hub-title">Signalement</text>
          <text x="333" y="140" textAnchor="middle" className="revocation__hub-sub">{sent ? "Perte signalée" : "En attente"}</text>
        </g>
        {revoked && !sent && !reduce && (
          <motion.circle r="5" cy="124" className="revocation__packet" initial={{ cx: 110 }} animate={{ cx: 250 }} transition={{ duration: 1.1, ease: "easeInOut" }} />
        )}

        {/* Nœuds */}
        {nodeRows.map((node, index) => {
          const on = reached(index);
          const pending = step >= 3 && !on;
          return (
            <g key={node.id}>
              <path d={`M408 124C480 124 480 ${node.y} 552 ${node.y}`} className={`revocation__wire${on ? " is-on" : ""}${node.tone === "warn" && step >= 3 ? " is-warn" : ""}`} />
              {step === 3 && index < 2 && !reduce && (
                <motion.circle r="4.5" className="revocation__packet" initial={{ offsetDistance: "0%" }} animate={{ offsetDistance: "100%" }} style={{ offsetPath: `path("M408 124C480 124 480 ${node.y} 552 ${node.y}")` }} transition={{ duration: 1, ease: "easeInOut" }} />
              )}
              {on && !reduce && (
                <motion.circle cx="572" cy={node.y} r="20" className={`revocation__ring revocation__ring--${node.tone}`} initial={{ scale: 0.6, opacity: 0.7 }} animate={{ scale: 1.8, opacity: 0 }} style={{ transformBox: "fill-box", transformOrigin: "center" }} transition={{ duration: 1.4, repeat: Infinity, ease: "easeOut" }} />
              )}
              <circle cx="572" cy={node.y} r="20" className={`revocation__node${on ? ` is-${node.tone}` : ""}${pending ? " is-pending" : ""}`} />
              <text x="572" y={node.y + 5} textAnchor="middle" className="revocation__node-id">{node.id}</text>
              <text x="604" y={node.y + 5} className="revocation__node-status">{on ? node.status : pending ? "en attente…" : "-"}</text>
            </g>
          );
        })}
      </svg>
      <ul className="revocation__statuses" aria-hidden="true">
        {nodeRows.map((node, index) => (
          <li key={node.id}><b>Vérificateur {node.id}</b><span>{reached(index) ? node.status : step >= 3 ? "en attente…" : "-"}</span></li>
        ))}
      </ul>
      <figcaption className="revocation__legend">
        <span><i className="dot dot--ok" /> Vérificateur informé : il refuse désormais l’ancien appareil</span>
        <span><i className="dot dot--warn" /> Vérificateur en retard : il sera informé un peu plus tard</span>
        <span className="revocation__rule">Dès que 2 vérificateurs sur 3 sont informés, l’ancien appareil ne peut plus se connecter.</span>
      </figcaption>
    </figure>
  );
}
