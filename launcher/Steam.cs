// Télécharger Skyrim 1.6.1170 depuis le compte Steam du joueur, avec DepotDownloader
// (https://github.com/SteamRE/DepotDownloader). Le jeu ne passe jamais par le serveur :
// chaque joueur le télécharge avec son propre compte, qui doit posséder le jeu.
//
// Le mot de passe Steam est tapé dans la fenêtre de DepotDownloader, jamais dans le
// launcher : le launcher ne le voit pas et rien n'est enregistré (pas de -remember-password).
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace SkyrimRP.Launcher
{
    internal static class Steam
    {
        /// <summary>
        /// Lance le téléchargement dans une fenêtre à part et attend qu'il se termine.
        /// <paramref name="identifiant"/> null = connexion par QR code (appli Steam).
        /// Renvoie le code de sortie de DepotDownloader.
        /// </summary>
        public static async Task<int> TelechargerJeuAsync(Manifeste m, string jeu, string identifiant, IProgress<Avancement> p, CancellationToken annulation)
        {
            if (m.AppSteam == 0 || m.Depots.Count == 0 || m.Depots.Any(d => string.IsNullOrEmpty(d.Manifest)))
                throw new RefusPortail(0, "steam", "Le serveur n'indique pas quelle version de Skyrim télécharger. Préviens l'admin.");
            if (identifiant != null && !Regex.IsMatch(identifiant, "^[A-Za-z0-9_]{1,64}$"))
                throw new RefusPortail(0, "steam", "Identifiant Steam invalide : seulement des lettres, des chiffres et _ (c'est celui pour te connecter, pas ton pseudo).");
            Directory.CreateDirectory(jeu);
            VerifierPlace(jeu, m);

            var dd = await DepotDownloaderAsync(m, p, annulation);
            var arguments = new StringBuilder();
            arguments.Append($"-app {m.AppSteam}");
            arguments.Append(" -depot ").Append(string.Join(" ", m.Depots.Select(d => d.Depot)));
            arguments.Append(" -manifest ").Append(string.Join(" ", m.Depots.Select(d => d.Manifest)));
            arguments.Append(identifiant != null ? $" -username {identifiant}" : " -qr");
            arguments.Append($" -dir \"{PourBat(jeu)}\" -validate");

            // Un petit .bat pour garder la fenêtre ouverte en cas d'erreur (sinon elle se ferme
            // avant qu'on puisse lire le message). Écrit dans la page de code de la console,
            // pour que les accents s'affichent.
            var bat = Path.Combine(Donnees.Dossier, "telecharger-skyrim.bat");
            var texte = string.Join("\r\n", new[]
            {
                "@echo off",
                "title SkyrimRP - Téléchargement de Skyrim depuis Steam",
                "echo.",
                "echo  Téléchargement de Skyrim Special Edition " + m.VersionJeu + " depuis TON compte Steam.",
                "echo.",
                identifiant != null
                    ? "echo  1. Tape ton mot de passe Steam puis Entrée (des * s'affichent, c'est normal)."
                    : "echo  1. Scanne le QR code avec l'appli Steam de ton téléphone.",
                identifiant != null
                    ? "echo  2. Valide la connexion dans l'appli Steam, ou tape le code Steam Guard reçu."
                    : "echo  2. Valide la connexion dans l'appli.",
                "echo  Ton mot de passe va directement à Steam : le launcher ne le voit pas.",
                "echo  Environ 18 Go : ça peut prendre un moment. Ne ferme pas cette fenêtre.",
                "echo.",
                $"call \"{PourBat(dd)}\" {arguments}",
                "set CODE=%ERRORLEVEL%",
                "if not \"%CODE%\"==\"0\" (",
                "  echo.",
                "  echo  Le téléchargement a échoué ^(code %CODE%^). Lis le message ci-dessus,",
                "  echo  puis ferme cette fenêtre et réessaie depuis le launcher.",
                "  pause",
                ")",
                "exit /b %CODE%",
                "",
            });
            File.WriteAllText(bat, texte, EncodageConsole());

            Journal.Ecrire($"DepotDownloader : téléchargement de Skyrim dans {jeu} ({(identifiant != null ? "identifiant" : "QR code")})");
            p?.Report(new Avancement("Téléchargement de Skyrim en cours dans la fenêtre noire (environ 18 Go)..."));
            using (var processus = Process.Start(new ProcessStartInfo("cmd.exe", $"/c \"\"{bat}\"\"")
            {
                UseShellExecute = true,
                WorkingDirectory = Donnees.Dossier,
            }))
            {
                await Task.Run(() => processus.WaitForExit(), annulation);
                Journal.Ecrire($"DepotDownloader terminé (code {processus.ExitCode})");
                return processus.ExitCode;
            }
        }

        private static void VerifierPlace(string jeu, Manifeste m)
        {
            try
            {
                var lecteur = new DriveInfo(Path.GetPathRoot(Path.GetFullPath(jeu)));
                var besoin = (m.TailleJeu > 0 ? m.TailleJeu : 18L << 30) + m.TailleKit + (1L << 30);
                if (lecteur.AvailableFreeSpace < besoin)
                    throw new RefusPortail(0, "place",
                        $"Pas assez de place sur {lecteur.Name} : il faut {besoin / (double)(1L << 30):0} Go, il reste {lecteur.AvailableFreeSpace / (double)(1L << 30):0} Go. Libère de la place ou choisis un autre dossier.");
            }
            catch (ArgumentException) { /* lecteur réseau ou inconnu : on tente quand même */ }
        }

        /// <summary>Un chemin sûr à écrire entre guillemets dans un .bat.</summary>
        private static string PourBat(string chemin)
        {
            var enc = EncodageConsole();
            if (chemin.Contains("\"") || enc.GetString(enc.GetBytes(chemin)) != chemin)
                throw new RefusPortail(0, "dossier", $"Le dossier « {chemin} » contient des caractères spéciaux. Choisis un dossier plus simple, par exemple {Reglages.DossierParDefaut}.");
            return chemin.Replace("%", "%%");
        }

        [System.Runtime.InteropServices.DllImport("kernel32.dll")]
        private static extern uint GetOEMCP();

        /// <summary>La page de code des fenêtres de console (850 sur un Windows français).</summary>
        private static Encoding EncodageConsole()
        {
            try { return Encoding.GetEncoding((int)GetOEMCP()); }
            catch (Exception) { return Encoding.GetEncoding(850); }
        }

        /// <summary>
        /// DepotDownloader.exe, téléchargé depuis GitHub la première fois. L'adresse et l'empreinte
        /// viennent de la liste signée : un fichier différent est refusé.
        /// SKYRIMRP_DEPOTDOWNLOADER=chemin : en utiliser un autre (tests).
        /// </summary>
        private static async Task<string> DepotDownloaderAsync(Manifeste m, IProgress<Avancement> p, CancellationToken annulation)
        {
            var force = Environment.GetEnvironmentVariable("SKYRIMRP_DEPOTDOWNLOADER");
            if (!string.IsNullOrEmpty(force)) return force;
            if (string.IsNullOrEmpty(m.DepotDownloaderUrl) || m.DepotDownloaderSha256 == null)
                throw new RefusPortail(0, "steam", "Le serveur n'indique pas où trouver DepotDownloader. Préviens l'admin.");

            var dossier = Path.Combine(Donnees.Dossier, "DepotDownloader", m.DepotDownloaderSha256.Substring(0, 12));
            var exe = Path.Combine(dossier, "DepotDownloader.exe");
            if (File.Exists(exe)) return exe;

            var zip = Path.Combine(dossier, "DepotDownloader.zip");
            long recu = 0;
            await Telechargement.FichierAsync(m.DepotDownloaderUrl, null, m.DepotDownloaderSha256, m.DepotDownloaderTaille, zip, n =>
            {
                recu += n;
                p?.Report(new Avancement($"Téléchargement de DepotDownloader ({recu / 1048576} / {m.DepotDownloaderTaille / 1048576} Mo)...",
                    (double)recu / Math.Max(1, m.DepotDownloaderTaille)));
            }, annulation);
            ZipFile.ExtractToDirectory(zip, dossier);
            File.Delete(zip);
            if (!File.Exists(exe)) throw new RefusPortail(0, "steam", "DepotDownloader.exe introuvable dans l'archive téléchargée. Préviens l'admin.");
            Journal.Ecrire("DepotDownloader installé dans " + dossier);
            return exe;
        }
    }

    /// <summary>Avant de télécharger Skyrim : l'identifiant Steam (ou le QR code).</summary>
    internal sealed class DialogueSteam : Form
    {
        private readonly TextBox identifiant = new TextBox();
        /// <summary>Après fermeture : l'identifiant, ou null pour le QR code.</summary>
        public string Identifiant { get; private set; }

        private DialogueSteam(string jeu, Manifeste m)
        {
            Text = "Télécharger Skyrim depuis Steam";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = MinimizeBox = false;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.CenterParent;
            BackColor = Color.FromArgb(21, 18, 14);
            ForeColor = Color.FromArgb(232, 213, 169);
            Font = new Font("Segoe UI", 10f);
            AutoScaleMode = AutoScaleMode.Font;
            ClientSize = new Size(500, 420);

            var intro = new Label
            {
                Text = $"Le serveur utilise Skyrim Special Edition {m.VersionJeu}. Le launcher va la télécharger depuis TON compte Steam " +
                       "(il doit posséder Skyrim Special Edition ou Anniversary Edition), dans :\n" + jeu +
                       $"\n\nEnviron {Math.Max(1, m.TailleJeu >> 30)} Go. Ton Skyrim Steam habituel n'est pas touché.",
                Location = new Point(20, 16),
                Size = new Size(460, 110),
            };
            var etiquette = new Label { Text = "Ton identifiant Steam (pour te connecter, pas ton pseudo) :", Location = new Point(20, 132), AutoSize = true };
            identifiant.Location = new Point(22, 158);
            identifiant.Width = 300;
            var explication = new Label
            {
                Text = "Une fenêtre noire va s'ouvrir. Tapes-y ton mot de passe Steam, puis valide la connexion dans l'appli " +
                       "Steam de ton téléphone (ou tape le code Steam Guard).\n\nTon mot de passe va directement à Steam : " +
                       "le launcher ne le voit pas et ne l'enregistre pas.",
                Location = new Point(20, 196),
                Size = new Size(460, 124),
                ForeColor = Color.FromArgb(150, 140, 120),
            };
            var continuer = Bouton("Continuer", new Point(20, 334), 140, Color.FromArgb(46, 90, 46));
            continuer.Click += (s, e) =>
            {
                var v = identifiant.Text.Trim();
                if (!Regex.IsMatch(v, "^[A-Za-z0-9_]{1,64}$"))
                {
                    MessageBox.Show(this, "Tape ton identifiant Steam : seulement des lettres, des chiffres et _ (celui pour te connecter, pas ton pseudo).",
                        "SkyrimRP", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }
                Identifiant = v;
                DialogResult = DialogResult.OK;
            };
            var qr = Bouton("Avec le QR code de l'appli Steam", new Point(170, 334), 310, Color.FromArgb(60, 52, 40));
            qr.Click += (s, e) =>
            {
                Identifiant = null;
                DialogResult = DialogResult.OK;
            };
            var annuler = new LinkLabel { Text = "Annuler", AutoSize = true, Location = new Point(20, 382), LinkColor = Color.FromArgb(150, 140, 120) };
            annuler.LinkClicked += (s, e) => DialogResult = DialogResult.Cancel;
            AcceptButton = continuer;
            Controls.AddRange(new Control[] { intro, etiquette, identifiant, explication, continuer, qr, annuler });
        }

        private static Button Bouton(string texte, Point ou, int largeur, Color fond)
        {
            var b = new Button { Text = texte, Location = ou, Size = new Size(largeur, 36), FlatStyle = FlatStyle.Flat, BackColor = fond, ForeColor = Color.White, Cursor = Cursors.Hand };
            b.FlatAppearance.BorderSize = 0;
            return b;
        }

        /// <summary>Renvoie false si le joueur annule ; sinon <paramref name="resultat"/> = identifiant ou null (QR code).</summary>
        public static bool Demander(IWin32Window parent, string jeu, Manifeste m, out string resultat)
        {
            using (var d = new DialogueSteam(jeu, m))
            {
                var ok = d.ShowDialog(parent) == DialogResult.OK;
                resultat = d.Identifiant;
                return ok;
            }
        }

        /// <summary>Pour vérifier l'apparence : dessine la fenêtre dans un PNG (--capture f.png steam).</summary>
        public static void Capturer(string fichier)
        {
            var m = new Manifeste { VersionJeu = "1.6.1170.0", TailleJeu = 18L << 30 };
            using (var d = new DialogueSteam(Reglages.DossierParDefaut, m) { StartPosition = FormStartPosition.Manual, Location = new Point(-5000, -5000) })
            {
                d.Show();
                Application.DoEvents();
                using (var image = new Bitmap(d.Width, d.Height))
                {
                    d.DrawToBitmap(image, new Rectangle(0, 0, d.Width, d.Height));
                    image.Save(fichier, System.Drawing.Imaging.ImageFormat.Png);
                }
            }
        }
    }
}
