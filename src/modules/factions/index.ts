/**
 * modules/factions — Factions et guildes, avec des rangs.
 *
 * LES JOUEURS
 *   Le chef et les officiers (les deux rangs du haut) recrutent : en
 *   regardant un joueur sans faction → [touche] Recruter dans <faction>.
 *   La recrue regarde le recruteur → [touche] Rejoindre <faction>.
 *   /faction                      ma faction, mon rang, les membres connectés
 *   /faction membres              tous les membres
 *   /faction quitter
 *   /faction promouvoir joueur    (chef) monte d'un rang, jusqu'à officier
 *   /faction retrograder joueur   (chef)
 *   /faction exclure joueur       (chef, ou officier pour un rang inférieur)
 *   /f texte                      canal hors-RP de la faction
 *   Entre membres d'une même faction, l'encadré montre le rang de l'autre.
 *   Les autres joueurs ne voient rien : une guilde peut rester secrète.
 *
 * LES ADMINS
 *   /factions                          liste des factions
 *   /factions creer Nom
 *   /factions supprimer Nom
 *   /factions chef joueur Nom          nomme le chef (ajoute le joueur si besoin)
 *   /factions retirer joueur           retire un joueur de sa faction
 *   /factions rangs Nom | R1, R2, R3   change les rangs (du plus bas au chef)
 *   /factions recharger                relit factions.json (après modif à la main)
 *
 * DONNÉES
 *   rp-donnees/factions.json, gardé en mémoire (il est lu très souvent par
 *   l'encadré). Le modifier à la main serveur arrêté, ou faire
 *   /factions recharger ensuite. Les membres sont repérés par profileId :
 *   on peut gérer un membre même quand il n'est pas connecté.
 */

import { config } from "../../config";
import { commande, joueurCible } from "../../core/commandes";
import { surConnexion, surDeconnexion } from "../../core/connexions";
import { detail, interaction, rafraichirTous } from "../../core/interactions";
import { journal } from "../../core/journal";
import { estAuSol, joueursEnLigne, nomDe, profilDe, simplifier } from "../../core/joueurs";
import { envoyerA, erreur, informer } from "../../core/messagerie";
import { annuler, Minuteur, plusTard } from "../../core/serveur";
import { ecrireJson, lireJson } from "../../core/stockage";
import { nettoyer } from "../chat";

interface Membre {
  profileId: number;
  /** Nom du personnage, mis à jour à chaque connexion. */
  nom: string;
  /** Indice dans `rangs` (0 = le plus bas). */
  rang: number;
}

interface Faction {
  nom: string;
  rangs: string[];
  membres: Membre[];
}

interface FichierFactions {
  _aide?: string;
  factions: Faction[];
}

const FICHIER = "factions.json";
const PAR_DEFAUT: FichierFactions = {
  _aide: "Géré en jeu avec /factions (admin) et /faction. À modifier à la main seulement serveur arrêté, ou faire /factions recharger.",
  factions: [],
};

let donnees: FichierFactions = { factions: [] };
/** Joueur invité → qui l'invite et dans quelle faction. */
const invitations = new Map<FormId, { de: FormId; faction: string; expiration: Minuteur }>();

function charger(): void {
  const f = lireJson<FichierFactions>(FICHIER, PAR_DEFAUT);
  donnees = { ...f, factions: Array.isArray(f.factions) ? f.factions : [] };
}

function sauver(): void {
  ecrireJson(FICHIER, donnees);
}

// ───────────────────────────────────────────────────────────────────────────
// Lecture (utilisable par les autres modules)
// ───────────────────────────────────────────────────────────────────────────

/** La faction d'un personnage et sa fiche de membre, ou null. */
export function factionDe(acteur: FormId): { faction: Faction; membre: Membre } | null {
  const profil = profilDe(acteur);
  if (profil < 0) return null;
  for (const faction of donnees.factions) {
    const membre = faction.membres.find((m) => m.profileId === profil);
    if (membre) return { faction, membre };
  }
  return null;
}

/** Le nom de rang d'un membre. */
export const nomRang = (f: Faction, m: Membre) => f.rangs[Math.min(m.rang, f.rangs.length - 1)] ?? "?";
const rangChef = (f: Faction) => f.rangs.length - 1;
const estChef = (f: Faction, m: Membre) => m.rang >= rangChef(f);
/** Chef et officiers (avant-dernier rang) peuvent recruter. */
const peutRecruter = (f: Faction, m: Membre) => m.rang >= rangChef(f) - 1;

function trouverFaction(texte: string): Faction | undefined {
  const t = simplifier(texte);
  if (!t) return undefined;
  return (
    donnees.factions.find((f) => simplifier(f.nom) === t) ??
    donnees.factions.find((f) => simplifier(f.nom).startsWith(t))
  );
}

/** Un membre de `f` d'après un texte : nom (même hors ligne), début du nom, ou #profileId. */
function trouverMembre(f: Faction, texte: string | undefined): Membre | undefined {
  if (!texte) return undefined;
  if (/^#\d+$/.test(texte)) return f.membres.find((m) => m.profileId === Number(texte.slice(1)));
  const t = simplifier(texte);
  return f.membres.find((m) => simplifier(m.nom) === t) ?? f.membres.find((m) => simplifier(m.nom).startsWith(t));
}

/** Les personnages connectés membres de `f`. */
function membresConnectes(f: Faction): FormId[] {
  const profils = new Set(f.membres.map((m) => m.profileId));
  return joueursEnLigne().filter((j) => profils.has(profilDe(j)));
}

/** Prévient tous les membres connectés. */
function annoncerFaction(f: Faction, txt: string): void {
  for (const j of membresConnectes(f)) envoyerA(j, { t: "faction", txt: `[${f.nom}] ${txt}` });
}

// ───────────────────────────────────────────────────────────────────────────
// Changements
// ───────────────────────────────────────────────────────────────────────────

function ajouter(f: Faction, acteur: FormId, rang: number): void {
  // Une seule faction à la fois.
  const avant = factionDe(acteur);
  if (avant) avant.faction.membres = avant.faction.membres.filter((m) => m !== avant.membre);
  f.membres.push({ profileId: profilDe(acteur), nom: nomDe(acteur), rang });
  sauver();
}

function retirer(f: Faction, m: Membre): void {
  f.membres = f.membres.filter((x) => x !== m);
  sauver();
}

function oublierInvitations(acteur: FormId): void {
  for (const [invite, inv] of invitations) {
    if (invite === acteur || inv.de === acteur) {
      annuler(inv.expiration);
      invitations.delete(invite);
    }
  }
}

/** `acteur` invite `cible` dans sa faction (déjà vérifié). */
function recruter(acteur: FormId, cible: FormId): void {
  const a = factionDe(acteur);
  if (!a || !peutRecruter(a.faction, a.membre)) return erreur(acteur, "Tu n'as pas le rang pour recruter.");
  if (factionDe(cible)) return erreur(acteur, `${nomDe(cible)} fait déjà partie d'une faction.`);
  const nomFaction = a.faction.nom;
  annuler(invitations.get(cible)?.expiration);
  invitations.set(cible, {
    de: acteur,
    faction: nomFaction,
    expiration: plusTard(config.factions.expirationInvitationSecondes * 1000, () => {
      if (invitations.get(cible)?.de !== acteur) return;
      invitations.delete(cible);
      rafraichirTous();
    }),
  });
  informer(cible, `${nomDe(acteur)} te propose de rejoindre « ${nomFaction} » : regarde ce personnage pour accepter.`);
  informer(acteur, `Invitation envoyée à ${nomDe(cible)}.`);
}

/** `acteur` accepte l'invitation de `recruteur`. */
function rejoindre(acteur: FormId, recruteur: FormId): void {
  const inv = invitations.get(acteur);
  if (!inv || inv.de !== recruteur) return erreur(acteur, "Aucune invitation de ce joueur.");
  oublierInvitations(acteur);
  const f = donnees.factions.find((x) => x.nom === inv.faction);
  if (!f) return erreur(acteur, "Cette faction n'existe plus.");
  if (factionDe(acteur)) return erreur(acteur, "Tu fais déjà partie d'une faction : quitte-la d'abord (/faction quitter).");
  ajouter(f, acteur, 0);
  journal("factions", `${nomDe(acteur)} (profil ${profilDe(acteur)}) rejoint ${f.nom}, recruté par ${nomDe(recruteur)}`);
  annoncerFaction(f, `${nomDe(acteur)} rejoint la faction (${f.rangs[0]}).`);
}

// ───────────────────────────────────────────────────────────────────────────
// Commandes
// ───────────────────────────────────────────────────────────────────────────

function commandeJoueur(acteur: FormId, args: string[]): void {
  const a = factionDe(acteur);
  const sous = (args[0] ?? "").toLowerCase();
  const cibleTexte = args.slice(1).join(" ");

  if (sous === "rejoindre") {
    const inv = invitations.get(acteur);
    if (!inv) return erreur(acteur, "Aucune invitation en attente.");
    return rejoindre(acteur, inv.de);
  }
  if (!a) return informer(acteur, "Tu ne fais partie d'aucune faction.");
  const { faction: f, membre: moi } = a;

  switch (sous) {
    case "": {
      const connectes = membresConnectes(f).map((j) => nomDe(j)).join(", ");
      return informer(acteur, `${f.nom} — ton rang : ${nomRang(f, moi)}. Membres connectés : ${connectes || "aucun"}.`);
    }
    case "membres": {
      const enLigne = new Set(membresConnectes(f).map(profilDe));
      const lignes = [...f.membres]
        .sort((x, y) => y.rang - x.rang)
        .map((m) => `${m.nom} — ${nomRang(f, m)}${enLigne.has(m.profileId) ? " (connecté)" : ""}`);
      return informer(acteur, [`${f.nom} (${f.membres.length} membres) :`, ...lignes].join("\n"));
    }
    case "quitter": {
      retirer(f, moi);
      journal("factions", `${nomDe(acteur)} quitte ${f.nom}`);
      informer(acteur, `Tu as quitté « ${f.nom} ».`);
      annoncerFaction(f, `${nomDe(acteur)} a quitté la faction.`);
      if (!f.membres.some((m) => estChef(f, m))) journal("factions", `⚠️ ${f.nom} n'a plus de chef (/factions chef)`);
      return;
    }
    case "recruter": {
      const cible = joueurCible(acteur, cibleTexte);
      if (cible === null) return;
      if (cible === acteur) return erreur(acteur, "Tu fais déjà partie de ta faction.");
      return recruter(acteur, cible);
    }
    case "promouvoir":
    case "retrograder":
    case "rétrograder":
    case "exclure": {
      const m = trouverMembre(f, cibleTexte);
      if (!m) return erreur(acteur, `Aucun membre de ta faction ne correspond à « ${cibleTexte} ».`);
      if (m === moi) return erreur(acteur, "Pas sur toi-même.");
      // Le chef gère tout le monde sous lui ; un officier peut seulement exclure les rangs inférieurs.
      const autorise = estChef(f, moi) ? m.rang < moi.rang : sous === "exclure" && peutRecruter(f, moi) && m.rang < moi.rang;
      if (!autorise) return erreur(acteur, "Tu n'as pas le rang pour ça.");

      if (sous === "exclure") {
        retirer(f, m);
        journal("factions", `${nomDe(acteur)} exclut ${m.nom} de ${f.nom}`);
        return annoncerFaction(f, `${m.nom} a été exclu par ${nomDe(acteur)}.`);
      }
      const nouveau = sous === "promouvoir" ? m.rang + 1 : m.rang - 1;
      // Un seul chef, nommé par un admin : on monte au plus jusqu'à officier.
      if (nouveau >= rangChef(f)) return erreur(acteur, `${m.nom} est déjà au rang le plus haut possible (un admin peut nommer un nouveau chef).`);
      if (nouveau < 0) return erreur(acteur, `${m.nom} est déjà au rang le plus bas.`);
      m.rang = nouveau;
      sauver();
      journal("factions", `${nomDe(acteur)} passe ${m.nom} au rang ${nomRang(f, m)} (${f.nom})`);
      return annoncerFaction(f, `${m.nom} est maintenant ${nomRang(f, m)}.`);
    }
    default:
      return erreur(acteur, "Utilisation : /faction [membres | quitter | recruter joueur | rejoindre | promouvoir joueur | retrograder joueur | exclure joueur]");
  }
}

function commandeAdmin(acteur: FormId, args: string[], reste: string): void {
  const sous = (args[0] ?? "").toLowerCase();
  const apres = reste.slice(args[0]?.length ?? 0).trim();

  switch (sous) {
    case "": {
      if (!donnees.factions.length) return informer(acteur, "Aucune faction. /factions creer Nom");
      const lignes = donnees.factions.map((f) => {
        const chefs = f.membres.filter((m) => estChef(f, m)).map((m) => m.nom).join(", ") || "aucun chef";
        return `${f.nom} — ${f.membres.length} membre(s), chef : ${chefs}. Rangs : ${f.rangs.join(", ")}`;
      });
      return informer(acteur, ["Factions :", ...lignes].join("\n"));
    }
    case "creer":
    case "créer": {
      const nom = nettoyer(apres).slice(0, 50);
      if (!nom) return erreur(acteur, "Utilisation : /factions creer Nom");
      if (donnees.factions.some((f) => simplifier(f.nom) === simplifier(nom))) return erreur(acteur, "Cette faction existe déjà.");
      donnees.factions.push({ nom, rangs: [...config.factions.rangsParDefaut], membres: [] });
      sauver();
      journal("factions", `${nomDe(acteur)} crée la faction ${nom}`);
      return informer(acteur, `Faction « ${nom} » créée. Nomme son chef : /factions chef joueur ${nom}`);
    }
    case "supprimer": {
      const f = trouverFaction(apres);
      if (!f) return erreur(acteur, "Faction inconnue.");
      annoncerFaction(f, "La faction a été dissoute.");
      donnees.factions = donnees.factions.filter((x) => x !== f);
      sauver();
      journal("factions", `${nomDe(acteur)} supprime la faction ${f.nom}`);
      return informer(acteur, `Faction « ${f.nom} » supprimée.`);
    }
    case "chef": {
      const cible = joueurCible(acteur, args[1]);
      if (cible === null) return;
      const f = trouverFaction(args.slice(2).join(" "));
      if (!f) return erreur(acteur, "Utilisation : /factions chef joueur NomDeLaFaction");
      const actuelle = factionDe(cible);
      if (actuelle?.faction === f) actuelle.membre.rang = rangChef(f);
      else ajouter(f, cible, rangChef(f));
      sauver();
      journal("factions", `${nomDe(acteur)} nomme ${nomDe(cible)} chef de ${f.nom}`);
      informer(cible, `Tu es maintenant ${nomRang(f, factionDe(cible)!.membre)} de « ${f.nom} ».`);
      return informer(acteur, `${nomDe(cible)} est chef de « ${f.nom} ».`);
    }
    case "retirer": {
      const cible = joueurCible(acteur, args[1]);
      if (cible === null) return;
      const a = factionDe(cible);
      if (!a) return erreur(acteur, `${nomDe(cible)} n'a pas de faction.`);
      retirer(a.faction, a.membre);
      journal("factions", `${nomDe(acteur)} retire ${nomDe(cible)} de ${a.faction.nom}`);
      informer(cible, `Tu ne fais plus partie de « ${a.faction.nom} ».`);
      return informer(acteur, `${nomDe(cible)} retiré de « ${a.faction.nom} ».`);
    }
    case "rangs": {
      const [nomFaction, liste] = apres.split("|").map((x) => x.trim());
      const f = trouverFaction(nomFaction ?? "");
      const rangs = (liste ?? "").split(",").map((r) => nettoyer(r).slice(0, 30)).filter(Boolean);
      if (!f || rangs.length < 2) return erreur(acteur, "Utilisation : /factions rangs Nom | Recrue, Membre, Officier, Chef (au moins 2)");
      // Les chefs restent chefs, les autres gardent leur rang s'il existe encore.
      const ancienChef = rangChef(f);
      f.rangs = rangs;
      for (const m of f.membres) m.rang = m.rang >= ancienChef ? rangChef(f) : Math.min(m.rang, rangChef(f) - 1);
      sauver();
      journal("factions", `${nomDe(acteur)} change les rangs de ${f.nom} : ${rangs.join(", ")}`);
      return informer(acteur, `Rangs de « ${f.nom} » : ${rangs.join(", ")}.`);
    }
    case "recharger": {
      charger();
      return informer(acteur, `factions.json relu : ${donnees.factions.length} faction(s).`);
    }
    default:
      return erreur(acteur, "Utilisation : /factions [creer | supprimer | chef | retirer | rangs | recharger]");
  }
}

export function init(): void {
  charger();

  // ── L'encadré ──
  detail({
    sur: "cible",
    texte: (acteur, cible) => {
      const a = factionDe(acteur);
      const c = factionDe(cible);
      return a && c && a.faction === c.faction ? `${nomRang(c.faction, c.membre)} — ${c.faction.nom}` : null;
    },
  });
  interaction({
    id: "faction-recruter",
    sur: "cible",
    proposer: (acteur, cible) => {
      const a = factionDe(acteur);
      if (!a || !peutRecruter(a.faction, a.membre) || factionDe(cible) || estAuSol(acteur) || estAuSol(cible)) return null;
      if (invitations.get(cible)?.de === acteur) return { libelle: "Invitation envoyée", inactif: true };
      return `Recruter dans ${a.faction.nom}`;
    },
    executer: recruter,
  });
  interaction({
    id: "faction-rejoindre",
    sur: "cible",
    proposer: (acteur, cible) => {
      const inv = invitations.get(acteur);
      return inv?.de === cible && !factionDe(acteur) ? `Rejoindre ${inv.faction}` : null;
    },
    executer: rejoindre,
  });

  // Le nom du personnage peut changer : on le garde à jour pour les listes.
  surConnexion((acteur) => {
    const a = factionDe(acteur);
    if (a && a.membre.nom !== nomDe(acteur)) {
      a.membre.nom = nomDe(acteur);
      sauver();
    }
  });
  surDeconnexion(oublierInvitations);

  commande({
    nom: "faction",
    usage: "/faction [membres | quitter | promouvoir | retrograder | exclure]",
    aide: "Ta faction : rang, membres, gestion (chef et officiers).",
    executer: (acteur, args) => commandeJoueur(acteur, args),
  });

  commande({
    nom: "f",
    usage: "/f texte",
    aide: "Message hors-RP aux membres connectés de ta faction.",
    executer: (acteur, _args, reste) => {
      const a = factionDe(acteur);
      if (!a) return erreur(acteur, "Tu ne fais partie d'aucune faction.");
      const texte = nettoyer(reste);
      if (!texte) return erreur(acteur, "Utilisation : /f texte");
      journal("factions", `[${a.faction.nom}] ${nomDe(acteur)} : ${texte}`);
      annoncerFaction(a.faction, `${nomDe(acteur)} : ${texte}`);
    },
  });

  commande({
    nom: "factions",
    usage: "/factions [creer | supprimer | chef | retirer | rangs | recharger] ...",
    aide: "Gérer les factions. Sans argument : la liste.",
    admin: true,
    executer: commandeAdmin,
  });
}
