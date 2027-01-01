/**
 * modules/chat — Parler, et les commandes RP de base.
 *
 * Entrée ouvre le chat. Un message sans "/" est dit à voix normale : seuls
 * les joueurs proches l'entendent (config.chat.distances).
 *
 *   texte            parler (~20 m)
 *   /c texte         chuchoter (~3,5 m)
 *   /cr texte        crier (~60 m)
 *   /me action       * Luqua sort son épée
 *   /do description  * La porte est fermée à clé (Luqua)
 *   /b texte         hors-RP, autour de soi
 *   /ooc texte       hors-RP, à tout le serveur
 *   /mp joueur texte message privé hors-RP
 *   /joueurs         qui est connecté
 *   /aide            liste des commandes
 */

import { config } from "../../config";
import { commande, commandesDisponibles, executerCommande, joueurCible } from "../../core/commandes";
import { journal } from "../../core/journal";
import { idTexte, joueursEnLigne, nomDe, profilDe } from "../../core/joueurs";
import { envoyerA, envoyerATous, envoyerAutour, erreur, informer, surAction, TypeMessage } from "../../core/messagerie";
import { estAdmin } from "../../core/permissions";

/**
 * Nettoie un texte venant d'un joueur : retire les caractères invisibles,
 * réduit les espaces, coupe à la longueur maximale.
 */
export function nettoyer(texte: unknown): string {
  if (typeof texte !== "string") return "";
  return texte
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, config.chat.longueurMax);
}

/** Envoie `txt` aux joueurs proches et l'écrit dans le journal. */
function direAutour(acteur: FormId, distance: number, t: TypeMessage, txt: string): void {
  const entendu = envoyerAutour(acteur, distance, { t, txt });
  journal("chat", `[${t}] ${txt}  (profil ${profilDe(acteur)}, entendu par ${entendu.length - 1} autre(s))`);
}

/** Déclare une commande « parole » : vérifie qu'il y a un texte, puis l'envoie. */
function commandeParole(
  nom: string,
  alias: string[],
  usage: string,
  aide: string,
  distance: () => number,
  t: TypeMessage,
  former: (nomPerso: string, texte: string) => string
): void {
  commande({
    nom,
    alias,
    usage,
    aide,
    executer: (acteur, _args, reste) => {
      const texte = nettoyer(reste);
      if (!texte) return erreur(acteur, `Utilisation : ${usage}`);
      direAutour(acteur, distance(), t, former(nomDe(acteur), texte));
    },
  });
}

export function init(): void {
  // Ce que l'interface envoie quand le joueur valide une ligne.
  surAction("chat", (acteur, action) => {
    const texte = nettoyer(action.texte);
    if (!texte) return;
    if (texte.startsWith("/")) {
      executerCommande(acteur, texte);
    } else {
      direAutour(acteur, config.chat.distances.parler, "parler", `${nomDe(acteur)} dit : ${texte}`);
    }
  });

  const d = config.chat.distances;
  commandeParole("c", ["chuchoter"], "/c texte", "Chuchoter (très courte portée).",
    () => d.chuchoter, "chuchoter", (n, t) => `${n} chuchote : ${t}`);
  commandeParole("cr", ["crier"], "/cr texte", "Crier (longue portée).",
    () => d.crier, "crier", (n, t) => `${n} crie : ${t}`);
  commandeParole("me", [], "/me action", "Décrire ce que fait ton personnage.",
    () => d.action, "me", (n, t) => `* ${n} ${t}`);
  commandeParole("do", [], "/do description", "Décrire la scène ou un résultat.",
    () => d.action, "do", (n, t) => `* ${t} (${n})`);
  commandeParole("b", [], "/b texte", "Parler hors-RP aux joueurs proches.",
    () => d.action, "hrp", (n, t) => `(( ${n} : ${t} ))`);

  commande({
    nom: "ooc",
    alias: ["hrp"],
    usage: "/ooc texte",
    aide: "Parler hors-RP à tout le serveur.",
    executer: (acteur, _args, reste) => {
      const texte = nettoyer(reste);
      if (!texte) return erreur(acteur, "Utilisation : /ooc texte");
      const txt = `[HRP] ${nomDe(acteur)} : ${texte}`;
      envoyerATous({ t: "ooc", txt });
      journal("chat", `[ooc] ${txt}  (profil ${profilDe(acteur)})`);
    },
  });

  commande({
    nom: "mp",
    alias: ["pm"],
    usage: "/mp joueur texte",
    aide: "Message privé hors-RP à un joueur.",
    executer: (acteur, args) => {
      const cible = joueurCible(acteur, args[0]);
      if (cible === null) return;
      const texte = nettoyer(args.slice(1).join(" "));
      if (!texte) return erreur(acteur, "Utilisation : /mp joueur texte");
      envoyerA(cible, { t: "mp", txt: `[MP de ${nomDe(acteur)}] ${texte}` });
      if (cible !== acteur) envoyerA(acteur, { t: "mp", txt: `[MP à ${nomDe(cible)}] ${texte}` });
      journal("chat", `[mp] ${nomDe(acteur)} → ${nomDe(cible)} : ${texte}`);
    },
  });

  commande({
    nom: "joueurs",
    alias: ["liste"],
    usage: "/joueurs",
    aide: "Liste des joueurs connectés.",
    executer: (acteur) => {
      const enLigne = joueursEnLigne();
      const admin = estAdmin(acteur);
      const noms = enLigne.map((j) => (admin ? `${nomDe(j)} (#${profilDe(j)}, ${idTexte(j)})` : nomDe(j)));
      informer(acteur, `${enLigne.length} joueur(s) connecté(s) : ${noms.join(", ")}`);
    },
  });

  commande({
    nom: "aide",
    alias: ["help", "?"],
    usage: "/aide",
    aide: "Cette liste.",
    executer: (acteur) => {
      // Un seul message (sur plusieurs lignes) : la boîte ne garde que les
      // derniers messages, une longue liste en plusieurs messages serait coupée.
      const lignes = commandesDisponibles(acteur).map(
        (c) => `${c.usage}  —  ${c.aide}${c.admin ? " [admin]" : ""}`
      );
      const touches = config.interaction.touches.map((t) => t.nom).join(", ");
      informer(
        acteur,
        [
          "Commandes :",
          ...lignes,
          "Sans « / », tu parles à voix normale.",
          `Regarde un joueur de près : les actions possibles (échanger, relever...) s'affichent avec leur touche (${touches}).`,
        ].join("\n")
      );
    },
  });
}
