/**
 * core/journal.ts — Garde une trace de ce qui se passe sur le serveur.
 *
 * Chaque message va à deux endroits :
 *   - la console du serveur (journalctl -u skymp sur le VPS) ;
 *   - un fichier par jour : rp-donnees/journaux/2026-12-31.log
 *
 * Format : [2026-12-31 14:32:05] [chat] Luqua (profil 3) dit : Bonjour
 *
 * Le fichier sert à arbitrer après coup (qui a tué qui, qui a dit quoi,
 * quel admin a fait quoi). Il se lit avec :
 *   less ~/skymp/build/dist/server/rp-donnees/journaux/2026-12-31.log
 *   grep "Luqua" ~/skymp/build/dist/server/rp-donnees/journaux/*.log
 *
 * Ce fichier n'importe rien d'autre du gamemode : tout le monde peut
 * l'importer sans créer de boucle.
 */

import * as fs from "fs";
import * as path from "path";
import { config } from "../config";

/** Ajoute deux zéros devant si besoin : 7 → "07". */
const deuxChiffres = (n: number) => String(n).padStart(2, "0");

let erreurSignalee = false;

export function journal(module: string, message: string): void {
  const d = new Date();
  const jour = `${d.getFullYear()}-${deuxChiffres(d.getMonth() + 1)}-${deuxChiffres(d.getDate())}`;
  const heure = `${deuxChiffres(d.getHours())}:${deuxChiffres(d.getMinutes())}:${deuxChiffres(d.getSeconds())}`;
  const ligne = `[${jour} ${heure}] [${module}] ${message}`;

  console.log(ligne);

  try {
    const dossier = path.resolve(config.donnees.dossier, "journaux");
    fs.mkdirSync(dossier, { recursive: true });
    fs.appendFileSync(path.join(dossier, `${jour}.log`), ligne + "\n", "utf8");
  } catch (e) {
    // Un disque plein ne doit pas faire planter le serveur. On le signale une fois.
    if (!erreurSignalee) {
      erreurSignalee = true;
      console.log(`[journal] Impossible d'écrire le fichier de journal : ${e}`);
    }
  }
}
