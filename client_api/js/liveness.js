/**
 * FaceIn — Module de détection de vie (liveness anti-photo)
 *
 * Défense contre les attaques par présentation (photo, écran, vidéo en rejeu) :
 * le serveur impose une séquence aléatoire de gestes. Les gestes et les mesures
 * passives rendent une image fixe insuffisante, sans garantir le rejet de toute
 * vidéo de rejeu sur une webcam RGB seule.
 *
 * Moteur : MediaPipe Face Landmarker (voir js/face-mesh.js), 468 landmarks 3D
 * + blendshapes. face-api.js reste utilisé pour le descripteur 128D du circuit
 * ZKP, mais n'intervient plus dans le test de vie : les ratios 2D sur 68 points
 * étaient trop fragiles, en particulier pour les mouvements verticaux.
 *
 * Trois couches de défense :
 * 1. Défis actifs aléatoires imposés par le serveur ;
 * 2. Contrôle de continuité temporelle (un visage réel ne « téléporte » pas
 *    entre deux frames : empêche l'échange de plusieurs photos pendant un défi) ;
 * 3. Analyse passive anti-falsification (voir js/anti-spoof.js) : texture/moiré
 *    d'écran, relief facial pendant les mouvements de tête, micro-mouvement.
 *
 * LIMITE ASSUMÉE : ce module tourne dans le navigateur, donc dans un
 * environnement que l'utilisateur contrôle. Un client modifié peut forger le
 * rapport. Ces contrôles sont une défense en profondeur, pas une preuve
 * cryptographique. La garantie serveur forte reste la passkey WebAuthn.
 */
class LivenessModule {
  constructor() {
    // --- Paramètres du test de vie (calibrables) ---
    this.DEBUG = false; // true : log console des mesures (calibrage uniquement)
    this.FPS = (window.CONFIG && window.CONFIG.FACE_MESH_FPS) || 12; // frames analysées par seconde
    this.DUREE_REFERENCE_MS = 1200; // durée visée pour la calibration
    this.DUREE_CALIBRATION_MAX_MS = 6000; // chargement du modèle + placement compris
    this.FRAMES_REFERENCE_MIN = 8; // frames valides minimales pour calibrer
    // Doit rester aligné sur DUREE_MAX_DEFI_MS côté serveur. Trois défis de 12 s
    // maximum restent sous les 120 s de vie du nonce avec la démonstration incluse.
    this.DUREE_MAX_DEFI_MS = 12000; // délai accordé pour exécuter un défi
    // Marge de sécurité : la dernière détection peut dépasser l'échéance de
    // quelques dizaines de ms. Le serveur refuse un défi de plus de 12 s.
    this.MARGE_FIN_DEFI_MS = 300;
    this.PAS_REFERENCE_MS = 1000 / this.FPS;

    // --- Seuils de pose, relatifs à la position neutre calibrée ---
    // yaw : déplacement latéral du nez (fraction de la largeur du visage).
    this.SEUIL_YAW = 0.075;
    this.SEUIL_RETOUR_YAW = 0.045;
    this.FRAMES_STABLES_YAW = 4;
    this.FRAMES_STABLES_RETOUR_YAW = 3;
    // pitch : écart vertical du nez (fraction de la hauteur du visage).
    // Positif = nez qui descend sous la ligne des yeux (tête baissée).
    this.SEUIL_PITCH = 0.055;
    // Nombre de frames consécutives au-delà du seuil (anti-bruit).
    this.FRAMES_STABLES = 2;

    // --- Seuils d'expression (blendshapes MediaPipe, 0..1) ---
    this.SEUIL_OEIL_FERME = 0.55; // Fermeture relative à la référence calibrée.
    this.SEUIL_OEIL_OUVERT = 0.25; // Hystérésis pour confirmer la réouverture.
    this.SEUIL_SOURIRE = 0.30; // gain de mouthSmile par rapport au neutre
    this.SEUIL_SOURIRE_ABS = 0.35; // plancher absolu du sourire
    // Pendant un clignement, la pose doit rester stable (anti-photo pivotée).
    this.TOLERANCE_POSE_BLINK = 0.04;

    // --- Continuité temporelle (anti-échange de supports) ---
    // Mesures relatives à la HAUTEUR du visage : la largeur rétrécit
    // naturellement quand la tête tourne.
    this.MAX_SAUT_CENTRE = 0.45; // déplacement max du centre (× hauteur)
    this.MAX_SAUT_ECHELLE = 0.30; // variation max de la hauteur entre 2 frames
    this.DISCONTINUITES_MAX = 4; // sauts consécutifs tolérés avant échec

    // --- Rapport passif de la dernière session ---
    this.dernierRapportAntiSpoof = null;

    // Callback d'affichage (renseigné par executerDefis)
    this._onStatus = null;
    this._onCalibrating = null;
    this._onChallenge = null;
    this._onChallengeDone = null;
    this._texteCourant = "";

    // --- Libellés d'interface (une seule source pour le scanner et le statut) ---
    this.LIBELLES = {
      blink: { titre: "Fermez puis rouvrez les yeux", court: "Clignez des yeux" },
      turn_left: {
        titre: "Tournez à gauche puis revenez de face",
        court: "À gauche puis de face",
      },
      turn_right: {
        titre: "Tournez à droite puis revenez de face",
        court: "À droite puis de face",
      },
      smile: { titre: "Souriez franchement", court: "Souriez" },
      look_up: { titre: "Levez la tête vers le haut", court: "Levez la tête" },
      look_down: { titre: "Baissez la tête vers le bas", court: "Baissez la tête" },
    };
    this.DEFIS_DISPONIBLES = [
      "blink",
      "turn_left",
      "turn_right",
      "smile",
      "look_up",
      "look_down",
    ];

    // --- Catalogue des défis (clés alignées sur api/services/liveness.py) ---
    this._DEFIS = {
      blink: {
        texte: "fermez puis rouvrez lentement les yeux",
        tester: (video, ref, self) => self._testerBlink(video, ref),
      },
      turn_left: {
        texte: "tournez la tête vers votre gauche puis revenez de face",
        tester: (video, ref, self) => self._testerYaw(video, ref, +1),
      },
      turn_right: {
        texte: "tournez la tête vers votre droite puis revenez de face",
        tester: (video, ref, self) => self._testerYaw(video, ref, -1),
      },
      smile: {
        texte: "souriez franchement",
        tester: (video, ref, self) => self._testerSmile(video, ref),
      },
      look_up: {
        texte: "levez la tête vers le haut",
        tester: (video, ref, self) => self._testerPitch(video, ref, -1),
      },
      look_down: {
        texte: "baissez la tête vers le bas",
        tester: (video, ref, self) => self._testerPitch(video, ref, +1),
      },
    };
  }

  /**
   * Tire des défis pour l'inscription, quand aucun nonce serveur n'existe.
   *
   * L'authentification utilise toujours les défis DÉRIVÉS DU NONCE par l'API
   * (`/api/nonce/{user_id}`). Pour l'inscription, ce tirage local sert de
   * contrôle anti-présentation : les gestes et l'analyse passive compliquent
   * l'usage d'une photo ou d'un écran, sans garantir le rejet de tout rejeu.
   * Il n'est pas transmis comme preuve serveur et ne vérifie pas l'identité.
   *
   * Trois défis distincts parmi six ; chaque tirage comprend au moins un
   * mouvement de tête, car seuls deux défis sont des expressions.
   *
   * @param {number} [nombre=3]
   * @returns {string[]}
   */
  tirerDefisLocaux(nombre = 3) {
    const cles = this.DEFIS_DISPONIBLES;
    const melange = [...cles];
    const hasard = new Uint32Array(1);

    for (let i = melange.length - 1; i > 0; i -= 1) {
      if (window.crypto?.getRandomValues) {
        window.crypto.getRandomValues(hasard);
      } else {
        hasard[0] = Math.floor(Math.random() * 0xffffffff);
      }
      const j = hasard[0] % (i + 1);
      [melange[i], melange[j]] = [melange[j], melange[i]];
    }

    return melange.slice(0, Math.min(nombre, melange.length));
  }

  /* ============== Outils ============== */

  _attendre(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  _afficherMesures(frame) {
    if (!this.DEBUG || !this._onStatus) return;
    const suffixe = frame
      ? ` [yaw=${frame.pose.yaw.toFixed(3)} pitch=${frame.pose.pitch.toFixed(3)} ` +
        `yeux=${frame.yeux.moyenne.toFixed(2)} sourire=${frame.sourire.toFixed(2)}]`
      : " [visage non détecté]";
    this._onStatus(`Test anti-photo : ${this._texteCourant}${suffixe}`);
  }

  async _detecter(video) {
    if (!window.FaceMesh) {
      throw new Error(
        "Moteur d'analyse faciale 3D absent : rechargez la page FaceIn.",
      );
    }
    const frame = await window.FaceMesh.detecter(video);
    // Maillage 3D léger : on ne dessine que les coordonnées déjà calculées.
    window.FaceOverlay?.dessiner(video, frame);
    return frame;
  }

  /**
   * Échantillonne des frames pendant dureeMs ; s'arrête dès que
   * validateur(frame) renvoie true. Contrôle aussi la continuité du visage.
   */
  async _framesPendant(video, dureeMs, validateur) {
    const pas = this.PAS_REFERENCE_MS;
    const fin = Date.now() + dureeMs - this.MARGE_FIN_DEFI_MS;
    let precedente = null;
    let tPrecedente = 0;
    let discontinuites = 0;

    while (Date.now() < fin) {
      const t0 = Date.now();
      const frame = await this._detecter(video);

      if (frame && this._plausible(frame)) {
        const dt = precedente ? t0 - tPrecedente : this.PAS_REFERENCE_MS;
        if (!this._continuiteOk(frame, precedente, dt)) {
          discontinuites += 1;
          if (discontinuites >= this.DISCONTINUITES_MAX) {
            throw new Error(
              "Mouvement du visage discontinu (échange de support devant la caméra ?). " +
                "Test anti-photo échoué.",
            );
          }
        } else {
          discontinuites = 0;
        }
        precedente = frame;
        tPrecedente = t0;

        if (window.AntiSpoof) window.AntiSpoof.analyser(frame, video);

        const valide = validateur(frame);
        this._afficherMesures(frame);
        if (this.DEBUG) {
          console.log(
            "[Liveness] yaw=" +
              frame.pose.yaw.toFixed(3) +
              " pitch=" +
              frame.pose.pitch.toFixed(3) +
              " yeux=" +
              frame.yeux.moyenne.toFixed(3) +
              " sourire=" +
              frame.sourire.toFixed(3) +
              (valide ? " → VALIDÉ ✔" : ""),
          );
        }
        if (valide) return true;
      } else {
        this._afficherMesures(null);
        if (this.DEBUG) {
          console.log(
            frame
              ? "[Liveness] frame ignorée (mesures non plausibles)"
              : "[Liveness] aucun visage détecté sur cette frame",
          );
        }
      }

      // Attente adaptative : la détection consomme déjà une partie du budget.
      const ecoule = Date.now() - t0;
      if (ecoule < pas) await this._attendre(pas - ecoule);
    }
    return false;
  }

  // Le centre du visage doit rester dans un rayon de MAX_SAUT_CENTRE hauteurs
  // de visage entre 2 frames, et sa taille ne doit pas varier brutalement.
  _continuiteOk(frame, precedente, dtMs) {
    if (!precedente) return true;
    const b = frame.boite;
    const p = precedente.boite;
    const sautCentre =
      Math.hypot(
        b.x + b.largeur / 2 - (p.x + p.largeur / 2),
        b.y + b.hauteur / 2 - (p.y + p.hauteur / 2),
      ) / Math.max(1e-6, p.hauteur);
    const sautEchelle =
      Math.abs(b.hauteur - p.hauteur) / Math.max(1e-6, p.hauteur);
    const tolerance = Math.max(1, dtMs / this.PAS_REFERENCE_MS);
    return (
      sautCentre <= this.MAX_SAUT_CENTRE * tolerance &&
      sautEchelle <= this.MAX_SAUT_ECHELLE * tolerance
    );
  }

  // Mesures plausibles pour un vrai visage : rejette les détections aberrantes
  // (visage minuscule, pose impossible, blendshapes hors bornes).
  _plausible(frame) {
    if (!frame || !frame.landmarks || frame.landmarks.length < 468) return false;
    const { boite, pose, yeux, sourire, boucheOuverte } = frame;
    return (
      boite.largeur > 0.04 &&
      boite.largeur < 1.0 &&
      boite.hauteur > 0.04 &&
      boite.hauteur < 1.0 &&
      pose.yaw > -0.6 &&
      pose.yaw < 0.6 &&
      pose.pitch > -0.25 &&
      pose.pitch < 0.95 &&
      Math.abs(pose.roll) < 1.2 &&
      yeux.gauche >= 0 &&
      yeux.gauche <= 1 &&
      yeux.droit >= 0 &&
      yeux.droit <= 1 &&
      sourire >= 0 &&
      sourire <= 1 &&
      boucheOuverte >= 0 &&
      boucheOuverte <= 1
    );
  }

  /**
   * Calibration : moyenne de la pose et des expressions sur un visage de face.
   * Sert de référence relative : on mesure un ÉCART, pas une valeur absolue.
   */
  async _mesurerReference(video) {
    const pas = this.PAS_REFERENCE_MS;
    const nCible = Math.max(
      this.FRAMES_REFERENCE_MIN,
      Math.round(this.DUREE_REFERENCE_MS / pas),
    );
    const fin = Date.now() + this.DUREE_CALIBRATION_MAX_MS;
    const somme = {
      yaw: 0,
      pitch: 0,
      roll: 0,
      yeux: 0,
      yeuxGauche: 0,
      yeuxDroit: 0,
      ear: 0,
      sourire: 0,
    };
    let vus = 0;
    let dernier = null;
    let tDernier = 0;

    while (vus < nCible && Date.now() < fin) {
      const t0 = Date.now();
      const frame = await this._detecter(video);

      if (frame && this._plausible(frame)) {
        const dt = dernier ? t0 - tDernier : this.PAS_REFERENCE_MS;
        // Pendant la calibration, on exige un visage stable : un support
        // substitué à ce moment-là produirait un saut et serait ignoré.
        if (!this._continuiteOk(frame, dernier, dt)) {
          dernier = frame;
          tDernier = t0;
        } else {
          somme.yaw += frame.pose.yaw;
          somme.pitch += frame.pose.pitch;
          somme.roll += frame.pose.roll;
          somme.yeux += frame.yeux.moyenne;
          somme.yeuxGauche += frame.yeux.gauche;
          somme.yeuxDroit += frame.yeux.droit;
          somme.ear += frame.yeux.ear;
          somme.sourire += frame.sourire;
          vus += 1;
          dernier = frame;
          tDernier = t0;
          if (window.AntiSpoof) window.AntiSpoof.analyser(frame, video);
        }
      }

      const ecoule = Date.now() - t0;
      if (ecoule < pas) await this._attendre(pas - ecoule);
    }

    if (vus < this.FRAMES_REFERENCE_MIN || !dernier) {
      throw new Error(
        "Aucun visage stable détecté pendant le test anti-photo. " +
          "Placez-vous de face, avec un bon éclairage et sans masque.",
      );
    }

    // La pose neutre sert de référence à l'analyse de profondeur passive.
    if (window.AntiSpoof) window.AntiSpoof.definirReference(dernier);

    return {
      yaw: somme.yaw / vus,
      pitch: somme.pitch / vus,
      roll: somme.roll / vus,
      yeux: somme.yeux / vus,
      yeuxGauche: somme.yeuxGauche / vus,
      yeuxDroit: somme.yeuxDroit / vus,
      yeuxEar: somme.ear / vus,
      sourire: somme.sourire / vus,
    };
  }

  /* ============== Défis individuels ============== */

  async _testerBlink(video, ref) {
    let ferme = false;
    const referenceGauche = ref.yeuxGauche ?? ref.yeux;
    const referenceDroite = ref.yeuxDroit ?? ref.yeux;
    const referenceOuverture = ref.yeuxEar;
    return this._framesPendant(video, this.DUREE_MAX_DEFI_MS, (frame) => {
      const ouverture = frame.yeux.ear;
      const scoreGauche = (frame.yeux.gauche - referenceGauche) /
        Math.max(0.3, 1 - referenceGauche);
      const scoreDroit = (frame.yeux.droit - referenceDroite) /
        Math.max(0.3, 1 - referenceDroite);
      const scoreRelatif = (scoreGauche + scoreDroit) / 2;
      const scoreOuverture = referenceOuverture > 0
        ? (referenceOuverture - ouverture) / Math.max(0.08, referenceOuverture * 0.5)
        : scoreRelatif;
      const fermeture = Math.max(scoreRelatif, scoreOuverture);
      const stable =
        Math.abs(frame.pose.yaw - ref.yaw) <= this.TOLERANCE_POSE_BLINK &&
        Math.abs(frame.pose.pitch - ref.pitch) <= this.TOLERANCE_POSE_BLINK;
      if (!stable) {
        ferme = false; // la tête a bougé : on repart de zéro
        return false;
      }
      if (fermeture >= this.SEUIL_OEIL_FERME) ferme = true;
      return ferme && fermeture <= this.SEUIL_OEIL_OUVERT;
    });
  }

  async _testerYaw(video, ref, sens) {
    // sens = +1 : le nez part vers la droite de l'image (gauche du sujet).
    // Le geste doit dépasser le seuil, rester stable, puis revenir près du neutre.
    const cible = ref.yaw + sens * this.SEUIL_YAW;
    let phase = "tour";
    let consecutives = 0;
    return this._framesPendant(video, this.DUREE_MAX_DEFI_MS, (frame) => {
      const ecart = frame.pose.yaw - ref.yaw;
      if (phase === "tour") {
        const atteint = sens > 0 ? frame.pose.yaw >= cible : frame.pose.yaw <= cible;
        consecutives = atteint ? consecutives + 1 : 0;
        if (consecutives >= this.FRAMES_STABLES_YAW) {
          phase = "retour";
          consecutives = 0;
        }
        return false;
      }

      const revenu = Math.abs(ecart) <= this.SEUIL_RETOUR_YAW;
      consecutives = revenu ? consecutives + 1 : 0;
      return consecutives >= this.FRAMES_STABLES_RETOUR_YAW;
    });
  }

  async _testerPitch(video, ref, sens) {
    // sens = -1 : tête levée (le nez remonte vers la ligne des yeux).
    // sens = +1 : tête baissée (le nez descend sous la ligne des yeux).
    const delta = sens;
    const cible = ref.pitch + delta * this.SEUIL_PITCH;
    let consecutives = 0;
    return this._framesPendant(video, this.DUREE_MAX_DEFI_MS, (frame) => {
      const pitch = frame.pose.pitch;
      const atteint = delta > 0 ? pitch >= cible : pitch <= cible;
      consecutives = atteint ? consecutives + 1 : 0;
      return consecutives >= this.FRAMES_STABLES;
    });
  }

  async _testerSmile(video, ref) {
    const cibleRelatif = ref.sourire + this.SEUIL_SOURIRE;
    const cible = Math.max(this.SEUIL_SOURIRE_ABS, cibleRelatif);
    let consecutives = 0;
    return this._framesPendant(video, this.DUREE_MAX_DEFI_MS, (frame) => {
      // Un vrai sourire s'accompagne souvent d'un léger plissement des yeux.
      // On ne l'exige pas (certaines personnes sourient sans plisser), mais
      // l'analyse passive de profondeur/mouvement reste active.
      const atteint = frame.sourire >= cible;
      consecutives = atteint ? consecutives + 1 : 0;
      return consecutives >= this.FRAMES_STABLES;
    });
  }

  /* ============== Orchestrateur ============== */

  /**
   * Exécute la liste de défis imposée par le serveur.
   * @param {HTMLVideoElement} video
   * @param {string[]} defis - clés tirées par l'API (ex: ["look_up", "smile"])
   * @param {Object} callbacks - { onStatus(message), onErreur(message) }
   * @returns {Promise<Array<{type: string, debut_ms: number, fin_ms: number}>>}
   *   Rapport d'exécution transmis à /api/authenticate. Les mesures passives
   *   sont exposées séparément dans `dernierRapportAntiSpoof`.
   * @throws {Error} si un défi n'est pas exécuté dans le délai imparti
   */
  async executerDefis(video, defis, callbacks = {}) {
    const onStatus = callbacks.onStatus || (() => {});
    const onErreur = callbacks.onErreur || (() => {});
    this._onStatus = onStatus;
    this._onCalibrating = callbacks.onCalibrating || (() => {});
    this._onChallenge = callbacks.onChallenge || (() => {});
    this._onChallengeDone = callbacks.onChallengeDone || (() => {});
    this.dernierRapportAntiSpoof = null;

    if (!video) {
      throw new Error("Flux caméra indisponible : test de vie impossible.");
    }
    if (window.AntiSpoof) window.AntiSpoof.reset();

    onStatus("Test anti-photo : chargement de l'analyse 3D...");
    try {
      await window.FaceMesh.init();
    } catch (erreur) {
      // Le détail technique reste en console : l'interface n'affiche qu'une
      // consigne courte et actionnable.
      console.error("[Liveness] Chargement MediaPipe impossible :", erreur);
      throw new Error(
        "Moteur d'analyse 3D indisponible. Vérifiez votre connexion puis réessayez.",
      );
    }

    onStatus("Test anti-photo : placez-vous de face, regardez la caméra...");
    this._onCalibrating();

    // 1. Calibration des mesures de référence
    const ref = await this._mesurerReference(video);
    if (this.DEBUG) {
      console.log(
        `[Liveness] Référence calibrée : yaw=${ref.yaw.toFixed(3)} ` +
          `pitch=${ref.pitch.toFixed(3)} yeux=${ref.yeux.toFixed(3)} ` +
          `sourire=${ref.sourire.toFixed(3)}`,
      );
    }

    // 2. Exécution séquentielle des défis imposés par le serveur
    const rapport = [];
    for (let index = 0; index < defis.length; index += 1) {
      const cle = defis[index];
      const defi = this._DEFIS[cle];
      if (!defi) {
        // Le serveur exige la liste exacte : un défi inconnu ne peut pas être ignoré
        throw new Error(`Défi anti-photo non pris en charge par ce client : « ${cle} ».`);
      }
      this._texteCourant = defi.texte;
      // Le scanner reçoit l'étape structurée (compteur + glyphe) avant le
      // message de statut, qui ne doit pas écraser cette consigne.
      this._onChallenge(cle, index, defis.length);
      onStatus(`Test anti-photo : ${defi.texte}`);
      const dureeDemonstration = Number(window.CONFIG?.GLYPH_DEMO_MS ?? 1800);
      await this._attendre(
        Number.isFinite(dureeDemonstration) ? Math.max(0, dureeDemonstration) : 1800,
      );
      const debut = Date.now();
      const reussi = await defi.tester(video, ref, this);
      if (!reussi) {
        onErreur(
          `Geste non réalisé dans les ${this.DUREE_MAX_DEFI_MS / 1000} s : « ${defi.texte} »`,
        );
        throw new Error(
          `Test anti-photo échoué : « ${defi.texte} ». ` +
            "Recommencez en suivant la flèche et en laissant votre visage dans le cadre.",
        );
      }
      rapport.push({ type: cle, debut_ms: debut, fin_ms: Date.now() });
      this._onChallengeDone(cle, index, defis.length);
    }

    // 3. Verdict de l'analyse passive (texture, profondeur, mouvement)
    if (!window.AntiSpoof) {
      throw new Error(
        "Module anti-falsification absent : mettez à jour votre client FaceIn.",
      );
    }
    const verdict = window.AntiSpoof.verifier(defis);
    if (!verdict.accepte) {
      onErreur(verdict.raison);
      throw new Error(verdict.raison);
    }
    this.dernierRapportAntiSpoof = window.AntiSpoof.rapport();
    if (this.DEBUG) {
      console.log("[Liveness] Anti-spoof :", this.dernierRapportAntiSpoof);
    }

    // Petite pause : l'utilisateur vient d'exécuter les défis et doit se
    // replacer de face avant l'extraction du descripteur.
    onStatus("Test anti-photo réussi ✔ — replacez-vous de face devant la caméra...");
    await this._attendre(1800);
    onStatus("Test anti-photo réussi ✔");
    this._onStatus = null;
    return rapport;
  }
}

// Exposition globale
window.LivenessModule = new LivenessModule();
