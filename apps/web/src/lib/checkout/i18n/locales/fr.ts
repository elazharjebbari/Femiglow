/**
 * CHA-231 — Dictionnaire FR du wizard checkout.
 *
 * Voix FemiGlow : sobre, posée, sans pression. Pas d'urgence factice, pas
 * de superlatifs. On guide, on rassure, on respecte.
 */

import type { WizardDictionary } from '../dictionary';

export const dictionaryFr: WizardDictionary = {
  common: {
    back: 'Retour',
    continue: 'Continuer',
    cancel: 'Annuler',
    retry: 'Réessayer',
    processing: 'Un instant…',
    submit: 'Envoyer',
    optional: 'optionnel',
  },
  lead: {
    title: 'Commander le rituel',
    subtitle: 'Laissez-nous votre prénom et un numéro pour la livraison.',
    firstNameLabel: 'Prénom',
    firstNamePlaceholder: 'Votre prénom',
    phoneLabel: 'Téléphone',
    phonePlaceholder: '+212 6 12 34 56 78',
    consentLabel:
      "J'accepte d'être recontactée pour finaliser ma commande.",
    consentLink: 'Politique de confidentialité',
    ctaSubmit: 'Continuer',
  },
  address: {
    title: 'Adresse de livraison',
    subtitle: 'Où vous expédier le rituel ?',
    cityLabel: 'Ville',
    cityPlaceholder: 'Rabat, Casablanca, Marrakech…',
    cityHintBilingual:
      'Vous pouvez taper en français ou en arabe (الدار البيضاء).',
    cityHintMatched: (matched) => `Reconnu : ${matched}.`,
    cityPopularLabel: 'Villes populaires',
    citySearching: 'Recherche…',
    cityFreeDelivery: 'Gratuit',
    addressLine1Label: 'Adresse',
    addressLine1Placeholder: 'N° et nom de rue',
    notesLabel: 'Note pour le livreur (optionnel)',
    notesPlaceholder: 'Code interphone, créneau préféré, instructions…',
    shippingTitle: 'Mode de livraison',
    shippingFreeBody:
      'Frais de livraison selon votre ville, réglés à la livraison avec votre commande.',
    shippingDynamicFreeBody: (eta) =>
      `Livraison gratuite en ${eta} — paiement à la livraison.`,
    shippingDynamicPaidBody: (price, eta) =>
      `Livraison ${price} MAD en ${eta} — paiement à la livraison.`,
    ctaSubmit: 'Confirmer la commande',
    processingOrder: 'Nous enregistrons votre commande…',
    errors: {
      cityRequired: 'Choisissez votre ville pour voir le délai.',
      cityTooLong: 'Ce nom de ville est trop long.',
      addressRequired: 'Indiquez votre quartier ou votre rue.',
      addressTooLong: 'Cette adresse est trop longue.',
      noteTooLong: 'Cette note est trop longue.',
    },
    couponToggle: 'J’ai un code de fidélité',
    couponApplied: (code, amount) => `Code ${code} appliqué — ${amount} déduits de votre total.`,
  },
  addressV2: {
    progress: (name) => `${name}, plus que la livraison`,
    progressAlmost: (name) => `${name}, c’est presque fini`,
    progressNoName: 'Plus que la livraison',
    title: 'Où livrer votre kit ?',
    subtitle: 'Vous payez à la réception.',
    ackTitle: (name) => `C’est noté, ${name}.`,
    ackTitleNoName: 'C’est noté.',
    ackBody: (phone) => `Nous vous appelons au ${phone} pour confirmer votre commande.`,
    ackCompact: (phone) => `Noté · on vous appelle au ${phone}`,
    subtitleAck:
      'Avec votre ville, l’appel de confirmation est plus rapide. Vous payez à la réception.',
    cityLabel: 'Votre ville',
    cityPlaceholder: 'Casablanca, Rabat, Agadir…',
    addressLabel: 'Quartier, rue et numéro (facultatif)',
    addressPlaceholder: 'Ex. : Hay Salam, rue 4, n° 12',
    addNote: 'Ajouter une note pour le livreur',
    notePlaceholder: 'Point de repère, créneau préféré…',
    back: 'Modifier',
    backLabel: 'Modifier mes coordonnées',
    deliveryLine: (eta) => `Livraison en ${eta}`,
    deliveryFree: 'Offerte',
    deliveryUnknown: 'Délai confirmé par téléphone',
    totalLabel: 'Total à la réception',
    insteadOf: 'au lieu de',
    promoLine: (code, amount) => `Code ${code} : −${amount}`,
    ctaChooseCity: 'Choisir ma ville',
    ctaAddAddress: 'Ajouter mon adresse',
    ctaConfirm: 'Confirmer ma commande',
    ctaSaving: 'Enregistrement…',
    reassurance: 'Rien à payer maintenant',
    inlineCtaTitle: 'Confirmer ma commande',
    inlineCtaSub: (amount) => `${amount} à la réception · rien à payer maintenant`,
  },
  thankYou: {
    title: 'Commande reçue, on vous rappelle.',
    subtitle:
      'Nous vous contactons sous 24 h pour confirmer la livraison. Le paiement se fait à la livraison.',
    orderRefLabel: 'Référence de votre commande',
    emailConfirmationTitle: 'Recevoir la confirmation par email (optionnel)',
    emailConfirmationSubtitle:
      "Renseignez votre email pour recevoir une confirmation écrite de votre commande, ainsi que le numéro de suivi à l'expédition.",
    emailLabel: 'Votre email',
    emailPlaceholder: 'vous@exemple.ma',
    consentLabel:
      "J'accepte de recevoir la confirmation et les notifications liées à cette commande.",
    ctaSubmit: 'Envoyer la confirmation',
    success: (email) => `Confirmation envoyée à ${email}.`,
    newOrderHint: 'Une autre commande à passer ?',
    ctaNewOrder: 'Commencer une nouvelle commande',
  },
  errors: {
    invalidInput: "Un champ n'a pas été accepté. Vérifiez vos informations.",
    stockInsufficient:
      'Stock insuffisant pour cette commande. Réessayez ou réduisez la quantité.',
    priceMismatch:
      'Les prix ont changé depuis votre arrivée. Rafraîchissez la page pour revoir le récap.',
    rateLimited: "Trop de tentatives. Réessayez dans un instant.",
    networkOffline:
      'Connexion réseau impossible. Vérifiez votre réseau, puis réessayez.',
    addressGeneric:
      "Un instant — l'adresse n'a pas pu être enregistrée. Réessayez.",
    orderGeneric: "Un instant — la commande n'a pas pu être finalisée.",
    emailGeneric:
      "L'inscription n'a pas pu être enregistrée. Réessayez.",
  },
  stepIndicator: {
    navAriaLabel: 'Progression du wizard',
    labelCartReview: 'Panier',
    labelLead: 'Vos coordonnées',
    labelAddress: 'Livraison',
    labelPayment: 'Paiement',
    labelThankYou: 'Confirmation',
  },
  shell: {
    timeEstimateTotal: '≈ 90 secondes pour confirmer',
    timeEstimateLead: '60 s',
    timeEstimateThankYou: '5 s',
    stepUnavailable: (name) =>
      `L'étape « ${name} » n'est pas encore disponible.`,
    hydrating: 'Un instant…',
  },
  leadStep: {
    heading: 'Vos coordonnées',
    subtitle: 'Deux informations seulement — nous vous rappelons pour confirmer.',
    firstNameLabel: 'Votre prénom',
    firstNamePlaceholder: 'Yasmine',
    phoneLabel: 'Téléphone',
    phonePlaceholder: '06 12 34 56 78',
    phoneHint: 'Numéro marocain : 06…, 07…, 05… ou +212…',
    phoneErrorRequired: 'Votre numéro de téléphone, pour la livraison.',
    phoneErrorIncomplete: 'Numéro incomplet : 10 chiffres, par exemple 06 12 34 56 78.',
    phoneErrorInvalid: 'Ce numéro ne ressemble pas à un numéro marocain (06, 07 ou 05).',
    phoneErrorForeign: (cc) =>
      `Ce numéro est étranger${cc ? ` (+${cc})` : ''}. Le livreur et notre appel de confirmation passent par un numéro marocain : 06…, 07… ou +212…`,
    ctaDefault: 'Continuer',
    consentLabel: 'Je veux être rappelée pour confirmer ma commande.',
    consentFootnotePrefix: 'Pas de revente, pas de spam —',
    consentFootnoteLink: 'mentions légales',
    honeypotLabel: 'Site web (ne pas remplir)',
    errorRateLimited: 'Trop d’envois. Réessayez dans quelques instants.',
    errorNetwork:
      'Connexion réseau impossible. Vérifiez votre réseau, puis réessayez.',
    errorGeneric: 'Un instant — la commande n’a pas pu démarrer. Réessayez.',
    errorInvalidField:
      'Un champ n’a pas été accepté. Vérifiez vos informations.',
  },
  resumeBanner: {
    template: 'Bon retour, {firstName} — on reprend où vous en étiez.',
    dismissAriaLabel: 'Fermer la bannière de bienvenue',
  },
  noCommitment: {
    label: 'Aucun paiement maintenant',
    sub: 'Vous payez à la livraison, en main',
    ariaLabel: 'Garantie sans engagement',
  },
  cartRecap: {
    ariaLabel: 'Récapitulatif de votre commande',
    packLabel: (quantity) => `${quantity} × Pack FemiGlow`,
    shippingIncluded: 'livraison incluse',
    shippingPending: '+ livraison selon la ville',
    shippingRange: (min, max) => `Livraison ${min} à ${max} selon la ville`,
    shippingAmount: (amount) => `dont livraison ${amount}`,
    currency: 'MAD',
    creditPromo: (code, amount) => `Code ${code} −${amount}`,
    creditLoyalty: (amount) => `Crédit fidélité −${amount}`,
    welcome: 'Votre geste d’accueil est appliqué',
    welcomeShort: 'Geste d’accueil',
    economy: (amount) => `Économie ${amount}`,
    forwardCredit: (amount) => `Et un crédit de ${amount} vous attend après cette commande.`,
  },
  packThumb: {
    alt: 'Pack FemiGlow',
  },
  cartReview: {
    heading: 'Votre panier',
    subtitle:
      'Étape de revue disponible en mode B (`/commander`). Implémentation complète en Phase 9.',
    ctaContinue: 'Vos coordonnées',
  },
  deliveryEstimate: {
    label: 'Livraison',
    range: (min, max) => `${min} à ${max} selon votre ville`,
    rangeUnknown: 'selon votre ville',
    free: 'Livraison offerte partout au Maroc',
    chooseCity: 'Ma ville',
    toCity: (city) => `Livraison à ${city}`,
    change: 'Changer',
    totalLabel: 'Total à la réception',
    includedShipping: (_city, amount) => `dont livraison ${amount}`,
    plusShipping: (range) => `+ livraison ${range}`,
    sheetTitle: 'Livraison chez vous',
    sheetSubtitle: 'Choisissez votre ville pour voir le total exact.',
    searchLabel: 'Votre ville',
    searchPlaceholder: 'Casablanca, Rabat, Agadir…',
    popularLabel: 'Villes les plus commandées',
    searching: 'Recherche…',
    recapKit: 'Kit FemiGlow',
    recapShipping: (city, eta) => (eta ? `Livraison ${city} · ${eta}` : `Livraison ${city}`),
    validate: 'Valider ma ville',
    close: 'Fermer',
    explanation: 'Tarif du livreur pour votre ville. Rien à payer en ligne.',
  },
  shipping: {
    freeBadgeSrNote: (price) =>
      `Livraison normalement à ${price} MAD, actuellement offerte`,
    freeBadgeLabel: 'Offerte',
  },
  stock: {
    inStock: 'En stock — expédié sous 24-48h',
    lowStock: (count) => `Il n’en reste que ${count}`,
    lowStockSuffix: ' — pensez à commander avant épuisement.',
    outOfStockTitle: 'Rupture momentanée',
    outOfStockBody:
      'Le rituel est en réassort. Laissez-nous votre email — vous serez prévenue dès qu’il revient.',
    notifyFormAriaLabel: "M'avertir du retour en stock",
    notifyEmailLabel: 'Votre email',
    notifyEmailPlaceholder: 'vous@exemple.ma',
    notifyConsentLabel:
      'J’accepte d’être prévenue du retour en stock. Aucun autre usage de cet email.',
    notifySubmit: 'Me prévenir',
    notifySuccess: 'Inscrite. Nous vous écrivons dès le retour du rituel.',
    notifyErrorDefault: 'Inscription impossible. Réessayez plus tard.',
    notifyErrorUnexpected: 'Erreur inattendue.',
    unavailable: 'Stock indisponible.',
  },
  upsell: {
    announceAdded: '2e kit ajouté.',
    announceRemoved: '2e kit retiré.',
    announcePriceChanged: 'Prix du 2e kit mis à jour.',
    thankYouContent: (kits, total) => `${kits} kits · ${total} + livraison`,
    thankYouUnavailable: "1 kit. Le 2e n'était plus disponible.",
    recapDuoLine: (price) => `dont 2e kit ${price}`,
  },
};
