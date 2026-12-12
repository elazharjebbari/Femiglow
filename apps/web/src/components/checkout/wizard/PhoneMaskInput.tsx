/**
 * `PhoneMaskInput` — champ téléphone à masque vivant (Kolenda §5 W4 P5).
 *
 * Comportement :
 *  - Lit la saisie, qu'elle soit tapée, collée ou remplie par le navigateur, avec
 *    `parsePhoneInput` : formats marocains locaux (`06 12 34 56 78`, `612345678`) et
 *    internationaux (`+212 6…`, `00212…`, `+212 (0)6…`, `212612345678`), chiffres arabes.
 *  - Affiche la forme choisie par la cliente : locale `06 12 34 56 78`, ou internationale
 *    `+212 6 12 34 56 78`. Un numéro étranger (`+33 6 12 34 56 78`) est affiché en entier,
 *    jamais tronqué, et refusé par la validation du formulaire avec un message clair.
 *  - Renvoie au formulaire la valeur normalisée : `0XXXXXXXXX` pour le Maroc, `+CC…` sinon.
 *  - Garde le curseur à sa place quand on corrige au milieu du numéro, et un retour arrière
 *    sur une espace efface le chiffre qui la précède (sinon le masque la remettait aussitôt).
 *  - Aucun `maxLength` : il couperait un numéro rempli par le navigateur avant sa lecture.
 *
 * Forward du `ref` natif pour React Hook Form `register`.
 */
'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
} from 'react';

import { TextField } from '@/components/forms/Field';
import { caretAfterDigits, countDigits, parsePhoneInput } from '@/lib/checkout/helpers/phone-mask';

export interface PhoneMaskInputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  error?: string;
  /** Valeur normalisée injectée par le parent (ex. RHF, brouillon repris). */
  value?: string;
}

function displayOf(value: string | undefined): string {
  return typeof value === 'string' ? parsePhoneInput(value).display : '';
}

export const PhoneMaskInput = forwardRef<HTMLInputElement, PhoneMaskInputProps>(
  function PhoneMaskInput({ value, defaultValue, onChange, ...rest }, ref) {
    const [displayValue, setDisplayValue] = useState<string>(() =>
      displayOf(typeof value === 'string' ? value : typeof defaultValue === 'string' ? defaultValue : undefined),
    );
    const inputRef = useRef<HTMLInputElement | null>(null);
    /** Position du curseur à poser après le prochain rendu (null = ne pas toucher). */
    const pendingCaret = useRef<number | null>(null);
    /** Dernière valeur normalisée envoyée : évite qu'un écho du parent réécrive l'affichage choisi. */
    const lastEmitted = useRef<string | null>(null);

    const setRefs = useCallback(
      (node: HTMLInputElement | null) => {
        inputRef.current = node;
        if (typeof ref === 'function') ref(node);
        else if (ref) ref.current = node;
      },
      [ref],
    );

    // Valeur changée par le parent (brouillon repris, remise à zéro) : on réaffiche.
    // L'écho de notre propre saisie est ignoré, pour garder la forme (`+212…` ou `06…`) choisie.
    useEffect(() => {
      if (typeof value !== 'string') return;
      if (value === lastEmitted.current) return;
      setDisplayValue(displayOf(value));
    }, [value]);

    useLayoutEffect(() => {
      const el = inputRef.current;
      const caret = pendingCaret.current;
      pendingCaret.current = null;
      if (!el || caret === null || document.activeElement !== el) return;
      try {
        el.setSelectionRange(caret, caret);
      } catch {
        // Certains navigateurs refusent la sélection sur type="tel" : sans effet sur la saisie.
      }
    }, [displayValue]);

    const emit = (e: ChangeEvent<HTMLInputElement>, rawText: string, caretDigits: number, atEnd: boolean) => {
      const parsed = parsePhoneInput(rawText);
      pendingCaret.current = atEnd ? parsed.display.length : caretAfterDigits(parsed.display, caretDigits);
      setDisplayValue(parsed.display);
      lastEmitted.current = parsed.value;
      // Le formulaire reçoit la valeur normalisée, pas l'affichage.
      e.target.value = parsed.value;
      onChange?.(e);
    };

    const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      const caret = e.target.selectionStart ?? raw.length;
      const atEnd = caret >= raw.length;
      let text = raw;
      let caretDigits = countDigits(raw.slice(0, caret));

      // Retour arrière sur une espace du masque : aucun chiffre n'a disparu, le masque
      // remettrait l'espace et la cliente resterait bloquée. On efface le chiffre d'avant.
      const native = e.nativeEvent as InputEvent | undefined;
      if (
        native?.inputType === 'deleteContentBackward' &&
        countDigits(raw) === countDigits(displayValue) &&
        raw.length < displayValue.length &&
        caretDigits > 0
      ) {
        let seen = 0;
        let cut = -1;
        for (let i = 0; i < raw.length; i += 1) {
          if (/\d/u.test(raw.charAt(i))) {
            seen += 1;
            if (seen === caretDigits) {
              cut = i;
              break;
            }
          }
        }
        if (cut >= 0) {
          text = raw.slice(0, cut) + raw.slice(cut + 1);
          caretDigits -= 1;
        }
      }
      emit(e, text, caretDigits, atEnd && text === raw);
    };

    return (
      <TextField
        {...rest}
        ref={setRefs}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        value={displayValue}
        onChange={handleChange}
      />
    );
  },
);
