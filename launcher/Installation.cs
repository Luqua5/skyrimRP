// Installer et tenir à jour le dossier du jeu : vérifier Skyrim, télécharger les fichiers du kit,
// activer les plugins, ranger le Creation Club, créer le raccourci.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;

namespace SkyrimRP.Launcher
{
    /// <summary>Où en est une opération longue (affiché sous le bouton).</summary>
    internal sealed class Avancement
    {
        public string Texte;
        /// <summary>0 à 1, ou -1 si on ne sait pas.</summary>
        public double Fraction = -1;

        public Avancement(string texte, double fraction = -1)
        {
            Texte = texte;
            Fraction = fraction;
        }
    }

    /// <summary>Ce qui manque avant de pouvoir jouer.</summary>
    internal sealed class Bilan
    {
        public bool JeuPresent;
        public int FichiersAFaire;
        public long OctetsAFaire;
        public bool PretAJouer => JeuPresent && FichiersAFaire == 0;
    }

    internal static class Installation
    {
        /// <summary>Estimation rapide (sans relire les gros fichiers) pour le texte du bouton.</summary>
        public static Bilan Evaluer(string jeu, Manifeste m)
        {
            var etat = EtatLocal.Lire(jeu);
            var b = new Bilan { JeuPresent = JeuSembleBon(jeu, m, etat) };
            foreach (var f in m.Fichiers)
            {
                var info = new FileInfo(Manifeste.CheminDans(jeu, f.Chemin));
                if (etat.Fichiers.TryGetValue(f.Chemin, out var e) && e.Valeur == f.Sha256 && e.Correspond(info)) continue;
                b.FichiersAFaire++;
                b.OctetsAFaire += f.Taille;
            }
            return b;
        }

        private static bool JeuSembleBon(string jeu, Manifeste m, EtatLocal etat)
        {
            var exe = Path.Combine(jeu, "SkyrimSE.exe");
            if (!File.Exists(exe) || FileVersionInfo.GetVersionInfo(exe).FileVersion != m.VersionJeu) return false;
            foreach (var esm in m.Esm)
            {
                var info = new FileInfo(Path.Combine(jeu, "Data", esm.Key));
                if (!info.Exists) return false;
                if (etat.Esm.TryGetValue(esm.Key, out var e) && e.Correspond(info) && e.Valeur != esm.Value) return false;
            }
            return true;
        }

        /// <summary>
        /// Skyrim est-il dans la bonne version, avec des .esm identiques à ceux du serveur ?
        /// (Sinon le serveur refuserait la connexion.) Renvoie null si oui, sinon la raison.
        /// </summary>
        public static async Task<string> VerifierJeuAsync(string jeu, Manifeste m, IProgress<Avancement> p)
        {
            var exe = Path.Combine(jeu, "SkyrimSE.exe");
            if (!File.Exists(exe)) return "Skyrim n'est pas installé";
            var version = FileVersionInfo.GetVersionInfo(exe).FileVersion;
            if (version != m.VersionJeu) return $"Skyrim est en version {version}, le serveur demande {m.VersionJeu}";
            var etat = EtatLocal.Lire(jeu);
            var i = 0;
            foreach (var esm in m.Esm)
            {
                p?.Report(new Avancement($"Vérification de Skyrim ({esm.Key})...", (double)i++ / m.Esm.Count));
                var info = new FileInfo(Path.Combine(jeu, "Data", esm.Key));
                if (!info.Exists) return $"{esm.Key} manque";
                string md5;
                if (etat.Esm.TryGetValue(esm.Key, out var e) && e.Correspond(info)) md5 = e.Valeur;
                else
                {
                    md5 = await Task.Run(() => Md5(info.FullName));
                    etat.Esm[esm.Key] = Empreinte.De(info, md5);
                    etat.Ecrire(jeu);
                }
                if (md5 != esm.Value) return $"{esm.Key} est différent de celui du serveur";
            }
            return null;
        }

        private static string Md5(string chemin)
        {
            using (var h = MD5.Create())
            using (var f = new FileStream(chemin, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 20))
                return BitConverter.ToString(h.ComputeHash(f)).Replace("-", "");
        }

        /// <summary>
        /// Met les fichiers du kit à jour : ne télécharge que ce qui manque ou a changé, retire ce
        /// qui n'est plus dans le kit. Renvoie le nombre de fichiers téléchargés.
        /// </summary>
        public static async Task<int> SynchroniserAsync(Portail portail, string session, string jeu, Manifeste m,
            IProgress<Avancement> p, CancellationToken annulation)
        {
            var etat = EtatLocal.Lire(jeu);
            var verrou = new object();

            // 1. Ce qui est déjà bon (relu seulement si la taille ou la date a changé)
            var aTelecharger = new List<FichierKit>();
            var vus = 0;
            foreach (var f in m.Fichiers)
            {
                annulation.ThrowIfCancellationRequested();
                var info = new FileInfo(Manifeste.CheminDans(jeu, f.Chemin));
                vus++;
                if (etat.Fichiers.TryGetValue(f.Chemin, out var e) && e.Valeur == f.Sha256 && e.Correspond(info)) continue;
                if (info.Exists && info.Length == f.Taille)
                {
                    if (vus % 20 == 0) p?.Report(new Avancement($"Vérification des fichiers ({vus}/{m.Fichiers.Count})...", (double)vus / m.Fichiers.Count));
                    if (await Task.Run(() => Telechargement.Sha256(info.FullName)) == f.Sha256)
                    {
                        etat.Fichiers[f.Chemin] = Empreinte.De(info, f.Sha256);
                        continue;
                    }
                }
                aTelecharger.Add(f);
            }

            // 2. Téléchargement, 4 fichiers à la fois
            long total = aTelecharger.Sum(f => f.Taille), fait = 0;
            var finis = 0;
            if (aTelecharger.Count > 0)
            {
                Journal.Ecrire($"Kit {m.Version} : {aTelecharger.Count} fichier(s) à télécharger ({total / 1048576.0:0.0} Mo)");
                var file = new Queue<FichierKit>(aTelecharger);
                var dernierAffichage = DateTime.MinValue;
                Action rapporter = () =>
                {
                    if ((DateTime.UtcNow - dernierAffichage).TotalMilliseconds < 150) return;
                    dernierAffichage = DateTime.UtcNow;
                    var f = Interlocked.Read(ref fait);
                    p?.Report(new Avancement($"Téléchargement des fichiers : {finis}/{aTelecharger.Count} ({f / 1048576.0:0} / {total / 1048576.0:0} Mo)",
                        total > 0 ? (double)f / total : -1));
                };
                using (var arret = CancellationTokenSource.CreateLinkedTokenSource(annulation))
                {
                    async Task Ouvrier()
                    {
                        try
                        {
                            while (true)
                            {
                                FichierKit f;
                                lock (verrou)
                                {
                                    if (file.Count == 0) return;
                                    f = file.Dequeue();
                                }
                                var chemin = Manifeste.CheminDans(jeu, f.Chemin);
                                await portail.TelechargerObjetAsync(session, f.Sha256, f.Taille, chemin, n =>
                                {
                                    Interlocked.Add(ref fait, n);
                                    lock (verrou) rapporter();
                                }, arret.Token);
                                lock (verrou)
                                {
                                    etat.Fichiers[f.Chemin] = Empreinte.De(new FileInfo(chemin), f.Sha256);
                                    finis++;
                                    if (finis % 50 == 0) etat.Ecrire(jeu); // reprise plus rapide si on s'arrête en route
                                    rapporter();
                                }
                            }
                        }
                        catch
                        {
                            arret.Cancel(); // un échec arrête les autres téléchargements
                            throw;
                        }
                    }
                    var taches = Enumerable.Range(0, 4).Select(_ => Task.Run(Ouvrier)).ToArray();
                    try
                    {
                        await Task.WhenAll(taches);
                    }
                    catch
                    {
                        // Remonter la vraie erreur, pas l'annulation qu'elle a provoquée chez les autres.
                        var vraie = taches.Where(t => t.IsFaulted).SelectMany(t => t.Exception.InnerExceptions)
                            .FirstOrDefault(e => !(e is OperationCanceledException));
                        if (vraie != null) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(vraie).Throw();
                        throw;
                    }
                    finally
                    {
                        lock (verrou) etat.Ecrire(jeu);
                    }
                }
            }

            // 3. Ce qui n'est plus dans le kit (seulement les fichiers que le launcher a installés)
            var attendus = new HashSet<string>(m.Fichiers.Select(f => f.Chemin), StringComparer.OrdinalIgnoreCase);
            foreach (var ancien in etat.Fichiers.Keys.Where(k => !attendus.Contains(k)).ToList())
            {
                try
                {
                    var chemin = Manifeste.CheminDans(jeu, ancien);
                    if (File.Exists(chemin)) File.Delete(chemin);
                    Journal.Ecrire("Retiré (plus dans le kit) : " + ancien);
                }
                catch (Exception e) { Journal.Ecrire($"Impossible de retirer {ancien} : {e.Message}"); }
                etat.Fichiers.Remove(ancien);
            }
            etat.Version = m.Version;
            etat.Ecrire(jeu);
            return aTelecharger.Count;
        }

        /// <summary>
        /// Les derniers réglages, à chaque lancement (rapide) : Creation Club mis de côté,
        /// steam_appid.txt, plugins activés, launcher et raccourci sur le Bureau.
        /// </summary>
        public static void Preparer(string jeu, Manifeste m)
        {
            // Le serveur ne charge que les 5 .esm de base : le contenu Creation Club (cc*, et
            // _ResourcePack que Skyrim.ccc charge aussi) est rangé dans Data_disabled pour que le
            // jeu charge exactement les mêmes fichiers que le serveur.
            var data = Path.Combine(jeu, "Data");
            var cc = Directory.GetFiles(data, "cc*").Concat(Directory.GetFiles(data, "_ResourcePack.*"))
                .Where(f => new[] { ".esm", ".esl", ".bsa" }.Contains(Path.GetExtension(f).ToLowerInvariant())).ToList();
            if (cc.Count > 0)
            {
                var range = Path.Combine(jeu, "Data_disabled");
                Directory.CreateDirectory(range);
                foreach (var f in cc)
                {
                    var dst = Path.Combine(range, Path.GetFileName(f));
                    if (File.Exists(dst)) File.Delete(dst);
                    File.Move(f, dst);
                }
                Journal.Ecrire($"{cc.Count} fichier(s) Creation Club rangé(s) dans Data_disabled");
            }

            // Sans lui, lancer le jeu hors du dossier Steam fait lancer par Steam SA version du jeu.
            var appid = Path.Combine(jeu, "steam_appid.txt");
            if (!File.Exists(appid)) File.WriteAllText(appid, m.AppSteam > 0 ? m.AppSteam.ToString() : "489830");

            ActiverPlugins(m.Plugins);

            var etat = EtatLocal.Lire(jeu);
            var launcher = InstallerLauncher(jeu);
            if (!etat.RaccourciCree)
            {
                CreerRaccourci(launcher, jeu);
                etat.RaccourciCree = true; // une seule fois : s'il le supprime, c'est son choix
                etat.Ecrire(jeu);
            }
        }

        /// <summary>
        /// Plugins.txt (partagé par toutes les copies de Skyrim SE du PC) : les plugins du kit
        /// sont activés. Les lignes des plugins absents d'un dossier sont ignorées par ce jeu-là.
        /// </summary>
        private static void ActiverPlugins(List<string> plugins)
        {
            if (plugins.Count == 0) return;
            var fichier = Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA") ?? "", "Skyrim Special Edition", "Plugins.txt");
            Directory.CreateDirectory(Path.GetDirectoryName(fichier));
            var lignes = File.Exists(fichier)
                ? File.ReadAllLines(fichier).ToList()
                : new List<string> { "# This file is used by Skyrim to keep track of your downloaded content.", "# Please do not modify this file." };
            var avant = string.Join("\n", lignes);
            foreach (var p in plugins)
            {
                lignes.RemoveAll(l => l.TrimStart('*').Equals(p, StringComparison.OrdinalIgnoreCase));
                lignes.Add("*" + p);
            }
            if (string.Join("\n", lignes) != avant) File.WriteAllLines(fichier, lignes);
        }

        /// <summary>
        /// Copie le launcher dans le dossier du jeu s'il tourne d'ailleurs (premier lancement
        /// depuis Téléchargements). Renvoie le chemin du launcher du dossier du jeu.
        /// </summary>
        private static string InstallerLauncher(string jeu)
        {
            var moi = Assembly.GetExecutingAssembly().Location;
            var cible = Path.Combine(jeu, "SkyrimRP-Launcher.exe");
            if (string.Equals(Path.GetFullPath(moi), Path.GetFullPath(cible), StringComparison.OrdinalIgnoreCase)) return cible;
            try
            {
                if (!File.Exists(cible) || Telechargement.Sha256(cible) != Telechargement.Sha256(moi))
                {
                    File.Copy(moi, cible, true);
                    Journal.Ecrire("Launcher copié dans le dossier du jeu");
                }
            }
            catch (Exception e) { Journal.Ecrire("Copie du launcher impossible : " + e.Message); }
            return cible;
        }

        private static void CreerRaccourci(string launcher, string jeu)
        {
            try
            {
                var bureau = Environment.GetEnvironmentVariable("SKYRIMRP_BUREAU"); // tests
                if (string.IsNullOrEmpty(bureau)) bureau = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                var type = Type.GetTypeFromProgID("WScript.Shell");
                var shell = Activator.CreateInstance(type);
                var lnk = type.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { Path.Combine(bureau, "SkyrimRP.lnk") });
                var t = lnk.GetType();
                t.InvokeMember("TargetPath", BindingFlags.SetProperty, null, lnk, new object[] { launcher });
                t.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, lnk, new object[] { jeu });
                t.InvokeMember("IconLocation", BindingFlags.SetProperty, null, lnk, new object[] { Path.Combine(jeu, "SkyrimSE.exe") + ",0" });
                t.InvokeMember("Save", BindingFlags.InvokeMethod, null, lnk, null);
                Journal.Ecrire("Raccourci SkyrimRP créé sur le Bureau");
            }
            catch (Exception e) { Journal.Ecrire("Raccourci impossible : " + e.Message); }
        }
    }
}
