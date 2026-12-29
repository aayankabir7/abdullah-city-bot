// The /help messages, built from the command definitions in commands.js.
import { ComponentType } from 'discord.js';
import { EMBED } from './colors.js';
import { button } from './nav.js';

const MAX_OPTIONS = 25; // Discord's limit for a dropdown
const row = (...components) => ({ type: ComponentType.ActionRow, components });
const exampleOf = (command) => command.example ?? `/${command.name}`;

export function helpReply(commands, groups) {
  const line = (c) => `**/${c.name}** · ${c.description}${c.example ? `\n-# Example: ${c.example}` : ''}`;
  const sections = groups
    .map((group) => ({ group, inGroup: commands.filter((c) => c.group === group) }))
    .filter(({ inGroup }) => inGroup.length);
  const sorted = sections.flatMap(({ inGroup }) => inGroup);
  const dropdowns = [];
  for (let i = 0; i < sorted.length; i += MAX_OPTIONS) {
    dropdowns.push(row({
      type: ComponentType.StringSelect,
      custom_id: `help:open:${i / MAX_OPTIONS}`,
      placeholder: 'See more about a command',
      options: sorted.slice(i, i + MAX_OPTIONS).map((c) => ({ label: `/${c.name}`, description: c.description, value: c.name })),
    }));
  }
  return {
    embeds: [{
      title: '📖 Commands',
      description: sections.map(({ group, inGroup }) => `__**${group}**__\n${inGroup.map(line).join('\n')}`).join('\n\n'),
      color: EMBED.help,
    }],
    components: dropdowns,
    allowedMentions: { parse: [] },
  };
}

function optionLine(o) {
  const choices = o.choices ? ` Choices: ${o.choices.map((c) => c.name).join(', ')}.` : '';
  return `**${o.name}**${o.required ? '' : ' (optional)'} · ${o.description}.${choices}`;
}

// More about one command. Null if there's no such command.
export function helpCommandReply(commands, name) {
  const command = commands.find((c) => c.name === name);
  if (!command) return null;
  return {
    embeds: [{
      title: `📖 /${command.name}`,
      description: [`${command.description}.`, command.details].filter(Boolean).join('\n\n'),
      color: EMBED.help,
      fields: [
        { name: 'Options', value: command.options?.map(optionLine).join('\n') || 'None', inline: false },
        { name: 'Example', value: `\`${exampleOf(command)}\``, inline: false },
      ],
    }],
    components: [row(button('help:list', '↩ Back to commands'))],
    allowedMentions: { parse: [] },
  };
}
