/**
 * modules/admin — Être admin, et les commandes d'admin.
 *
 * DEVENIR ADMIN
 *   1. Sur le VPS, édite rp-donnees/admins.json (créé au premier démarrage) :
 *        { "admins": [ { "nom": "Luqua", "profileId": 3, "motDePasse": "..." } ] }
 *      Le fichier est relu à chaque /admin : pas besoin de redémarrer.
 *   2. En jeu : /admin <motDePasse>. À refaire à chaque connexion.
 *   Avec la connexion Discord (modules/discord), ceux qui ont le rôle Admin
 *   sur le Discord tapent juste /admin, sans mot de passe.
 *   Il faut le bon profileId ET le bon mot de passe : en offlineMode,
 *   n'importe qui peut prendre ton profileId, mais pas ton mot de passe.
 *
 * LA CONSOLE (touche ²)
 *   - Les commandes que le serveur contrôle (additem, placeatme...) sont
 *     refusées par skymp sauf si `consoleCommandsAllowed` vaut true : on le
 *     met à true pour les admins seulement.
 *   - Les commandes de triche locales (tgm, tcl...) ne passent pas par le
 *     serveur : on les bloque chez le joueur (config.admin.consoleBloquee).
 *     Un tricheur avec un client modifié peut contourner ce blocage ; le
 *     journal reste là pour repérer les abus.
 */

import { config } from "../../config";
import { commande, joueurCible } from "../../core/commandes";
import { surConnexion, surDeconnexion } from "../../core/connexions";
import { evenementClient } from "../../core/evenements";
import { ajouterObjet, infoObjet } from "../../core/inventaire";
import { journal } from "../../core/journal";
import { estAuSol, nomDe, positionDe, profilDe, teleporter, userDe } from "../../core/joueurs";
import { envoyerA, envoyerATous, erreur, informer } from "../../core/messagerie";
import { aLeRoleAdmin, definirAdmin, estAdmin } from "../../core/permissions";
import { plusTard } from "../../core/serveur";
import { lireJson } from "../../core/stockage";
import { nettoyer } from "../chat";

interface FichierAdmins {
  _aide?: string;
  admins: { nom: string; profileId: number; motDePasse: string }[];
}

const ADMINS_PAR_DEFAUT: FichierAdmins = {
  _aide:
    "Un admin par ligne de 'admins'. profileId : celui de son skymp5-client-settings.txt. " +
    "motDePasse : à taper en jeu avec /admin <motDePasse>. Choisis un vrai mot de passe, " +
    "pas celui de tes autres comptes. Fichier relu à chaque /admin.",
  admins: [],
};

/** acteur → heures de ses derniers essais de mot de passe. */
const essais = new Map<FormId, number[]>();

/** Active ou coupe les droits admin d'un joueur, partout où ils comptent. */
function changerDroits(acteur: FormId, admin: boolean): void {
  definirAdmin(acteur, admin);
  mp.set(acteur, "consoleCommandsAllowed", admin); // console côté serveur (additem...)
  mp.set(acteur, "rp_admin", admin); // console côté client (tgm, tcl...)
}

/** Raccourci pour les commandes admin qui visent un joueur. */
function avecCible(acteur: FormId, texte: string | undefined, action: (cible: FormId) => void): void {
  const cible = joueurCible(acteur, texte);
  if (cible !== null) action(cible);
}

export function init(): void {
  // Chez le joueur : sait-il qu'il est admin ? (utilisé par le blocage de la console)
  mp.makeProperty("rp_admin", {
    isVisibleByOwner: true,
    isVisibleByNeighbors: false,
    updateOwner: `
      var rp = ctx.sp.storage.rp || (ctx.sp.storage.rp = {});
      rp.admin = ctx.value === true;
    `,
    updateNeighbor: "",
  });

  // Chez le joueur, une fois : remplace les commandes de triche de la console.
  // execute() renvoie true pour laisser le jeu exécuter la commande, false pour l'empêcher.
  evenementClient(
    "_rp_console",
    `
      var bloquees = ${JSON.stringify(config.admin.consoleBloquee)};
      for (var i = 0; i < bloquees.length; i++) {
        var commande = ctx.sp.findConsoleCommand(bloquees[i]);
        if (!commande) continue;
        commande.execute = function () {
          var rp = ctx.sp.storage.rp;
          if (rp && rp.admin === true) return true;
          ctx.sp.printConsole("Commande réservée aux admins du serveur.");
          return false;
        };
      }
    `,
    () => {} // le client n'envoie jamais cet événement
  );

  // À chaque connexion, personne n'est admin : il faut retaper /admin.
  // (consoleCommandsAllowed est sauvegardé avec le personnage : sans ça, il
  // resterait à true d'une session à l'autre.)
  surConnexion((acteur, info) => {
    if (info.rechargement) {
      mp.set(acteur, "rp_admin", estAdmin(acteur));
    } else {
      changerDroits(acteur, false);
    }
  });
  surDeconnexion((acteur) => {
    if (estAdmin(acteur)) changerDroits(acteur, false);
    essais.delete(acteur);
  });

  commande({
    nom: "admin",
    usage: "/admin [motDePasse]",
    aide: "Active tes droits d'admin.",
    sensible: true,
    executer: (acteur, args) => {
      const maintenant = Date.now();
      const recents = (essais.get(acteur) ?? []).filter((t) => maintenant - t < 60000);
      if (recents.length >= config.admin.essaisParMinute) {
        return erreur(acteur, "Trop d'essais. Réessaie dans une minute.");
      }
      recents.push(maintenant);
      essais.set(acteur, recents);

      // Rôle Admin sur le Discord du serveur (vérifié à la connexion) : pas de mot de passe.
      if (!args[0] && aLeRoleAdmin(acteur)) {
        changerDroits(acteur, true);
        journal("admin", `${nomDe(acteur)} (profil ${profilDe(acteur)}) passe admin (rôle Discord)`);
        return informer(acteur, "Droits d'admin activés jusqu'à ta déconnexion. /aide montre les commandes admin.");
      }

      const fichier = lireJson<FichierAdmins>("admins.json", ADMINS_PAR_DEFAUT);
      const profil = profilDe(acteur);
      const compte = (fichier.admins ?? []).find(
        (a) => a.profileId === profil && typeof a.motDePasse === "string" && a.motDePasse.length > 0 && a.motDePasse === args[0]
      );
      if (!compte) {
        journal("admin", `⚠️ Échec de /admin pour ${nomDe(acteur)} (profil ${profil})`);
        return erreur(acteur, "Refusé.");
      }
      changerDroits(acteur, true);
      journal("admin", `${nomDe(acteur)} (profil ${profil}, admin "${compte.nom}") passe admin`);
      informer(acteur, "Droits d'admin activés jusqu'à ta déconnexion. /aide montre les commandes admin.");
    },
  });

  commande({
    nom: "deadmin",
    usage: "/deadmin",
    aide: "Coupe tes droits d'admin.",
    admin: true,
    executer: (acteur) => {
      changerDroits(acteur, false);
      informer(acteur, "Droits d'admin coupés.");
    },
  });

  commande({
    nom: "tp",
    usage: "/tp joueur",
    aide: "Te téléporte à côté d'un joueur.",
    admin: true,
    executer: (acteur, args) =>
      avecCible(acteur, args[0], (cible) => {
        teleporter(acteur, positionDe(cible), 80);
        informer(acteur, `Téléporté vers ${nomDe(cible)}.`);
      }),
  });

  commande({
    nom: "amener",
    alias: ["bring"],
    usage: "/amener joueur",
    aide: "Téléporte un joueur à côté de toi.",
    admin: true,
    executer: (acteur, args) =>
      avecCible(acteur, args[0], (cible) => {
        teleporter(cible, positionDe(acteur), 80);
        informer(acteur, `${nomDe(cible)} a été amené.`);
        informer(cible, `Un admin t'a téléporté.`);
      }),
  });

  commande({
    nom: "kick",
    usage: "/kick joueur [raison]",
    aide: "Expulse un joueur (il peut revenir).",
    admin: true,
    executer: (acteur, args) =>
      avecCible(acteur, args[0], (cible) => {
        const raison = nettoyer(args.slice(1).join(" ")) || "aucune raison donnée";
        const userId = userDe(cible);
        if (userId === null) return erreur(acteur, "Ce joueur n'est plus connecté.");
        erreur(cible, `Tu vas être expulsé par un admin : ${raison}`);
        journal("admin", `${nomDe(acteur)} expulse ${nomDe(cible)} (profil ${profilDe(cible)}) : ${raison}`);
        informer(acteur, `${nomDe(cible)} expulsé.`);
        // Petit délai pour que le message ait le temps d'arriver.
        plusTard(1500, () => {
          if (userDe(cible) === userId) mp.kick(userId);
        });
      }),
  });

  commande({
    nom: "give",
    alias: ["donner-objet"],
    usage: "/give joueur idObjet [quantité]",
    aide: "Donne un objet. idObjet en hexadécimal, ex. f = septims, 12eb7 = épée en fer.",
    admin: true,
    executer: (acteur, args) =>
      avecCible(acteur, args[0], (cible) => {
        const texteId = (args[1] ?? "").replace(/^0x/i, "");
        const id = /^[0-9a-f]{1,8}$/i.test(texteId) ? parseInt(texteId, 16) : NaN;
        const n = args[2] === undefined ? 1 : Number(args[2]);
        if (!Number.isInteger(id)) return erreur(acteur, "Utilisation : /give joueur idObjet [quantité]");
        if (!Number.isInteger(n) || n < 1 || n > 100000) return erreur(acteur, "Quantité entre 1 et 100000.");
        const info = infoObjet(id);
        if (!info) return erreur(acteur, `${texteId} n'est pas un objet connu du serveur.`);
        ajouterObjet(cible, id, n);
        journal("admin", `${nomDe(acteur)} donne ${n} × ${info.editorId} (${texteId}) à ${nomDe(cible)}`);
        informer(acteur, `Donné ${n} × ${info.editorId} à ${nomDe(cible)}.`);
      }),
  });

  commande({
    nom: "soigner",
    alias: ["heal"],
    usage: "/soigner [joueur]",
    aide: "Remet la santé, la magie et la vigueur au maximum (toi par défaut).",
    admin: true,
    executer: (acteur, args) => {
      const cible = args[0] === undefined ? acteur : joueurCible(acteur, args[0]);
      if (cible === null) return;
      if (estAuSol(cible)) return erreur(acteur, `${nomDe(cible)} est à terre : utilise /reanimer.`);
      mp.set(cible, "percentages", { health: 1, magicka: 1, stamina: 1 });
      journal("admin", `${nomDe(acteur)} soigne ${nomDe(cible)}`);
      informer(acteur, `${nomDe(cible)} est soigné.`);
    },
  });

  commande({
    nom: "annonce",
    usage: "/annonce texte",
    aide: "Message à tout le serveur, mis en avant.",
    admin: true,
    executer: (acteur, _args, reste) => {
      const texte = nettoyer(reste);
      if (!texte) return erreur(acteur, "Utilisation : /annonce texte");
      envoyerATous({ t: "annonce", txt: `[Annonce] ${texte}` });
      journal("admin", `${nomDe(acteur)} annonce : ${texte}`);
    },
  });

  commande({
    nom: "position",
    alias: ["pos"],
    usage: "/position",
    aide: "Affiche ta position exacte (pour la config).",
    admin: true,
    executer: (acteur) => {
      const p = positionDe(acteur);
      const arrondi = (v: number[]) => v.map((x) => Math.round(x * 100) / 100);
      envoyerA(acteur, {
        t: "admin",
        txt: `Cellule/espace : ${p.cellOrWorldDesc} | pos : [${arrondi(p.pos).join(", ")}] | rot : [${arrondi(p.rot).join(", ")}]`,
      });
    },
  });
}
