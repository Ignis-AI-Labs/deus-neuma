/**
 * WHO A STAGED EMAIL IS FOR, ON THE DESK (frontend/app/RelinkShell/company-line/outbox-view.js). Design note, 2026-11-26: fifteen
 * rows stood with no name, no address and no campaign. An email with nobody to go to now says so, and says who it greets.
 */
import { describe, expect, test } from 'vitest';
import { draftFor } from '../../frontend/app/RelinkShell/company-line/outbox-view.js';

describe('the row always says who the email is for', () => {
  const leads = [{ id: 'L1', name: 'Otto Berg, Owner at Outbox', contact: 'otto@outbox.example', origin: { campaign: 'Umbrae — Funding', audience: 'Funds' } }];
  test('a lead: its name and its campaign', () => {
    expect(draftFor({ to: ['otto@outbox.example'], text: 'Hi Otto,' }, leads)).toEqual({ name: 'Otto Berg, Owner at Outbox', campaign: 'Umbrae — Funding', audience: 'Funds' });
  });
  test('not a lead: its address; nobody named: who it greets, said to have no address', () => {
    expect(draftFor({ to: ['x@y.example'], text: 'Hi X,' }, leads).name).toBe('x@y.example');
    expect(draftFor({ to: [], text: 'Hi TAYDEX team,\n\nTAYDEX is live on Base.' }, leads)).toEqual({ name: 'TAYDEX team (no address)', campaign: null, audience: null });
    expect(draftFor({ to: [], text: 'A note with no greeting.' }, leads).name).toBe('NOBODY NAMED');
  });
});
