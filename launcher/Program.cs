// Point d'entrée du launcher SkyrimRP.
//
//   SkyrimRP-Launcher.exe                     la fenêtre
//   SkyrimRP-Launcher.exe --capture f.png [connecte|erreur|attente]
//                                             dessine la fenêtre dans un PNG (vérifier l'apparence)
//   SkyrimRP-Launcher.exe --test --portail URL --jeu DOSSIER --resultat FICHIER
//                                             sans fenêtre : connexion + ticket, SANS lancer le jeu
//                                             (tests automatiques ; voir SKYRIMRP_NAVIGATEUR)
using System;
using System.IO;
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
                Fenetre.Capturer(args[1], args.Length > 2 ? args[2] : "");
                return 0;
            }
            if (args.Length > 0 && args[0] == "--test") return Tester(args);

            // Un seul launcher à la fois (ils écouteraient le même port pour Discord).
            using (var unique = new Mutex(true, "SkyrimRP.Launcher", out var premier))
            {
                if (!premier)
                {
                    MessageBox.Show("Le launcher SkyrimRP est déjà ouvert.", "SkyrimRP", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return 0;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Journal.Ecrire($"Démarrage (v{Application.ProductVersion})");
                Application.Run(new Fenetre(new Actions(Reglages.Charger())));
                return 0;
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
                var t = a.JouerAsync(st.Discord, lancer: false).GetAwaiter().GetResult();
                File.WriteAllText(resultat, $"OK {st.Nom} {pseudo} {t?.ProfileId}");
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
