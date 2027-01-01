/**
 * core/inventaire.ts — Donner, retirer et compter des objets.
 *
 * Le serveur skymp fait tourner Papyrus (le langage de script de Skyrim).
 * Pour toucher aux inventaires, on appelle les mêmes fonctions que les
 * scripts du jeu : AddItem, RemoveItem.
 *
 * Un objet de base (épée, potion...) se passe à Papyrus comme
 * `{ type: "espm", desc }`, un objet du monde (acteur, coffre) comme
 * `{ type: "form", desc }`. Vérifié dans misc/tests/ de skymp.
 */

/** Un objet et sa quantité. `id` = FormID de l'objet de base (0xF = septims). */
export interface Quantite {
  id: number;
  n: number;
}

const refMonde = (formId: FormId): PapyrusObject => ({ type: "form", desc: mp.getDescFromId(formId) });
const refBase = (formId: FormId): PapyrusObject => ({ type: "espm", desc: mp.getDescFromId(formId) });

/** Les types d'enregistrement esp qui sont des objets d'inventaire. */
const TYPES_OBJETS = ["WEAP", "ARMO", "AMMO", "MISC", "ALCH", "INGR", "BOOK", "SCRL", "SLGM", "KEYM", "LIGH", "LVLI"];

/**
 * Infos sur un objet de base, ou null si ce FormID n'est pas un objet
 * d'inventaire connu du serveur. `editorId` est le nom technique
 * ("IronSword") : le serveur ne connaît pas les noms traduits.
 */
export function infoObjet(id: number): { editorId: string; type: string } | null {
  const r = mp.lookupEspmRecordById(id);
  if (!r || !r.record || !TYPES_OBJETS.includes(r.record.type)) return null;
  return { editorId: r.record.editorId, type: r.record.type };
}

/** Ajoute `n` exemplaires de l'objet `id` dans l'inventaire de `acteur`. */
export function ajouterObjet(acteur: FormId, id: number, n: number): void {
  mp.callPapyrusFunction("method", "ObjectReference", "AddItem", refMonde(acteur), [refBase(id), n, true]);
}

/** Déplace `n` exemplaires de l'objet `id` de `source` vers `destination`. */
export function deplacerObjet(source: FormId, destination: FormId, id: number, n: number): void {
  mp.callPapyrusFunction("method", "ObjectReference", "RemoveItem", refMonde(source), [
    refBase(id),
    n,
    true,
    refMonde(destination),
  ]);
}

/**
 * Les objets « simples » de l'inventaire, regroupés par objet.
 *
 * ⚠️ Un objet équipé, amélioré, enchanté par le joueur ou empoisonné a des
 * données en plus. RemoveItem de skymp ne sait pas le retirer (il lève une
 * erreur) : on ne le compte donc pas ici. Le joueur doit d'abord le
 * déséquiper (skymp5-server/cpp/server_guest_lib/Inventory.cpp, RemoveItems).
 */
export function objetsSimples(acteur: FormId): Quantite[] {
  const inventaire = mp.get(acteur, "inventory");
  const entrees: any[] = Array.isArray(inventaire?.entries) ? inventaire.entries : [];
  const totaux = new Map<number, number>();
  for (const e of entrees) {
    if (typeof e?.baseId !== "number" || typeof e?.count !== "number" || e.count <= 0) continue;
    const extras = Object.keys(e).filter((k) => k !== "baseId" && k !== "count" && e[k] !== null && e[k] !== undefined);
    if (extras.length) continue;
    totaux.set(e.baseId, (totaux.get(e.baseId) ?? 0) + e.count);
  }
  return [...totaux].map(([id, n]) => ({ id, n }));
}

/** Combien d'exemplaires simples de l'objet `id` l'acteur possède. */
export function quantiteSimple(acteur: FormId, id: number): number {
  return objetsSimples(acteur).find((o) => o.id === id)?.n ?? 0;
}
