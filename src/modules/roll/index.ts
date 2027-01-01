/**
 * modules/roll — Lancer de dé.
 *
 * /roll        lance un dé à config.roll.faces faces (6 par défaut)
 * /roll 20     lance un dé à 20 faces (jusqu'à config.roll.facesMax)
 * F7           raccourci pour /roll (config.roll.touche)
 *
 * Le tirage se fait côté SERVEUR : le client demande, il ne décide pas.
 * Le résultat s'affiche dans le chat du lanceur et des joueurs proches
 * (config.roll.distanceMax), et dans le journal du serveur.
 */

import { config } from "../../config";
import { commande } from "../../core/commandes";
import { evenementClient } from "../../core/evenements";
import { journal } from "../../core/journal";
import { nomDe, profilDe } from "../../core/joueurs";
import { envoyerAutour, erreur } from "../../core/messagerie";

/** acteur → heure de son dernier lancer (anti-spam : un client peut envoyer l'événement en boucle). */
const derniersLancers = new Map<FormId, number>();

/** Tire le dé et annonce le résultat autour du lanceur. */
function lancer(acteur: FormId, faces: number): void {
  const maintenant = Date.now();
  if (maintenant - (derniersLancers.get(acteur) ?? 0) < 2000) {
    return erreur(acteur, "Attends un peu avant de relancer.");
  }
  derniersLancers.set(acteur, maintenant);

  const resultat = Math.floor(Math.random() * faces) + 1;
  const txt = `🎲 ${nomDe(acteur)} lance un dé à ${faces} faces : ${resultat}`;
  const temoins = envoyerAutour(acteur, config.roll.distanceMax, { t: "roll", txt });
  journal("roll", `${txt}  (profil ${profilDe(acteur)}, vu par ${temoins.length - 1} autre(s))`);
}

export function init(): void {
  commande({
    nom: "roll",
    alias: ["des", "dé"],
    usage: "/roll [faces]",
    aide: `Lance un dé (${config.roll.faces} faces par défaut). Raccourci : F7.`,
    executer: (acteur, args) => {
      const faces = args[0] === undefined ? config.roll.faces : Number(args[0]);
      if (!Number.isInteger(faces) || faces < 2 || faces > config.roll.facesMax) {
        return erreur(acteur, `Le nombre de faces doit être un entier entre 2 et ${config.roll.facesMax}.`);
      }
      lancer(acteur, faces);
    },
  });

  // Le raccourci clavier : le code client surveille la touche et prévient le serveur.
  evenementClient(
    "_roll_demande",
    // Code exécuté CHEZ LE JOUEUR (texte). ${...} insère la valeur de config
    // dans le texte avant de l'envoyer.
    `
      ctx.sp.on("update", () => {
        if (ctx._expired) return; // remplacé par une version plus récente du gamemode
        // Pas de dé quand on écrit dans le chat (l'interface a le clavier).
        const appuye = ctx.sp.Input.isKeyPressed(${config.roll.touche}) && !ctx.sp.browser.isFocused();
        if (appuye && !ctx.state.rollToucheAppuyee) {
          ctx.sendEvent();
        }
        ctx.state.rollToucheAppuyee = appuye;
      });
    `,
    // Exécuté SUR LE SERVEUR.
    (acteur) => lancer(acteur, config.roll.faces)
  );
}
