import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { MoneyField } from '@/components/MoneyField';

function Price({ currency, initial = '' }: { currency: string; initial?: string }) {
  const [value, setValue] = useState(initial);
  return <MoneyField autoCents currency={currency} label="Price" value={value} onChange={setValue} />;
}

it.each(['INR', 'USD'])('shifts digits in %s, handles backspace and respects explicit decimals and paste', async currency => {
  const user = userEvent.setup();
  render(<Price currency={currency} />);
  const price = screen.getByLabelText('Price');
  await user.type(price, '1250');
  expect(price).toHaveValue('12.50');
  await user.keyboard('{Backspace}');
  expect(price).toHaveValue('1.25');
  await user.keyboard('{Backspace}{Backspace}{Backspace}');
  expect(price).toHaveValue('');
  await user.type(price, '25');
  expect(price).toHaveValue('0.25');
  await user.clear(price);
  await user.type(price, '12.50');
  expect(price).toHaveValue('12.50');
  await user.clear(price);
  await user.paste('1250');
  expect(price).toHaveValue('1250');
});

it.each(['JPY', 'KWD'])('keeps ordinary entry in %s', async currency => {
  render(<Price currency={currency} />);
  const price = screen.getByLabelText('Price');
  await userEvent.setup().type(price, '1250');
  expect(price).toHaveValue('1250');
});

it('does not shift prefilled digits', async () => {
  render(<Price currency="USD" initial="125" />);
  const price = screen.getByLabelText('Price');
  await userEvent.setup().type(price, '0');
  expect(price).toHaveValue('1250');
});

it('allows ordinary whole-unit typing when switched off', async () => {
  const user = userEvent.setup();
  render(<Price currency="USD" />);
  await user.click(screen.getByRole('button', { name: /Auto decimal on/ }));
  await user.keyboard('1250');
  expect(screen.getByLabelText('Price')).toHaveValue('1250');
});
