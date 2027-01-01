/**
 * core/commandes.ts — Les commandes tapées dans le chat (/me, /roll, /tp...).
 *
 * Chaque module déclare ses commandes avec `commande({...})`. Le module chat
 * appelle `executerCommande` quand un message commence par "/".
 *
 * @example
 * commande({
 *   nom: "roll",
 *   alias: ["des"],
 *   usage: "/roll [faces]",
 *   aide: "Lance un dé.",
 *   executer: (acteur, args) => { ... },
 * });
 */

import { journal } from "./journal";
import { chercherJoueurs, nomDe, profilDe } from "./joueurs";
import { erreur } from "./messagerie";
import { estAdmin } from "./permissions";

export interface Commande {
  /** Le nom tapé après le "/", en minuscules. */
  nom: string;
  /** Autres noms acceptés. */
  alias?: string[];
  /** Comment l'utiliser, affiché par /aide et en cas d'erreur. */
  usage: string;
  /** Une phrase qui explique ce qu'elle fait. */
  aide: string;
  /** Réservée aux admins connectés avec /admin. */
  admin?: boolean;
  /** Ne pas écrire les arguments dans le journal (mot de passe). */
  sensible?: boolean;
  /**
   * Absente de /aide. Pour les commandes « de secours » qui doublent une
   * touche (/relever, /echange...) : utiles si l'interface ne marche pas,
   * mais les joueurs n'ont pas à les connaître.
   */
  cachee?: boolean;
  /**
   * @param args Les mots après la commande : "/tp Luqua" → ["Luqua"].
   * @param reste Tout le texte après la commande, tel quel (pour les messages).
   */
  executer(acteur: FormId, args: string[], reste: string): void;
}

const commandes = new Map<string, Commande>();

/** Déclare une commande. */
export function commande(c: Commande): void {
  for (const nom of [c.nom, ...(c.alias ?? [])]) {
    if (commandes.has(nom)) journal("commandes", `⚠️ /${nom} déclarée deux fois, la dernière gagne.`);
    commandes.set(nom, c);
  }
}

/** Les commandes à montrer à ce joueur dans /aide, sans doublons (alias). */
export function commandesDisponibles(acteur: FormId): Commande[] {
  const vues = new Set<Commande>();
  for (const c of commandes.values()) {
    if (c.cachee) continue;
    if (!c.admin || estAdmin(acteur)) vues.add(c);
  }
  return [...vues].sort((a, b) => a.nom.localeCompare(b.nom));
}

/** Exécute un texte qui commence par "/". */
export function executerCommande(acteur: FormId, texte: string): void {
  const sansSlash = texte.slice(1);
  const espace = sansSlash.search(/\s/);
  const nom = (espace === -1 ? sansSlash : sansSlash.slice(0, espace)).toLowerCase();
  const reste = espace === -1 ? "" : sansSlash.slice(espace + 1).trim();
  const args = reste ? reste.split(/\s+/) : [];

  const c = commandes.get(nom);
  // Une commande admin reste invisible pour les autres : même message qu'une commande inconnue.
  if (!c || (c.admin && !estAdmin(acteur))) {
    erreur(acteur, `Commande inconnue : /${nom}. Tape /aide pour la liste.`);
    return;
  }

  const affiche = c.sensible ? `/${nom} ****` : texte;
  journal("commandes", `${nomDe(acteur)} (profil ${profilDe(acteur)}) : ${affiche}`);

  try {
    c.executer(acteur, args, reste);
  } catch (e) {
    journal("commandes", `Erreur dans /${nom} : ${e}`);
    erreur(acteur, `La commande /${nom} a rencontré une erreur.`);
  }
}

/**
 * Trouve UN joueur connecté à partir de ce qu'a tapé `demandeur`.
 * En cas d'échec (personne, ou plusieurs joueurs possibles), prévient
 * `demandeur` et renvoie null.
 */
export function joueurCible(demandeur: FormId, texte: string | undefined): FormId | null {
  if (!texte) {
    erreur(demandeur, "Indique un joueur : son nom, le début de son nom, ou #profileId.");
    return null;
  }
  const trouves = chercherJoueurs(texte);
  if (trouves.length === 1) return trouves[0];
  if (trouves.length === 0) {
    erreur(demandeur, `Aucun joueur connecté ne correspond à « ${texte} ».`);
  } else {
    const noms = trouves.slice(0, 5).map((j) => `${nomDe(j)} (#${profilDe(j)})`).join(", ");
    erreur(demandeur, `Plusieurs joueurs correspondent : ${noms}. Précise, ou utilise #profileId.`);
  }
  return null;
}
