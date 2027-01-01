/**
 * modules/mort — À terre, relevé, ou vraiment mort.
 *
 * QUAND UN JOUEUR TOMBE À 0 PV
 *   Il est « à terre » (assommé) au lieu de réapparaître tout de suite.
 *   Ensuite, au choix (touches : voir core/interactions.ts) :
 *     - un joueur proche le regarde : [G] Relever, ou [H] Achever (maintenir) ;
 *     - la victime voit le temps restant, et peut maintenir [G] pour
 *       abandonner (après config.mort.mourirApresSecondes) ;
 *     - /reanimer joueur (admin) relève n'importe qui, en pleine forme.
 *   Sans rien de tout ça, au bout de config.mort.dureeAuSolSecondes :
 *     finDuDelai "reveil" → il reprend connaissance sur place ;
 *     finDuDelai "mort"   → vraie mort.
 *   Commandes de secours (cachées) : /relever, /achever, /mourir.
 *
 * VRAIE MORT
 *   Le joueur réapparaît dans sa ville (modules/villes), après
 *   config.mort.delaiReapparitionSecondes.
 *
 * COMMENT ÇA MARCHE DANS SKYMP
 *   Quand un acteur meurt, skymp appelle mp.onDeath, puis lance sa
 *   réapparition automatique (après `spawnDelay`). Si onDeath renvoie
 *   false, cette réapparition n'a pas lieu : l'acteur reste mort, et c'est
 *   nous qui décidons. `mp.set(acteur, "isDead", false)` le relève sur place.
 *   (skymp5-server/cpp/server_guest_lib/MpActor.cpp et gamemode_events/DeathEvent.cpp)
 *
 * DÉCONNEXION À TERRE
 *   skymp relève automatiquement un personnage mort à la connexion suivante,
 *   dans sa ville. Se déconnecter à terre revient donc à mourir.
 */

import { config } from "../../config";
import { commande, joueurCible } from "../../core/commandes";
import { surConnexion, surDeconnexion } from "../../core/connexions";
import { ecouter } from "../../core/evenements";
import { detail, interaction } from "../../core/interactions";
import { journal } from "../../core/journal";
import { distanceEntre, estAuSol, estEnLigne, estUnJoueur, joueursEnLigne, nomDe, profilDe, teleporter } from "../../core/joueurs";
import { envoyerAutour, erreur, informer } from "../../core/messagerie";
import { annuler, Minuteur, plusTard } from "../../core/serveur";
import { pointDeReapparition, villeDe } from "../villes";

interface AuSol {
  depuis: number;
  /** Quand le minuteur en cours se déclenchera (réveil, ou réapparition). */
  fin: number;
  minuteur: Minuteur;
  /** true pendant les quelques secondes entre la vraie mort et la réapparition. */
  mort: boolean;
}

const auSol = new Map<FormId, AuSol>();

/** Annonce un évènement aux joueurs proches (comme un /me automatique). */
function annoncer(acteur: FormId, txt: string): void {
  envoyerAutour(acteur, config.chat.distances.action, { t: "mort", txt });
}

/** Est-il à terre et encore secourable ? */
const secourable = (acteur: FormId) => auSol.get(acteur)?.mort === false;

/** `acteur` peut-il relever ou achever `cible` ? */
const peutIntervenir = (acteur: FormId, cible: FormId) =>
  secourable(cible) && !estAuSol(acteur) && distanceEntre(acteur, cible) <= config.mort.distanceInteraction;

/** Secondes avant de pouvoir abandonner (0 = maintenant). */
function attenteAbandon(etat: AuSol): number {
  return Math.max(0, Math.ceil(config.mort.mourirApresSecondes - (Date.now() - etat.depuis) / 1000));
}

/** 272 → "4 min 32", 300 → "5 min", 45 → "45 s". */
function duree(secondes: number): string {
  const s = Math.max(0, Math.ceil(secondes));
  if (s < 60) return `${s} s`;
  const reste = s % 60;
  return `${Math.floor(s / 60)} min${reste ? ` ${String(reste).padStart(2, "0")}` : ""}`;
}

function mettreAuSol(acteur: FormId): void {
  annuler(auSol.get(acteur)?.minuteur);
  const ms = config.mort.dureeAuSolSecondes * 1000;
  auSol.set(acteur, {
    depuis: Date.now(),
    fin: Date.now() + ms,
    mort: false,
    minuteur: plusTard(ms, () => finDuDelai(acteur)),
  });
}

/** Relève sur place, avec `sante` (0 à 1) en santé, magie et vigueur. */
function relever(acteur: FormId, sante: number): void {
  annuler(auSol.get(acteur)?.minuteur);
  auSol.delete(acteur);
  mp.set(acteur, "isDead", false);
  mp.set(acteur, "percentages", { health: sante, magicka: sante, stamina: sante });
}

/** Vraie mort : réapparition dans sa ville après un court délai. */
function mourirVraiment(acteur: FormId, message: string): void {
  annuler(auSol.get(acteur)?.minuteur);
  const delai = config.mort.delaiReapparitionSecondes;
  const ville = villeDe(acteur);
  informer(acteur, `${message} Tu réapparaîtras ${ville ? `à ${ville.nom}` : "au point de départ"} dans ${delai} s.`);

  auSol.set(acteur, {
    depuis: auSol.get(acteur)?.depuis ?? Date.now(),
    fin: Date.now() + delai * 1000,
    mort: true,
    minuteur: plusTard(delai * 1000, () => {
      auSol.delete(acteur);
      // Déconnecté entre-temps (skymp s'en chargera à la reconnexion), ou réanimé par un admin.
      if (!estEnLigne(acteur) || !estAuSol(acteur)) return;
      mp.set(acteur, "isDead", false);
      teleporter(acteur, pointDeReapparition(acteur));
      journal("mort", `${nomDe(acteur)} réapparaît${ville ? ` à ${ville.nom}` : ""}`);
    }),
  });
}

function finDuDelai(acteur: FormId): void {
  if (!secourable(acteur) || !estEnLigne(acteur)) return;
  if (config.mort.finDuDelai === "mort") {
    annoncer(acteur, `* ${nomDe(acteur)} succombe à ses blessures.`);
    journal("mort", `${nomDe(acteur)} meurt (délai écoulé)`);
    mourirVraiment(acteur, "Personne n'est venu te secourir.");
  } else {
    relever(acteur, config.mort.santeAuRelevement);
    annoncer(acteur, `* ${nomDe(acteur)} reprend connaissance.`);
    informer(acteur, "Tu reprends connaissance.");
    journal("mort", `${nomDe(acteur)} reprend connaissance (délai écoulé)`);
  }
}

/** `acteur` relève `cible` (déjà vérifié : peutIntervenir). */
function releverPar(acteur: FormId, cible: FormId): void {
  relever(cible, config.mort.santeAuRelevement);
  annoncer(cible, `* ${nomDe(acteur)} aide ${nomDe(cible)} à se relever.`);
  journal("mort", `${nomDe(acteur)} relève ${nomDe(cible)}`);
}

/** `acteur` achève `cible` (déjà vérifié : peutIntervenir). */
function achever(acteur: FormId, cible: FormId): void {
  annoncer(cible, `* ${nomDe(acteur)} achève ${nomDe(cible)}.`);
  journal("mort", `${nomDe(acteur)} (profil ${profilDe(acteur)}) achève ${nomDe(cible)} (profil ${profilDe(cible)})`);
  mourirVraiment(cible, `${nomDe(acteur)} t'a achevé.`);
}

/** La victime abandonne (déjà vérifié : à terre depuis assez longtemps). */
function abandonner(acteur: FormId): void {
  annoncer(acteur, `* ${nomDe(acteur)} succombe à ses blessures.`);
  journal("mort", `${nomDe(acteur)} choisit de mourir`);
  mourirVraiment(acteur, "Tu succombes à tes blessures.");
}

/**
 * La cible d'un /relever ou /achever : le joueur nommé, ou sinon le joueur
 * à terre le plus proche. Vérifie la distance. Prévient `acteur` si échec.
 */
function cibleProche(acteur: FormId, texte: string | undefined): FormId | null {
  if (estAuSol(acteur)) {
    erreur(acteur, "Tu es toi-même à terre.");
    return null;
  }
  const max = config.mort.distanceInteraction;
  let cible: FormId | null;
  if (texte) {
    cible = joueurCible(acteur, texte);
    if (cible === null) return null;
  } else {
    const proches = joueursEnLigne()
      .filter((j) => j !== acteur && secourable(j))
      .map((j) => ({ j, d: distanceEntre(acteur, j) }))
      .filter((x) => x.d <= max)
      .sort((a, b) => a.d - b.d);
    if (!proches.length) {
      erreur(acteur, "Personne n'est à terre près de toi.");
      return null;
    }
    cible = proches[0].j;
  }
  if (!secourable(cible)) {
    erreur(acteur, `${nomDe(cible)} n'est pas à terre.`);
    return null;
  }
  if (distanceEntre(acteur, cible) > max) {
    erreur(acteur, `${nomDe(cible)} est trop loin.`);
    return null;
  }
  return cible;
}

export function init(): void {
  ecouter("onDeath", (acteur, tueur) => {
    // Les PNJ (s'ils sont activés) gardent le comportement normal de skymp.
    if (!estUnJoueur(acteur) || !estEnLigne(acteur)) return;

    mettreAuSol(acteur);
    const parQui = tueur && tueur !== acteur ? `, frappé par ${nomDe(tueur)} (profil ${profilDe(tueur)})` : "";
    journal("mort", `${nomDe(acteur)} (profil ${profilDe(acteur)}) est à terre${parQui}`);
    annoncer(acteur, `* ${nomDe(acteur)} s'effondre.`);
    informer(acteur, "Tu es à terre. Un joueur proche peut te relever.");
    return false; // empêche la réapparition automatique de skymp
  });

  // ── Ce que voit un joueur qui regarde quelqu'un à terre ──
  detail({
    sur: "cible",
    texte: (_acteur, cible) => (secourable(cible) ? "À terre" : null),
  });
  interaction({
    id: "relever",
    sur: "cible",
    proposer: (acteur, cible) => (peutIntervenir(acteur, cible) ? "Relever" : null),
    executer: releverPar,
  });
  interaction({
    id: "achever",
    sur: "cible",
    maintenir: true,
    proposer: (acteur, cible) => (peutIntervenir(acteur, cible) ? "Achever" : null),
    executer: achever,
  });

  // ── Ce que voit la victime (prioritaire : passe avant tout le reste) ──
  detail({
    sur: "soi",
    prioritaire: true,
    texte: (acteur) => {
      const etat = auSol.get(acteur);
      if (!etat) return null;
      const reste = duree((etat.fin - Date.now()) / 1000);
      if (etat.mort) return `Tu es mort. Réapparition dans ${reste}.`;
      return config.mort.finDuDelai === "mort"
        ? `Tu es à terre. Sans aide, tu succomberas dans ${reste}.`
        : `Tu es à terre. Tu reprendras connaissance dans ${reste}.`;
    },
  });
  interaction({
    id: "abandonner",
    sur: "soi",
    prioritaire: true,
    maintenir: true,
    proposer: (acteur) => {
      const etat = auSol.get(acteur);
      if (!etat || etat.mort) return null;
      const attente = attenteAbandon(etat);
      if (attente > 0) return { libelle: `Abandonner (possible dans ${duree(attente)})`, inactif: true };
      const ville = villeDe(acteur);
      return `Abandonner et réapparaître ${ville ? `à ${ville.nom}` : "au point de départ"}`;
    },
    executer: abandonner,
  });

  surConnexion((acteur, info) => {
    // Délai de réapparition de skymp (utilisé seulement si on se reconnecte mort).
    mp.set(acteur, "spawnDelay", config.mort.delaiReapparitionSecondes);
    if (!estAuSol(acteur)) return;
    if (info.rechargement) {
      // Le gamemode a été rechargé : on reprend le joueur à terre, minuteur remis à zéro.
      mettreAuSol(acteur);
    } else {
      informer(acteur, "Tu t'étais déconnecté à terre : tu vas réapparaître dans ta ville.");
    }
  });

  surDeconnexion((acteur) => {
    annuler(auSol.get(acteur)?.minuteur);
    auSol.delete(acteur);
  });

  // Commandes de secours : mêmes actions que les touches, si l'interface ne marche pas.
  commande({
    nom: "relever",
    usage: "/relever [joueur]",
    aide: "Aide un joueur à terre à se relever (le plus proche par défaut).",
    cachee: true,
    executer: (acteur, args) => {
      const cible = cibleProche(acteur, args[0]);
      if (cible !== null) releverPar(acteur, cible);
    },
  });

  commande({
    nom: "achever",
    usage: "/achever [joueur]",
    aide: "Achève un joueur à terre (le plus proche par défaut) : il réapparaîtra dans sa ville.",
    cachee: true,
    executer: (acteur, args) => {
      const cible = cibleProche(acteur, args[0]);
      if (cible !== null) achever(acteur, cible);
    },
  });

  commande({
    nom: "mourir",
    usage: "/mourir",
    aide: "Quand tu es à terre : abandonner et réapparaître dans ta ville.",
    cachee: true,
    executer: (acteur) => {
      const etat = auSol.get(acteur);
      if (!etat || etat.mort) return erreur(acteur, "Tu n'es pas à terre.");
      const attente = attenteAbandon(etat);
      if (attente > 0) return erreur(acteur, `Attends encore ${attente} s : quelqu'un peut venir t'aider.`);
      abandonner(acteur);
    },
  });

  commande({
    nom: "reanimer",
    usage: "/reanimer joueur",
    aide: "Relève un joueur à terre ou mort, en pleine forme.",
    admin: true,
    executer: (acteur, args) => {
      const cible = joueurCible(acteur, args[0]);
      if (cible === null) return;
      if (!estAuSol(cible)) return erreur(acteur, `${nomDe(cible)} n'est pas à terre.`);
      relever(cible, 1);
      informer(cible, "Un admin t'a réanimé.");
      informer(acteur, `${nomDe(cible)} réanimé.`);
      journal("admin", `${nomDe(acteur)} réanime ${nomDe(cible)}`);
    },
  });
}
