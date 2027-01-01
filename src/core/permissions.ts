/**
 * core/permissions.ts — Qui est admin en ce moment.
 *
 * Être admin, c'est temporaire : il faut taper /admin <mot de passe> à chaque
 * connexion (voir modules/admin). On ne se fie pas au profileId seul : en
 * offlineMode, n'importe qui peut prendre le profileId d'un autre.
 *
 * La liste est gardée avec `conserve` : un rechargement du gamemode ne
 * déconnecte pas les admins.
 */

import { conserve } from "./serveur";

const admins = conserve("admins", () => new Set<FormId>());

export function estAdmin(acteur: FormId): boolean {
  return admins.has(acteur);
}

export function definirAdmin(acteur: FormId, admin: boolean): void {
  if (admin) admins.add(acteur);
  else admins.delete(acteur);
}

/**
 * Joueurs qui ont le rôle Admin sur le Discord du serveur (vérifié par
 * modules/discord à la connexion) : /admin marche sans mot de passe.
 * Ils ne sont PAS admins d'office : ils activent leurs droits quand ils veulent.
 */
const adminsDiscord = conserve("adminsDiscord", () => new Set<FormId>());

export function aLeRoleAdmin(acteur: FormId): boolean {
  return adminsDiscord.has(acteur);
}

export function definirRoleAdmin(acteur: FormId, oui: boolean): void {
  if (oui) adminsDiscord.add(acteur);
  else adminsDiscord.delete(acteur);
}
