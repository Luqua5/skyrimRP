/**
 * modules/artisanat/materiaux.ts — De quel matériau est fait un objet ?
 *
 * Dans les fichiers du jeu, chaque arme ou armure porte des « mots-clés »
 * (KYWD), dont un pour son matériau : WeapMaterialDaedric,
 * ArmorMaterialEbony, DLC1WeapMaterialDragonbone...
 * On lit ces mots-clés avec mp.lookupEspmRecordById (vérifié sur un vrai
 * serveur) :
 *   - le champ KWDA de l'objet est une suite d'identifiants de 4 octets
 *     (octet de poids faible en premier) ;
 *   - ces identifiants sont « locaux » au fichier de l'objet (DLC) :
 *     `toGlobalRecordId` les convertit ;
 *   - le mot-clé lui-même donne son nom (editorId).
 * Le résultat est gardé en mémoire : il ne change pas pendant la partie.
 */

/** Noms français des matériaux, pour les messages. */
const NOMS: Record<string, string> = {
  Iron: "fer",
  IronBanded: "fer cerclé",
  Steel: "acier",
  SteelPlate: "plaques d'acier",
  Leather: "cuir",
  Hide: "fourrure",
  Studded: "clouté",
  Scaled: "écailles",
  Imperial: "impérial",
  ImperialLight: "impérial",
  ImperialHeavy: "impérial",
  ImperialStudded: "impérial clouté",
  Stormcloak: "Sombrages",
  Silver: "argent",
  Wood: "bois",
  Draugr: "draugr",
  DraugrHoned: "draugr",
  Orcish: "orque",
  Dwarven: "dwemer",
  Elven: "elfique",
  ElvenGilded: "elfique doré",
  Glass: "verre",
  Ebony: "ébonite",
  Daedric: "daedrique",
  Dragon: "dragon",
  Dragonbone: "os de dragon",
  Dragonplate: "plaques de dragon",
  Dragonscale: "écailles de dragon",
  Falmer: "falmer",
  FalmerHoned: "falmer",
  FalmerHardened: "falmer",
  Nordic: "nordique",
  NordicLight: "nordique",
  NordicHeavy: "nordique",
  Stalhrim: "stalhrim",
  StalhrimLight: "stalhrim",
  StalhrimHeavy: "stalhrim",
  Chitin: "chitine",
  ChitinLight: "chitine",
  ChitinHeavy: "chitine",
  Bonemold: "bonemold",
  BonemoldLight: "bonemold",
  BonemoldHeavy: "bonemold",
  Dawnguard: "Aube-garde",
  Vampire: "vampire",
  Hunter: "chasseur",
  MoragTong: "Morag Tong",
  Aetherium: "éthérium",
};

/** "Daedric" → "daedrique". Inconnu : le nom anglais tel quel. */
export const nomMateriau = (m: string) => NOMS[m] ?? m;

const cache = new Map<number, string[]>();

/** Lit les octets d'un champ comme une suite d'entiers de 4 octets. */
function entiers(data: Record<string, number>): number[] {
  const octets = Object.values(data);
  const resultat: number[] = [];
  for (let i = 0; i + 3 < octets.length; i += 4) {
    resultat.push((octets[i] | (octets[i + 1] << 8) | (octets[i + 2] << 16) | (octets[i + 3] << 24)) >>> 0);
  }
  return resultat;
}

/**
 * Les matériaux d'un objet de base, ex : ["Daedric"]. Vide pour un objet
 * sans matériau (nourriture, potion, lingot, bijou...).
 */
export function materiauxDe(baseId: number): string[] {
  const connu = cache.get(baseId);
  if (connu) return connu;

  const materiaux: string[] = [];
  const r = mp.lookupEspmRecordById(baseId);
  const kwda = r.record?.fields.find((f) => f.type === "KWDA");
  const versGlobal = r.toGlobalRecordId as ((id: number) => number) | undefined;
  if (kwda && typeof versGlobal === "function") {
    for (const local of entiers(kwda.data)) {
      const motCle = mp.lookupEspmRecordById(versGlobal(local)).record?.editorId ?? "";
      const trouve = /Material(.+)$/.exec(motCle);
      if (trouve) materiaux.push(trouve[1]);
    }
  }
  cache.set(baseId, materiaux);
  return materiaux;
}

/** Le matériau `m` correspond-il à une règle ? Le début suffit ("Dragon" → "Dragonbone"). */
export const correspond = (m: string, regle: string) => m.toLowerCase().startsWith(regle.toLowerCase());
