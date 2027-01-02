// Point d'entrée du launcher SkyrimRP.
//
//   SkyrimRP-Launcher.exe                     la fenêtre
//   SkyrimRP-Launcher.exe --apres-maj         relancé par lui-même après une mise à jour
//   SkyrimRP-Launcher.exe --capture f.png [connecte|erreur|attente|installer|progression|steam]
//                                             dessine la fenêtre dans un PNG (vérifier l'apparence)
//   SkyrimRP-Launcher.exe --test --portail URL --jeu DOSSIER --resultat FICHIER [--steam LOGIN] [--maj]
//                                             sans fenêtre : connexion, installation / mise à jour,
//                                             ticket, SANS lancer le jeu (tests automatiques ;
//                                             voir SKYRIMRP_NAVIGATEUR, SKYRIMRP_DEPOTDOWNLOADER,
//                                             SKYRIMRP_BUREAU, SKYRIMRP_DONNEES)
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

namespace SkyrimRP.Launcher
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            if (args.Length > 1 && args[0] == "--capture")
            {
                if (args.Length > 2 && args[2] == "steam") DialogueSteam.Capturer(args[1]);
                else Fenetre.Capturer(args[1], args.Length > 2 ? args[2] : "");
                return 0;
            }
            NettoyerAncienneVersion();
            if (args.Length > 0 && args[0] == "--test") return Tester(args);

            // Un seul launcher à la fois (ils écouteraient le même port pour Discord).
            using (var unique = new Mutex(false, "SkyrimRP.Launcher"))
            {
                // Après une mise à jour, l'ancienne version est peut-être encore en train de se fermer.
                var attente = Array.IndexOf(args, "--apres-maj") >= 0 ? 15000 : 0;
                bool premier;
                try { premier = unique.WaitOne(attente); }
                catch (AbandonedMutexException) { premier = true; }
                if (!premier)
                {
                    MessageBox.Show("Le launcher SkyrimRP est déjà ouvert.", "SkyrimRP", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return 0;
                }
                string relancer;
                try
                {
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    Journal.Ecrire($"Démarrage (v{Assembly.GetExecutingAssembly().GetName().Version.ToString(3)})");
                    var fenetre = new Fenetre(new Actions(Reglages.Charger()));
                    Application.Run(fenetre);
                    relancer = fenetre.Relancer;
                }
                finally
                {
                    unique.ReleaseMutex();
                }
                if (relancer != null) Process.Start(relancer, "--apres-maj");
                return 0;
            }
        }

        /// <summary>Après une mise à jour, l'ancien exe (renommé en .ancien) n'est plus utilisé.</summary>
        private static void NettoyerAncienneVersion()
        {
            try
            {
                var ancien = Assembly.GetExecutingAssembly().Location + ".ancien";
                if (File.Exists(ancien)) File.Delete(ancien);
            }
            catch
            {
                // encore verrouillé : ce sera pour la prochaine fois
            }
        }

        private static string Argument(string[] args, string nom)
        {
            var i = Array.IndexOf(args, nom);
            return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
        }

        private static int Tester(string[] args)
        {
            var resultat = Argument(args, "--resultat") ?? Path.Combine(Donnees.Dossier, "test.txt");
            try
            {
                var r = Reglages.Charger();
                r.Portail = Argument(args, "--portail") ?? r.Portail;
                r.DossierJeu = Argument(args, "--jeu") ?? r.DossierJeu;
                var a = new Actions(r);
                var st = a.StatutAsync().GetAwaiter().GetResult();
                string pseudo = Session.Lire()?.Pseudo;
                if (pseudo == null) pseudo = a.SeConnecterAsync(CancellationToken.None).GetAwaiter().GetResult();
                var details = "";
                if (st.Discord)
                {
                    var bilan = a.EvaluerAsync().GetAwaiter().GetResult();
                    if (Array.IndexOf(args, "--maj") >= 0)
                    {
                        var relance = a.MettreAJourLauncherAsync(null, CancellationToken.None).GetAwaiter().GetResult();
                        if (relance != null)
                        {
                            File.WriteAllText(resultat, $"MAJ {a.Kit.LauncherVersion}");
                            return 0;
                        }
                    }
                    var steam = Argument(args, "--steam");
                    var telecharge = a.PreparerJeuAsync((string jeu, Manifeste m, out string id) =>
                    {
                        id = steam == "qr" ? null : steam;
                        return steam != null;
                    }, null, CancellationToken.None).GetAwaiter().GetResult();
                    details = $" avant={bilan.JeuPresent}/{bilan.FichiersAFaire} steam={telecharge}";
                }
                var t = a.JouerAsync(st.Discord, lancer: false).GetAwaiter().GetResult();
                File.WriteAllText(resultat, $"OK {st.Nom} {pseudo} {t?.ProfileId}{details}");
                return 0;
            }
            catch (Exception e)
            {
                File.WriteAllText(resultat, $"ERREUR {e.GetType().Name} {e.Message}");
                return 1;
            }
        }
    }
}
