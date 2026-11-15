# Retours du 15 novembre 2026

## Ingrédients

Le champ `storage` du catalogue conserve le rayon : `fresh`, `dry` ou `unclassified`. La fiche ingrédient permet de le modifier. Le catalogue affiche le rayon et propose un filtre. Une correction depuis les courses met aussi à jour le catalogue. La création d’une liste reprend la valeur enregistrée, même si les données envoyées contiennent une ancienne suggestion. Une valeur explicite « À classer » est conservée. Sans valeur enregistrée, les listes gardent leur suggestion par nom. Le lait et les céréales sont suggérés dans les produits secs.

## Planning et recettes

Les préparations liées apparaissent sous le nom de la recette dans la semaine et dans les vues du jour. Le statut de chaque préparation reste indépendant. Les titres de recettes décomposées ne sont pas comptés comme une tâche supplémentaire.

Le formulaire de tâche et la saisie rapide proposent les recettes de l’événement sélectionné. La date de préparation reste indépendante de la date de l’événement. Changer d’événement efface le lien précédent. Le transfert conserve l’identifiant et le statut de la tâche dans une transaction conditionnelle sur les deux événements. Un échec laisse les deux événements intacts.

Les recettes ont un champ libre `reheatingInstructions`, repris dans leur duplication, leur fiche de lecture et leur PDF. Le sélecteur de clients reçoit une liste triée selon la locale française.

## Journaux

Paramètres › Journaux affiche les requêtes, les erreurs Nest et les messages console du backend. Le filtre permet de chercher un message ou une référence de requête. Les résultats sont actualisés toutes les quinze secondes et peuvent être téléchargés au format JSONL.

Les journaux sont écrits dans `BACKEND_LOG_DIR`, ou dans `logs/` sous le dossier de travail du backend. Le fichier courant et trois archives de 2 Mio limitent l’espace disque à environ 8 Mio. Le dossier doit rester disponible entre deux déploiements. PM2 utilise actuellement le dossier `apps/backend`, qui est conservé par le workflow de déploiement.

L’API est protégée par `AdminGuard`. Les jetons Bearer, clés et paramètres d’URL signées sont masqués. Les requêtes sont journalisées sans corps ni query string. Les erreurs serveur renvoient une référence et gardent la trace technique dans le journal. Les requêtes du lecteur de journaux et les contrôles de santé sont exclus pour éviter de remplir le journal.

## Cause de l’échec du dépôt de factures

La trace CloudWatch du 13 novembre 2026 indique `AccessDenied` sur `s3:ListBucket` dans `S3Service.get`. Le lecteur vérifie l’absence d’un cache et des PDF découpés avant de les créer. Sans `s3:ListBucket`, S3 renvoie 403 pour un objet absent au lieu de 404, ce qui interrompait la lecture.

La politique `s3-la-table-amelie` du rôle de production a été corrigée le 15 novembre avec le script existant `scripts/grant-backup-permissions.sh`. Elle conserve les droits sur les objets et ajoute uniquement `s3:ListBucket` sur `la-table-amelie-uploads-prod`. Le simulateur IAM confirme `allowed`. Aucun code n’a été déployé et aucune facture n’a été ajoutée au journal pendant cette intervention.

La configuration CDK reprend cette permission. Un échec de lecture de la clé SSM reçoit aussi un message exploitable au lieu d’une erreur serveur générique.

## Validation

Les tests couvrent la persistance des rayons, les instructions de réchauffage, le lien des tâches, le transfert atomique, les sélecteurs de jour et les journaux. Les builds du backend et du frontend sont vérifiés. Un test HTTP local vérifie le refus sans authentification, l’accès authentifié aux journaux, la corrélation des requêtes et l’écriture du fichier. Aucun test de dépôt du PDF original en production n’a été effectué après la correction IAM.
