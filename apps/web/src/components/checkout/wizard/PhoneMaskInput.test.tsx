/**
 * Tests `PhoneMaskInput` — masque téléphone live FR.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { PhoneMaskInput } from './PhoneMaskInput';

afterEach(() => cleanup());

describe('PhoneMaskInput', () => {
  it('affiche valeur masquée à l\'init si value non vide', () => {
    render(
      <PhoneMaskInput
        id="phone"
        label="Téléphone"
        value="0612345678"
        onChange={() => undefined}
      />,
    );
    const input = screen.getByLabelText(/Téléphone/) as HTMLInputElement;
    expect(input.value).toBe('06 12 34 56 78');
  });

  it('formate live au change : 0612345678 → 06 12 34 56 78', () => {
    const onChange = vi.fn();
    render(<PhoneMaskInput id="phone" label="Téléphone" onChange={onChange} />);
    const input = screen.getByLabelText(/Téléphone/) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '0612345678' } });
    expect(input.value).toBe('06 12 34 56 78');
  });

  it('renvoie la valeur RAW (sans espaces) au onChange parent', () => {
    // Capture la valeur DANS le callback (sync), pas après le state update.
    let capturedValueAtCallback: string | undefined;
    const onChange = vi.fn((e: { target: { value: string } }) => {
      capturedValueAtCallback = e.target.value;
    });
    render(<PhoneMaskInput id="phone" label="Téléphone" onChange={onChange} />);
    const input = screen.getByLabelText(/Téléphone/) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '0612345678' } });
    expect(onChange).toHaveBeenCalled();
    // Au moment du callback, e.target.value a été override en RAW (10 chiffres).
    expect(capturedValueAtCallback).toBe('0612345678');
  });

  it('tronque à 10 digits si l\'utilisateur tape 11', () => {
    const onChange = vi.fn();
    render(<PhoneMaskInput id="phone" label="Téléphone" onChange={onChange} />);
    const input = screen.getByLabelText(/Téléphone/) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '06123456789' } });
    expect(input.value).toBe('06 12 34 56 78');
  });

  it('strip caractères non-numériques', () => {
    const onChange = vi.fn();
    render(<PhoneMaskInput id="phone" label="Téléphone" onChange={onChange} />);
    const input = screen.getByLabelText(/Téléphone/) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '06-12.34/56 78' } });
    expect(input.value).toBe('06 12 34 56 78');
  });

  it('autofill +212 : affiché en +212 SANS troncature, valeur locale au parent', () => {
    let raw: string | undefined;
    const onChange = vi.fn((e: { target: { value: string } }) => {
      raw = e.target.value;
    });
    render(<PhoneMaskInput id="phone" label="Téléphone" onChange={onChange} />);
    const input = screen.getByLabelText(/Téléphone/) as HTMLInputElement;
    // Autocomplétion navigateur au format international.
    fireEvent.change(input, { target: { value: '+212612345678' } });
    expect(input.value).toBe('+212 6 12 34 56 78');
    expect(raw).toBe('0612345678');
  });

  it('autofill 00212 : affiché en +212, valeur locale au parent', () => {
    let raw: string | undefined;
    const onChange = vi.fn((e: { target: { value: string } }) => {
      raw = e.target.value;
    });
    render(<PhoneMaskInput id="phone" label="Téléphone" onChange={onChange} />);
    const input = screen.getByLabelText(/Téléphone/) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '00212612345678' } });
    expect(input.value).toBe('+212 6 12 34 56 78');
    expect(raw).toBe('0612345678');
  });

  it('init avec value internationale +212 → affichée en +212', () => {
    render(
      <PhoneMaskInput
        id="phone"
        label="Téléphone"
        value="+212612345678"
        onChange={() => undefined}
      />,
    );
    const input = screen.getByLabelText(/Téléphone/) as HTMLInputElement;
    expect(input.value).toBe('+212 6 12 34 56 78');
  });

  it('autoComplete="tel" préservé', () => {
    render(<PhoneMaskInput id="phone" label="Téléphone" />);
    const input = screen.getByLabelText(/Téléphone/);
    expect(input.getAttribute('autocomplete')).toBe('tel');
  });

  it('inputMode="tel" préservé', () => {
    render(<PhoneMaskInput id="phone" label="Téléphone" />);
    const input = screen.getByLabelText(/Téléphone/);
    expect(input.getAttribute('inputmode')).toBe('tel');
  });

  it('frappe caractère par caractère de +212… : le + reste, rien ne saute', () => {
    let last: string | undefined;
    const onChange = vi.fn((e: { target: { value: string } }) => {
      last = e.target.value;
    });
    render(<PhoneMaskInput id="phone" label="Téléphone" onChange={onChange} />);
    const input = screen.getByLabelText(/Téléphone/) as HTMLInputElement;
    let typed = '';
    const seen: string[] = [];
    for (const c of '+212612345678') {
      typed = input.value + c;
      fireEvent.change(input, { target: { value: typed } });
      seen.push(input.value);
    }
    expect(seen.slice(0, 4)).toEqual(['+', '+2', '+21', '+212']);
    expect(input.value).toBe('+212 6 12 34 56 78');
    expect(last).toBe('0612345678');
  });

  it('numéro étranger (+33) : affiché en entier, jamais tronqué, transmis en +33…', () => {
    let raw: string | undefined;
    const onChange = vi.fn((e: { target: { value: string } }) => {
      raw = e.target.value;
    });
    render(<PhoneMaskInput id="phone" label="Téléphone" onChange={onChange} />);
    const input = screen.getByLabelText(/Téléphone/) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '+33 6 12 34 56 78' } });
    expect(input.value).toBe('+33 6 12 34 56 78');
    expect(raw).toBe('+33612345678');
  });

  it('retour arrière sur une espace : efface le chiffre d’avant au lieu de bloquer', () => {
    const onChange = vi.fn();
    render(<PhoneMaskInput id="phone" label="Téléphone" onChange={onChange} />);
    const input = screen.getByLabelText(/Téléphone/) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '0612' } });
    expect(input.value).toBe('06 12');
    // Le navigateur retire l'espace (curseur juste après elle) : « 0612 », curseur en 2.
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setValue.call(input, '0612');
      input.setSelectionRange(2, 2);
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    });
    expect(input.value).toBe('01 2');
  });

  it('aucun maxLength (il couperait un numéro rempli par le navigateur)', () => {
    render(<PhoneMaskInput id="phone" label="Téléphone" />);
    expect(screen.getByLabelText(/Téléphone/)).not.toHaveAttribute('maxlength');
  });
});
