/**
 * types/fichiers.d.ts — Explique à TypeScript ce que donne `import page from "x.html"`.
 *
 * esbuild intègre le fichier tel quel, comme un texte (option
 * `--loader:.html=text` dans package.json). TypeScript ne le sait pas tout
 * seul : sans ce fichier, `npm run check` refuserait l'import.
 */
declare module "*.html" {
  const contenu: string;
  export default contenu;
}
