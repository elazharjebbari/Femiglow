/**
 * CHA-231 — Dictionnaire de traductions du wizard checkout.
 *
 * Conception
 * ──────────
 * - **Type-safe** : la clé `WizardDictionary` est l'unique source de vérité.
 *   Chaque locale doit implémenter la même forme — TypeScript échoue à la
 *   compilation si une clé manque.
 * - **Plat sectionné** : chaque section regroupe les copies d'un step ou d'une
 *   préoccupation (errors, common). Évite le sur-imbrication.
 * - **Interpolation simple** : les valeurs sont des `string` ou des fonctions
 *   `(params) => string` quand on a besoin d'injection (ex : { count }).
 * - **Pas de pluriels complexes** : si besoin, on bascule sur `Intl.PluralRules`
 *   plus tard. Pour CHA-231, le wording évite les cas tordus.
 *
 * Convention
 * ──────────
 * - Toutes les chaînes FR par défaut suivent la voix FemiGlow (sobre, posée).
 * - Les chaînes AR sont la traduction culturellement adaptée — pas une calque
 *   FR.
 */

import type { Language } from '@/lib/checkout/schemas/common';

import { dictionaryFr } from './locales/fr';
import { dictionaryAr } from './locales/ar';
import { dictionaryEn } from './locales/en';

// ─────────────────────────────────────────────────────────────────────────────
// Type du dictionnaire — source de vérité
// ─────────────────────────────────────────────────────────────────────────────

export interface WizardDictionary {
  common: {
    back: string;
    continue: string;
    cancel: string;
    retry: string;
    processing: string;
    submit: string;
    optional: string;
  };
  lead: {
    title: string;
    subtitle: string;
    firstNameLabel: string;
    firstNamePlaceholder: string;
    phoneLabel: string;
    phonePlaceholder: string;
    consentLabel: string;
    consentLink: string;
    ctaSubmit: string;
  };
  address: {
    title: string;
    subtitle: string;
    cityLabel: string;
    cityPlaceholder: string;
    cityHintBilingual: string;
    cityHintMatched: (matched: string) => string;
    /** En-tête du listbox quand la query est vide (villes prioritaires). */
    cityPopularLabel: string;
    /** Statut de chargement du listbox. */
    citySearching: string;
    /** Prix de livraison nul ("Gratuit"). */
    cityFreeDelivery: string;
    addressLine1Label: string;
    addressLine1Placeholder: string;
    notesLabel: string;
    notesPlaceholder: string;
    shippingTitle: string;
    shippingFreeBody: string;
    /** CHA-230 — Bloc dynamique : livraison gratuite (prix=0) + ETA. */
    shippingDynamicFreeBody: (eta: string) => string;
    /** CHA-230 — Bloc dynamique : livraison payante + prix + ETA. */
    shippingDynamicPaidBody: (price: number, eta: string) => string;
    ctaSubmit: string;
    processingOrder: string;
    /** Messages de validation de l'étape. */
    errors: {
      cityRequired: string;
      cityTooLong: string;
      addressRequired: string;
      addressTooLong: string;
      noteTooLong: string;
    };
    /** Lien qui ouvre la saisie d'un code. */
    couponToggle: string;
    /** Code de campagne déjà appliqué (montant déjà formaté avec devise). */
    couponApplied: (code: string, amount: string) => string;
  };
  /** Étape 2 progressive (test A/B `kit-step2-v2`). */
  addressV2: {
    progress: (name: string) => string;
    progressAlmost: (name: string) => string;
    progressNoName: string;
    title: string;
    subtitle: string;
    /** Accusé de l'étape 1 : « C'est noté, {prénom}. » */
    ackTitle: (name: string) => string;
    ackTitleNoName: string;
    /** Annonce de l'appel (numéro déjà formaté `06 12 34 56 78`). */
    ackBody: (phone: string) => string;
    /** Accusé replié sur une ligne, une fois la saisie commencée. */
    ackCompact: (phone: string) => string;
    /** Sous-titre quand l'accusé est affiché : la raison de donner sa ville. */
    subtitleAck: string;
    cityLabel: string;
    cityPlaceholder: string;
    addressLabel: string;
    addressPlaceholder: string;
    addNote: string;
    notePlaceholder: string;
    back: string;
    /** Nom complet du lien « Modifier », pour les lecteurs d'écran. */
    backLabel: string;
    deliveryLine: (eta: string) => string;
    deliveryFree: string;
    deliveryUnknown: string;
    totalLabel: string;
    /** Devant le prix barré, pour les lecteurs d'écran. */
    insteadOf: string;
    promoLine: (code: string, amount: string) => string;
    ctaChooseCity: string;
    ctaAddAddress: string;
    ctaConfirm: string;
    ctaSaving: string;
    reassurance: string;
    /** Bouton de confirmation intégré au formulaire (adresse saisie). */
    inlineCtaTitle: string;
    /** Sous-ligne du bouton intégré (montant déjà formaté avec devise). */
    inlineCtaSub: (amount: string) => string;
  };
  thankYou: {
    title: string;
    subtitle: string;
    orderRefLabel: string;
    emailConfirmationTitle: string;
    emailConfirmationSubtitle: string;
    emailLabel: string;
    emailPlaceholder: string;
    consentLabel: string;
    ctaSubmit: string;
    success: (email: string) => string;
    newOrderHint: string;
    ctaNewOrder: string;
  };
  errors: {
    invalidInput: string;
    stockInsufficient: string;
    priceMismatch: string;
    rateLimited: string;
    networkOffline: string;
    addressGeneric: string;
    orderGeneric: string;
    emailGeneric: string;
  };
  /** CHA-232 — Indicateur de progression du wizard. */
  stepIndicator: {
    navAriaLabel: string;
    labelCartReview: string;
    labelLead: string;
    labelAddress: string;
    labelPayment: string;
    labelThankYou: string;
  };
  /** CHA-232 — Microcopies du shell (durées, badges transverses). */
  shell: {
    /** Réassurance durée totale ("≈ 90 secondes pour confirmer"). */
    timeEstimateTotal: string;
    /** Durée step lead (unité latine conservée). */
    timeEstimateLead: string;
    /** Durée step address. */
    /** Durée step thank-you. */
    timeEstimateThankYou: string;
    /** Fallback étape indisponible. */
    stepUnavailable: (name: string) => string;
    /** Fallback hydratation. */
    hydrating: string;
  };
  /** CHA-232 — Step 1 (lead) — copies hardcodées migrées. */
  leadStep: {
    heading: string;
    subtitle: string;
    firstNameLabel: string;
    firstNamePlaceholder: string;
    phoneLabel: string;
    phonePlaceholder: string;
    /** Hint masque téléphone (digits/format restent latins). */
    phoneHint: string;
    /** Erreurs du téléphone (codes de `phoneIssue`), 12/12/2026. */
    phoneErrorRequired: string;
    phoneErrorIncomplete: string;
    phoneErrorInvalid: string;
    /** Numéro étranger : `countryCode` sans le `+` (ex. `33`), vide si illisible. */
    phoneErrorForeign: (countryCode: string) => string;
    ctaDefault: string;
    consentLabel: string;
    consentFootnotePrefix: string;
    consentFootnoteLink: string;
    honeypotLabel: string;
    errorRateLimited: string;
    errorNetwork: string;
    errorGeneric: string;
    errorInvalidField: string;
  };
  /** CHA-232 — Bandeau de reprise ("Bon retour, …"). */
  resumeBanner: {
    /** Template avec `{firstName}`. */
    template: string;
    dismissAriaLabel: string;
  };
  /** CHA-232 — Badge "Aucun paiement maintenant". */
  noCommitment: {
    label: string;
    sub: string;
    ariaLabel: string;
  };
  /** CHA-232 — Récap panier permanent. */
  cartRecap: {
    ariaLabel: string;
    /** Préfixe quantité + nom pack ("× Pack FemiGlow"). */
    packLabel: (quantity: number) => string;
    shippingIncluded: string;
    /** Ville pas encore saisie : frais à venir selon la ville. */
    shippingPending: string;
    /** Ville pas encore saisie, bornes connues (montants formatés). */
    shippingRange: (min: string, max: string) => string;
    /** Frais connus (montant déjà formaté avec devise). */
    shippingAmount: (amount: string) => string;
    /** Libellé devise affiché (MAD en fr/en, درهم en ar). Phase 9. */
    currency: string;
    /** Ligne de remise (montants déjà formatés avec devise). */
    creditPromo: (code: string, amount: string) => string;
    creditLoyalty: (amount: string) => string;
    welcome: string;
    welcomeShort: string;
    economy: (amount: string) => string;
    forwardCredit: (amount: string) => string;
  };
  /** CHA-232 — Vignette pack mobile (alt par défaut). */
  packThumb: {
    alt: string;
  };
  /** CHA-232 — Step 0 (revue panier, mode B). */
  cartReview: {
    heading: string;
    subtitle: string;
    ctaContinue: string;
  };
  /** CHA-232 — Réassurance livraison offerte (srNote). */
  /** Livraison annoncée sur la page, avant le formulaire (« Ma ville »). */
  deliveryEstimate: {
    /** « Livraison » (préfixe de la ligne sous le prix). */
    label: string;
    /** Fourchette, montants déjà formatés : « 19 à 45 MAD selon votre ville ». */
    range: (min: string, max: string) => string;
    /** Sans bornes connues. */
    rangeUnknown: string;
    /** Livraison offerte (drapeau admin). */
    free: string;
    /** Lien qui ouvre le panneau. */
    chooseCity: string;
    /** Ville connue : « Livraison à Rabat ». */
    toCity: (city: string) => string;
    change: string;
    totalLabel: string;
    /** Sous-ligne de la barre fixe : « dont livraison Rabat 35 MAD ». */
    includedShipping: (city: string, amount: string) => string;
    /** Sous-ligne de la barre fixe sans ville. */
    plusShipping: (range: string) => string;
    sheetTitle: string;
    sheetSubtitle: string;
    searchLabel: string;
    searchPlaceholder: string;
    popularLabel: string;
    searching: string;
    recapKit: string;
    recapShipping: (city: string, eta: string | null) => string;
    validate: string;
    close: string;
    explanation: string;
  };
  shipping: {
    freeBadgeSrNote: (price: number) => string;
    /** Libellé visible du badge livraison offerte. */
    freeBadgeLabel: string;
  };
  /** CHA-232 — StockIndicator (statuts + opt-in retour). */
  stock: {
    inStock: string;
    /** Préfixe en gras ("Il n'en reste que N"). */
    lowStock: (count: number) => string;
    /** Suffixe non gras du message low-stock. */
    lowStockSuffix: string;
    outOfStockTitle: string;
    outOfStockBody: string;
    notifyFormAriaLabel: string;
    notifyEmailLabel: string;
    notifyEmailPlaceholder: string;
    notifyConsentLabel: string;
    notifySubmit: string;
    notifySuccess: string;
    notifyErrorDefault: string;
    notifyErrorUnexpected: string;
    unavailable: string;
  };
  /**
   * Upsell « 2e kit » — textes fixes de la cliente, hors contenu de la
   * présentation. Source : docs/upsell-duo/04-experience-cliente/textes.csv
   * (lignes `source = dictionnaire`), reprises sans réécriture.
   * Aucun texte n'écrit la devise : les montants arrivent déjà formatés.
   */
  upsell: {
    /** `annonce.ajout` — aria-live après la coche. */
    announceAdded: string;
    /** `annonce.retrait` — aria-live après la décoche. */
    announceRemoved: string;
    /** `annonce.prix_change` — aria-live quand un code change le prix du 2e kit. */
    announcePriceChanged: string;
    /** `merci.contenu` — remerciement (total déjà formaté avec devise). */
    thankYouContent: (kits: number, total: string) => string;
    /** `merci.indisponible` — remerciement quand le 2e kit a été retiré (AR10). */
    thankYouUnavailable: string;
    /** `recap.ligne_duo` — détail du récapitulatif (prix déjà formaté avec devise). */
    recapDuoLine: (price: string) => string;
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Registry
// ─────────────────────────────────────────────────────────────────────────────

/**
 * CHA-232 — Langues d'AFFICHAGE du wizard. Sur-ensemble additif et sûr de
 * `Language` (le schéma persisté `languageSchema` reste `'fr' | 'ar'` pour ne
 * pas impacter la validation serveur ni les CHECK SQL). L'anglais existe au
 * niveau du dictionnaire d'affichage uniquement ; tant que le store/route ne
 * propage pas `'en'`, il reste résolu via le mapping caller (en → 'fr').
 */
export type DictionaryLanguage = Language | 'en';

const DICTIONARIES: Record<DictionaryLanguage, WizardDictionary> = {
  fr: dictionaryFr,
  ar: dictionaryAr,
  en: dictionaryEn,
};

/** Récupère le dictionnaire complet pour une langue donnée. */
export function getWizardDictionary(
  language: DictionaryLanguage,
): WizardDictionary {
  return DICTIONARIES[language] ?? DICTIONARIES.fr;
}
