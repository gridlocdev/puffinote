import { describe, expect, it } from 'vitest';
import { initials } from '../src/shell/RailLayout.tsx';

describe('the rail’s notebook button (PRD §6)', () => {
  it('shows the first letters of the first two words, and one letter for one word', () => {
    expect(initials('Work Notes')).toBe('WN');
    expect(initials('my_daily-notes')).toBe('MD');
    expect(initials('Notebook')).toBe('N');
    expect(initials('E2E')).toBe('E');
    expect(initials('émigré')).toBe('É');
    expect(initials('')).toBe('?');
  });
});
