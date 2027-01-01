/**
 * modules/echange — Échanger des objets entre deux joueurs, en sécurité.
 *
 *   Regarder un joueur proche → [G] Proposer un échange
 *   Lui, en te regardant      → [G] Accepter l'échange
 *   Sans réponse, la proposition expire (config.echange).
 *   Commandes de secours (cachées) : /echange joueur, /accepter, /refuser.
 * Une fenêtre s'ouvre chez les deux joueurs : chacun indique ce qu'il donne,
 * puis valide. L'échange a lieu quand les DEUX ont validé la DERNIÈRE
 * version des offres (toute modification annule les validations).
 *
 * SÉCURITÉ
 *   Le serveur ne fait confiance à rien de ce qu'envoie l'interface. Au
 *   moment de l'échange, il revérifie que chacun possède encore ce qu'il
 *   offre, que les deux sont proches, connectés et debout.
 *
 * LIMITE
 *   Seuls les objets « simples » s'échangent : pas ceux équipés, améliorés,
 *   enchantés par le joueur ou empoisonnés (voir core/inventaire.ts). Il
 *   faut les déséquiper avant.
 */

import { config } from "../../config";
import { commande, joueurCible } from "../../core/commandes";
import { surDeconnexion } from "../../core/connexions";
import { ecouter } from "../../core/evenements";
import { interaction, rafraichirTous } from "../../core/interactions";
import { deplacerObjet, infoObjet, objetsSimples, Quantite, quantiteSimple } from "../../core/inventaire";
import { journal } from "../../core/journal";
import { distanceEntre, estAuSol, estEnLigne, nomDe, profilDe } from "../../core/joueurs";
import { Action, envoyerA, erreur, informer, surAction } from "../../core/messagerie";
import { annuler, Minuteur, plusTard } from "../../core/serveur";

interface Session {
  a: FormId;
  b: FormId;
  offres: Map<FormId, Quantite[]>;
  valides: Set<FormId>;
}

/** Joueur → sa session en cours (les deux joueurs pointent vers la même). */
const sessions = new Map<FormId, Session>();
/** Joueur invité → qui l'a invité. */
const invitations = new Map<FormId, { de: FormId; expiration: Minuteur }>();

const partenaire = (s: Session, acteur: FormId) => (s.a === acteur ? s.b : s.a);

/** Peut-il échanger avec `autre` en ce moment ? Renvoie la raison si non. */
function empechement(acteur: FormId, autre: FormId): string | null {
  if (acteur === autre) return "Tu ne peux pas échanger avec toi-même.";
  if (!estEnLigne(autre)) return `${nomDe(autre)} n'est plus connecté.`;
  if (estAuSol(acteur) || estAuSol(autre)) return "Impossible : quelqu'un est à terre.";
  if (distanceEntre(acteur, autre) > config.echange.distanceMax) return `${nomDe(autre)} est trop loin.`;
  return null;
}

/** Envoie à `acteur` l'état de la fenêtre d'échange. */
function envoyerEtat(s: Session, acteur: FormId, txt?: string): void {
  const autre = partenaire(s, acteur);
  envoyerA(acteur, {
    t: "echange",
    remplace: "echange",
    ouvert: true,
    txt,
    partenaire: nomDe(autre),
    inventaire: objetsSimples(acteur).slice(0, 300),
    monOffre: s.offres.get(acteur) ?? [],
    sonOffre: s.offres.get(autre) ?? [],
    jeValide: s.valides.has(acteur),
    ilValide: s.valides.has(autre),
  });
}

function ouvrir(a: FormId, b: FormId): void {
  const s: Session = { a, b, offres: new Map(), valides: new Set() };
  sessions.set(a, s);
  sessions.set(b, s);
  journal("echange", `Échange ouvert entre ${nomDe(a)} et ${nomDe(b)}`);
  envoyerEtat(s, a);
  envoyerEtat(s, b);
}

function fermer(s: Session, txt: string): void {
  sessions.delete(s.a);
  sessions.delete(s.b);
  for (const joueur of [s.a, s.b]) {
    envoyerA(joueur, { t: "echange", remplace: "echange", ouvert: false, txt });
  }
}

/** Vérifie et normalise une offre venant de l'interface. Renvoie un message d'erreur, ou la liste. */
function lireOffre(acteur: FormId, brut: unknown): Quantite[] | string {
  if (!Array.isArray(brut) || brut.length > 50) return "Offre invalide.";
  const totaux = new Map<number, number>();
  for (const o of brut) {
    const id = o?.id;
    const n = o?.n;
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(n) || n < 1 || n > 1_000_000) return "Offre invalide.";
    totaux.set(id, (totaux.get(id) ?? 0) + n);
  }
  for (const [id, n] of totaux) {
    if (quantiteSimple(acteur, id) < n) return "Tu n'as pas tout ce que tu proposes (objet équipé ou plus dans ton sac ?).";
  }
  return [...totaux].map(([id, n]) => ({ id, n }));
}

/** Les deux ont validé : dernières vérifications, puis échange. */
function finaliser(s: Session): void {
  const probleme = empechement(s.a, s.b) ?? empechement(s.b, s.a);
  const manquant = [s.a, s.b].find((j) => (s.offres.get(j) ?? []).some((o) => quantiteSimple(j, o.id) < o.n));
  if (probleme || manquant !== undefined) {
    s.valides.clear();
    const txt = probleme ?? `${nomDe(manquant!)} n'a plus tout ce qu'il propose. Offres à revoir.`;
    envoyerEtat(s, s.a, txt);
    envoyerEtat(s, s.b, txt);
    return;
  }

  const offreA = s.offres.get(s.a) ?? [];
  const offreB = s.offres.get(s.b) ?? [];
  const decrire = (offre: Quantite[]) =>
    offre.map((o) => `${o.n} × ${infoObjet(o.id)?.editorId ?? o.id.toString(16)}`).join(", ") || "rien";

  try {
    for (const o of offreA) deplacerObjet(s.a, s.b, o.id, o.n);
    for (const o of offreB) deplacerObjet(s.b, s.a, o.id, o.n);
  } catch (e) {
    // Ne devrait pas arriver (tout a été vérifié juste avant) : on le note pour enquêter.
    journal("echange", `⚠️ ERREUR pendant l'échange ${nomDe(s.a)} ↔ ${nomDe(s.b)} : ${e}`);
    fermer(s, "Erreur pendant l'échange : préviens un admin.");
    return;
  }

  journal(
    "echange",
    `${nomDe(s.a)} (profil ${profilDe(s.a)}) donne [${decrire(offreA)}] ↔ ` +
      `${nomDe(s.b)} (profil ${profilDe(s.b)}) donne [${decrire(offreB)}]`
  );
  sessions.delete(s.a);
  sessions.delete(s.b);
  envoyerA(s.a, { t: "echange", remplace: "echange", ouvert: false });
  envoyerA(s.b, { t: "echange", remplace: "echange", ouvert: false });
  envoyerA(s.a, { t: "echange-fin", txt: `Échange terminé avec ${nomDe(s.b)}.`, donnes: offreA, objets: offreB });
  envoyerA(s.b, { t: "echange-fin", txt: `Échange terminé avec ${nomDe(s.a)}.`, donnes: offreB, objets: offreA });
}

/** Retire les invitations envoyées ou reçues par ce joueur. */
function oublierInvitations(acteur: FormId): void {
  for (const [invite, inv] of invitations) {
    if (invite === acteur || inv.de === acteur) {
      annuler(inv.expiration);
      invitations.delete(invite);
    }
  }
}

/** Ferme proprement tout ce qui concerne ce joueur (déconnexion, mort). */
function interrompre(acteur: FormId, raison: string): void {
  oublierInvitations(acteur);
  const s = sessions.get(acteur);
  if (s) fermer(s, `Échange annulé : ${nomDe(acteur)} ${raison}.`);
}

/**
 * `acteur` propose un échange à `cible`, ou accepte si `cible` lui en avait
 * déjà proposé un. Prévient `acteur` si c'est impossible.
 */
function proposerOuAccepter(acteur: FormId, cible: FormId): void {
  if (sessions.has(acteur)) return erreur(acteur, "Tu as déjà un échange en cours.");
  if (sessions.has(cible)) return erreur(acteur, `${nomDe(cible)} est déjà en train d'échanger.`);
  const raison = empechement(acteur, cible);
  if (raison) return erreur(acteur, raison);

  // Il m'avait déjà invité : on ouvre directement.
  if (invitations.get(acteur)?.de === cible) {
    oublierInvitations(acteur);
    return ouvrir(cible, acteur);
  }

  annuler(invitations.get(cible)?.expiration);
  invitations.set(cible, {
    de: acteur,
    expiration: plusTard(config.echange.expirationInvitationSecondes * 1000, () => {
      if (invitations.get(cible)?.de !== acteur) return;
      invitations.delete(cible);
      informer(acteur, `${nomDe(cible)} n'a pas répondu à ta proposition d'échange.`);
      rafraichirTous();
    }),
  });
  informer(cible, `${nomDe(acteur)} te propose un échange : regarde ce personnage pour accepter.`);
  informer(acteur, `Proposition d'échange envoyée à ${nomDe(cible)}.`);
}

export function init(): void {
  interaction({
    id: "echange",
    sur: "cible",
    proposer: (acteur, cible) => {
      if (sessions.has(acteur) || sessions.has(cible) || empechement(acteur, cible)) return null;
      if (invitations.get(acteur)?.de === cible) return "Accepter l'échange";
      if (invitations.get(cible)?.de === acteur) return { libelle: "Proposition d'échange envoyée", inactif: true };
      return "Proposer un échange";
    },
    executer: proposerOuAccepter,
  });

  // Commandes de secours : mêmes actions que la touche, si l'interface ne marche pas.
  commande({
    nom: "echange",
    alias: ["échange", "trade"],
    usage: "/echange joueur",
    aide: "Propose un échange d'objets à un joueur proche.",
    cachee: true,
    executer: (acteur, args) => {
      const cible = joueurCible(acteur, args[0]);
      if (cible !== null) proposerOuAccepter(acteur, cible);
    },
  });

  commande({
    nom: "accepter",
    usage: "/accepter",
    aide: "Accepte la proposition d'échange reçue.",
    cachee: true,
    executer: (acteur) => {
      const inv = invitations.get(acteur);
      if (!inv) return erreur(acteur, "Aucune proposition d'échange en attente.");
      oublierInvitations(acteur);
      if (sessions.has(acteur) || sessions.has(inv.de)) return erreur(acteur, "Un échange est déjà en cours.");
      const raison = empechement(acteur, inv.de);
      if (raison) return erreur(acteur, raison);
      ouvrir(inv.de, acteur);
    },
  });

  commande({
    nom: "refuser",
    usage: "/refuser",
    aide: "Refuse la proposition d'échange reçue.",
    cachee: true,
    executer: (acteur) => {
      const inv = invitations.get(acteur);
      if (!inv) return erreur(acteur, "Aucune proposition d'échange en attente.");
      annuler(inv.expiration);
      invitations.delete(acteur);
      informer(inv.de, `${nomDe(acteur)} refuse l'échange.`);
      informer(acteur, "Proposition refusée.");
    },
  });

  // Les boutons de la fenêtre d'échange.
  surAction("echange-offre", (acteur, action: Action) => {
    const s = sessions.get(acteur);
    if (!s) return;
    const offre = lireOffre(acteur, action.objets);
    if (typeof offre === "string") return envoyerEtat(s, acteur, offre);
    s.offres.set(acteur, offre);
    s.valides.clear();
    envoyerEtat(s, acteur, "Offre mise à jour.");
    envoyerEtat(s, partenaire(s, acteur), `${nomDe(acteur)} a modifié son offre.`);
  });

  surAction("echange-valider", (acteur) => {
    const s = sessions.get(acteur);
    if (!s) return;
    s.valides.add(acteur);
    if (s.valides.has(s.a) && s.valides.has(s.b)) return finaliser(s);
    envoyerEtat(s, acteur);
    envoyerEtat(s, partenaire(s, acteur), `${nomDe(acteur)} a validé.`);
  });

  surAction("echange-annuler", (acteur) => {
    const s = sessions.get(acteur);
    if (s) fermer(s, `${nomDe(acteur)} a annulé l'échange.`);
  });

  surDeconnexion((acteur) => interrompre(acteur, "s'est déconnecté"));
  ecouter("onDeath", (acteur) => {
    if (sessions.has(acteur) || [...invitations.values()].some((i) => i.de === acteur) || invitations.has(acteur)) {
      interrompre(acteur, "est à terre");
    }
  });
}
