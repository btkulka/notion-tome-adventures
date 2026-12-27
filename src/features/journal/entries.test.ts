import { expect, it } from 'vitest';
import { journalView } from './entries';

const entry = { id: 'a', name: 'Inn', type: 'Location', summary: 'Open', playerText: 'Welcome', species: '', relations: ['b', 'c', 'missing'] };
const rows = [
  { ...entry, notes: 'secret', hidden: false },
  { ...entry, id: 'b', notes: '', hidden: false },
  { ...entry, id: 'c', notes: '', hidden: true },
];

it('projects only known fields and links for players', () => {
  const result = journalView(rows, false);
  expect(result.map(e => e.id)).toEqual(['a', 'b']);
  expect(result[0]).toStrictEqual({ ...entry, relations: ['b'] });
  expect(journalView(rows, true)[0]).toEqual({ ...rows[0], relations: ['b', 'c'] });
});
