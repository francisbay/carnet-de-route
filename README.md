# Carnet de route : installation (V1)

L'appli a deux morceaux :
- **le script**, collé dans ton classeur Google Sheets : il permet à l'appli de lire le classeur et d'y écrire (dates, cases cochées) ;
- **l'appli**, une page web qui s'installe sur le Pixel 9 et marche hors ligne.

## Étape 1 : le script dans le classeur (environ 5 minutes, sur ordinateur)

1. Ouvrir le classeur « Voyage Cambodge Vietnam 2027 (classeur unique) ».
2. Menu **Extensions > Apps Script**. Un éditeur s'ouvre.
3. Effacer ce qu'il contient et coller tout le fichier `apps-script/Code.gs`. Enregistrer (icône disquette).
4. En haut, choisir la fonction **installer**, puis cliquer sur **Exécuter**. Google demande des autorisations : les accepter (écran « Google n'a pas validé cette application » : Paramètres avancés, puis Accéder au projet).
5. En bas, le journal affiche **« Clé à copier dans l'application : … »**. Noter cette clé.
6. Bouton **Déployer > Nouveau déploiement**. Type : **Application Web**. Exécuter en tant que : **Moi**. Qui a accès : **Tout le monde**. Cliquer sur Déployer.
7. Copier l'**URL de l'application Web** (elle se termine par `/exec`).

« Tout le monde » veut dire : quelqu'un qui a l'URL **et** la clé. Sans la clé, le script ne répond rien.

## Étape 2 : l'appli sur le Pixel 9

1. Ouvrir **https://francisbay.github.io/carnet-de-route/** dans **Chrome** sur le Pixel 9.
2. Menu ⋮ > **Installer l'application** (ou « Ajouter à l'écran d'accueil »).
3. Ouvrir l'appli, onglet **Plus > Réglages et synchronisation** : coller l'URL `/exec` et la clé, puis **Enregistrer et synchroniser**.

## Ce qu'il faut tester

- [ ] Onglet Aujourd'hui : avec une **date simulée** dans les Réglages (par exemple le 12/01/2027), le jour et le lendemain s'affichent bien.
- [ ] Cocher « Hébergement » d'une étape : la case se coche aussi dans le classeur (onglet Itinéraire 2027, colonne O).
- [ ] Itinéraire > Étapes et durées : +1 nuit sur une étape, choisir l'étape à raccourcir ; vérifier les nouvelles dates dans le classeur.
- [ ] Modifier une date directement dans le classeur, puis appuyer sur ⟳ dans l'appli : la modification apparaît.
- [ ] Mode avion : l'appli s'ouvre et tout reste lisible ; une case cochée hors ligne part au retour du réseau.
- [ ] Lexique : toucher une phrase l'affiche en grand.
- [ ] Argent : conversions €, $, ₫, ៛.
- [ ] Checklist : cocher un élément.
- [ ] Penser à **vider la date simulée** avant de partir.

## Mettre à jour le script (quand le code du script change)

1. Dans Apps Script, remplacer tout le contenu par le nouveau `apps-script/Code.gs` et enregistrer.
2. **Déployer > Gérer les déploiements**, cliquer sur le crayon (Modifier), Version : **Nouvelle version**, puis **Déployer**.
3. L'URL `/exec` et la clé ne changent pas : rien à refaire dans l'appli.

## Hébergements

L'onglet **Hébergements** du classeur accepte plusieurs options par étape (une ligne par option) : prix, emplacement, points forts, à vérifier, contact, lien. Statuts : Option, Contacté, Réservé, Écarté. Colonne **Préférence** : note de 1 à 5 (menu déroulant) ; dans l'appli, les options sont triées par statut puis par préférence, avec des étoiles. Dans l'appli : Itinéraire > Étapes et durées > Détails. Passer une option à « Réservé » coche automatiquement « Hébergement réservé » pour l'étape.

## Transports

L'onglet **Transports** suit le même principe : une ligne par compagnie possible pour chaque trajet (étape d'arrivée en colonne A, ou « – » pour les trajets hors étapes comme les vols), avec adresse de départ, horaires, prix, contact, lien, n° de réservation, préférence et statut. La date se calcule toute seule à partir de l'étape. Dans l'appli : Détails d'une étape > Transports pour y aller, et sur la carte de chaque jour « Transports du jour » > Compagnies et adresses. Passer une compagnie à « Réservé » coche « Transport réservé » pour l'étape.

## Bon à savoir

- Le classeur reste la référence : on peut tout modifier dedans pendant le voyage, l'appli suit à la prochaine synchronisation.
- Les lexiques sont dans les onglets « Lexique khmer » et « Lexique vietnamien » : ajouter ou corriger une phrase dans le classeur suffit. Les traductions sont à faire confirmer sur place.
- Les taux de change viennent d'un service en ligne gratuit (open.er-api.com) quand il y a du réseau ; on peut saisir des taux manuels dans les Réglages.
- Pour un autre voyage : copier le classeur en gardant les mêmes noms d'onglets et de colonnes, refaire l'étape 1 (les noms d'onglets sont en haut du script, dans `CONFIG`), puis changer l'URL et la clé dans les Réglages.
