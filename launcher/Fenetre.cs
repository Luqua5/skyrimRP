// La fenêtre du launcher (dessinée en code, sans concepteur visuel).
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace SkyrimRP.Launcher
{
    internal sealed class Fenetre : Form
    {
        private static readonly Color Fond = Color.FromArgb(21, 18, 14);
        private static readonly Color Carte = Color.FromArgb(34, 28, 21);
        private static readonly Color Or = Color.FromArgb(232, 213, 169);
        private static readonly Color Gris = Color.FromArgb(150, 140, 120);
        private static readonly Color Vert = Color.FromArgb(129, 199, 132);
        private static readonly Color Rouge = Color.FromArgb(239, 154, 154);
        private static readonly Color Discord = Color.FromArgb(88, 101, 242);
        private static readonly Color VertBouton = Color.FromArgb(46, 90, 46);

        private readonly Actions actions;
        private readonly Label titre = new Label();
        private readonly Label statut = new Label();
        private readonly Label compte = new Label();
        private readonly LinkLabel changer = new LinkLabel();
        private readonly Button boutonDiscord = new Button();
        private readonly LinkLabel dossier = new LinkLabel();
        private readonly Button boutonJouer = new Button();
        private readonly Panel barre = new Panel();
        private readonly Panel remplissage = new Panel();
        private readonly Label message = new Label();
        private readonly System.Windows.Forms.Timer minuteur = new System.Windows.Forms.Timer { Interval = 30000 };
        private readonly IProgress<Avancement> progression;

        private Statut dernierStatut;
        private string pseudo;
        /// <summary>Ce qui manque avant de jouer (null tant qu'on ne sait pas).</summary>
        private Bilan bilan;
        private CancellationTokenSource connexionEnCours;
        private bool occupe;
        /// <summary>Mode capture : pas d'appel au serveur.</summary>
        private bool sansReseau;

        /// <summary>Après une mise à jour du launcher : l'exe à relancer en fermant la fenêtre.</summary>
        public string Relancer { get; private set; }

        public Fenetre(Actions actions)
        {
            this.actions = actions;
            Text = "SkyrimRP";
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Fond;
            ForeColor = Or;
            Font = new Font("Segoe UI", 10f);
            AutoScaleMode = AutoScaleMode.Font;
            ClientSize = new Size(520, 400);

            titre.Text = "SkyrimRP";
            titre.Font = new Font("Segoe UI Semibold", 24f);
            titre.AutoSize = true;
            titre.Location = new Point(28, 22);

            statut.AutoSize = true;
            statut.Location = new Point(32, 74);
            statut.ForeColor = Gris;
            statut.Text = "● Recherche du serveur...";

            var carte = new Panel { BackColor = Carte, Location = new Point(28, 110), Size = new Size(464, 96) };
            compte.AutoSize = false;
            compte.Size = new Size(430, 24);
            compte.Location = new Point(16, 16);
            changer.Text = "Changer de compte";
            changer.AutoSize = true;
            changer.Location = new Point(16, 48);
            changer.LinkColor = Gris;
            changer.ActiveLinkColor = Or;
            changer.LinkClicked += async (s, e) => await Deconnecter();
            boutonDiscord.Text = "Se connecter avec Discord";
            boutonDiscord.Size = new Size(260, 40);
            boutonDiscord.Location = new Point(16, 46);
            Styler(boutonDiscord, Discord, Color.White);
            boutonDiscord.Click += async (s, e) => await ConnecterOuAnnuler();
            carte.Controls.AddRange(new Control[] { compte, changer, boutonDiscord });

            dossier.AutoSize = false;
            dossier.Size = new Size(464, 20);
            dossier.Location = new Point(28, 214);
            dossier.Font = new Font("Segoe UI", 9f);
            dossier.ForeColor = Gris;
            dossier.LinkColor = Or;
            dossier.ActiveLinkColor = Color.White;
            dossier.LinkClicked += async (s, e) => await ChoisirDossier();

            boutonJouer.Text = "JOUER";
            boutonJouer.Font = new Font("Segoe UI Semibold", 16f);
            boutonJouer.Size = new Size(464, 56);
            boutonJouer.Location = new Point(28, 240);
            Styler(boutonJouer, VertBouton, Color.White);
            boutonJouer.Click += async (s, e) => await Jouer();

            barre.BackColor = Carte;
            barre.Location = new Point(28, 304);
            barre.Size = new Size(464, 6);
            barre.Visible = false;
            remplissage.BackColor = Vert;
            remplissage.Location = Point.Empty;
            remplissage.Size = new Size(0, 6);
            barre.Controls.Add(remplissage);

            message.AutoSize = false;
            message.Size = new Size(464, 56);
            message.Location = new Point(28, 316);
            message.ForeColor = Gris;

            var version = new Label
            {
                Text = "v" + typeof(Fenetre).Assembly.GetName().Version.ToString(3),
                AutoSize = true,
                ForeColor = Color.FromArgb(90, 84, 72),
                Font = new Font("Segoe UI", 8f),
                Location = new Point(28, 378),
            };

            Controls.AddRange(new Control[] { titre, statut, carte, dossier, boutonJouer, barre, message, version });

            progression = new ProgressionFenetre(this);

            var session = Session.Lire();
            pseudo = session?.Pseudo;
            Actualiser();

            minuteur.Tick += async (s, e) => await ChargerStatut();
            Shown += async (s, e) =>
            {
                if (sansReseau) return;
                minuteur.Start();
                await ChargerStatut();
            };
        }

        private static void Styler(Button b, Color fond, Color texte)
        {
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderSize = 0;
            b.BackColor = fond;
            b.ForeColor = texte;
            b.Cursor = Cursors.Hand;
        }

        private bool AvecDiscord => dernierStatut == null || dernierStatut.Discord;

        /// <summary>Met l'interface en accord avec l'état (connecté ou non, serveur joignable, jeu installé, action en cours).</summary>
        private void Actualiser()
        {
            var discord = AvecDiscord;
            var connecte = !string.IsNullOrEmpty(pseudo);
            if (!discord)
            {
                compte.Text = "Ce serveur n'utilise pas la connexion Discord.";
                changer.Visible = false;
                boutonDiscord.Visible = false;
            }
            else if (connecte)
            {
                compte.Text = "Connecté avec Discord : " + pseudo;
                changer.Visible = !occupe;
                boutonDiscord.Visible = false;
            }
            else
            {
                compte.Text = "Connecte-toi avec ton compte Discord pour jouer.";
                changer.Visible = false;
                boutonDiscord.Visible = true;
                boutonDiscord.Text = connexionEnCours != null ? "Annuler" : "Se connecter avec Discord";
                boutonDiscord.Enabled = connexionEnCours != null || !occupe;
            }

            var aInstaller = discord && connecte && bilan != null && !bilan.JeuPresent;
            boutonJouer.Text = aInstaller ? "INSTALLER"
                : discord && connecte && bilan != null && bilan.FichiersAFaire > 0 ? "METTRE À JOUR"
                : "JOUER";
            boutonJouer.Enabled = !occupe && dernierStatut != null && (!discord || connecte);
            boutonJouer.BackColor = boutonJouer.Enabled ? VertBouton : Color.FromArgb(44, 50, 44);

            // (Pas « if (dossier.Visible) » : Visible reste faux tant que la fenêtre n'est pas affichée.)
            var montrerDossier = aInstaller && !occupe;
            dossier.Visible = montrerDossier;
            if (montrerDossier)
            {
                const string lien = "changer";
                dossier.Text = $"Installation dans {actions.Reglages.Jeu} — {lien}";
                dossier.LinkArea = new LinkArea(dossier.Text.Length - lien.Length, lien.Length);
            }
        }

        /// <summary>
        /// Progress&lt;T&gt; affiche chaque étape en différé : une étape annoncée juste avant une
        /// erreur s'affichait APRÈS elle et l'effaçait (« Vérification de Skyrim... » restait
        /// affiché pour toujours). Ici : tout de suite si on est déjà dans la fenêtre, sinon
        /// dans l'ordre d'envoi (donc toujours avant la suite de l'opération).
        /// </summary>
        private sealed class ProgressionFenetre : IProgress<Avancement>
        {
            private readonly Fenetre f;
            public ProgressionFenetre(Fenetre f) { this.f = f; }

            public void Report(Avancement a)
            {
                if (!f.InvokeRequired) { Appliquer(a); return; }
                try { f.BeginInvoke((Action)(() => Appliquer(a))); }
                catch (InvalidOperationException) { } // fenêtre déjà fermée
            }

            private void Appliquer(Avancement a)
            {
                if (f.IsDisposed) return;
                f.Afficher(a.Texte);
                f.Barre(a.Fraction);
            }
        }

        private void Afficher(string texte, bool erreur = false)
        {
            message.Text = texte;
            message.ForeColor = erreur ? Rouge : Gris;
        }

        /// <summary>La barre sous le bouton : fraction de 0 à 1, négative = cachée.</summary>
        private void Barre(double fraction)
        {
            barre.Visible = fraction >= 0;
            if (fraction >= 0) remplissage.Width = (int)(barre.Width * Math.Min(1, fraction));
        }

        private async Task ChargerStatut()
        {
            try
            {
                dernierStatut = await actions.StatutAsync();
                titre.Text = dernierStatut.Nom;
                statut.Text = $"● En ligne — {dernierStatut.EnLigne}/{dernierStatut.Max} joueur{(dernierStatut.EnLigne > 1 ? "s" : "")}";
                statut.ForeColor = Vert;
                if (message.ForeColor == Rouge && message.Text.StartsWith("Serveur injoignable")) Afficher("");
            }
            catch (RefusPortail e)
            {
                dernierStatut = null;
                statut.Text = "● Serveur injoignable";
                statut.ForeColor = Rouge;
                Journal.Ecrire("Portail : " + actions.Portail);
                Afficher(e.Message + $" ({actions.Portail})", true);
            }
            Actualiser();
            if (dernierStatut != null && dernierStatut.Discord && !string.IsNullOrEmpty(pseudo) && bilan == null && !occupe)
                await RafraichirKit();
        }

        /// <summary>Demande au serveur la liste des fichiers : mise à jour du launcher, puis ce qui manque.</summary>
        private async Task RafraichirKit()
        {
            occupe = true;
            Actualiser();
            try
            {
                bilan = await actions.EvaluerAsync();
                var relancer = await actions.MettreAJourLauncherAsync(progression, CancellationToken.None);
                if (relancer != null)
                {
                    Relancer = relancer;
                    Afficher("Launcher mis à jour, il redémarre...");
                    await Task.Delay(800);
                    Close();
                    return;
                }
                Barre(-1);
                var kit = actions.Kit;
                if (!bilan.JeuPresent)
                    Afficher($"Skyrim {kit.VersionJeu} sera téléchargé depuis ton compte Steam (environ {Math.Max(1, kit.TailleJeu >> 30)} Go), " +
                             $"puis les fichiers du serveur ({Mo(kit.TailleKit)}).");
                else if (bilan.FichiersAFaire > 0)
                    Afficher($"Mise à jour disponible : {bilan.FichiersAFaire} fichier{(bilan.FichiersAFaire > 1 ? "s" : "")} ({Mo(bilan.OctetsAFaire)}).");
                else if (message.ForeColor != Rouge) Afficher("");
            }
            catch (RefusPortail e)
            {
                bilan = null;
                if (e.Code == "session") pseudo = null;
                Barre(-1);
                Afficher(e.Message, true);
            }
            catch (Exception e)
            {
                bilan = null;
                Journal.Ecrire("Erreur en lisant les fichiers du serveur : " + e);
                Barre(-1);
                Afficher("Erreur inattendue : " + e.Message, true);
            }
            finally
            {
                occupe = false;
                if (!IsDisposed) Actualiser();
            }
        }

        private static string Mo(long octets) => octets >= 1L << 30 ? $"{octets / (double)(1L << 30):0.0} Go" : $"{Math.Max(1, octets >> 20)} Mo";

        private async Task ChoisirDossier()
        {
            using (var d = new FolderBrowserDialog
            {
                Description = "Où installer Skyrim pour le serveur ? (environ 20 Go). Un dossier SkyrimRP sera créé dedans s'il n'est pas vide.",
                ShowNewFolderButton = true,
            })
            {
                var actuel = actions.Reglages.Jeu;
                d.SelectedPath = Directory.Exists(actuel) ? actuel : Path.GetDirectoryName(actuel) ?? "";
                if (d.ShowDialog(this) != DialogResult.OK) return;
                var choisi = d.SelectedPath;
                if (!File.Exists(Path.Combine(choisi, "SkyrimSE.exe")) && Directory.EnumerateFileSystemEntries(choisi).Any())
                    choisi = Path.Combine(choisi, "SkyrimRP");
                actions.Reglages.ChoisirJeu(choisi);
                Journal.Ecrire("Dossier du jeu choisi : " + choisi);
            }
            bilan = null;
            await RafraichirKit();
        }

        private async Task ConnecterOuAnnuler()
        {
            if (connexionEnCours != null)
            {
                connexionEnCours.Cancel();
                return;
            }
            connexionEnCours = new CancellationTokenSource();
            occupe = true;
            Afficher("Connecte-toi dans la page Discord qui vient de s'ouvrir dans ton navigateur...");
            Actualiser();
            var connecte = false;
            try
            {
                pseudo = await actions.SeConnecterAsync(connexionEnCours.Token);
                Afficher("Connecté !");
                connecte = true;
            }
            catch (OperationCanceledException)
            {
                Afficher("Connexion annulée.");
            }
            catch (RefusPortail e)
            {
                Afficher(e.Message, true);
            }
            catch (Exception e)
            {
                Journal.Ecrire("Erreur à la connexion : " + e);
                Afficher("Erreur inattendue : " + e.Message, true);
            }
            finally
            {
                connexionEnCours = null;
                occupe = false;
                Actualiser();
                Activate();
            }
            if (connecte && dernierStatut != null)
            {
                bilan = null;
                await RafraichirKit();
            }
        }

        private async Task Deconnecter()
        {
            occupe = true;
            Actualiser();
            await actions.SeDeconnecterAsync();
            pseudo = null;
            bilan = null;
            occupe = false;
            Afficher("Déconnecté. Connecte-toi avec le compte Discord de ton choix.");
            Actualiser();
        }

        private async Task Jouer()
        {
            occupe = true;
            Actualiser();
            Afficher("Préparation...");
            try
            {
                var discord = AvecDiscord;
                if (discord)
                {
                    DemandeSteam demander = (string jeu, Manifeste m, out string id) => DialogueSteam.Demander(this, jeu, m, out id);
                    var telecharge = await actions.PreparerJeuAsync(demander, progression, CancellationToken.None);
                    bilan = new Bilan { JeuPresent = true };
                    Barre(-1);
                    if (telecharge)
                    {
                        Afficher("Skyrim et les fichiers du serveur sont installés ! Garde Steam ouvert, puis clique sur JOUER.");
                        return;
                    }
                }
                Afficher("Lancement...");
                await actions.JouerAsync(discord, lancer: true);
                Afficher("Jeu lancé. Bon jeu !");
                await Task.Delay(3000);
                Close();
            }
            catch (OperationCanceledException)
            {
                Afficher("Annulé.");
            }
            catch (RefusPortail e)
            {
                if (e.Code == "session") pseudo = null;
                Journal.Ecrire("Refus au lancement : " + e.Message);
                Barre(-1);
                Afficher(e.Message, true);
            }
            catch (Exception e)
            {
                Journal.Ecrire("Erreur au lancement : " + e);
                Barre(-1);
                Afficher("Erreur inattendue : " + e.Message, true);
            }
            finally
            {
                occupe = false;
                if (!IsDisposed)
                {
                    Barre(-1);
                    Actualiser();
                }
            }
        }

        /// <summary>Pour vérifier l'apparence sans réseau : dessine la fenêtre dans un fichier PNG.</summary>
        public static void Capturer(string fichier, string etat)
        {
            using (var f = new Fenetre(new Actions(new Reglages())))
            {
                f.dernierStatut = new Statut { Nom = "SkyrimRP", EnLigne = 3, Max = 20, Discord = true };
                f.statut.Text = "● En ligne — 3/20 joueurs";
                f.statut.ForeColor = Vert;
                f.pseudo = etat == "connecte" || etat == "installer" || etat == "progression" ? "Luqua" : null;
                if (etat == "erreur") f.Afficher("Rejoins d'abord le serveur Discord, puis réessaie.", true);
                if (etat == "attente")
                {
                    f.connexionEnCours = new CancellationTokenSource();
                    f.occupe = true;
                    f.Afficher("Connecte-toi dans la page Discord qui vient de s'ouvrir dans ton navigateur...");
                }
                if (etat == "installer")
                {
                    f.bilan = new Bilan { JeuPresent = false, FichiersAFaire = 850 };
                    f.Afficher("Skyrim 1.6.1170.0 sera téléchargé depuis ton compte Steam (environ 18 Go), puis les fichiers du serveur (612 Mo).");
                }
                if (etat == "progression")
                {
                    f.bilan = new Bilan { JeuPresent = true, FichiersAFaire = 12 };
                    f.occupe = true;
                    f.Afficher("Téléchargement des fichiers : 312/850 (120 / 286 Mo)");
                    f.Barre(0.42);
                }
                f.Actualiser();
                // Affichée hors de l'écran le temps de la dessiner (sinon les boutons ne sont pas dessinés).
                f.sansReseau = true;
                f.ShowInTaskbar = false;
                f.StartPosition = FormStartPosition.Manual;
                f.Location = new Point(-5000, -5000);
                f.Show();
                Application.DoEvents();                using (var image = new Bitmap(f.Width, f.Height))
                {
                    f.DrawToBitmap(image, new Rectangle(0, 0, f.Width, f.Height));
                    image.Save(fichier, ImageFormat.Png);
                }
            }
        }
    }
}
