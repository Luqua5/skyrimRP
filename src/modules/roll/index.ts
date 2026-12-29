/**
 * modules/roll — Lancer de dé.
 *
 * Le joueur appuie sur une touche (F7 par défaut), le SERVEUR tire le dé, puis
 * le résultat s'affiche en notification chez le joueur.
 *
 * Le tirage se fait côté serveur : le client demande, il ne décide pas.
 */

import { config } from "../../config";
import { evenementClient } from "../../core/evenements";
import { journal } from "../../core/journal";

/** Ce qu'on enregistre sur le joueur à chaque lancer. */
interface Jet {
  resultat: number;
  /** Moment du lancer. Sert au client à repérer un NOUVEAU lancer. */
  date: number;
  name: string;
}

export function init(): void {
  // 1. La propriété "roll_dernierJet", stockée sur chaque joueur.
  //    Quand le serveur la modifie, `updateOwner` s'exécute chez le joueur.
  mp.makeProperty("roll_dernierJet", {
    isVisibleByOwner: true,
    isVisibleByNeighbors: true,
    // Code exécuté CHEZ LE JOUEUR (texte). N'affiche la notification que pour
    // un nouveau lancer, pas à la connexion ni à chaque mise à jour.
    updateOwner: `
      if (!ctx.value) {
        ctx.state.dateRoll = null;
        return;
      }
      if (ctx.state.dateRoll !== ctx.value.date && ctx.state.dateRoll !== undefined) {
        ctx.sp.Debug.notification("Le résultat est : " + ctx.value.resultat);
      }
      ctx.state.dateRoll = ctx.value.date;
    `,
    updateNeighbor: `
      if (!ctx.value) {
        ctx.state.dateRoll = null;
        return;
      }
      const nouveauJet = ctx.state.dateRoll !== ctx.value.date && ctx.state.dateRoll !== undefined;
      // ctx.refr peut être undefined si le personnage n'est pas encore chargé.
      // La distance n'est calculée qu'au moment d'un nouveau jet, pas à chaque frame.
      if (nouveauJet && ctx.refr) {
        const distance = ctx.sp.Game.getPlayer().getDistance(ctx.refr);
        if (distance < 70) {
          ctx.sp.Debug.notification("Le résultat de " + ctx.value.name + " est : " + ctx.value.resultat);
        }
      }
      ctx.state.dateRoll = ctx.value.date;
    `,
  });

  // 2. L'événement envoyé par le joueur quand il appuie sur la touche.
  evenementClient(
    "_roll_demande",
    // Code exécuté CHEZ LE JOUEUR (texte). ${...} insère la valeur de config
    // dans le texte avant de l'envoyer.
    `
      ctx.sp.on("update", () => {
        const appuye = ctx.sp.Input.isKeyPressed(${config.roll.touche});
        if (appuye && !ctx.state.rollToucheAppuyee) {
          ctx.sendEvent();
        }
        ctx.state.rollToucheAppuyee = appuye;
      });
    `,
    // Exécuté SUR LE SERVEUR.
    (acteurId) => {
      const resultat = Math.floor(Math.random() * config.roll.faces) + 1;
      const name  = acteurId.toString(16);
      journal("roll", `${name} lance un dé : ${resultat}`);

      const jet: Jet = { resultat, date: Date.now(), name};
      mp.set(acteurId, "roll_dernierJet", jet);
    }
  );
}
