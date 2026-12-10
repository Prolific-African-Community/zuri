# Comptes et accès Zuri

`/dashboard/admin` permet à l’administrateur de créer un compte, lui attribuer des sociétés et des Brands, activer Facturation, fixer une date de fin et envoyer le code d’activation. Les codes personnels expirent après 15 minutes et sont utilisables une fois. Les utilisateurs actifs peuvent demander un nouveau code depuis la page de connexion. Toute modification d’autorisations ou révocation invalide les sessions déjà émises.

## Périmètres

- Une société est un profil juridique `BillingCompany`. Le Brand sert à l’identité commerciale du document. La création d’une société dans Admin crée un workspace isolé et un Brand de facturation, sans déplacer les données existantes.
- Facturation expose les profils des sociétés attribuées et les marques attribuées. Un document ou un client requiert l’attribution de sa société **et** de son Brand. Pour un utilisateur comme Vincent, sélectionner sa société, son Brand et Facturation. Une sélection de société seule suffit pour gérer son profil. Les modules historiques et Google restent réservés aux administrateurs.
- Les clients historiques n’ont pas d’attribution fiable. Ils restent visibles à l’administrateur dans leur workspace. Les nouveaux logos importés depuis l’interface sont stockés dans le profil et intégrés aux PDF. Les anciennes URLs Blob publiques déjà distribuées suivent les règles de leur stockage d’origine.

## Activation en production

1. Appliquer la migration additive `20261210120000_access_accounts` lors d’une intervention dédiée. Renseigner `BILLING_WORKSPACE_ID` avec le workspace Prolific pour conserver son espace par défaut.
2. Configurer `AUTH_PRIMARY_ADMIN_EMAIL`, `AUTH_APP_URL`, `AUTH_EMAIL_FROM` et `RESEND_API_KEY` avec un domaine d’envoi vérifié. Conserver `AUTH_SECRET` et l’accès historique pendant la transition.
3. Via l’accès historique, créer le compte à l’adresse `AUTH_PRIMARY_ADMIN_EMAIL`. Envoyer son code, ouvrir une nouvelle session personnelle et vérifier l’accès à Admin, aux données Prolific et à Facturation.
4. Après cette validation, définir `AUTH_DISABLE_SHARED=1` et retirer le mot de passe partagé. Ce réglage invalide aussi les anciens cookies.

## Test local

Appliquer les migrations sur une instance locale jetable nommée `zuri_billing_qa`. Lancer le serveur Next.js sur `127.0.0.1` avec cette base et des valeurs locales pour `AUTH_SECRET` et `AUTH_PASSWORD`. Exécuter `npx tsx --test tests/access/access.test.ts` avec les mêmes variables d’authentification, `BILLING_TEST_DATABASE_URL` et `ZURI_ACCESS_TEST_ORIGIN` pointant sur le serveur local. Les codes sont capturés par un transport de test et aucun e-mail n’est émis.
