/**
 * modules/discord/kit.ts — Les fichiers que le launcher télécharge : SKSE, le
 * client skymp, les mods du serveur et le launcher lui-même. (Jamais le jeu :
 * chaque joueur le télécharge depuis son propre compte Steam.)
 *
 * Publiés depuis le PC de l'admin par outils\generer_kit.ps1 -Publier, dans
 * <dossier du serveur>/kit/ :
 *   kit.json          { "manifeste": "<texte JSON>", "signature": "<base64>" }
 *   objets/<sha256>   le contenu de chaque fichier, nommé par son empreinte
 *
 * Le manifeste (liste des fichiers + empreintes) est SIGNÉ sur le PC de
 * l'admin, avec une clé privée qui n'en sort jamais. Le launcher vérifie la
 * signature, puis l'empreinte de chaque fichier reçu. Ce serveur ne fait que
 * servir des octets : même sans HTTPS, personne ne peut glisser un fichier
 * modifié aux joueurs, pas même quelqu'un qui piraterait ce dossier.
 *
 * Réservé aux joueurs connectés avec Discord : les mods ne sont pas publics.
 */

import * as fs from "fs";
import * as http from "http";
import * as path from "path";
import { Reglages } from "./reglages";

const dossier = (r: Reglages) => path.resolve(r.dossierKit || "kit");

/** Le contenu de kit.json tel quel, ou null si rien n'est publié. */
export function lireKit(r: Reglages): Buffer | null {
  try {
    return fs.readFileSync(path.join(dossier(r), "kit.json"));
  } catch {
    return null;
  }
}

/** Envoie le fichier d'empreinte `sha` (déjà vérifiée : 64 caractères hexadécimaux). */
export function envoyerObjet(r: Reglages, sha: string, res: http.ServerResponse): Promise<boolean> {
  const fichier = path.join(dossier(r), "objets", sha);
  return new Promise((fini) => {
    fs.stat(fichier, (erreur, infos) => {
      if (erreur || !infos.isFile()) return fini(false);
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": infos.size,
        "Cache-Control": "no-store",
      });
      const flux = fs.createReadStream(fichier);
      flux.on("error", () => res.destroy());
      res.on("close", () => {
        flux.destroy();
        fini(true);
      });
      flux.pipe(res);
    });
  });
}
