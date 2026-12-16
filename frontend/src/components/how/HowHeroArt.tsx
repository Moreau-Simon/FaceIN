import { motion } from "motion/react";
import { useLoopStep } from "../home/useLoopStep";
import { FaceEnclaveSvg, PhoneSvg, PHONE_RADIUS_RATIO } from "../ui/Phone";

/**
 * Illustration du hero de la page Fonctionnement : le trajet d'une connexion, en cinq temps qui bouclent.
 * 1. le visage est analysé sur l'appareil ; 2. l'image y reste (cadenas) ; 3. seule une preuve part ;
 * 4. deux vérificateurs sur trois la valident ; 5. le site connecte la personne.
 * Schéma seul, sans légende : le texte de la page explique chaque étape.
 *
 * Éléments semblables, dessin identique : l'appareil est le téléphone commun du site (PhoneSvg et
 * FaceEnclaveSvg, comme le widget « identité » de l'accueil) ; le site a le même cadre (hauteur, trait) ; les trois vérificateurs le même cercle et la même pastille ; tous les liens le même pointillé.
 * En mouvement réduit, l'image finale (tout validé) reste affichée, sans boucle.
 */
const STEP_COUNT = 5;

/** Cadre commun à l'appareil et au site. */
const FRAME = { top: 52, height: 176 };
const DEVICE = { x: 70, width: 96 };
const SITE = { x: 474, width: 132 };
const HUB = { x: 196, y: 140 };
const JOIN = { x: 376, y: 140 };
const NODE_X = 290;
const NODE_R = 22;
const NODES = [
  { id: "A", y: 62, ok: true },
  { id: "B", y: 140, ok: true },
  { id: "C", y: 218, ok: false },
];

const deviceRight = DEVICE.x + DEVICE.width / 2;
const siteLeft = SITE.x - SITE.width / 2;
const ease = [0.22, 1, 0.36, 1] as const;

export function HowHeroArt() {
  const { ref, step } = useLoopStep<HTMLElement>(STEP_COUNT, 1700, 3000);
  const at = (n: number) => step >= n;

  return (
    <figure ref={ref} className="how-hero-art" aria-hidden="true">
      <svg viewBox="0 0 560 280" focusable="false">
        {/* Liens : tous le même pointillé */}
        <path className="how-hero-art__link" d={`M${deviceRight} 140H${HUB.x}`} />
        {NODES.map((node) => (
          <path key={`in-${node.id}`} className="how-hero-art__link" d={`M${HUB.x} ${HUB.y}L${NODE_X - NODE_R} ${node.y}`} />
        ))}
        {NODES.map((node) => (
          <path key={`out-${node.id}`} className="how-hero-art__link" d={`M${NODE_X + NODE_R} ${node.y}L${JOIN.x} ${JOIN.y}`} />
        ))}
        <path className="how-hero-art__link" d={`M${JOIN.x} 140H${siteLeft}`} />

        {/* Liens parcourus : même trait plein */}
        <motion.path
          className="how-hero-art__live"
          d={`M${deviceRight} 140H${HUB.x}`}
          initial={false}
          animate={{ pathLength: at(3) ? 1 : 0, opacity: at(3) ? 1 : 0 }}
          transition={{ duration: 0.9, ease }}
        />
        {NODES.filter((node) => node.ok).map((node, index) => (
          <motion.path
            key={`live-${node.id}`}
            className="how-hero-art__live"
            d={`M${NODE_X + NODE_R} ${node.y}L${JOIN.x} ${JOIN.y}H${siteLeft}`}
            initial={false}
            animate={{ pathLength: at(5) ? 1 : 0, opacity: at(5) ? 1 : 0 }}
            transition={{ duration: 0.7, delay: at(5) ? index * 0.1 : 0, ease }}
          />
        ))}

        {/* Appareil */}
        <g transform={`translate(${DEVICE.x} 0)`}>
          <PhoneSvg x={-DEVICE.width / 2} y={FRAME.top} width={DEVICE.width} height={FRAME.height} />
          <FaceEnclaveSvg cx={0} cy={114} on={at(1)} />
          <motion.line
            className="how-hero-art__scan"
            x1="-20" x2="20"
            initial={false}
            animate={step === 1
              ? { y1: [96, 132, 96], y2: [96, 132, 96], opacity: 1 }
              : { y1: 96, y2: 96, opacity: 0 }}
            transition={step === 1 ? { duration: 1.6, ease: "easeInOut", repeat: Infinity } : { duration: 0.3 }}
          />
          <motion.g
            initial={false}
            animate={{ opacity: at(2) ? 1 : 0, y: at(2) ? 0 : 6 }}
            transition={{ duration: 0.5, ease }}
          >
            {/* Même mention que le widget « identité » : puce verte, puis pastille « reste ici ». */}
            <circle className="how-hero-art__dot-ok" cx="-22" cy="172" r="3.5" />
            <text className="how-hero-art__row" x="-12" y="176.5">Image</text>
            <rect className="how-hero-art__kept" x="-32" y="188" width="64" height="22" rx="11" />
            <text className="how-hero-art__kept-label" y="203" textAnchor="middle">reste ici</text>
          </motion.g>
        </g>

        {/* Preuve */}
        <motion.g
          initial={false}
          animate={at(4)
            ? { x: HUB.x, y: HUB.y, opacity: 0, scale: 0.6 }
            : at(3)
              ? { x: HUB.x, y: HUB.y, opacity: 1, scale: 1 }
              : { x: deviceRight + 10, y: HUB.y, opacity: 0, scale: 0.8 }}
          transition={{ duration: at(3) && !at(4) ? 0.9 : 0.4, ease }}
        >
          <path className="how-hero-art__proof" d="M0 -15 13 -7.5v15L0 15l-13-7.5v-15Z" />
          <path className="how-hero-art__mark how-hero-art__mark--violet" d="M-5 0.5-1.5 4 5 -3" />
        </motion.g>

        {/* Vérificateurs : même cercle, même pastille */}
        {NODES.map((node, index) => {
          const valid = node.ok && at(4);
          const waiting = !node.ok && at(4);
          return (
            <g key={node.id} transform={`translate(${NODE_X} ${node.y})`}>
              <motion.circle
                className="how-hero-art__node"
                r={NODE_R}
                initial={false}
                animate={{ fill: valid ? "#e3f8ea" : "#ffffff", stroke: valid ? "#34c27a" : waiting ? "#c4ccd6" : "#c9c1ff" }}
                transition={{ duration: 0.4, delay: valid ? index * 0.18 : 0 }}
              />
              <text className="how-hero-art__node-label" y="5" textAnchor="middle">{node.id}</text>
              <motion.g
                initial={false}
                animate={{ opacity: at(4) ? 1 : 0, scale: at(4) ? 1 : 0.4 }}
                transition={{ duration: 0.35, delay: at(4) ? 0.2 + index * 0.18 : 0, ease }}
              >
                <g transform="translate(16 -16)">
                  <circle className={valid ? "how-hero-art__badge" : "how-hero-art__badge how-hero-art__badge--wait"} r="8" />
                  {node.ok
                    ? <path className="how-hero-art__mark" d="M-3.5 0-1 2.5 3.5-2.5" />
                    : [-3.5, 0, 3.5].map((x) => <circle key={x} className="how-hero-art__dot" cx={x} r="1.2" />)}
                </g>
              </motion.g>
            </g>
          );
        })}
        <motion.text
          className="how-hero-art__quorum"
          x={NODE_X} y="268" textAnchor="middle"
          initial={false}
          animate={{ opacity: at(4) ? 1 : 0 }}
          transition={{ duration: 0.4, delay: at(4) ? 0.6 : 0 }}
        >
          2 sur 3
        </motion.text>

        {/* Site partenaire : même cadre que l'appareil */}
        <g transform={`translate(${SITE.x} 0)`}>
          <rect className="device-frame" x={-SITE.width / 2} y={FRAME.top} width={SITE.width} height={FRAME.height} rx={DEVICE.width * PHONE_RADIUS_RATIO} />
          <path className="how-hero-art__divider" d={`M${-SITE.width / 2} ${FRAME.top + 26}H${SITE.width / 2}`} />
          {[-46, -36, -26].map((x) => <circle key={x} className="how-hero-art__bar" cx={x} cy={FRAME.top + 13} r="3" />)}
          <motion.g initial={false} animate={{ opacity: at(5) ? 0 : 1 }} transition={{ duration: 0.3 }}>
            <rect className="how-hero-art__bar" x="-44" y="104" width="88" height="9" rx="4.5" />
            <rect className="how-hero-art__bar" x="-44" y="122" width="62" height="9" rx="4.5" />
            <rect className="how-hero-art__button" x="-44" y="150" width="88" height="24" rx="12" />
          </motion.g>
          <motion.g
            initial={false}
            animate={{ opacity: at(5) ? 1 : 0, scale: at(5) ? 1 : 0.7 }}
            transition={{ duration: 0.45, delay: at(5) ? 0.35 : 0, ease }}
          >
            <circle className="how-hero-art__done" cy="130" r="20" />
            <path className="how-hero-art__mark how-hero-art__mark--green" d="M-8 130-2.5 135.5 8.5 124.5" />
            <text className="how-hero-art__done-label" y="178" textAnchor="middle">Connecté</text>
          </motion.g>
        </g>
      </svg>
    </figure>
  );
}
