/**
 * FaceIn - Chiffrement du modèle facial conservé sur l'appareil (AES-GCM 256).
 *
 * Le modèle (descripteur 128D de référence et sel de l'engagement) n'est jamais
 * écrit en clair dans IndexedDB. Deux protections, choisies à l'inscription :
 *
 *  - "prf" : la clé est dérivée (HKDF-SHA-256) de la sortie de l'extension
 *    WebAuthn PRF de la passkey du compte. Elle n'existe qu'après une
 *    vérification de l'utilisateur par l'appareil (Windows Hello, Face ID…) et
 *    n'est stockée nulle part : copier la base IndexedDB ne suffit pas pour lire
 *    le modèle.
 *  - "cle-locale" : authentificateur sans PRF. Clé AES aléatoire NON
 *    EXTRACTIBLE, conservée dans IndexedDB : le JavaScript de la page peut s'en
 *    servir mais ne peut pas en lire la valeur. Elle protège contre une fuite
 *    des données exportées, pas contre un script exécuté dans la pop-up (rôle
 *    de la CSP stricte de /popup/).
 *
 * Seules les API WebCrypto du navigateur sont utilisées : le module tourne
 * aussi sous Node.js (tests) grâce à globalThis.crypto.
 */
(function (racine) {
  const subtle = () => racine.crypto.subtle;
  const INFO_HKDF = new TextEncoder().encode("FaceIN-modele-facial-v1");
  const VERSION = 1;

  function octetsAleatoires(n) {
    const octets = new Uint8Array(n);
    racine.crypto.getRandomValues(octets);
    return octets;
  }

  /** Clé locale AES-GCM non extractible (protection "cle-locale"). */
  async function genererCleLocale() {
    return subtle().generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
  }

  /** Clé AES-GCM non extractible dérivée de la sortie PRF de la passkey. */
  async function cleDepuisPrf(sortiePrf) {
    const brut = sortiePrf instanceof ArrayBuffer ? new Uint8Array(sortiePrf) : sortiePrf;
    if (!brut || brut.byteLength < 32) {
      throw new Error("Sortie PRF de la passkey invalide.");
    }
    const materiau = await subtle().importKey("raw", brut, "HKDF", false, ["deriveKey"]);
    return subtle().deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: INFO_HKDF },
      materiau,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  }

  /**
   * Chiffre le modèle. Les données associées (identifiant du compte) lient le
   * chiffré à ce compte : il ne peut pas être recopié sous un autre identifiant.
   * @param {CryptoKey} cle
   * @param {string} userId
   * @param {{vecteur: ArrayLike<number>, sel: string}} modele
   */
  async function chiffrer(cle, userId, modele) {
    if (!modele || !modele.vecteur || modele.vecteur.length !== 128) {
      throw new Error("Le modèle facial doit contenir un vecteur de 128 dimensions.");
    }
    if (!/^[0-9]{1,80}$/.test(String(modele.sel || ""))) {
      throw new Error("Le sel de l'engagement est invalide.");
    }
    const clair = new TextEncoder().encode(
      JSON.stringify({ v: VERSION, vecteur: Array.from(modele.vecteur), sel: String(modele.sel) }),
    );
    const iv = octetsAleatoires(12);
    const donnees = await subtle().encrypt(
      { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(userId) },
      cle,
      clair,
    );
    return { iv, donnees: new Uint8Array(donnees) };
  }

  /** Déchiffre le modèle ; une clé, un identifiant ou un chiffré altéré échoue. */
  async function dechiffrer(cle, userId, chiffre) {
    let clair;
    try {
      clair = await subtle().decrypt(
        { name: "AES-GCM", iv: chiffre.iv, additionalData: new TextEncoder().encode(userId) },
        cle,
        chiffre.donnees,
      );
    } catch (e) {
      throw new Error("Modèle facial illisible : passkey ou appareil différent de l'inscription.");
    }
    const modele = JSON.parse(new TextDecoder().decode(clair));
    if (modele.v !== VERSION || !Array.isArray(modele.vecteur) || modele.vecteur.length !== 128) {
      throw new Error("Format du modèle facial non reconnu.");
    }
    return { vecteur: Float64Array.from(modele.vecteur), sel: String(modele.sel) };
  }

  racine.ModeleChiffre = {
    genererCleLocale,
    cleDepuisPrf,
    chiffrer,
    dechiffrer,
    octetsAleatoires,
  };
})(typeof window !== "undefined" ? window : globalThis);
