/**
 * core/evenements.ts — Distribue les événements du serveur à plusieurs modules.
 *
 * LE PROBLÈME
 *   `mp.onActivate`, `mp.onDeath`, etc. sont UNE SEULE case. Si deux modules
 *   écrivent `mp.onActivate = ...`, le second écrase le premier, sans erreur.
 *
 * LA SOLUTION
 *   Les modules n'écrivent jamais dans `mp.onXxx` directement. Ils appellent
 *   `ecouter("onActivate", maFonction)`. Ce fichier prend la case une seule
 *   fois et appelle chaque fonction inscrite, dans l'ordre d'inscription.
 *
 * BLOQUER UNE ACTION
 *   Si UNE des fonctions renvoie `false`, l'action est bloquée (porte qui ne
 *   s'ouvre pas, objet qu'on ne peut pas prendre...). Toutes les fonctions sont
 *   quand même appelées, pour que chaque module soit au courant.
 */

import { estBloque } from "./acces";
import { journal } from "./journal";

/** Les événements intégrés de skymp (voir types/mp.d.ts). */
type NomEvenement =
  | "onActivate"
  | "onDeath"
  | "onRespawn"
  | "onTakeItem"
  | "onPutItem"
  | "onDropItem"
  | "onEatItem"
  | "onReadBook"
  | "onCraft"
  | "onUpdateAppearanceAttempt"
  | "onUpdateEquipmentAttempt";

/** Une fonction qui écoute l'événement `N`, avec les mêmes arguments que `mp.N`. */
type Ecouteur<N extends NomEvenement> = (...args: Parameters<Mp[N]>) => boolean | void;

const ecouteurs = new Map<NomEvenement, Ecouteur<any>[]>();

/**
 * Inscrit une fonction à un événement du serveur.
 *
 * @example
 * ecouter("onActivate", (cibleId, acteurId) => {
 *   if (porteVerrouillee(cibleId)) return false; // bloque l'ouverture
 * });
 */
export function ecouter<N extends NomEvenement>(nom: N, fonction: Ecouteur<N>): void {
  let liste = ecouteurs.get(nom);

  if (!liste) {
    // Première inscription à cet événement : on prend la case `mp.nom`.
    liste = [];
    ecouteurs.set(nom, liste);
    const fonctions = liste;

    mp[nom] = (...args: any[]) => {
      let autorise = true;
      for (const f of fonctions) {
        try {
          if (f(...args) === false) autorise = false;
        } catch (e) {
          // Un module qui plante ne doit pas empêcher les autres de s'exécuter.
          journal("evenements", `Erreur dans un écouteur de ${nom} : ${e}`);
        }
      }
      return autorise;
    };
  }

  liste.push(fonction);
}

/**
 * Crée un événement envoyé par le client (touche pressée, bouton cliqué...).
 *
 * @param nom Nom de l'événement. Doit commencer par `_`. Préfixe-le avec le nom
 *   de ton module pour éviter les doublons (ex : `_roll_demande`).
 * @param codeClient Code JS exécuté CHEZ LE JOUEUR (c'est un texte). Il appelle
 *   `ctx.sendEvent(...)` pour prévenir le serveur.
 * @param gestionnaire Fonction exécutée SUR LE SERVEUR quand l'événement arrive.
 *   Le client n'est pas fiable : traite l'événement comme une demande, et
 *   vérifie tout côté serveur.
 * @param options `libre: true` : accepté même d'un joueur pas encore vérifié (core/acces.ts).
 */
export function evenementClient(
  nom: `_${string}`,
  codeClient: string,
  gestionnaire: (acteurId: FormId, ...args: any[]) => void,
  options: { libre?: boolean } = {}
): void {
  mp.makeEventSource(nom, codeClient);
  mp[nom] = (acteurId: FormId, ...args: any[]) => {
    // Joueur pas encore vérifié (core/acces.ts) : on ignore ce que son jeu envoie.
    if (!options.libre && estBloque(acteurId)) return;
    try {
      gestionnaire(acteurId, ...args);
    } catch (e) {
      journal("evenements", `Erreur dans ${nom} : ${e}`);
    }
  };
}
