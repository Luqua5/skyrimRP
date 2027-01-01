/**
 * modules/metiers — Le métier de chaque personnage (forgeron, alchimiste...).
 *
 * Attribué par un admin : un métier débloque des choses (forger certains
 * matériaux, des contrats réservés), donc le joueur ne le choisit pas seul.
 *   /metier                       (joueur) ton métier
 *   /metiers                      (admin) la liste des métiers
 *   /metiers donner joueur id     (admin) ex : /metiers donner Lydia forgeron
 *   /metiers retirer joueur       (admin)
 *
 * La liste des métiers est dans config.ts. Le métier d'un personnage est
 * gardé dans sa propriété "private.rp_metier" (sauvegardée par skymp).
 */

import { config } from "../../config";
import { commande, joueurCible } from "../../core/commandes";
import { journal } from "../../core/journal";
import { nomDe, simplifier } from "../../core/joueurs";
import { erreur, informer } from "../../core/messagerie";
import { nomMateriau } from "../artisanat/materiaux";

export type Metier = (typeof config.metiers)[number];

/** Le métier d'un personnage, ou null. */
export function metierDe(acteur: FormId): Metier | null {
  const id = mp.get(acteur, "private.rp_metier");
  return config.metiers.find((m) => m.id === id) ?? null;
}

/** Un métier d'après son identifiant ou son nom (sans tenir compte des accents). */
export function trouverMetier(texte: string | undefined): Metier | undefined {
  if (!texte) return undefined;
  const t = simplifier(texte);
  return config.metiers.find((m) => m.id === t || simplifier(m.nom) === t);
}

const decrire = (m: Metier) =>
  m.materiaux.length ? `${m.nom} (seul à forger : ${m.materiaux.map(nomMateriau).join(", ")})` : m.nom;

export function init(): void {
  commande({
    nom: "metier",
    alias: ["métier"],
    usage: "/metier",
    aide: "Ton métier (attribué par les admins).",
    executer: (acteur) => {
      const m = metierDe(acteur);
      informer(acteur, m ? `Ton métier : ${decrire(m)}.` : "Tu n'as pas de métier. Demande à un admin.");
    },
  });

  commande({
    nom: "metiers",
    alias: ["métiers"],
    usage: "/metiers [donner joueur id | retirer joueur]",
    aide: "Attribuer les métiers. Sans argument : la liste.",
    admin: true,
    executer: (acteur, args) => {
      const sous = (args[0] ?? "").toLowerCase();
      if (!sous) {
        return informer(acteur, ["Métiers (id — nom) :", ...config.metiers.map((m) => `${m.id} — ${decrire(m)}`)].join("\n"));
      }
      const cible = joueurCible(acteur, args[1]);
      if (cible === null) return;

      if (sous === "donner") {
        const m = trouverMetier(args[2]);
        if (!m) return erreur(acteur, `Métier inconnu. Liste : ${config.metiers.map((x) => x.id).join(", ")}.`);
        mp.set(cible, "private.rp_metier", m.id);
        journal("metiers", `${nomDe(acteur)} donne le métier ${m.id} à ${nomDe(cible)}`);
        informer(cible, `Tu es maintenant ${m.nom}.`);
        return informer(acteur, `${nomDe(cible)} est maintenant ${m.nom}.`);
      }
      if (sous === "retirer") {
        mp.set(cible, "private.rp_metier", null);
        journal("metiers", `${nomDe(acteur)} retire son métier à ${nomDe(cible)}`);
        informer(cible, "Tu n'as plus de métier.");
        return informer(acteur, `${nomDe(cible)} n'a plus de métier.`);
      }
      erreur(acteur, "Utilisation : /metiers [donner joueur id | retirer joueur]");
    },
  });
}
