// La fenêtre du launcher (dessinée en code, sans concepteur visuel).
using System;
using System.Drawing;
using System.Drawing.Imaging;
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

        private readonly Actions actions;
        private readonly Label titre = new Label();
        private readonly Label statut = new Label();
        private readonly Label compte = new Label();
        private readonly LinkLabel changer = new LinkLabel();
        private readonly Button boutonDiscord = new Button();
        private readonly Button boutonJouer = new Button();
        private readonly Label message = new Label();
        private readonly System.Windows.Forms.Timer minuteur = new System.Windows.Forms.Timer { Interval = 30000 };

        private Statut dernierStatut;
        private string pseudo;
        private CancellationTokenSource connexionEnCours;
        private bool occupe;
        /// <summary>Mode capture : pas d'appel au serveur.</summary>
        private bool sansReseau;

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
            ClientSize = new Size(520, 360);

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

            boutonJouer.Text = "JOUER";
            boutonJouer.Font = new Font("Segoe UI Semibold", 16f);
            boutonJouer.Size = new Size(464, 56);
            boutonJouer.Location = new Point(28, 222);
            Styler(boutonJouer, Color.FromArgb(46, 90, 46), Color.White);
            boutonJouer.Click += async (s, e) => await Jouer();

            message.AutoSize = false;
            message.Size = new Size(464, 48);
            message.Location = new Point(28, 290);
            message.ForeColor = Gris;

            var version = new Label
            {
                Text = "v" + typeof(Fenetre).Assembly.GetName().Version.ToString(3),
                AutoSize = true,
                ForeColor = Color.FromArgb(90, 84, 72),
                Font = new Font("Segoe UI", 8f),
                Location = new Point(28, 340),
            };

            Controls.AddRange(new Control[] { titre, statut, carte, boutonJouer, message, version });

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

        /// <summary>Met l'interface en accord avec l'état (connecté ou non, serveur joignable, action en cours).</summary>
        private void Actualiser()
        {
            var discord = dernierStatut == null || dernierStatut.Discord;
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
            boutonJouer.Enabled = !occupe && dernierStatut != null && (!discord || connecte);
            boutonJouer.BackColor = boutonJouer.Enabled ? Color.FromArgb(46, 90, 46) : Color.FromArgb(44, 50, 44);
        }

        private void Afficher(string texte, bool erreur = false)
        {
            message.Text = texte;
            message.ForeColor = erreur ? Rouge : Gris;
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
                Afficher(e.Message, true);
            }
            Actualiser();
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
            try
            {
                pseudo = await actions.SeConnecterAsync(connexionEnCours.Token);
                Afficher("Connecté ! Tu peux jouer.");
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
        }

        private async Task Deconnecter()
        {
            occupe = true;
            Actualiser();
            await actions.SeDeconnecterAsync();
            pseudo = null;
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
                await actions.JouerAsync(dernierStatut?.Discord ?? true, lancer: true);
                Afficher("Jeu lancé. Bon jeu !");
                await Task.Delay(3000);
                Close();
            }
            catch (RefusPortail e)
            {
                if (e.Code == "session") pseudo = null;
                Afficher(e.Message, true);
            }
            catch (Exception e)
            {
                Journal.Ecrire("Erreur au lancement : " + e);
                Afficher("Erreur inattendue : " + e.Message, true);
            }
            finally
            {
                occupe = false;
                if (!IsDisposed) Actualiser();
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
                f.pseudo = etat == "connecte" ? "Luqua" : null;
                if (etat == "erreur") f.Afficher("Rejoins d'abord le serveur Discord, puis réessaie.", true);
                if (etat == "attente")
                {
                    f.connexionEnCours = new CancellationTokenSource();
                    f.occupe = true;
                    f.Afficher("Connecte-toi dans la page Discord qui vient de s'ouvrir dans ton navigateur...");
                }
                f.Actualiser();
                // Affichée hors de l'écran le temps de la dessiner (sinon les boutons ne sont pas dessinés).
                f.sansReseau = true;
                f.ShowInTaskbar = false;
                f.StartPosition = FormStartPosition.Manual;
                f.Location = new Point(-5000, -5000);
                f.Show();
                Application.DoEvents();
                using (var image = new Bitmap(f.Width, f.Height))
                {
                    f.DrawToBitmap(image, new Rectangle(0, 0, f.Width, f.Height));
                    image.Save(fichier, ImageFormat.Png);
                }
            }
        }
    }
}
