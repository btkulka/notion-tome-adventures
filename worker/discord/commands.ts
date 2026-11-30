// The slash commands Quilzen Quest adds to a server. Discord only learns of them
// when they are registered (`npm run discord:register`, scripts/discord/register.ts);
// ./routes.ts answers them.
import { MAX_POLL_OPTIONS } from '../../src/features/quest/polls';
import { TURN_HOURS } from '../../src/features/quest/rules';

const SUBCOMMAND = 1;
const STRING = 3;
const INTEGER = 4;
/** Usable in a server only, never in a direct message. */
const GUILD = 0;

export const QUEST_COMMAND = {
  name: 'quest',
  description: 'Quilzen Quest',
  contexts: [GUILD],
  options: [
    {
      type: SUBCOMMAND,
      name: 'setup',
      description: 'Make this channel the home of Quilzen Quest (DM)',
      options: [
        { type: STRING, name: 'countries', description: 'Environments a contract may be set in, separated by | (leave out for all of them)', max_length: 300 },
        { type: INTEGER, name: 'level', description: 'The level a character must be when it first comes to Quilzen', min_value: 1, max_value: 20 },
      ],
    },
    {
      type: SUBCOMMAND,
      name: 'open',
      description: 'Gather a party for a new quest (DM)',
      options: [
        { type: STRING, name: 'name', description: 'What the quest is called', max_length: 80 },
        {
          type: INTEGER,
          name: 'turn_hours',
          description: 'How long a vote or a turn may wait before it resolves by itself',
          choices: TURN_HOURS.map((hours) => ({ name: `${hours} hours`, value: hours })),
        },
      ],
    },
    {
      type: SUBCOMMAND,
      name: 'poll',
      description: 'Put a choice to the party (DM)',
      options: [
        { type: STRING, name: 'question', description: 'What the party must decide', required: true, max_length: 200 },
        { type: STRING, name: 'options', description: `Two to ${MAX_POLL_OPTIONS} choices, separated by |`, required: true, max_length: 420 },
      ],
    },
    { type: SUBCOMMAND, name: 'status', description: 'Where the quest stands' },
  ],
};

export const COMMANDS = [QUEST_COMMAND];
