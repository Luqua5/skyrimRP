/**
 * modules/villes — Choisir sa ville (point de départ et de réapparition).
 *
 * LES VILLES
 *   Elles sont dans rp-donnees/villes.json, vide au départ. Un admin les crée
 *   en jeu : il se place à l'endroit voulu (devant le temple, l'auberge...)
 *   et tape /ville-ajouter Blancherive. Pas de coordonnées à chercher.
 *
 * LES JOUEURS
 *   Un joueur sans ville voit s'ouvrir un panneau de choix dès qu'il arrive
 *   en jeu (après le chargement et la création du personnage). Il clique
 *   sur une ville.
 *   /ville            rouvre le panneau (pour changer de ville)
 *   /ville Blanche    choisit Blancherive sans le panneau (le début du nom suffit)
 *   Premier choix : le joueur y est téléporté. Ensuite : ça change seulement
 *   l'endroit où il réapparaît après une vraie mort (voir modules/mort).
 *
 * POURQUOI CÔTÉ SERVEUR (et pas dans un mod)
 *   Les villes sont des données du serveur : c'est lui qui téléporte. Avec un
 *   mod (.esp), il faudrait le Creation Kit, l'ajouter au kit de chaque
 *   joueur ET au serveur, et tout redistribuer à chaque déplacement de ville.
 *   Ici, un admin change une ville en jeu en 5 secondes, sans redémarrage.
 *
 * Le choix est gardé dans la propriété "private.rp_ville" du personnage
 * (sauvegardée par skymp, jamais envoyée aux clients).
 */

import { commande } from "../../core/commandes";
import { surConnexion } from "../../core/connexions";
import { journal } from "../../core/journal";
import { estAuSol, nomDe, positionDe, simplifier, teleporter } from "../../core/joueurs";
import { envoyerA, erreur, informer, surAction } from "../../core/messagerie";
import { ecrireJson, lireJson } from "../../core/stockage";
import { nettoyer } from "../chat";

interface Ville {
  nom: string;
  position: LocationalData;
}

interface FichierVilles {
  _aide?: string;
  villes: Ville[];
}

const FICHIER = "villes.json";
const PAR_DEFAUT: FichierVilles = {
  _aide: "Ne pas modifier à la main sans raison : utiliser /ville-ajouter et /ville-supprimer en jeu (admin).",
  villes: [],
};

const lire = (): FichierVilles => {
  const f = lireJson<FichierVilles>(FICHIER, PAR_DEFAUT);
  return { ...f, villes: f.villes ?? [] };
};

/** La ville dont le nom correspond au texte (nom exact, sinon début du nom). */
function trouverVille(villes: Ville[], texte: string): Ville | undefined {
  const t = simplifier(texte);
  return villes.find((v) => simplifier(v.nom) === t) ?? villes.find((v) => simplifier(v.nom).startsWith(t));
}

/** La ville choisie par le joueur, si elle existe encore. */
export function villeDe(acteur: FormId): Ville | undefined {
  const nom = mp.get(acteur, "private.rp_ville");
  if (typeof nom !== "string") return undefined;
  return lire().villes.find((v) => v.nom === nom);
}

/**
 * Où le joueur doit réapparaître après une vraie mort : sa ville, sinon le
 * point de réapparition de skymp (le point de départ du serveur).
 */
export function pointDeReapparition(acteur: FormId): LocationalData {
  return villeDe(acteur)?.position ?? mp.get(acteur, "spawnPoint");
}

const listeNoms = (villes: Ville[]) => villes.map((v) => v.nom).join(", ");

/** Ouvre (ou ferme) le panneau de choix chez le joueur. */
function panneau(acteur: FormId, ouvert: boolean): void {
  if (!ouvert) return envoyerA(acteur, { t: "villes", remplace: "villes", ouvert: false });
  envoyerA(acteur, {
    t: "villes",
    remplace: "villes",
    ouvert: true,
    villes: lire().villes.map((v) => v.nom),
    actuelle: villeDe(acteur)?.nom ?? null,
  });
}

/** Le joueur choisit `ville`. Premier choix : il y est téléporté. */
function choisir(acteur: FormId, ville: Ville): void {
  if (estAuSol(acteur)) return erreur(acteur, "Pas maintenant : tu es à terre.");

  const premierChoix = typeof mp.get(acteur, "private.rp_ville") !== "string";
  mp.set(acteur, "private.rp_ville", ville.nom);
  mp.set(acteur, "spawnPoint", ville.position);
  journal("villes", `${nomDe(acteur)} choisit ${ville.nom}${premierChoix ? " (premier choix, téléporté)" : ""}`);
  panneau(acteur, false);

  if (premierChoix) {
    teleporter(acteur, ville.position);
    informer(acteur, `Bienvenue à ${ville.nom} !`);
  } else {
    informer(acteur, `Tu réapparaîtras désormais à ${ville.nom}.`);
  }
}

export function init(): void {
  surConnexion((acteur, info) => {
    if (info.rechargement) return;
    const ville = villeDe(acteur);
    if (ville) {
      // Au cas où un admin a déplacé la ville depuis la dernière connexion.
      mp.set(acteur, "spawnPoint", ville.position);
      return;
    }
    if (lire().villes.length) informer(acteur, "Bienvenue ! Choisis ta ville de départ (/ville pour rouvrir le choix).");
  });

  // Le joueur est vraiment en jeu (voir core/messagerie.ts) : sans ville, on lui propose de choisir.
  surAction("en-jeu", (acteur) => {
    if (!villeDe(acteur) && lire().villes.length) panneau(acteur, true);
  });

  // Un clic dans le panneau.
  surAction("ville-choisir", (acteur, action) => {
    if (typeof action.nom !== "string") return;
    const ville = lire().villes.find((v) => v.nom === action.nom);
    if (!ville) return erreur(acteur, "Cette ville n'existe plus.");
    choisir(acteur, ville);
  });

  commande({
    nom: "ville",
    alias: ["villes"],
    usage: "/ville [nom]",
    aide: "Choisis ta ville (départ et réapparition après une mort).",
    executer: (acteur, _args, reste) => {
      const villes = lire().villes;
      if (!villes.length) return erreur(acteur, "Aucune ville n'est encore configurée par les admins.");
      if (!reste) return panneau(acteur, true);

      const ville = trouverVille(villes, reste);
      if (!ville) return erreur(acteur, `Ville inconnue. Villes : ${listeNoms(villes)}.`);
      choisir(acteur, ville);
    },
  });

  commande({
    nom: "ville-ajouter",
    usage: "/ville-ajouter nom",
    aide: "Crée (ou déplace) une ville à ta position actuelle.",
    admin: true,
    executer: (acteur, _args, reste) => {
      const nom = nettoyer(reste).slice(0, 40);
      if (!nom) return erreur(acteur, "Utilisation : /ville-ajouter nom");
      const f = lire();
      const position = positionDe(acteur);
      const existante = f.villes.find((v) => simplifier(v.nom) === simplifier(nom));
      if (existante) existante.position = position;
      else f.villes.push({ nom, position });
      ecrireJson(FICHIER, f);
      journal("villes", `${nomDe(acteur)} ${existante ? "déplace" : "crée"} la ville ${nom} : ${JSON.stringify(position)}`);
      informer(acteur, `Ville ${nom} ${existante ? "déplacée" : "créée"} à ta position.`);
    },
  });

  commande({
    nom: "ville-supprimer",
    usage: "/ville-supprimer nom",
    aide: "Supprime une ville (les joueurs qui l'avaient choisie devront rechoisir).",
    admin: true,
    executer: (acteur, _args, reste) => {
      const f = lire();
      const ville = trouverVille(f.villes, reste);
      if (!ville) return erreur(acteur, `Ville inconnue. Villes : ${listeNoms(f.villes)}.`);
      f.villes = f.villes.filter((v) => v !== ville);
      ecrireJson(FICHIER, f);
      journal("villes", `${nomDe(acteur)} supprime la ville ${ville.nom}`);
      informer(acteur, `Ville ${ville.nom} supprimée.`);
    },
  });

  commande({
    nom: "tpville",
    usage: "/tpville nom",
    aide: "Te téléporte dans une ville.",
    admin: true,
    executer: (acteur, _args, reste) => {
      const villes = lire().villes;
      const ville = trouverVille(villes, reste);
      if (!ville) return erreur(acteur, `Ville inconnue. Villes : ${listeNoms(villes)}.`);
      teleporter(acteur, ville.position);
      informer(acteur, `Téléporté à ${ville.nom}.`);
    },
  });
}
