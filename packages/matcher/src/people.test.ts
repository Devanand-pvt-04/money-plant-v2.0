import { describe, expect, it } from 'vitest';
import { clashingPerson, findDuplicatePeople, mergeDirection, pairKey } from './people';

const person = (id: string, name: string, extra: { vpa?: string | null; email?: string | null } = {}) => ({
  id,
  name,
  vpa: extra.vpa ?? null,
  email: extra.email ?? null,
});

describe('clashingPerson (decision 0020)', () => {
  const people = [person('t', 'Arjun', { email: 'arjun@gmail.com', vpa: 'arjun@okicici' }), person('p', 'Neha')];

  it('finds someone else with the same email, ignoring case', () => {
    expect(clashingPerson(people, 'p', { email: 'Arjun@Gmail.com', vpa: null })).toMatchObject({ person: { id: 't' }, field: 'email' });
  });

  it('finds someone else with the same UPI ID', () => {
    expect(clashingPerson(people, 'p', { email: null, vpa: 'arjun@okicici' })).toMatchObject({ person: { id: 't' }, field: 'vpa' });
  });

  it('ignores the person being edited', () => {
    expect(clashingPerson(people, 't', { email: 'arjun@gmail.com', vpa: 'arjun@okicici' })).toBeNull();
  });
});

describe('mergeDirection', () => {
  it('keeps the person linked on Money Plant', () => {
    const d = mergeDirection(person('p', 'Neha'), person('t', 'Arjun', { email: 'arjun@gmail.com' }));
    expect(d?.keep.id).toBe('t');
    expect(d?.remove.id).toBe('p');
  });

  it('refuses two different members', () => {
    expect(mergeDirection(person('a', 'A', { email: 'a@x.com' }), person('b', 'B', { email: 'b@x.com' }))).toBeNull();
  });
});

describe('findDuplicatePeople', () => {
  it('pairs people with the same UPI ID, keeping the friend', () => {
    const pairs = findDuplicatePeople([
      person('p', 'Neha Rao', { vpa: 'mehta@okicici' }),
      person('t', 'Arjun', { vpa: 'mehta@okicici', email: 'mehta@gmail.com' }),
    ]);
    expect(pairs).toEqual([{ keep: 't', remove: 'p', reason: 'vpa' }]);
  });

  it('pairs the same name when one has no email', () => {
    expect(findDuplicatePeople([person('a', 'Ravi K'), person('b', 'ravi k.', { email: 'ravi@x.com' })])).toEqual([
      { keep: 'b', remove: 'a', reason: 'name' },
    ]);
  });

  it('does not pair two members who share a name', () => {
    expect(findDuplicatePeople([person('a', 'Ravi', { email: 'r1@x.com' }), person('b', 'Ravi', { email: 'r2@x.com' })])).toEqual([]);
  });

  it('leaves out pairs the user said are different people', () => {
    expect(findDuplicatePeople([person('a', 'Ravi'), person('b', 'Ravi')], new Set([pairKey('b', 'a')]))).toEqual([]);
  });
});

describe('several UPI IDs (decision 0021)', () => {
  it('finds a clash with someone else\'s other UPI ID', () => {
    const people = [{ ...person('t', 'Arjun'), extraVpas: ['arjun.m@oksbi'] }];
    expect(clashingPerson(people, null, { email: null, vpa: 'ARJUN.M@oksbi' })).toMatchObject({ person: { id: 't' }, field: 'vpa', value: 'arjun.m@oksbi' });
  });

  it('pairs people when a main UPI ID is the other one\'s extra', () => {
    expect(findDuplicatePeople([person('a', 'A', { vpa: 'x@ybl' }), { ...person('b', 'B'), extraVpas: ['x@ybl'] }])).toEqual([
      { keep: 'a', remove: 'b', reason: 'vpa' },
    ]);
  });
});

describe('phone numbers (decision 0021)', () => {
  it('pairs a contact with a phone and a friend whose UPI ID carries it', () => {
    expect(
      findDuplicatePeople([
        { ...person('p', 'Neha'), phone: '9876543210' },
        person('t', 'Arjun', { email: 't@x.com', vpa: '9876543210@ybl' }),
      ]),
    ).toEqual([{ keep: 't', remove: 'p', reason: 'phone' }]);
  });

  it('finds someone else with the same phone', () => {
    expect(clashingPerson([{ ...person('a', 'A'), phone: '9876543210' }], null, { email: null, vpa: null, phone: '9876543210' })).toMatchObject({
      field: 'phone',
    });
  });
});
