/**
 * modules/discord/tickets.ts — Le ticket que le launcher donne au jeu.
 *
 * Un ticket dit : « le compte Discord D, profil P, a le droit de jouer
 * jusqu'à telle heure, depuis telle IP ». Le launcher l'écrit dans
 * skymp5-client-settings.txt, le jeu l'envoie au serveur à la connexion.
 *
 * Il est SIGNÉ avec une clé secrète que seul le serveur connaît
 * (rp-donnees/discord-cle-tickets.txt, créée au premier démarrage). Changer
 * une seule lettre du ticket (le profil, l'heure...) casse la signature.
 * Supprimer ce fichier invalide tous les tickets en circulation.
 *
 * Format : v1.<données en base64url>.<signature HMAC-SHA256 en base64url>
 */

import * as crypto from "crypto";
import * as fs from "fs";
import { cheminDonnees } from "../../core/stockage";

export interface ContenuTicket {
  /** profileId */
  p: number;
  /** identifiant Discord */
  d: string;
  /** pseudo Discord */
  n: string;
  /** IP qui a demandé le ticket */
  ip: string;
  /** 1 si le compte a le rôle Admin sur Discord */
  a: 0 | 1;
  /** expiration (ms depuis 1970) */
  exp: number;
}

let cle: Buffer | null = null;

function cleSecrete(): Buffer {
  if (cle) return cle;
  const chemin = cheminDonnees("discord-cle-tickets.txt");
  if (!fs.existsSync(chemin)) {
    fs.writeFileSync(chemin, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
  }
  const hex = fs.readFileSync(chemin, "utf8").trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error(`${chemin} est abîmé : supprime-le, il sera recréé.`);
  cle = Buffer.from(hex, "hex");
  return cle;
}

const signer = (texte: string) => crypto.createHmac("sha256", cleSecrete()).update(texte).digest("base64url");

export function creerTicket(contenu: ContenuTicket): string {
  const corps = "v1." + Buffer.from(JSON.stringify(contenu)).toString("base64url");
  return `${corps}.${signer(corps)}`;
}

/** Le contenu d'un ticket authentique et pas expiré, sinon la raison du refus. */
export function lireTicket(ticket: unknown): { ok: true; contenu: ContenuTicket } | { ok: false; raison: string } {
  if (typeof ticket !== "string" || ticket.length > 2000) return { ok: false, raison: "pas de ticket" };
  const morceaux = ticket.split(".");
  if (morceaux.length !== 3 || morceaux[0] !== "v1") return { ok: false, raison: "ticket mal formé" };
  const corps = `${morceaux[0]}.${morceaux[1]}`;
  const attendue = Buffer.from(signer(corps));
  const recue = Buffer.from(morceaux[2]);
  if (attendue.length !== recue.length || !crypto.timingSafeEqual(attendue, recue)) {
    return { ok: false, raison: "signature invalide" };
  }
  let contenu: ContenuTicket;
  try {
    contenu = JSON.parse(Buffer.from(morceaux[1], "base64url").toString("utf8"));
  } catch {
    return { ok: false, raison: "ticket illisible" };
  }
  if (typeof contenu.exp !== "number" || contenu.exp < Date.now()) return { ok: false, raison: "ticket expiré" };
  return { ok: true, contenu };
}
