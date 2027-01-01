/**
 * core/acces.ts — Les joueurs connectés mais pas encore vérifiés.
 *
 * Avec la connexion Discord (modules/discord), un joueur qui arrive est
 * « bloqué » le temps que son jeu envoie son ticket. Pendant ce temps, le
 * serveur ignore tout ce que son jeu envoie (chat, touches, interface) :
 * voir core/evenements.ts, `evenementClient`. Seuls les événements marqués
 * `libre` passent (l'envoi du ticket, justement).
 *
 * Gardé avec `conserve` : un rechargement du gamemode ne change rien.
 */

import { conserve } from "./serveur";

const bloques = conserve("accesBloques", () => new Set<FormId>());

export function estBloque(acteur: FormId): boolean {
  return bloques.has(acteur);
}

export function bloquer(acteur: FormId): void {
  bloques.add(acteur);
}

export function debloquer(acteur: FormId): void {
  bloques.delete(acteur);
}

export function toutDebloquer(): void {
  bloques.clear();
}
