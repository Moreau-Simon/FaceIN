/**
 * Visage FaceIN : le même dessin partout sur le site, repris du client FaceIN (client_api,
 * « face-glyph ») : cadre de visée à coins arrondis, yeux, nez et bouche.
 * Tracés en 96 × 96, épaisseur 4 (comme le client) ; `FACE_GLYPH_24` est la même figure en 24 × 24.
 */
export const FACE_GLYPH_FRAME = "M8 28V22a14 14 0 0 1 14-14h6M68 8h6a14 14 0 0 1 14 14v6M88 68v6a14 14 0 0 1-14 14h-6M28 88h-6A14 14 0 0 1 8 74v-6";
export const FACE_GLYPH_FEATURES = "M34 38v8M62 38v8M48 36v18h-5M36 66q12 3 24 0";

/** Même figure à l'échelle 24 × 24, pour les petites icônes (FlowIcon). */
export const FACE_GLYPH_24 = "M2 7V5.5A3.5 3.5 0 0 1 5.5 2H7M17 2h1.5A3.5 3.5 0 0 1 22 5.5V7M22 17v1.5a3.5 3.5 0 0 1-3.5 3.5H17M7 22H5.5A3.5 3.5 0 0 1 2 18.5V17M8.5 9.5v2M15.5 9.5v2M12 9v4.5h-1.25M9 16.5q3 .75 6 0";

export function FaceGlyph({ className, features = true }: { className?: string; features?: boolean }) {
  return (
    <svg className={className} viewBox="0 0 96 96" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={FACE_GLYPH_FRAME} />
      {features && <path d={FACE_GLYPH_FEATURES} />}
    </svg>
  );
}
