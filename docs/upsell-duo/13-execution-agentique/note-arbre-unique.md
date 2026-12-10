# Note du chef d'orchestre — un seul arbre de travail (10/12/2026)

Le disque du Mac n'a que 15 Go libres : les voies d'un lot ne reçoivent PAS chacune leur arbre git.
Toutes travaillent dans `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell`, branche `feat/upsell-duo`.
Cette note remplace, là où ils la contredisent, `README.md` (« un arbre par voie ») et `contexte-de-travail.md` §2.

Conséquences pour un agent :
- D'autres agents écrivent dans le même arbre, au même moment, dans D'AUTRES fichiers. Ne touche, n'indexe et ne commite QUE les fichiers de tes tâches. `git add <chemins explicites>` puis `git commit` ; jamais `git add .`, `git add -A`, `git commit -a`, `git stash`, `git checkout -- <fichier d'un autre>`, `git reset`, `git clean`.
- `git status` montrera des fichiers modifiés ou non suivis qui ne sont pas à toi : c'est normal, laisse-les.
- Si git répond que `index.lock` existe, un autre agent est en train de commiter : attends quelques secondes et recommence. Ne supprime jamais le verrou.
- `pnpm typecheck` et `pnpm lint` voient aussi le travail en cours des autres. Une erreur dans un fichier qui n'est pas le tien : note-la dans ton rapport, ne la corrige pas. Tes fichiers, eux, ne doivent laisser aucune erreur.
- `pnpm install` est déjà fait. N'ajoute aucune dépendance.
- Lance tes tests ciblés un fichier ou un dossier à la fois (mémoire du Mac limitée) ; jamais la suite complète.
- Le compte rendu de voie se commite comme prévu.
