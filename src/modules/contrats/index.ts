/**
 * modules/contrats — Le travail répétable : des contrats sur un tableau en ville.
 *
 * L'IDÉE (page Notion « Système de travail répétable »)
 *   Gagner un peu d'argent par des tâches RP, sans gêner le jeu des autres
 *   (pas de chasse, par exemple) : balayer le marché, porter du bois de la
 *   scierie jusqu'en ville... Chaque contrat est refaisable après un délai.
 *
 * LES JOUEURS
 *   Près d'un tableau : [G] Tableau des contrats → une fenêtre liste les
 *   contrats, avec leur paie. On en accepte un (un seul à la fois).
 *   L'objectif s'affiche en haut à droite, avec la distance.
 *   Sur place : [G] Balayer (ou l'action de l'étape) → quelques secondes de
 *   travail avec l'animation, sans s'éloigner. Étape suivante...
 *   À la fin : la paie en septims.
 *   /contrat              le contrat en cours
 *   /contrat abandonner
 *   Porter : une étape peut faire porter quelque chose (un panier) jusqu'à
 *   la fin de l'étape suivante. Tomber à terre fait lâcher le chargement :
 *   il faut retourner le chercher.
 *
 * LES ADMINS : tout se construit en jeu, en se déplaçant (voir /contrats aide).
 *   /contrats tableau Blancherive                  pose un tableau ici
 *   /contrats creer Blancherive | Balayer le marché
 *   /contrats etape Balayer | Balaie devant l'étal de Carlotta   (ici)
 *   /contrats animation balai                      (pour cette étape)
 *   /contrats etape Balayer | Balaie devant la forge             (ailleurs)
 *   /contrats recompense 40   /contrats delai 6   /contrats description ...
 *
 * DONNÉES
 *   rp-donnees/contrats.json (gardé en mémoire ; à modifier à la main
 *   serveur arrêté, ou /contrats recharger). Pour chaque personnage :
 *   "private.rp_contrat" (en cours) et "private.rp_contrats_faits" (quand
 *   il a fini chaque contrat, pour le délai).
 */

import { config } from "../../config";
import { commande } from "../../core/commandes";
import { surDeconnexion } from "../../core/connexions";
import { ecouter } from "../../core/evenements";
import { animation, detail, interaction, objectif, rafraichir } from "../../core/interactions";
import { ajouterObjet } from "../../core/inventaire";
import { journal } from "../../core/journal";
import { distanceVers, estAuSol, estEnLigne, nomDe, positionDe, profilDe, simplifier, teleporter } from "../../core/joueurs";
import { envoyerA, erreur, informer, surAction } from "../../core/messagerie";
import { conserve, toutesLes } from "../../core/serveur";
import { ecrireJson, lireJson } from "../../core/stockage";
import { nettoyer } from "../chat";
import { metierDe, trouverMetier } from "../metiers";

interface Etape {
  /** Ce qu'il faut faire, affiché dans l'objectif : « Balaie devant l'étal de Carlotta ». */
  texte: string;
  /** Le texte de la touche : « Balayer ». */
  action: string;
  position: LocationalData;
  /** Distance à laquelle on est « sur place ». */
  rayon: number;
  /** Durée du travail. */
  secondes: number;
  /** Animation pendant le travail : nom de config.contrats.animations, ou nom du jeu. */
  animation: string | null;
  /** À la fin de cette étape, le joueur porte ceci jusqu'à la fin de la suivante (config.contrats.porter). */
  porter: string | null;
}

interface Contrat {
  id: string;
  /** Le tableau où on le prend. */
  tableau: string;
  nom: string;
  description: string;
  /** En septims. */
  recompense: number;
  /** Délai avant de pouvoir le refaire. */
  delaiHeures: number;
  /** Réservé à un métier (id), ou null. */
  metier: string | null;
  etapes: Etape[];
}

interface Tableau {
  nom: string;
  position: LocationalData;
}

interface FichierContrats {
  _aide?: string;
  tableaux: Tableau[];
  contrats: Contrat[];
}

/** Le contrat en cours d'un personnage (propriété private.rp_contrat). */
interface EnCours {
  id: string;
  etape: number;
  /** Ce qu'il porte en ce moment (nom de config.contrats.porter), ou null. */
  porte: string | null;
}

const FICHIER = "contrats.json";
const PAR_DEFAUT: FichierContrats = {
  _aide: "Construit en jeu avec /contrats (admin). À modifier à la main seulement serveur arrêté, ou faire /contrats recharger.",
  tableaux: [],
  contrats: [],
};

let donnees: FichierContrats = { tableaux: [], contrats: [] };
/** Joueur → son travail en cours sur une étape (quelques secondes). */
const travaux = new Map<FormId, { fin: number; etape: number }>();
/** Admin → le contrat qu'il est en train de construire. */
const editions = conserve("contratsEnEdition", () => new Map<FormId, string>());

function charger(): void {
  const f = lireJson<FichierContrats>(FICHIER, PAR_DEFAUT);
  donnees = {
    ...f,
    tableaux: Array.isArray(f.tableaux) ? f.tableaux : [],
    contrats: Array.isArray(f.contrats) ? f.contrats : [],
  };
}

function sauver(): void {
  ecrireJson(FICHIER, donnees);
}

const animationDe = (nom: string | null | undefined) => (nom ? config.contrats.animations[nom] ?? nom : null);
const porterDe = (nom: string | null | undefined) => (nom ? config.contrats.porter[nom] ?? nom : null);

/** 8 100 000 ms → "2 h 15", 300 000 → "5 min", 40 000 → "40 s" (arrondi au-dessus). */
function duree(ms: number): string {
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `${s} s`;
  const min = Math.ceil(s / 60);
  if (min < 60) return `${min} min`;
  const m = min % 60;
  return `${Math.floor(min / 60)} h${m ? ` ${String(m).padStart(2, "0")}` : ""}`;
}

/** Distance en mètres, arrondie (moins de mises à jour de l'objectif quand on marche). */
function metres(unites: number): string {
  const m = unites / 70;
  const pas = m < 20 ? 1 : m < 100 ? 5 : 10;
  return `${Math.round(m / pas) * pas} m`;
}

// ───────────────────────────────────────────────────────────────────────────
// État d'un joueur
// ───────────────────────────────────────────────────────────────────────────

/** Le contrat en cours du joueur, son étape actuelle, ou null. */
function enCours(acteur: FormId): { ec: EnCours; contrat: Contrat; etape: Etape } | null {
  const v = mp.get(acteur, "private.rp_contrat");
  if (!v || typeof v !== "object" || typeof v.id !== "string") return null;
  const contrat = donnees.contrats.find((c) => c.id === v.id);
  const etape = contrat?.etapes[v.etape];
  if (!contrat || !etape) return null;
  return { ec: { id: v.id, etape: v.etape, porte: v.porte ?? null }, contrat, etape };
}

function ecrireEnCours(acteur: FormId, ec: EnCours | null): void {
  mp.set(acteur, "private.rp_contrat", ec);
}

/** id du contrat → quand ce joueur l'a terminé pour la dernière fois. */
function faits(acteur: FormId): Record<string, number> {
  const v = mp.get(acteur, "private.rp_contrats_faits");
  return v && typeof v === "object" ? { ...v } : {};
}

function tableauProche(acteur: FormId): Tableau | null {
  let meilleur: Tableau | null = null;
  let distance = config.contrats.distanceTableau;
  for (const t of donnees.tableaux) {
    const d = distanceVers(acteur, t.position);
    if (d <= distance) {
      meilleur = t;
      distance = d;
    }
  }
  return meilleur;
}

/** Pourquoi `acteur` ne peut pas prendre `c` maintenant, ou null. */
function empechement(acteur: FormId, c: Contrat): string | null {
  if (!c.etapes.length) return "Pas encore prêt";
  if (c.metier && metierDe(acteur)?.id !== c.metier) {
    return `Réservé au métier : ${trouverMetier(c.metier)?.nom ?? c.metier}`;
  }
  const reste = (faits(acteur)[c.id] ?? 0) + c.delaiHeures * 3_600_000 - Date.now();
  if (reste > 0) return `De nouveau disponible dans ${duree(reste)}`;
  return null;
}

// ───────────────────────────────────────────────────────────────────────────
// Déroulement
// ───────────────────────────────────────────────────────────────────────────

function ouvrirTableau(acteur: FormId, t: Tableau): void {
  const e = enCours(acteur);
  envoyerA(acteur, {
    t: "contrats",
    remplace: "contrats",
    ouvert: true,
    tableau: t.nom,
    enCours: e ? e.contrat.nom : null,
    contrats: donnees.contrats
      .filter((c) => c.tableau === t.nom)
      .map((c) => ({
        id: c.id,
        nom: c.nom,
        description: c.description,
        recompense: c.recompense,
        etapes: c.etapes.length,
        raison: empechement(acteur, c),
      })),
  });
}

const fermerTableau = (acteur: FormId) => envoyerA(acteur, { t: "contrats", remplace: "contrats", ouvert: false });

function accepter(acteur: FormId, id: string): void {
  const t = tableauProche(acteur);
  if (!t) return erreur(acteur, "Approche-toi du tableau des contrats.");
  const c = donnees.contrats.find((x) => x.id === id && x.tableau === t.nom);
  if (!c) return erreur(acteur, "Ce contrat n'existe plus.");
  if (enCours(acteur)) return erreur(acteur, "Tu as déjà un contrat en cours (/contrat abandonner pour l'arrêter).");
  const raison = empechement(acteur, c);
  if (raison) return erreur(acteur, raison);

  ecrireEnCours(acteur, { id: c.id, etape: 0, porte: null });
  fermerTableau(acteur);
  journal("contrats", `${nomDe(acteur)} (profil ${profilDe(acteur)}) accepte « ${c.nom} »`);
  informer(acteur, `Contrat accepté : ${c.nom}. Ton objectif est affiché en haut à droite.`);
  rafraichir(acteur);
}

function abandonner(acteur: FormId): void {
  const e = enCours(acteur);
  if (!e) return erreur(acteur, "Tu n'as pas de contrat en cours.");
  travaux.delete(acteur);
  ecrireEnCours(acteur, null);
  fermerTableau(acteur);
  journal("contrats", `${nomDe(acteur)} abandonne « ${e.contrat.nom} »`);
  informer(acteur, `Contrat abandonné : ${e.contrat.nom}.`);
  rafraichir(acteur);
}

/** [G] sur place : le travail commence. */
function commencer(acteur: FormId): void {
  const e = enCours(acteur);
  if (!e || travaux.has(acteur)) return;
  if (distanceVers(acteur, e.etape.position) > e.etape.rayon) return;
  travaux.set(acteur, { fin: Date.now() + e.etape.secondes * 1000, etape: e.ec.etape });
}

function terminerEtape(acteur: FormId, e: { ec: EnCours; contrat: Contrat; etape: Etape }): void {
  const suivante = e.ec.etape + 1;
  const total = e.contrat.etapes.length;
  if (suivante >= total) return terminerContrat(acteur, e.contrat);
  // Ce qu'on porte : commence à la fin d'une étape « porter », s'arrête à la fin de la suivante.
  ecrireEnCours(acteur, { id: e.contrat.id, etape: suivante, porte: e.etape.porter });
  informer(acteur, `Étape ${suivante}/${total} terminée. Ensuite : ${e.contrat.etapes[suivante].texte}.`);
}

function terminerContrat(acteur: FormId, c: Contrat): void {
  ecrireEnCours(acteur, null);
  const f = faits(acteur);
  f[c.id] = Date.now();
  mp.set(acteur, "private.rp_contrats_faits", f);
  if (c.recompense > 0) ajouterObjet(acteur, 0xf, c.recompense);
  journal("contrats", `${nomDe(acteur)} (profil ${profilDe(acteur)}) termine « ${c.nom} » : +${c.recompense} septims`);
  informer(
    acteur,
    `Contrat terminé : ${c.nom}. Tu reçois ${c.recompense} septims.` +
      (c.delaiHeures > 0 ? ` Tu pourras le refaire dans ${duree(c.delaiHeures * 3_600_000)}.` : "")
  );
}

/** Toutes les 250 ms : les travaux en cours sont-ils finis, ou interrompus ? */
function verifierTravaux(): void {
  for (const [acteur, t] of travaux) {
    const e = enCours(acteur);
    if (!e || e.ec.etape !== t.etape || !estEnLigne(acteur) || estAuSol(acteur)) {
      travaux.delete(acteur);
      continue;
    }
    if (distanceVers(acteur, e.etape.position) > e.etape.rayon * 1.5) {
      travaux.delete(acteur);
      erreur(acteur, "Tu t'es éloigné : travail interrompu.");
      continue;
    }
    if (Date.now() >= t.fin) {
      travaux.delete(acteur);
      terminerEtape(acteur, e);
      rafraichir(acteur);
    }
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Commandes des admins
// ───────────────────────────────────────────────────────────────────────────

const AIDE_ADMIN = [
  "/contrats — liste des tableaux et contrats",
  "/contrats tableau Nom — pose (ou déplace) un tableau à ta position",
  "/contrats supprimer-tableau Nom",
  "/contrats creer Tableau | Nom du contrat — crée un contrat et le met en édition",
  "/contrats editer id — met un contrat existant en édition",
  "/contrats supprimer id",
  "Sur le contrat en édition :",
  "/contrats etape Action | Texte — ajoute une étape à ta position (ex : Balayer | Balaie devant la forge)",
  "/contrats retirer-etape — retire la dernière étape",
  "/contrats tp n — te téléporte à l'étape n",
  "Sur la dernière étape : /contrats duree secondes | rayon unités | animation nom | porter nom",
  `  animations : ${Object.keys(config.contrats.animations).join(", ")}, aucune`,
  `  porter : ${Object.keys(config.contrats.porter).join(", ")}, aucun`,
  "Sur le contrat : /contrats nom texte | description texte | recompense septims | delai heures | metier id (ou aucun)",
  "/contrats recharger — relit contrats.json",
].join("\n");

function idLibre(nom: string): string {
  const base = simplifier(nom).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "contrat";
  let id = base;
  for (let n = 2; donnees.contrats.some((c) => c.id === id); n++) id = `${base}-${n}`;
  return id;
}

function trouverTableau(texte: string): Tableau | undefined {
  const t = simplifier(texte);
  return donnees.tableaux.find((x) => simplifier(x.nom) === t) ?? donnees.tableaux.find((x) => simplifier(x.nom).startsWith(t));
}

function commandeAdmin(acteur: FormId, args: string[], reste: string): void {
  const sous = (args[0] ?? "").toLowerCase();
  const apres = reste.slice(args[0]?.length ?? 0).trim();
  const edite = donnees.contrats.find((c) => c.id === editions.get(acteur));
  const derniere = edite?.etapes[edite.etapes.length - 1];
  const modifie = (txt: string) => {
    sauver();
    informer(acteur, txt);
  };

  switch (sous) {
    case "": {
      const lignes = donnees.tableaux.map((t) => {
        const liste = donnees.contrats
          .filter((c) => c.tableau === t.nom)
          .map((c) => `  ${c.id} — ${c.nom} : ${c.etapes.length} étape(s), ${c.recompense} septims, tous les ${c.delaiHeures} h${c.metier ? `, ${c.metier}` : ""}`);
        return [`Tableau ${t.nom} :`, ...(liste.length ? liste : ["  (aucun contrat)"])].join("\n");
      });
      const enEdition = edite ? `En édition : ${edite.id}.` : "Aucun contrat en édition.";
      return informer(acteur, [...(lignes.length ? lignes : ["Aucun tableau. /contrats tableau Nom"]), enEdition, "/contrats aide pour les commandes."].join("\n"));
    }
    case "aide":
      return informer(acteur, AIDE_ADMIN);
    case "recharger":
      charger();
      return informer(acteur, `contrats.json relu : ${donnees.tableaux.length} tableau(x), ${donnees.contrats.length} contrat(s).`);

    case "tableau": {
      const nom = nettoyer(apres).slice(0, 40);
      if (!nom) return erreur(acteur, "Utilisation : /contrats tableau Nom");
      const existant = donnees.tableaux.find((t) => simplifier(t.nom) === simplifier(nom));
      if (existant) existant.position = positionDe(acteur);
      else donnees.tableaux.push({ nom, position: positionDe(acteur) });
      journal("contrats", `${nomDe(acteur)} ${existant ? "déplace" : "pose"} le tableau ${nom}`);
      return modifie(`Tableau ${nom} ${existant ? "déplacé" : "posé"} ici.`);
    }
    case "supprimer-tableau": {
      const t = trouverTableau(apres);
      if (!t) return erreur(acteur, "Tableau inconnu.");
      donnees.tableaux = donnees.tableaux.filter((x) => x !== t);
      journal("contrats", `${nomDe(acteur)} supprime le tableau ${t.nom}`);
      return modifie(`Tableau ${t.nom} supprimé (ses contrats restent, sans tableau).`);
    }
    case "creer":
    case "créer": {
      const [nomTableau, nomContrat] = apres.split("|").map((x) => nettoyer(x ?? ""));
      const t = trouverTableau(nomTableau ?? "");
      if (!t || !nomContrat) return erreur(acteur, "Utilisation : /contrats creer Tableau | Nom du contrat");
      const c: Contrat = {
        id: idLibre(nomContrat),
        tableau: t.nom,
        nom: nomContrat.slice(0, 60),
        description: "",
        recompense: config.contrats.recompenseParDefaut,
        delaiHeures: config.contrats.delaiHeuresParDefaut,
        metier: null,
        etapes: [],
      };
      donnees.contrats.push(c);
      editions.set(acteur, c.id);
      journal("contrats", `${nomDe(acteur)} crée le contrat ${c.id} (${t.nom})`);
      return modifie(`Contrat « ${c.nom} » créé (id ${c.id}) et en édition. Ajoute ses étapes : /contrats etape Action | Texte`);
    }
    case "editer":
    case "éditer": {
      const c = donnees.contrats.find((x) => x.id === apres);
      if (!c) return erreur(acteur, "Contrat inconnu (voir /contrats).");
      editions.set(acteur, c.id);
      return informer(acteur, `En édition : ${c.id} (${c.etapes.length} étape(s)).`);
    }
    case "supprimer": {
      const c = donnees.contrats.find((x) => x.id === apres);
      if (!c) return erreur(acteur, "Contrat inconnu (voir /contrats).");
      donnees.contrats = donnees.contrats.filter((x) => x !== c);
      journal("contrats", `${nomDe(acteur)} supprime le contrat ${c.id}`);
      return modifie(`Contrat ${c.id} supprimé.`);
    }
  }

  // La suite porte sur le contrat en édition.
  if (!edite) return erreur(acteur, "Aucun contrat en édition : /contrats creer ou /contrats editer id. (/contrats aide)");

  switch (sous) {
    case "etape":
    case "étape": {
      const [action, texte] = apres.split("|").map((x) => nettoyer(x ?? ""));
      if (!action || !texte) return erreur(acteur, "Utilisation : /contrats etape Action | Texte (ex : Balayer | Balaie devant la forge)");
      edite.etapes.push({
        texte: texte.slice(0, 100),
        action: action.slice(0, 30),
        position: positionDe(acteur),
        rayon: config.contrats.rayonParDefaut,
        secondes: config.contrats.secondesParDefaut,
        animation: null,
        porter: null,
      });
      return modifie(`Étape ${edite.etapes.length} ajoutée ici à « ${edite.nom} ».`);
    }
    case "retirer-etape": {
      if (!edite.etapes.pop()) return erreur(acteur, "Ce contrat n'a pas d'étape.");
      return modifie(`Dernière étape retirée (${edite.etapes.length} restante(s)).`);
    }
    case "tp": {
      const etape = edite.etapes[Number(apres) - 1];
      if (!etape) return erreur(acteur, `Étape inconnue (1 à ${edite.etapes.length}).`);
      teleporter(acteur, etape.position);
      return informer(acteur, `Étape ${apres} : ${etape.action} — ${etape.texte}`);
    }
    case "duree":
    case "durée":
    case "rayon": {
      const n = Number(apres);
      if (!derniere) return erreur(acteur, "Ajoute d'abord une étape.");
      if (!Number.isFinite(n) || n < 1 || n > (sous === "rayon" ? 2000 : 600)) return erreur(acteur, "Nombre invalide.");
      if (sous === "rayon") derniere.rayon = n;
      else derniere.secondes = n;
      return modifie(sous === "rayon" ? `Rayon de la dernière étape : ${n} unités (~${Math.round(n / 70)} m).` : `Durée de la dernière étape : ${n} s.`);
    }
    case "animation":
    case "porter": {
      if (!derniere) return erreur(acteur, "Ajoute d'abord une étape.");
      const nom = apres.toLowerCase();
      const aucun = nom === "aucune" || nom === "aucun" || nom === "";
      const liste = sous === "animation" ? config.contrats.animations : config.contrats.porter;
      // Un nom inconnu est accepté tel quel : c'est peut-être une animation du jeu (« IdleXxx »).
      const valeur = aucun ? null : liste[nom] ? nom : apres;
      if (sous === "animation") derniere.animation = valeur;
      else derniere.porter = valeur;
      return modifie(`${sous === "animation" ? "Animation" : "À porter après"} la dernière étape : ${valeur ?? "aucun(e)"}.`);
    }
    case "nom":
    case "description": {
      const texte = nettoyer(apres).slice(0, sous === "nom" ? 60 : 300);
      if (!texte) return erreur(acteur, `Utilisation : /contrats ${sous} texte`);
      if (sous === "nom") edite.nom = texte;
      else edite.description = texte;
      return modifie(`${sous === "nom" ? "Nom" : "Description"} mis(e) à jour.`);
    }
    case "recompense":
    case "récompense":
    case "delai":
    case "délai": {
      const n = Number(apres);
      if (!Number.isFinite(n) || n < 0 || n > 100_000) return erreur(acteur, "Nombre invalide.");
      if (sous.startsWith("r")) edite.recompense = Math.floor(n);
      else edite.delaiHeures = n;
      return modifie(sous.startsWith("r") ? `Récompense : ${Math.floor(n)} septims.` : `Délai : ${n} h.`);
    }
    case "metier":
    case "métier": {
      if (["aucun", ""].includes(apres.toLowerCase())) {
        edite.metier = null;
        return modifie("Contrat ouvert à tous.");
      }
      const m = trouverMetier(apres);
      if (!m) return erreur(acteur, "Métier inconnu (voir /metiers).");
      edite.metier = m.id;
      return modifie(`Contrat réservé aux ${m.nom.toLowerCase()}s.`);
    }
    default:
      return erreur(acteur, "Sous-commande inconnue. /contrats aide");
  }
}

// ───────────────────────────────────────────────────────────────────────────

export function init(): void {
  charger();

  // ── L'encadré : travail sur place (G passe d'abord au travail), puis tableau ──
  interaction({
    id: "contrat-travail",
    sur: "soi",
    proposer: (acteur) => {
      if (estAuSol(acteur) || travaux.has(acteur)) return null;
      const e = enCours(acteur);
      return e && distanceVers(acteur, e.etape.position) <= e.etape.rayon ? e.etape.action : null;
    },
    executer: commencer,
  });
  interaction({
    id: "contrat-tableau",
    sur: "soi",
    proposer: (acteur) => (!estAuSol(acteur) && tableauProche(acteur) ? "Tableau des contrats" : null),
    executer: (acteur) => {
      const t = tableauProche(acteur);
      if (t) ouvrirTableau(acteur, t);
    },
  });
  detail({
    sur: "soi",
    texte: (acteur) => {
      const t = travaux.get(acteur);
      const e = t && enCours(acteur);
      return t && e ? `${e.etape.action}… ${Math.max(0, Math.ceil((t.fin - Date.now()) / 1000))} s` : null;
    },
  });

  objectif((acteur) => {
    const e = enCours(acteur);
    if (!e) return null;
    const d = distanceVers(acteur, e.etape.position);
    const ou = d <= e.etape.rayon ? "tu y es" : Number.isFinite(d) ? metres(d) : "dans une autre zone";
    return `${e.contrat.nom} (${e.ec.etape + 1}/${e.contrat.etapes.length}) : ${e.etape.texte} — ${ou}`;
  });

  animation((acteur) => {
    const e = enCours(acteur);
    if (!e) return null;
    const auTravail = travaux.has(acteur) ? animationDe(e.etape.animation) : null;
    return auTravail ?? porterDe(e.ec.porte);
  });

  // ── La fenêtre du tableau ──
  surAction("contrat-accepter", (acteur, action) => {
    if (typeof action.id === "string") accepter(acteur, action.id);
  });
  surAction("contrat-abandonner", abandonner);

  toutesLes(250, verifierTravaux);

  // À terre : on arrête de travailler et on lâche ce qu'on porte.
  ecouter("onDeath", (acteur) => {
    travaux.delete(acteur);
    const e = enCours(acteur);
    if (e?.ec.porte) {
      ecrireEnCours(acteur, { id: e.ec.id, etape: Math.max(0, e.ec.etape - 1), porte: null });
      informer(acteur, "Tu as lâché ton chargement : il faudra retourner le chercher.");
    }
  });
  surDeconnexion((acteur) => travaux.delete(acteur));

  commande({
    nom: "contrat",
    usage: "/contrat [abandonner]",
    aide: "Ton contrat de travail en cours (les contrats se prennent aux tableaux en ville).",
    executer: (acteur, args) => {
      if ((args[0] ?? "").toLowerCase() === "abandonner") return abandonner(acteur);
      const e = enCours(acteur);
      if (!e) return informer(acteur, "Aucun contrat en cours. Les tableaux des contrats sont en ville.");
      informer(
        acteur,
        `${e.contrat.nom} — étape ${e.ec.etape + 1}/${e.contrat.etapes.length} : ${e.etape.texte}. ` +
          `Paie : ${e.contrat.recompense} septims. /contrat abandonner pour arrêter.`
      );
    },
  });

  commande({
    nom: "contrats",
    usage: "/contrats [aide | tableau | creer | etape | ...]",
    aide: "Construire les tableaux et contrats de travail (/contrats aide).",
    admin: true,
    executer: commandeAdmin,
  });
}
