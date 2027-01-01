/**
 * core/serveur.ts — Écouteurs réseau et minuteurs qui survivent au rechargement.
 *
 * LE PROBLÈME
 *   Le serveur recharge gamemode.js à chaud dès que le fichier change (après
 *   un `npm run build`). `mp.clear()` efface alors les propriétés et les
 *   sources d'événement, mais PAS :
 *     - les écouteurs ajoutés avec `mp.on(...)` : ils s'empileraient (chaque
 *       message traité 2 fois, puis 3 fois...) ;
 *     - les `setTimeout`/`setInterval` : ceux de l'ancienne version
 *       continueraient de tourner avec un état périmé.
 *
 * LA SOLUTION
 *   Un petit objet rangé dans `globalThis`, qui survit au rechargement :
 *     - un seul `mp.on` par événement, posé une fois pour toutes, qui appelle
 *       les fonctions de la version ACTUELLE du gamemode ;
 *     - la liste des minuteurs en cours, annulés au chargement suivant.
 */

import { journal } from "./journal";

type EvenementServeur = "connect" | "disconnect" | "customPacket";
type Fonction = (...args: any[]) => void;

interface EtatGlobal {
  /** Événements pour lesquels le `mp.on` a déjà été posé. */
  installes: Record<string, boolean>;
  /** Les fonctions de la version actuelle du gamemode. */
  ecouteurs: Record<string, Fonction[]>;
  /** Minuteurs en cours (à annuler au prochain rechargement). */
  minuteurs: Set<NodeJS.Timeout>;
  /** Données que des modules veulent garder d'une version à l'autre. */
  conserve: Record<string, unknown>;
}

const g = globalThis as unknown as { __monGamemode?: EtatGlobal };
const etat: EtatGlobal = (g.__monGamemode ??= {
  installes: {},
  ecouteurs: {},
  minuteurs: new Set(),
  conserve: {},
});

// Ce fichier est exécuté à chaque (re)chargement : on repart de zéro.
for (const m of etat.minuteurs) clearTimeout(m);
etat.minuteurs.clear();
etat.ecouteurs = {};

/**
 * Écoute un événement réseau du serveur. Remplace `mp.on(...)`.
 *
 * @example
 * surServeur("connect", (userId) => journal("test", `slot ${userId}`));
 */
export function surServeur(nom: "connect" | "disconnect", fonction: (userId: number) => void): void;
export function surServeur(nom: "customPacket", fonction: (userId: number, contenuJson: string) => void): void;
export function surServeur(nom: EvenementServeur, fonction: Fonction): void {
  (etat.ecouteurs[nom] ??= []).push(fonction);

  if (!etat.installes[nom]) {
    etat.installes[nom] = true;
    // Posé une seule fois pour toute la vie du serveur. Il relit
    // `globalThis.__monGamemode` à chaque appel, donc appelle toujours les
    // fonctions de la dernière version chargée.
    mp.on(nom as any, (...args: any[]) => {
      for (const f of g.__monGamemode?.ecouteurs[nom] ?? []) {
        try {
          f(...args);
        } catch (e) {
          journal("serveur", `Erreur dans un écouteur "${nom}" : ${e}`);
        }
      }
    });
  }
}

/** Un minuteur posé avec `plusTard` ou `toutesLes`, à passer à `annuler`. */
export type Minuteur = NodeJS.Timeout;

/** Exécute `fonction` dans `ms` millisecondes. Remplace `setTimeout`. */
export function plusTard(ms: number, fonction: () => void): Minuteur {
  const m = setTimeout(() => {
    etat.minuteurs.delete(m);
    try {
      fonction();
    } catch (e) {
      journal("serveur", `Erreur dans un minuteur : ${e}`);
    }
  }, ms);
  etat.minuteurs.add(m);
  return m;
}

/** Exécute `fonction` toutes les `ms` millisecondes. Remplace `setInterval`. */
export function toutesLes(ms: number, fonction: () => void): Minuteur {
  const m = setInterval(() => {
    try {
      fonction();
    } catch (e) {
      journal("serveur", `Erreur dans un minuteur : ${e}`);
    }
  }, ms);
  etat.minuteurs.add(m);
  return m;
}

/** Annule un minuteur. Sans effet s'il a déjà été exécuté ou annulé. */
export function annuler(m: Minuteur | undefined): void {
  if (!m) return;
  clearTimeout(m);
  etat.minuteurs.delete(m);
}

/**
 * Donne un objet qui survit au rechargement du gamemode (mais pas au
 * redémarrage du serveur). Utile pour ne pas perdre, par exemple, la liste
 * des admins connectés à chaque `npm run build`.
 *
 * @example
 * const admins = conserve("admins", () => new Set<number>());
 */
export function conserve<T>(cle: string, creer: () => T): T {
  if (!(cle in etat.conserve)) etat.conserve[cle] = creer();
  return etat.conserve[cle] as T;
}
