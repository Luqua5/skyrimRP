/**
 * core/connexions.ts — Prévenir les modules quand un joueur arrive ou part.
 *
 * skymp ne donne pas d'événement « le joueur X (profil 3) est arrivé avec
 * son personnage ». On le reconstruit :
 *   1. le client envoie le paquet de connexion "loginWithSkympIo" ;
 *   2. skymp crée ou recharge son personnage (avant nous : ses écouteurs
 *      sont inscrits avant le gamemode) ;
 *   3. dès que le slot a un personnage, on appelle les modules inscrits
 *      avec `surConnexion`.
 *
 * Après un rechargement du gamemode, `demarrer()` rappelle `surConnexion`
 * pour chaque joueur déjà connecté, avec `rechargement: true`, pour que les
 * modules reconstruisent leur état.
 */

import { journal } from "./journal";
import { idTexte, joueursEnLigne, nomDe, profilDe, userDe } from "./joueurs";
import { plusTard, surServeur } from "./serveur";

export interface InfoConnexion {
  userId: number;
  profileId: number;
  ip: string;
  /** true si le joueur était déjà là et que c'est le gamemode qui a été rechargé. */
  rechargement: boolean;
}

type SurConnexion = (acteur: FormId, info: InfoConnexion) => void;
type SurDeconnexion = (acteur: FormId, info: InfoConnexion) => void;

const aLaConnexion: SurConnexion[] = [];
const aLaDeconnexion: SurDeconnexion[] = [];

/** userId → ce qu'on sait de lui. Gardé pour la déconnexion (le personnage n'est plus lisible à ce moment-là). */
const connectes = new Map<number, { acteur: FormId; info: InfoConnexion }>();

/** Appelle `fonction` quand un joueur arrive avec son personnage. */
export function surConnexion(fonction: SurConnexion): void {
  aLaConnexion.push(fonction);
}

/** Appelle `fonction` quand un joueur se déconnecte. */
export function surDeconnexion(fonction: SurDeconnexion): void {
  aLaDeconnexion.push(fonction);
}

/** Les infos de connexion d'un joueur connecté (profileId, IP...). */
export function infoDe(acteur: FormId): InfoConnexion | undefined {
  for (const c of connectes.values()) if (c.acteur === acteur) return c.info;
  return undefined;
}

function prevenir(acteur: FormId, info: InfoConnexion): void {
  connectes.set(info.userId, { acteur, info });
  for (const f of aLaConnexion) {
    try {
      f(acteur, info);
    } catch (e) {
      journal("connexions", `Erreur dans un module à la connexion de ${idTexte(acteur)} : ${e}`);
    }
  }
}

/** Attend que skymp ait donné un personnage au slot, puis prévient les modules. */
function attendrePersonnage(userId: number, guid: string, essais: number): void {
  if (!mp.isConnected(userId) || mp.getUserGuid(userId) !== guid) return; // parti entre-temps
  const acteur = mp.getUserActor(userId);
  if (!acteur) {
    if (essais > 0) plusTard(500, () => attendrePersonnage(userId, guid, essais - 1));
    else journal("connexions", `Slot ${userId} : aucun personnage après 30 s, abandon.`);
    return;
  }
  const info: InfoConnexion = {
    userId,
    profileId: profilDe(acteur),
    ip: mp.getUserIp(userId),
    rechargement: false,
  };
  journal(
    "connexions",
    `Connexion : ${nomDe(acteur)} (profil ${info.profileId}, acteur ${idTexte(acteur)}, slot ${userId}, IP ${info.ip})`
  );
  prevenir(acteur, info);
}

export function init(): void {
  surServeur("customPacket", (userId, contenuJson) => {
    let contenu: any;
    try {
      contenu = JSON.parse(contenuJson);
    } catch {
      return;
    }
    if (contenu?.customPacketType !== "loginWithSkympIo") return;
    if (connectes.has(userId)) return; // déjà traité
    attendrePersonnage(userId, mp.getUserGuid(userId), 60);
  });

  surServeur("disconnect", (userId) => {
    const c = connectes.get(userId);
    if (!c) return;
    connectes.delete(userId);
    journal("connexions", `Déconnexion : ${nomDe(c.acteur)} (profil ${c.info.profileId}, slot ${userId})`);
    for (const f of aLaDeconnexion) {
      try {
        f(c.acteur, c.info);
      } catch (e) {
        journal("connexions", `Erreur dans un module à la déconnexion de ${idTexte(c.acteur)} : ${e}`);
      }
    }
  });
}

/**
 * À appeler une fois que TOUS les modules sont initialisés : prévient les
 * modules pour les joueurs déjà connectés (cas du rechargement à chaud).
 */
export function demarrer(): void {
  for (const acteur of joueursEnLigne()) {
    const userId = userDe(acteur);
    if (userId === null) continue;
    prevenir(acteur, {
      userId,
      profileId: profilDe(acteur),
      ip: mp.getUserIp(userId),
      rechargement: true,
    });
  }
}
