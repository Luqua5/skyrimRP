/**
 * core/joueurs.ts — Petites fonctions sur les joueurs connectés.
 *
 * Rappel des 3 identifiants d'un joueur :
 *   - acteurId (FormId) : son personnage dans le monde, ex. 0xff000a3c ;
 *   - userId : son « slot » de connexion (0, 1, 2...), change à chaque connexion ;
 *   - profileId : son compte, choisi dans skymp5-client-settings.txt.
 */

/** Les personnages des joueurs connectés. */
export function joueursEnLigne(): FormId[] {
  const liste = mp.get(0, "onlinePlayers");
  return Array.isArray(liste) ? liste : [];
}

/** Ce personnage est-il celui d'un joueur connecté ? */
export function estEnLigne(acteur: FormId): boolean {
  return joueursEnLigne().includes(acteur);
}

/** Le nom du personnage, ou son identifiant s'il n'en a pas encore. */
export function nomDe(acteur: FormId): string {
  try {
    const nom = mp.getActorName(acteur);
    if (nom && nom.trim()) return nom.trim();
  } catch {
    // Pas un acteur : on retombe sur l'identifiant.
  }
  return idTexte(acteur);
}

/** L'acteurId en hexadécimal, comme dans les journaux : "ff000a3c". */
export function idTexte(acteur: FormId): string {
  return acteur.toString(16);
}

/** Le profileId du joueur (son compte). -1 pour un PNJ. */
export function profilDe(acteur: FormId): number {
  const p = mp.get(acteur, "profileId");
  return typeof p === "number" ? p : -1;
}

/** Le slot de connexion du joueur, ou null s'il n'est pas connecté. */
export function userDe(acteur: FormId): number | null {
  try {
    const u = mp.getUserByActor(acteur);
    if (typeof u === "number" && u >= 0 && u < 65535 && mp.isConnected(u)) return u;
  } catch {
    // Acteur inconnu : pas connecté.
  }
  return null;
}

/** Ce personnage appartient-il à un joueur (et pas à un PNJ) ? */
export function estUnJoueur(acteur: FormId): boolean {
  return profilDe(acteur) >= 0;
}

/** Position, rotation et cellule (ou espace extérieur) de l'acteur. */
export function positionDe(acteur: FormId): LocationalData {
  return mp.get(acteur, "locationalData");
}

/**
 * Téléporte un acteur (même dans une autre cellule ou un autre espace).
 * `decalage` le pose un peu à côté du point, pour ne pas apparaître DANS
 * quelqu'un.
 */
export function teleporter(acteur: FormId, destination: LocationalData, decalage = 0): void {
  mp.set(acteur, "locationalData", {
    cellOrWorldDesc: destination.cellOrWorldDesc,
    pos: [destination.pos[0] + decalage, destination.pos[1], destination.pos[2]],
    rot: destination.rot,
  });
}

/** Est-il à terre ou mort (propriété isDead de skymp) ? */
export function estAuSol(acteur: FormId): boolean {
  return mp.get(acteur, "isDead") === true;
}

/**
 * Distance entre deux acteurs, en unités Skyrim (~70 par mètre).
 * Infinity s'ils ne sont pas dans la même cellule ou le même espace extérieur.
 */
export function distanceEntre(a: FormId, b: FormId): number {
  const pa = positionDe(a);
  const pb = positionDe(b);
  if (!pa || !pb || pa.cellOrWorldDesc !== pb.cellOrWorldDesc) return Infinity;
  const dx = pa.pos[0] - pb.pos[0];
  const dy = pa.pos[1] - pb.pos[1];
  const dz = pa.pos[2] - pb.pos[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Distance entre un acteur et un lieu enregistré (ville, tableau...).
 * Infinity si le lieu est dans une autre cellule ou un autre espace extérieur.
 */
export function distanceVers(acteur: FormId, lieu: LocationalData): number {
  const p = positionDe(acteur);
  if (!p || !lieu || p.cellOrWorldDesc !== lieu.cellOrWorldDesc) return Infinity;
  return Math.hypot(p.pos[0] - lieu.pos[0], p.pos[1] - lieu.pos[1], p.pos[2] - lieu.pos[2]);
}

/** Les joueurs connectés à moins de `distance` de `acteur` (lui compris). */
export function joueursAutour(acteur: FormId, distance: number): FormId[] {
  return joueursEnLigne().filter((j) => j === acteur || distanceEntre(acteur, j) <= distance);
}

/**
 * Cherche des joueurs connectés à partir d'un texte tapé dans une commande :
 *   - l'identifiant hexadécimal exact ("ff000a3c") ;
 *   - "#3" pour le profileId 3 ;
 *   - sinon le nom : d'abord les noms identiques, puis ceux qui commencent
 *     par ce texte, puis ceux qui le contiennent (sans tenir compte des
 *     majuscules ni des accents).
 * Renvoie tous les candidats : à l'appelant de gérer 0 ou plusieurs résultats.
 */
export function chercherJoueurs(texte: string): FormId[] {
  const enLigne = joueursEnLigne();
  const t = texte.trim();
  if (!t) return [];

  if (/^#\d+$/.test(t)) {
    const profil = Number(t.slice(1));
    return enLigne.filter((j) => profilDe(j) === profil);
  }
  if (/^[0-9a-f]{8}$/i.test(t)) {
    const id = parseInt(t, 16);
    if (enLigne.includes(id)) return [id];
  }

  const cherche = simplifier(t);
  const egaux = enLigne.filter((j) => simplifier(nomDe(j)) === cherche);
  if (egaux.length) return egaux;
  const debut = enLigne.filter((j) => simplifier(nomDe(j)).startsWith(cherche));
  if (debut.length) return debut;
  return enLigne.filter((j) => simplifier(nomDe(j)).includes(cherche));
}

/** "Éléonore" → "eleonore" : minuscules, sans accents. */
export function simplifier(texte: string): string {
  return texte
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}
