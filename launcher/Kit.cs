// La liste signée des fichiers publiés par l'admin (outils\generer_kit.ps1 -Publier),
// et ce que le launcher a déjà installé.
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace SkyrimRP.Launcher
{
    internal sealed class FichierKit
    {
        /// <summary>Chemin relatif au dossier du jeu, ex. Data\SKSE\Plugins\SkyrimPlatform.dll</summary>
        public string Chemin;
        public string Sha256;
        public long Taille;
    }

    internal sealed class DepotSteam
    {
        public uint Depot;
        /// <summary>En texte : ces numéros dépassent ce qu'un nombre JSON garde exactement.</summary>
        public string Manifest;
    }

    /// <summary>
    /// Le manifeste : ce qu'il faut installer. Il est signé sur le PC de l'admin avec une clé
    /// privée qui n'en sort jamais ; l'exe contient la clé publique (cle-publique.xml) et
    /// refuse un manifeste dont la signature ne correspond pas. Comme chaque fichier est
    /// ensuite vérifié par son empreinte, personne ne peut glisser un fichier modifié, même
    /// sans HTTPS.
    /// </summary>
    internal sealed class Manifeste
    {
        public string Version;
        public string ServeurIp;
        public int ServeurPort;

        public string VersionJeu;
        /// <summary>Nom du .esm → empreinte MD5 (majuscules), celle du serveur.</summary>
        public Dictionary<string, string> Esm = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public uint AppSteam;
        public List<DepotSteam> Depots = new List<DepotSteam>();
        public long TailleJeu;

        public string DepotDownloaderUrl;
        public string DepotDownloaderSha256;
        public long DepotDownloaderTaille;

        public List<string> Plugins = new List<string>();

        public Version LauncherVersion;
        public string LauncherSha256;
        public long LauncherTaille;

        public List<FichierKit> Fichiers = new List<FichierKit>();

        public long TailleKit
        {
            get
            {
                long t = 0;
                foreach (var f in Fichiers) t += f.Taille;
                return t;
            }
        }

        /// <summary>Lit la réponse de /api/kit : vérifie la signature, puis le contenu.</summary>
        public static Manifeste Lire(Dictionary<string, object> kit)
        {
            var texte = Json.Texte(kit, "manifeste");
            var signature = Json.Texte(kit, "signature");
            byte[] octetsSignature;
            try { octetsSignature = Convert.FromBase64String(signature ?? ""); }
            catch { octetsSignature = new byte[0]; }
            if (texte == null || !SignatureValide(Encoding.UTF8.GetBytes(texte), octetsSignature))
            {
                Journal.Ecrire("Liste des fichiers refusée : signature invalide");
                throw new RefusPortail(0, "signature", "La liste des fichiers envoyée par le serveur n'est pas signée par l'admin. Rien n'a été installé : préviens l'admin.");
            }
            try
            {
                return Analyser(Json.LireObjet(texte));
            }
            catch (RefusPortail) { throw; }
            catch (Exception e)
            {
                Journal.Ecrire("Liste des fichiers illisible : " + e);
                throw new RefusPortail(0, "manifeste", "La liste des fichiers du serveur est illisible. Mets le launcher à jour, ou préviens l'admin.");
            }
        }

        private static bool SignatureValide(byte[] donnees, byte[] signature)
        {
            using (var flux = typeof(Manifeste).Assembly.GetManifestResourceStream("cle-publique.xml"))
            using (var lecteur = new StreamReader(flux))
            using (var rsa = new RSACng())
            {
                rsa.FromXmlString(lecteur.ReadToEnd());
                return rsa.VerifyData(donnees, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
            }
        }

        private static Manifeste Analyser(Dictionary<string, object> d)
        {
            if ((Json.Entier(d, "format") ?? 0) != 1)
                throw new RefusPortail(0, "format", "Ce launcher est trop ancien pour les fichiers du serveur. Télécharge le nouveau launcher.");
            var m = new Manifeste { Version = Json.Texte(d, "version") ?? "?" };

            var serveur = Json.Objet(d, "serveur");
            m.ServeurIp = Json.Texte(serveur, "ip") ?? "";
            m.ServeurPort = Json.Entier(serveur, "port") ?? 7777;

            var jeu = Json.Objet(d, "jeu") ?? throw new FormatException("jeu");
            m.VersionJeu = Json.Texte(jeu, "version") ?? throw new FormatException("jeu.version");
            foreach (var kv in Json.Objet(jeu, "esm") ?? new Dictionary<string, object>()) m.Esm[kv.Key] = Convert.ToString(kv.Value).ToUpperInvariant();
            m.AppSteam = (uint)(Json.Long(jeu, "app") ?? 0);
            foreach (Dictionary<string, object> dep in Json.Liste(jeu, "depots") ?? new ArrayList())
                m.Depots.Add(new DepotSteam { Depot = (uint)(Json.Long(dep, "depot") ?? 0), Manifest = Json.Texte(dep, "manifest") });
            m.TailleJeu = Json.Long(jeu, "taille") ?? 0;

            var dd = Json.Objet(d, "depotDownloader");
            m.DepotDownloaderUrl = Json.Texte(dd, "url");
            m.DepotDownloaderSha256 = Json.Texte(dd, "sha256")?.ToLowerInvariant();
            m.DepotDownloaderTaille = Json.Long(dd, "taille") ?? 0;

            foreach (var p in Json.Liste(d, "plugins") ?? new ArrayList()) m.Plugins.Add(Convert.ToString(p));

            var l = Json.Objet(d, "launcher");
            if (l != null)
            {
                System.Version.TryParse(Json.Texte(l, "version") ?? "", out m.LauncherVersion);
                m.LauncherSha256 = Json.Texte(l, "sha256")?.ToLowerInvariant();
                m.LauncherTaille = Json.Long(l, "taille") ?? 0;
            }

            foreach (Dictionary<string, object> f in Json.Liste(d, "fichiers") ?? new ArrayList())
            {
                var fk = new FichierKit
                {
                    Chemin = Json.Texte(f, "chemin"),
                    Sha256 = Json.Texte(f, "sha256")?.ToLowerInvariant(),
                    Taille = Json.Long(f, "taille") ?? -1,
                };
                if (string.IsNullOrEmpty(fk.Chemin) || fk.Sha256 == null || fk.Sha256.Length != 64 || fk.Taille < 0)
                    throw new FormatException("fichier " + fk.Chemin);
                m.Fichiers.Add(fk);
            }
            return m;
        }

        /// <summary>
        /// Chemin complet d'un fichier du kit, en refusant tout ce qui sortirait du dossier du jeu
        /// (« ..\ », chemin absolu) : défense en plus de la signature.
        /// </summary>
        public static string CheminDans(string jeu, string relatif)
        {
            if (string.IsNullOrEmpty(relatif) || Path.IsPathRooted(relatif) || relatif.Contains("..") ||
                relatif.IndexOfAny(Path.GetInvalidPathChars()) >= 0 || relatif.Contains(":"))
                throw new RefusPortail(0, "chemin", $"Chemin de fichier refusé dans la liste du serveur : {relatif}");
            var racine = Path.GetFullPath(jeu).TrimEnd('\\') + "\\";
            var complet = Path.GetFullPath(Path.Combine(racine, relatif));
            if (!complet.StartsWith(racine, StringComparison.OrdinalIgnoreCase))
                throw new RefusPortail(0, "chemin", $"Chemin de fichier refusé dans la liste du serveur : {relatif}");
            return complet;
        }
    }

    /// <summary>Ce qu'on sait d'un fichier déjà vérifié : s'il n'a pas bougé, inutile de le relire.</summary>
    internal sealed class Empreinte
    {
        public string Valeur;
        public long Taille;
        public long Modif;

        public bool Correspond(FileInfo f) => f.Exists && f.Length == Taille && f.LastWriteTimeUtc.Ticks == Modif;

        public static Empreinte De(FileInfo f, string valeur) => new Empreinte { Valeur = valeur, Taille = f.Length, Modif = f.LastWriteTimeUtc.Ticks };
    }

    /// <summary>
    /// skyrimrp-etat.json, dans le dossier du jeu : les fichiers installés par le launcher (pour
    /// ne re-télécharger que ce qui change, et retirer ce qui n'est plus dans le kit).
    /// </summary>
    internal sealed class EtatLocal
    {
        public Dictionary<string, Empreinte> Fichiers = new Dictionary<string, Empreinte>(StringComparer.OrdinalIgnoreCase);
        public Dictionary<string, Empreinte> Esm = new Dictionary<string, Empreinte>(StringComparer.OrdinalIgnoreCase);
        public string Version;
        public bool RaccourciCree;

        private static string Chemin(string jeu) => Path.Combine(jeu, "skyrimrp-etat.json");

        public static EtatLocal Lire(string jeu)
        {
            var e = new EtatLocal();
            try
            {
                if (!File.Exists(Chemin(jeu))) return e;
                var d = Json.LireObjet(File.ReadAllText(Chemin(jeu), Encoding.UTF8));
                e.Version = Json.Texte(d, "version");
                e.RaccourciCree = Json.Vrai(d, "raccourciCree");
                LireEmpreintes(Json.Objet(d, "fichiers"), e.Fichiers);
                LireEmpreintes(Json.Objet(d, "esm"), e.Esm);
            }
            catch (Exception ex)
            {
                Journal.Ecrire("skyrimrp-etat.json illisible, tout sera revérifié : " + ex.Message);
            }
            return e;
        }

        private static void LireEmpreintes(Dictionary<string, object> source, Dictionary<string, Empreinte> cible)
        {
            if (source == null) return;
            foreach (var kv in source)
            {
                if (!(kv.Value is Dictionary<string, object> v)) continue;
                cible[kv.Key] = new Empreinte { Valeur = Json.Texte(v, "v"), Taille = Json.Long(v, "t") ?? -1, Modif = Json.Long(v, "m") ?? -1 };
            }
        }

        private static Dictionary<string, object> EcrireEmpreintes(Dictionary<string, Empreinte> source)
        {
            var d = new Dictionary<string, object>();
            foreach (var kv in source) d[kv.Key] = new Dictionary<string, object> { ["v"] = kv.Value.Valeur, ["t"] = kv.Value.Taille, ["m"] = kv.Value.Modif };
            return d;
        }

        public void Ecrire(string jeu)
        {
            var d = new Dictionary<string, object>
            {
                ["version"] = Version,
                ["raccourciCree"] = RaccourciCree,
                ["fichiers"] = EcrireEmpreintes(Fichiers),
                ["esm"] = EcrireEmpreintes(Esm),
            };
            var tmp = Chemin(jeu) + ".tmp";
            File.WriteAllText(tmp, Json.Ecrire(d), new UTF8Encoding(false));
            if (File.Exists(Chemin(jeu))) File.Delete(Chemin(jeu));
            File.Move(tmp, Chemin(jeu));
        }
    }
}
