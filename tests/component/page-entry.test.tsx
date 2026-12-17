import { expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { Page } from '@/components/ui';

it('draws a screen at once, with no fade in from transparent (an empty frame first reads as a flicker)', () => {
  render(
    <MemoryRouter initialEntries={['/deleted']}>
      <Page title="Recently deleted" back="/more"><p>body</p></Page>
    </MemoryRouter>,
  );
  const page = screen.getByRole('heading', { name: 'Recently deleted' }).closest('div.mx-auto');
  expect(page?.getAttribute('style') ?? '').not.toMatch(/opacity/);
});
