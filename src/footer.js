// The "Type /help" reminder. Every message the bot sends goes through here:
// bot.js wraps the channel it posts in, and handleInteraction wraps each
// command, button and dropdown.
import { MessageFlags } from 'discord.js';

export const HELP_FOOTER = 'Type /help for all commands';
const SMALL = `-# ${HELP_FOOTER}`; // Discord's small grey text

// The payload with the reminder: after the last embed's own footer, under plain
// text, or in a box below an image.
export function withHelpFooter(payload) {
  if (JSON.stringify([payload.content, payload.embeds]).includes(HELP_FOOTER)) return payload;
  if (payload.embeds?.length) {
    const last = payload.embeds.at(-1);
    const text = [last.footer?.text, HELP_FOOTER].filter(Boolean).join(' · ');
    return { ...payload, embeds: [...payload.embeds.slice(0, -1), { ...last, footer: { ...last.footer, text } }] };
  }
  if (payload.content) return { ...payload, content: `${payload.content}\n${SMALL}` };
  return { ...payload, embeds: [{ description: SMALL }] };
}

export const footedChannel = (channel) => ({
  id: channel.id,
  send: (payload) => channel.send(withHelpFooter(payload)),
  messages: { edit: (id, payload) => channel.messages.edit(id, withHelpFooter(payload)) },
});

const isPrivate = (flags) => Boolean(Number(flags ?? 0) & MessageFlags.Ephemeral);

// Leaves out private replies and /help itself. A private reply that isn't an
// error can add the reminder with withHelpFooter.
export function footedInteraction(interaction) {
  if (interaction.commandName === 'help' || interaction.customId?.startsWith('help:')) return interaction;
  let hidden = isPrivate(interaction.message?.flags?.bitfield);
  const footed = (payload) => (hidden || isPrivate(payload.flags) ? payload : withHelpFooter(payload));
  const own = {
    deferReply: (options) => { hidden = isPrivate(options?.flags); return interaction.deferReply(options); },
    reply: (payload) => interaction.reply(footed(payload)),
    editReply: (payload) => interaction.editReply(footed(payload)),
    followUp: (payload) => interaction.followUp(footed(payload)),
    update: (payload) => interaction.update(footed(payload)),
  };
  return new Proxy(interaction, {
    get(target, key) {
      if (Object.hasOwn(own, key)) return own[key];
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
