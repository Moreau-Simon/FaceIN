import type { CSSProperties } from "react";
import { flowIconPath } from "../home/FlowDiagram";

/**
 * Illustration du hero de la page Fonctionnement, en boucle (CSS, transform et opacity) :
 * l'appareil envoie une preuve, elle part vers trois nœuds, qui la valident.
 * L'état de repos est l'image complète : c'est ce qui reste en mouvement réduit.
 */
export function HowHeroArt() {
  return (
    <svg className="how-hero-art" viewBox="0 0 360 260" aria-hidden="true" focusable="false">
      <path className="how-hero-art__link" d="M92 130H168" />
      <path className="how-hero-art__link" d="M196 130 288 60M196 130H300M196 130 288 200" />
      <g className="how-hero-art__device" transform="translate(56 130)">
        <rect x="-34" y="-50" width="68" height="100" rx="16" />
        <svg x="-13" y="-30" width="26" height="26" viewBox="0 0 24 24"><path d={flowIconPath("face")} /></svg>
        <text y="22" textAnchor="middle">appareil</text>
      </g>
      <g className="how-hero-art__proof">
        <path d="M0 -15 13 -7.5v15L0 15l-13-7.5v-15Z" />
      </g>
      {[{ id: "A", x: 288, y: 60 }, { id: "B", x: 300, y: 130 }, { id: "C", x: 288, y: 200 }].map((node, index) => (
        <g key={node.id} className={`how-hero-art__node how-hero-art__node--${index + 1}`} transform={`translate(${node.x} ${node.y})`}>
          <circle className="how-hero-art__node-base" r="21" />
          <circle className="how-hero-art__node-ok" r="21" />
          <text y="5" textAnchor="middle">{node.id}</text>
        </g>
      ))}
      {[{ x: 92, y: -70 }, { x: 104, y: 0 }, { x: 92, y: 70 }].map((to, index) => (
        <circle key={index} className={`how-hero-art__spark how-hero-art__spark--${index + 1}`} r="4" cx="196" cy="130" style={{ "--tx": `${to.x}px`, "--ty": `${to.y}px` } as CSSProperties} />
      ))}
    </svg>
  );
}
