# Pré-fusion (UPS-059) — 11/12/2026

Arbre `Femiglow-upsell`, branche `feat/upsell-duo`, base `b51660cb` (production).

| Contrôle | Résultat |
|---|---|
| `pnpm typecheck` | 0 erreur |
| `pnpm lint` | 0 erreur |
| `node scripts/_validate-migrations.mjs` | 90 fichiers, tout conforme |
| `pnpm exec vitest run` (suite complète, une fois) | 14 323 réussis, 23 échecs, 4 erreurs non rattrapées |
| Parcours Playwright de l'upsell (chromium) | cliente 13/13, atelier 5/5 (compte rendu de la fin des corrections de revue) |
| Migration 0089 sur PostgreSQL réel (base de test) | appliquée, rejouée sans erreur, forme sans clé étrangère (revue I1) |

## Échecs de la suite complète

- **21 échecs antérieurs connus**, dans les 5 fichiers relevés le 19/11/2026 sur `b51660cb` : `analytics/insights/services.test.ts` (16), `analytics/insights/exports.test.ts` (2), `cms/mock/kit-page-locale.test.ts`, `cms/mock/rituel-locale.test.ts`, `tracking/__tests__/event-catalog.checkout.test.ts`. Aucun de ces fichiers n'est touché par la branche.
- **4 erreurs non rattrapées**, toutes nées dans `AddressStep.tracking.test.tsx` (ancienne étape 2, non modifiée) : connues.
- **2 échecs nouveaux**, dans `components/admin/upsell/texts.test.ts` : clés de libellés renommées dans le code mais pas dans `textes-interface.csv`. Corrigé en `4e88766f` ; le dossier des tests de l'atelier rejoué : 248/248.

## Ce qui reste hors de la branche

- Revue I2 (tout admin connecté est superadmin) et I7 (contrôle de même origine sur le domaine d'admin) : décisions du propriétaire avant d'ouvrir l'atelier à un autre compte (`mise-en-ligne.md` §1 ter).
- Devis expiré avec prix d'offre changé : la commande d'un kit passe, mais le remerciement dit « le 2e n'était plus disponible » au lieu d'un prix changé (cas rare, 6 h).
