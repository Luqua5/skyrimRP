/**
 * core/stockage.ts — Lire et écrire les fichiers JSON du serveur RP.
 *
 * Tout est rangé dans le dossier `config.donnees.dossier` (rp-donnees/ par
 * défaut, à côté de server-settings.json). Ces fichiers se modifient à la
 * main sur le VPS, sans recompiler : bannis, admins, villes...
 *
 * Pourquoi pas `mp.set` ? Parce que ces données n'appartiennent à aucun
 * personnage, et qu'un fichier se lit et se corrige facilement avec nano.
 */

import * as fs from "fs";
import * as path from "path";
import { config } from "../config";
import { journal } from "./journal";

/** Chemin absolu d'un fichier du dossier de données. Crée les dossiers manquants. */
export function cheminDonnees(...morceaux: string[]): string {
  const chemin = path.resolve(config.donnees.dossier, ...morceaux);
  fs.mkdirSync(path.dirname(chemin), { recursive: true });
  return chemin;
}

/**
 * Lit un fichier JSON du dossier de données.
 *
 * - Fichier absent : on le crée avec `parDefaut` (pour que tu voies sa forme)
 *   et on renvoie `parDefaut`.
 * - Fichier illisible (erreur de syntaxe après une modification à la main) :
 *   on le signale dans le journal et on renvoie `parDefaut`, SANS écraser le
 *   fichier, pour que tu puisses corriger ton erreur.
 */
export function lireJson<T>(nom: string, parDefaut: T): T {
  const chemin = cheminDonnees(nom);
  if (!fs.existsSync(chemin)) {
    ecrireJson(nom, parDefaut);
    return parDefaut;
  }
  try {
    return JSON.parse(fs.readFileSync(chemin, "utf8")) as T;
  } catch (e) {
    journal("stockage", `⚠️ ${chemin} est illisible, valeurs par défaut utilisées : ${e}`);
    return parDefaut;
  }
}

/**
 * Écrit un fichier JSON du dossier de données.
 * On écrit d'abord dans un fichier temporaire puis on le renomme : si le
 * serveur s'arrête au milieu, l'ancien fichier reste intact.
 */
export function ecrireJson(nom: string, valeur: unknown): void {
  const chemin = cheminDonnees(nom);
  const temporaire = chemin + ".tmp";
  fs.writeFileSync(temporaire, JSON.stringify(valeur, null, 2) + "\n", "utf8");
  fs.renameSync(temporaire, chemin);
}
