/**
 * modules/artisanat — Empêcher de forger des armes et armures trop fortes.
 *
 * LES RÈGLES (config.ts)
 *   - config.artisanat.interdits : matériaux que personne ne peut forger
 *     (daedrique, ébonite, dragon, stalhrim par défaut) ;
 *   - config.metiers[].materiaux : matériaux réservés à un métier (le
 *     forgeron est seul à forger l'orque, le dwemer, l'elfique...) ;
 *   - tout le reste est libre (fer, acier, cuir, fourrure...).
 *   Les admins connectés (/admin) peuvent tout forger.
 *   /artisanat montre les règles aux joueurs.
 *
 * COMMENT ÇA MARCHE DANS SKYMP
 *   Le joueur fabrique l'objet dans SON jeu, puis prévient le serveur. Le
 *   serveur appelle mp.onCraft AVANT de retirer les ingrédients et de donner
 *   l'objet : renvoyer false annule (skymp5-server/cpp/server_guest_lib/
 *   gamemode_events/CraftEvent.cpp). Mais le jeu du joueur, lui, a déjà
 *   affiché l'objet : on lui renvoie donc l'inventaire du serveur, ce qui
 *   efface l'objet « fantôme » et rend les ingrédients.
 *
 * LIMITES
 *   Seule la fabrication est contrôlée : un objet trouvé ou acheté reste
 *   possible. L'amélioration (meule, établi) et l'enchantement ne passent
 *   pas par ce chemin.
 */

import { config } from "../../config";
import { commande } from "../../core/commandes";
import { ecouter } from "../../core/evenements";
import { infoObjet } from "../../core/inventaire";
import { journal } from "../../core/journal";
import { estEnLigne, nomDe, profilDe } from "../../core/joueurs";
import { erreur, informer } from "../../core/messagerie";
import { estAdmin } from "../../core/permissions";
import { plusTard } from "../../core/serveur";
import { metierDe } from "../metiers";
import { correspond, materiauxDe, nomMateriau } from "./materiaux";

/** Pourquoi `acteur` ne peut pas fabriquer `baseId`, ou null s'il peut. */
export function refusArtisanat(acteur: FormId, baseId: number): string | null {
  if (estAdmin(acteur)) return null;
  for (const m of materiauxDe(baseId)) {
    if (config.artisanat.interdits.some((r) => correspond(m, r))) {
      return `Les objets en ${nomMateriau(m)} ne peuvent pas être forgés sur ce serveur.`;
    }
    const metiers = config.metiers.filter((x) => x.materiaux.some((r) => correspond(m, r)));
    if (metiers.length && !metiers.includes(metierDe(acteur)!)) {
      return `Seuls les ${metiers.map((x) => x.nom.toLowerCase()).join(" et ")}s savent forger les objets en ${nomMateriau(m)}.`;
    }
  }
  return null;
}

/** Renvoie au joueur l'inventaire du serveur (efface ce que son jeu a fabriqué seul). */
function renvoyerInventaire(acteur: FormId): void {
  plusTard(200, () => {
    if (estEnLigne(acteur)) mp.set(acteur, "inventory", mp.get(acteur, "inventory"));
  });
}

export function init(): void {
  ecouter("onCraft", (acteur, baseId) => {
    const refus = refusArtisanat(acteur, baseId);
    if (!refus) return;
    erreur(acteur, refus);
    journal("artisanat", `${nomDe(acteur)} (profil ${profilDe(acteur)}) : fabrication refusée de ${infoObjet(baseId)?.editorId ?? baseId.toString(16)}`);
    renvoyerInventaire(acteur);
    return false;
  });

  commande({
    nom: "artisanat",
    alias: ["forge"],
    usage: "/artisanat",
    aide: "Ce que tu peux forger ou non.",
    executer: (acteur) => {
      const lignes = [
        `Interdit à tous : ${config.artisanat.interdits.map(nomMateriau).join(", ")}.`,
        ...config.metiers
          .filter((m) => m.materiaux.length)
          .map((m) => `Réservé aux ${m.nom.toLowerCase()}s : ${m.materiaux.map(nomMateriau).join(", ")}.`),
        "Tout le reste est libre (fer, acier, cuir, fourrure...).",
      ];
      informer(acteur, lignes.join("\n"));
    },
  });
}
