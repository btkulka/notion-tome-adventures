/** A small module with one of everything. */
export const RAW = {
  module: { title: 'The Drowned Chapel', levels: '1-3', summary: 'A chapel sinks into the marsh; something under it is ringing the bell.' },
  journal: [
    { key: 'sister-orla', name: 'Sister Orla', type: 'NPC', species: 'Human', summary: 'The last of the chapel\'s keepers.', notes: 'She rang the bell herself, once.', related: ['the-chapel'], page: 4 },
    { key: 'the-chapel', name: 'The Drowned Chapel', type: 'Location', summary: 'Half under black water.', playerText: 'A bell rings.', notes: 'x'.repeat(5000) },
    { name: 'The Bellringers', type: 'Faction', summary: 'Marsh folk who answer the bell.', notes: '' },
  ],
  region: {
    name: 'The Saltfen', milesAcross: 20, landShape: 'coast-south', mountains: 0.2, moisture: 0.8, temperature: 0.5, rivers: 2, biomes: ['swamp', 'grassland', 'forest'],
    places: [
      { key: 'hollin', name: 'Hollin', pinType: 'village', at: [0.25, 0.3] },
      { key: 'chapel', name: 'The Drowned Chapel', pinType: 'ruin', at: [0.7, 0.6], journal: 'the-chapel' },
      { key: 'ford', name: 'Eel Ford', pinType: 'landmark', at: [0.45, 0.45] },
    ],
  },
  sites: [
    {
      key: 'chapel-crypt', name: 'The Crypt', place: 'chapel', squareFeet: 10, entrance: '1',
      rooms: [
        { id: '1', name: 'Stair', size: [2, 2], at: [0, 0] },
        { id: '2', name: 'Nave', size: [4, 6], at: [4, 0], foes: [{ name: 'Skeletons', quantity: 4, bestiary: 'Skeleton' }] },
        { id: '3', name: 'Ossuary', size: [3, 3], at: [10, 2], shape: 'cave', foes: [{ name: 'Ogre Zombie', quantity: 1 }] },
      ],
      links: [['1', '2'], { from: '2', to: '3', width: 1 }],
    },
  ],
  encounters: [{ key: 'ford-ambush', name: 'Ambush at Eel Ford', place: 'ford', biome: 'swamp', layout: 'ford', size: 24, foes: [{ name: 'Bandit', quantity: 5 }] }],
  storyboards: [
    {
      key: 'ch1', title: 'Chapter 1: The Bell',
      cast: [{ name: 'Sister Orla', look: 'Gaunt, salt-stained habit' }],
      widgets: [{ kind: 'clock', label: 'The Tide', max: 6 }, { kind: 'checklist', label: 'Objectives', items: ['Reach the chapel'] }, { kind: 'note', label: 'The Rope', text: 'Cut clean.', hidden: true }],
      stages: [{ name: 'The bell at dusk', script: ['The bell rings, though no one stands at the rope.', '> Sister Orla left', 'Sister Orla: You heard it too.', '{The Tide +1}', '{reveal The Rope}', '-> end'].join('\n') }],
    },
  ],
};
