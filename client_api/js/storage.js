/**
 * FaceIn - Gestionnaire de stockage local IndexedDB
 * Persistance locale du modèle facial de référence, toujours chiffré
 * (template-crypto.js). Aucune donnée biométrique ne quitte l'appareil.
 *
 * Base FaceInDB, version 2 :
 *  - vectors : un enregistrement par compte {userId, email, format: 2,
 *    protection, chiffre: {iv, donnees}, prfSel?, credentialId?} ;
 *  - cles : clés AES non extractibles des comptes protégés par "cle-locale".
 * Un enregistrement de la version 1 (vecteur en clair) est signalé obsolète.
 */
class StorageManager {
    constructor() {
        this.dbName = 'FaceInDB';
        this.dbVersion = 2;
        this.storeName = 'vectors';
        this.cleStoreName = 'cles';
        this.db = null;
    }

    /**
     * Ouvre ou initialise la base de données IndexedDB FaceInDB
     * @returns {Promise<IDBDatabase>} Instance de la base de données ouverte
     */
    init() {
        if (this.db) {
            return Promise.resolve(this.db);
        }

        return new Promise((resolve, reject) => {
            if (!window.indexedDB) {
                return reject(new Error("IndexedDB n'est pas supporté par ce navigateur."));
            }

            const request = window.indexedDB.open(this.dbName, this.dbVersion);

            request.onupgradeneeded = (event) => {
                const db = event.target.result;
                if (!db.objectStoreNames.contains(this.storeName)) {
                    db.createObjectStore(this.storeName, { keyPath: 'userId' });
                }
                if (!db.objectStoreNames.contains(this.cleStoreName)) {
                    db.createObjectStore(this.cleStoreName, { keyPath: 'userId' });
                }
            };

            request.onsuccess = (event) => {
                this.db = event.target.result;
                this.db.onclose = () => {
                    this.db = null;
                };
                resolve(this.db);
            };

            request.onerror = (event) => {
                reject(new Error(`Erreur lors de l'ouverture de la base IndexedDB: ${event.target.error?.message || event.target.error}`));
            };
        });
    }

    /**
     * Enregistre le modèle facial CHIFFRÉ d'un compte (template-crypto.js).
     * Le vecteur et le sel n'apparaissent jamais en clair dans IndexedDB.
     * @param {string} userId - Identifiant du compte
     * @param {Object} modele
     * @param {string} modele.email - Adresse du compte (recherche locale à la connexion)
     * @param {"prf"|"cle-locale"} modele.protection - Origine de la clé de chiffrement
     * @param {{iv: Uint8Array, donnees: Uint8Array}} modele.chiffre - Modèle chiffré (AES-GCM)
     * @param {Uint8Array} [modele.prfSel] - Entrée PRF de la passkey (protection "prf")
     * @param {string} [modele.credentialId] - Passkey créée à l'inscription
     * @param {CryptoKey} [cleLocale] - Clé non extractible (protection "cle-locale")
     * @returns {Promise<boolean>} true ; échec si l'identifiant existe déjà (jamais d'écrasement)
     */
    async saveModele(userId, modele, cleLocale = null) {
        const db = await this.init();
        if (!userId || typeof userId !== 'string' || userId.trim() === '') {
            throw new Error("L'identifiant utilisateur (userId) est requis.");
        }
        if (!modele || !modele.chiffre || !['prf', 'cle-locale'].includes(modele.protection)) {
            throw new Error("Modèle facial chiffré invalide.");
        }
        if (modele.protection === 'cle-locale' && !cleLocale) {
            throw new Error("Clé locale manquante pour le modèle facial.");
        }
        const id = userId.trim();
        const record = {
            userId: id,
            format: 2,
            protection: modele.protection,
            chiffre: modele.chiffre,
            dateEnregistrement: new Date().toISOString(),
        };
        if (modele.prfSel) record.prfSel = modele.prfSel;
        if (modele.credentialId) record.credentialId = modele.credentialId;
        const email = String(modele.email ?? '').trim().toLowerCase();
        if (email) record.email = email;

        return new Promise((resolve, reject) => {
            const stores = cleLocale ? [this.storeName, this.cleStoreName] : [this.storeName];
            const transaction = db.transaction(stores, 'readwrite');
            // add() échoue (ConstraintError) si l'identifiant existe déjà : le
            // modèle d'un autre compte local n'est jamais écrasé par erreur.
            transaction.objectStore(this.storeName).add(record);
            if (cleLocale) {
                transaction.objectStore(this.cleStoreName).put({ userId: id, cle: cleLocale });
            }
            transaction.oncomplete = () => resolve(true);
            transaction.onabort = transaction.onerror = (event) => {
                event.preventDefault?.();
                const erreur = event.target.error || transaction.error;
                if (erreur?.name === 'ConstraintError') {
                    reject(new Error("Un compte avec cet identifiant existe déjà sur cet appareil."));
                    return;
                }
                reject(new Error(`Erreur lors de la sauvegarde du modèle facial: ${erreur?.message || erreur}`));
            };
        });
    }

    /**
     * Enregistrement local d'un compte. Un enregistrement d'une version
     * précédente (vecteur en clair, engagement sans sel) est marqué `obsolete` :
     * il ne peut plus servir à se connecter.
     * @param {string} userId
     * @returns {Promise<Object|null>}
     */
    async getEnregistrement(userId) {
        const db = await this.init();
        if (!userId) throw new Error("L'identifiant utilisateur (userId) est requis.");
        return new Promise((resolve, reject) => {
            const request = db.transaction([this.storeName], 'readonly')
                .objectStore(this.storeName).get(userId.trim());
            request.onsuccess = (event) => {
                const resultat = event.target.result || null;
                if (resultat && resultat.format !== 2) resultat.obsolete = true;
                resolve(resultat);
            };
            request.onerror = (event) => {
                reject(new Error(`Erreur lors de la lecture du compte local: ${event.target.error?.message || event.target.error}`));
            };
        });
    }

    /** Clé locale non extractible d'un compte (protection "cle-locale"). */
    async getCleLocale(userId) {
        const db = await this.init();
        return new Promise((resolve, reject) => {
            const request = db.transaction([this.cleStoreName], 'readonly')
                .objectStore(this.cleStoreName).get(userId.trim());
            request.onsuccess = (event) => resolve(event.target.result?.cle || null);
            request.onerror = (event) => {
                reject(new Error(`Erreur lors de la lecture de la clé locale: ${event.target.error?.message || event.target.error}`));
            };
        });
    }

    /**
     * Résout une adresse e-mail vers son identifiant public local.
     * Les e-mails restent exclusivement dans IndexedDB sur cet appareil.
     * @param {string} email
     * @returns {Promise<string|null>}
     */
    async getUserIdByEmail(email) {
        const normalizedEmail = String(email ?? '').trim().toLowerCase();
        if (!normalizedEmail) {
            throw new Error("L'adresse e-mail est requise.");
        }

        const db = await this.init();
        return new Promise((resolve, reject) => {
            const transaction = db.transaction([this.storeName], 'readonly');
            const request = transaction.objectStore(this.storeName).getAll();

            request.onsuccess = (event) => {
                const matches = event.target.result.filter(
                    (record) => String(record.email ?? '').trim().toLowerCase() === normalizedEmail,
                );
                if (matches.length > 1) {
                    reject(new Error("Cette adresse e-mail correspond à plusieurs comptes locaux."));
                    return;
                }
                resolve(matches[0]?.userId ?? null);
            };

            request.onerror = (event) => {
                reject(new Error(`Erreur lors de la recherche du compte local: ${event.target.error?.message || event.target.error}`));
            };
        });
    }

    /**
     * Supprime le modèle facial et la clé locale d'un compte.
     * @param {string} userId - Identifiant de l'utilisateur
     * @returns {Promise<boolean>} Résout à true si la suppression a réussi
     */
    async deleteVector(userId) {
        const db = await this.init();

        return new Promise((resolve, reject) => {
            if (!userId) {
                return reject(new Error("L'identifiant utilisateur (userId) est requis."));
            }

            const transaction = db.transaction([this.storeName, this.cleStoreName], 'readwrite');
            transaction.objectStore(this.storeName).delete(userId.trim());
            transaction.objectStore(this.cleStoreName).delete(userId.trim());
            transaction.oncomplete = () => resolve(true);
            transaction.onerror = (event) => {
                reject(new Error(`Erreur lors de la suppression du modèle facial: ${event.target.error?.message || event.target.error}`));
            };
        });
    }

    /**
     * Efface les comptes locaux portant cet identifiant OU cette adresse e-mail
     * (modèle et clé locale), en une seule transaction. Appelé seulement quand
     * l'API a confirmé que ces comptes n'existent plus côté serveur.
     * @param {{userId?: string, email?: string}} critere
     * @returns {Promise<Array<{userId: string, credentialId: (string|null)}>>}
     *   les comptes effacés, pour retirer aussi leur passkey
     */
    async supprimerComptesLocaux({ userId = '', email = '' } = {}) {
        const id = String(userId ?? '').trim();
        const adresse = String(email ?? '').trim().toLowerCase();
        if (!id && !adresse) return [];
        const db = await this.init();

        return new Promise((resolve, reject) => {
            const effaces = [];
            const transaction = db.transaction([this.storeName, this.cleStoreName], 'readwrite');
            const vecteurs = transaction.objectStore(this.storeName);
            const lecture = vecteurs.getAll();
            lecture.onsuccess = () => {
                for (const record of lecture.result) {
                    const memeId = id && record.userId === id;
                    const memeEmail = adresse && String(record.email ?? '').trim().toLowerCase() === adresse;
                    if (!memeId && !memeEmail) continue;
                    vecteurs.delete(record.userId);
                    transaction.objectStore(this.cleStoreName).delete(record.userId);
                    effaces.push({ userId: record.userId, credentialId: record.credentialId || null });
                }
            };
            transaction.oncomplete = () => resolve(effaces);
            transaction.onabort = transaction.onerror = (event) => {
                event.preventDefault?.();
                const erreur = event.target.error || transaction.error;
                reject(new Error(`Erreur lors de l'effacement des comptes locaux: ${erreur?.message || erreur}`));
            };
        });
    }

    /**
     * Un compte (quel que soit son format) existe-t-il sur cet appareil ?
     * @param {string} userId - Identifiant de l'utilisateur
     * @returns {Promise<boolean>}
     */
    async hasVector(userId) {
        return (await this.getEnregistrement(userId)) !== null;
    }
}

// Exposition globale
window.StorageManager = new StorageManager();
