import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { W9Form, type W9FormData } from './W9Form';

// Regression: updateCategory / updateLlcSub used to call onChange twice from the same stale `value`,
// so the TIN-type auto-flip overwrote taxClassification (backend 400 "Missing required field").
let latest: W9FormData = {};

function Harness({ initial = {} }: { initial?: W9FormData }) {
  const [value, setValue] = useState<W9FormData>(initial);
  latest = value;
  return <W9Form value={value} onChange={setValue} />;
}

const classSelect = () => screen.getAllByRole('combobox')[0];
const llcSelect = () => screen.getAllByRole('combobox')[1];
const ssnRadio = () => screen.getByRole('radio', { name: /SSN/ });
const einRadio = () => screen.getByRole('radio', { name: /EIN/ });

describe('W9Form classification', () => {
  const plain: Array<[string, string]> = [
    ['individual', 'individual'],
    ['c_corp', 'c_corp'],
    ['s_corp', 's_corp'],
    ['partnership', 'partnership'],
    ['trust_estate', 'trust_estate'],
    ['other', 'other'],
  ];
  it.each(plain)('category %s yields taxClassification %s', async (pick, expected) => {
    render(<Harness />);
    await userEvent.selectOptions(classSelect(), pick);
    expect(latest.taxClassification).toBe(expected);
  });

  const llc: Array<[string, string]> = [
    ['c', 'llc_c'],
    ['s', 'llc_s'],
    ['p', 'llc_p'],
    ['disregarded', 'individual'],
  ];
  it.each(llc)('LLC sub %s yields taxClassification %s', async (sub, expected) => {
    render(<Harness />);
    await userEvent.selectOptions(classSelect(), 'llc');
    await userEvent.selectOptions(llcSelect(), sub);
    expect(latest.taxClassification).toBe(expected);
  });

  it('C corp selects EIN and clears SSN', async () => {
    render(<Harness initial={{ ssn: '123-45-6789' }} />);
    await userEvent.selectOptions(classSelect(), 'c_corp');
    expect(latest.taxClassification).toBe('c_corp');
    expect(latest.ssn).toBe('');
    expect(einRadio()).toBeChecked();
  });

  it('a typed EIN survives C corp -> S corp', async () => {
    render(<Harness />);
    await userEvent.selectOptions(classSelect(), 'c_corp');
    await userEvent.type(screen.getByPlaceholderText('XX-XXXXXXX'), '12-3456789');
    await userEvent.selectOptions(classSelect(), 's_corp');
    expect(latest.taxClassification).toBe('s_corp');
    expect(latest.ein).toBe('12-3456789');
  });

  it('LLC disregarded yields individual with the SSN radio', async () => {
    render(<Harness />);
    await userEvent.selectOptions(classSelect(), 'llc');
    await userEvent.selectOptions(llcSelect(), 'disregarded');
    expect(latest.taxClassification).toBe('individual');
    expect(ssnRadio()).toBeChecked();
  });
});
